import hashlib
import io
import os
import secrets
from itertools import zip_longest
from pathlib import Path
from uuid import uuid4

from fastapi import Depends, FastAPI, Form, HTTPException, Request, UploadFile
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload
from starlette.middleware.sessions import SessionMiddleware

from app import storage
from app.db import Album, Base, Photo, SessionLocal, engine

BASE_DIR = Path(__file__).parent
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "")
PUBLIC_GALLERY = os.getenv("PUBLIC_GALLERY", "").lower() == "true"
VARIANT_SIZES = {"web": 2048, "thumb": 720}
STATIC_DIR = BASE_DIR / "static"
ASSET_VERSION = hashlib.sha1(b"".join(path.read_bytes() for path in sorted(STATIC_DIR.iterdir()))).hexdigest()[:10]

Base.metadata.create_all(engine)

app = FastAPI(title="Traveler Gallery")
app.add_middleware(
    SessionMiddleware,
    secret_key=os.getenv("SECRET_KEY") or secrets.token_urlsafe(32),
    https_only=bool(os.getenv("RAILWAY_ENVIRONMENT")),
    max_age=60 * 60 * 24 * 30,
)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

templates = Jinja2Templates(directory=BASE_DIR / "templates")
templates.env.globals["photo_url"] = storage.url
templates.env.globals["asset_version"] = ASSET_VERSION


@app.middleware("http")
async def cache_static(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = storage.CACHE_CONTROL
    return response


def get_db():
    with SessionLocal() as db:
        yield db


def require_admin(request: Request):
    if not request.session.get("admin"):
        raise HTTPException(status_code=303, headers={"Location": "/login"})


def require_viewer(request: Request):
    if not PUBLIC_GALLERY and not request.session.get("admin"):
        raise HTTPException(status_code=303, headers={"Location": "/login"})


def get_album(album_id: int, db: Session):
    album = db.get(Album, album_id)
    if not album:
        raise HTTPException(status_code=404)
    return album


def render_variants(data: bytes):
    image = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
    rgb = image.convert("RGB")
    variants = {}
    for name, size in VARIANT_SIZES.items():
        resized = rgb.copy()
        resized.thumbnail((size, size), Image.LANCZOS)
        buffer = io.BytesIO()
        resized.save(buffer, "JPEG", quality=85, optimize=True, progressive=True)
        variants[name] = buffer.getvalue()
    return image.width, image.height, variants


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/login")
def login_form(request: Request):
    return templates.TemplateResponse(request, "login.html", {"error": False})


@app.post("/login")
def login(request: Request, password: str = Form(...)):
    if ADMIN_PASSWORD and secrets.compare_digest(password, ADMIN_PASSWORD):
        request.session["admin"] = True
        return RedirectResponse("/", status_code=303)
    return templates.TemplateResponse(request, "login.html", {"error": True}, status_code=401)


@app.post("/logout")
def logout(request: Request):
    request.session.clear()
    return RedirectResponse("/login", status_code=303)


@app.get("/", dependencies=[Depends(require_viewer)])
def index(request: Request, db: Session = Depends(get_db)):
    albums = db.scalars(select(Album).options(selectinload(Album.photos)).order_by(Album.created_at.desc())).all()
    tiles = [photo for group in zip_longest(*[album.photos[:12] for album in albums]) for photo in group if photo]
    return templates.TemplateResponse(request, "index.html", {"albums": albums, "tiles": tiles})


@app.post("/albums", dependencies=[Depends(require_admin)])
def create_album(title: str = Form(...), description: str = Form(""), db: Session = Depends(get_db)):
    album = Album(title=title.strip(), description=description.strip())
    db.add(album)
    db.commit()
    return RedirectResponse(f"/albums/{album.id}", status_code=303)


@app.get("/albums/{album_id}", dependencies=[Depends(require_viewer)])
def album_detail(request: Request, album_id: int, db: Session = Depends(get_db)):
    return templates.TemplateResponse(request, "album.html", {"album": get_album(album_id, db)})


@app.post("/albums/{album_id}", dependencies=[Depends(require_admin)])
def update_album(album_id: int, title: str = Form(...), description: str = Form(""), db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    album.title = title.strip()
    album.description = description.strip()
    db.commit()
    return RedirectResponse(f"/albums/{album_id}", status_code=303)


@app.post("/albums/{album_id}/delete", dependencies=[Depends(require_admin)])
def delete_album(album_id: int, db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    storage.delete([key for photo in album.photos for key in (photo.original_key, photo.web_key, photo.thumb_key)])
    db.delete(album)
    db.commit()
    return RedirectResponse("/", status_code=303)


@app.post("/albums/{album_id}/share", dependencies=[Depends(require_admin)])
def share_album(album_id: int, db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    album.share_token = secrets.token_urlsafe(16)
    db.commit()
    return RedirectResponse(f"/albums/{album_id}", status_code=303)


@app.post("/albums/{album_id}/unshare", dependencies=[Depends(require_admin)])
def unshare_album(album_id: int, db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    album.share_token = None
    db.commit()
    return RedirectResponse(f"/albums/{album_id}", status_code=303)


@app.post("/albums/{album_id}/photos", dependencies=[Depends(require_admin)])
def upload_photos(album_id: int, files: list[UploadFile], db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    position = len(album.photos)
    for upload in files:
        data = upload.file.read()
        try:
            width, height, variants = render_variants(data)
        except (UnidentifiedImageError, OSError):
            raise HTTPException(status_code=400, detail=f"{upload.filename} no es una imagen válida")
        stem = uuid4().hex
        extension = Path(upload.filename or "").suffix.lower() or ".jpg"
        photo = Photo(
            album=album,
            filename=upload.filename or f"{stem}{extension}",
            content_type=upload.content_type or "application/octet-stream",
            original_key=f"originals/{album.id}/{stem}{extension}",
            web_key=f"web/{album.id}/{stem}.jpg",
            thumb_key=f"thumbs/{album.id}/{stem}.jpg",
            width=width,
            height=height,
            size_bytes=len(data),
            position=position,
        )
        storage.put(photo.original_key, data, photo.content_type)
        storage.put(photo.web_key, variants["web"], "image/jpeg")
        storage.put(photo.thumb_key, variants["thumb"], "image/jpeg")
        db.add(photo)
        db.commit()
        position += 1
    return RedirectResponse(f"/albums/{album_id}", status_code=303)


@app.post("/photos/{photo_id}/cover", dependencies=[Depends(require_admin)])
def set_cover(photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    photo.album.cover_photo_id = photo.id
    db.commit()
    return RedirectResponse(f"/albums/{photo.album_id}", status_code=303)


@app.post("/photos/{photo_id}/delete", dependencies=[Depends(require_admin)])
def delete_photo(photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    album_id = photo.album_id
    storage.delete([photo.original_key, photo.web_key, photo.thumb_key])
    db.delete(photo)
    db.commit()
    return RedirectResponse(f"/albums/{album_id}", status_code=303)


@app.get("/photos/{photo_id}/download", dependencies=[Depends(require_viewer)])
def download_photo(photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    return RedirectResponse(storage.url(photo.original_key, photo.filename))


@app.get("/s/{token}")
def shared_album(request: Request, token: str, db: Session = Depends(get_db)):
    album = db.scalar(select(Album).where(Album.share_token == token))
    if not album:
        raise HTTPException(status_code=404)
    return templates.TemplateResponse(request, "shared.html", {"album": album})


@app.get("/s/{token}/photos/{photo_id}/download")
def download_shared_photo(token: str, photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo or photo.album.share_token != token:
        raise HTTPException(status_code=404)
    return RedirectResponse(storage.url(photo.original_key, photo.filename))

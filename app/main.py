import hashlib
import io
import math
import os
import secrets
from datetime import UTC, datetime, timedelta
from itertools import zip_longest
from pathlib import Path
from uuid import uuid4

from fastapi import Depends, FastAPI, Form, HTTPException, Request, UploadFile
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import inspect, or_, select, text
from sqlalchemy.orm import Session, selectinload
from starlette.middleware.sessions import SessionMiddleware

from app import storage
from app.db import Album, Base, Invite, Photo, SessionLocal, Submission, engine

BASE_DIR = Path(__file__).parent
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "")
PUBLIC_GALLERY = os.getenv("PUBLIC_GALLERY", "").lower() == "true"
AUTO_ACCENT = os.getenv("AUTO_ACCENT", "").lower() == "true"
VARIANT_SIZES = {"web": 2048, "thumb": 720}
CLOCKWISE_ORIENTATION = {1: 6, 6: 3, 3: 8, 8: 1, 2: 7, 7: 4, 4: 5, 5: 2}
INVITE_DAYS = int(os.getenv("INVITE_DAYS", "7"))
INVITE_DURATIONS = {1: "1 día", 3: "3 días", 7: "1 semana", 14: "2 semanas", 30: "1 mes", INVITE_DAYS: f"{INVITE_DAYS} días", 0: "Sin vencimiento"}
CONTACT_EMAIL = os.getenv("CONTACT_EMAIL", "")
MAX_PHOTO_MB = int(os.getenv("MAX_PHOTO_MB", "60"))
MAX_SUBMISSION_PHOTOS = int(os.getenv("MAX_SUBMISSION_PHOTOS", "500"))
QUICK_UPLOAD_PHOTOS = int(os.getenv("QUICK_UPLOAD_PHOTOS", "5"))
QUICK_UPLOAD_DAYS = int(os.getenv("QUICK_UPLOAD_DAYS", "7"))
QUICK_UPLOAD_PERIOD = {1: "hoy", 7: "esta semana", 30: "este mes"}.get(QUICK_UPLOAD_DAYS, f"estos {QUICK_UPLOAD_DAYS} días")
STATIC_DIR = BASE_DIR / "static"
ALBUM_STATES = {"published": "Publicado", "pending": "Por revisar", "open": "Abierto", "archived": "Archivado"}
ACCENT_HUES = {"#d9362b": 4, "#e8590c": 22, "#b07d00": 42, "#18a558": 147, "#1f5cff": 225, "#d6187a": 330}
ASSET_VERSION = hashlib.sha1(b"".join(path.read_bytes() for path in sorted(STATIC_DIR.iterdir()))).hexdigest()[:10]

Base.metadata.create_all(engine)
with engine.begin() as connection:
    if engine.dialect.name == "postgresql":
        connection.execute(text("ALTER TABLE invites ALTER COLUMN expires_at DROP NOT NULL"))
    if "archived" not in {column["name"] for column in inspect(connection).get_columns("albums")}:
        connection.execute(text("ALTER TABLE albums ADD COLUMN archived BOOLEAN NOT NULL DEFAULT false"))
    for column, size in {"film": 120, "film_url": 500}.items():
        if column not in {existing["name"] for existing in inspect(connection).get_columns("albums")}:
            connection.execute(text(f"ALTER TABLE albums ADD COLUMN {column} VARCHAR({size}) NOT NULL DEFAULT ''"))
    if "client_ip" not in {column["name"] for column in inspect(connection).get_columns("submissions")}:
        connection.execute(text("ALTER TABLE submissions ADD COLUMN client_ip VARCHAR(64)"))
    if "accent_color" not in {column["name"] for column in inspect(connection).get_columns("photos")}:
        connection.execute(text("ALTER TABLE photos ADD COLUMN accent_color VARCHAR(7)"))
    for column in {"color", "accent"} & {column["name"] for column in inspect(connection).get_columns("photos")}:
        connection.execute(text(f"ALTER TABLE photos DROP COLUMN {column}"))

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
templates.env.globals["auto_accent"] = AUTO_ACCENT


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


def get_invite(token: str, db: Session):
    invite = db.scalar(select(Invite).where(Invite.token == token))
    return invite if invite and invite.active else None


def get_open_album(token: str, album_id: int, db: Session):
    invite = get_invite(token, db)
    if not invite:
        raise HTTPException(status_code=410, detail="Este link ya expiró")
    album = db.get(Album, album_id)
    if not album or not album.submission or album.submission.invite_id != invite.id or album.submission.status != "open":
        raise HTTPException(status_code=404)
    return album


def photo_done(request: Request, photo: Photo, url: str):
    if request.headers.get("accept") == "application/json":
        return JSONResponse({"thumb": storage.url(photo.thumb_key), "width": photo.width, "height": photo.height})
    return RedirectResponse(url, status_code=303)


def safe_next(next: str):
    return next if next.startswith("/") and not next.startswith("//") else "/admin"


def client_ip(request: Request):
    return request.headers.get("x-real-ip") or request.client.host


def quick_upload_used(request: Request, db: Session):
    since = datetime.now(UTC).replace(tzinfo=None) - timedelta(days=QUICK_UPLOAD_DAYS)
    return bool(request.cookies.get("quick_upload")) or bool(
        db.scalar(select(Submission.id).where(Submission.invite_id.is_(None), Submission.client_ip == client_ip(request), Submission.created_at > since).limit(1))
    )


def quick_upload_page(request: Request, db: Session, sent: bool = False, error: str = "", status_code: int = 200):
    return templates.TemplateResponse(
        request,
        "quick_upload.html",
        {"used": quick_upload_used(request, db), "sent": sent, "error": error, "max_photos": QUICK_UPLOAD_PHOTOS, "max_mb": MAX_PHOTO_MB, "period": QUICK_UPLOAD_PERIOD, "email": CONTACT_EMAIL},
        status_code=status_code,
    )


def get_submission(submission_id: int, db: Session):
    submission = db.get(Submission, submission_id)
    if not submission:
        raise HTTPException(status_code=404)
    return submission


def remove_photo(photo: Photo, db: Session):
    storage.delete([photo.original_key, photo.web_key, photo.thumb_key])
    db.delete(photo)
    db.commit()


def remove_album(album: Album, db: Session):
    storage.delete([key for photo in album.photos for key in (photo.original_key, photo.web_key, photo.thumb_key)])
    db.delete(album)
    db.commit()


def add_photo(album: Album, upload: UploadFile, position: int, db: Session):
    data = upload.file.read()
    try:
        width, height, variants = render_variants(data)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError):
        raise HTTPException(status_code=400, detail=f"{upload.filename} no es una imagen válida")
    stem = uuid4().hex
    extension = Path(upload.filename or "").suffix.lower() or ".jpg"
    photo = Photo(
        album=album,
        filename=Path(upload.filename or f"{stem}{extension}").name,
        content_type=upload.content_type or "application/octet-stream",
        original_key=f"originals/{album.id}/{stem}{extension}",
        web_key=f"web/{album.id}/{stem}.jpg",
        thumb_key=f"thumbs/{album.id}/{stem}.jpg",
        width=width,
        height=height,
        size_bytes=len(data),
        position=position,
        accent_color=photo_accent(variants["thumb"]),
    )
    storage.put(photo.original_key, data, photo.content_type)
    storage.put(photo.web_key, variants["web"], "image/jpeg")
    storage.put(photo.thumb_key, variants["thumb"], "image/jpeg")
    db.add(photo)
    db.commit()


def make_cover(photo: Photo, db: Session):
    album = photo.album
    album.cover_photo_id = photo.id
    for position, item in enumerate([photo] + [other for other in album.photos if other.id != photo.id]):
        item.position = position
    db.commit()


def rotate_original(data: bytes, turns: int):
    image = Image.open(io.BytesIO(data))
    if image.format != "JPEG":
        buffer = io.BytesIO()
        ImageOps.exif_transpose(image).rotate(-90 * turns, expand=True).save(buffer, image.format, lossless=True, icc_profile=image.info.get("icc_profile"))
        return buffer.getvalue()
    exif = image.getexif()
    orientation = exif.get(0x0112, 1)
    for _ in range(turns):
        orientation = CLOCKWISE_ORIENTATION.get(orientation, 6)
    exif[0x0112] = orientation
    segment = b"Exif\x00\x00" + exif.tobytes()
    segment = b"\xff\xe1" + (len(segment) + 2).to_bytes(2, "big") + segment
    position = insert_at = 2
    while data[position] == 0xFF and data[position + 1] not in (0xD9, 0xDA):
        end = position + 2 + int.from_bytes(data[position + 2:position + 4], "big")
        if data[position + 1] == 0xE1 and data[position + 4:position + 10] == b"Exif\x00\x00":
            return data[:position] + segment + data[end:]
        if data[position + 1] == 0xE0 and position == 2:
            insert_at = end
        position = end
    return data[:insert_at] + segment + data[insert_at:]


def rotate_photo(photo: Photo, turns: int, db: Session):
    data = rotate_original(storage.get(photo.original_key), turns % 4)
    width, height, variants = render_variants(data)
    old_keys = [photo.original_key, photo.web_key, photo.thumb_key]
    stem = uuid4().hex
    photo.original_key = f"originals/{photo.album_id}/{stem}{Path(photo.original_key).suffix}"
    photo.web_key = f"web/{photo.album_id}/{stem}.jpg"
    photo.thumb_key = f"thumbs/{photo.album_id}/{stem}.jpg"
    storage.put(photo.original_key, data, photo.content_type)
    storage.put(photo.web_key, variants["web"], "image/jpeg")
    storage.put(photo.thumb_key, variants["thumb"], "image/jpeg")
    photo.width, photo.height, photo.size_bytes = width, height, len(data)
    db.commit()
    storage.delete(old_keys)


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


def photo_accent(data: bytes):
    image = Image.open(io.BytesIO(data)).convert("RGB")
    image.thumbnail((64, 64))
    pixels = [(hue / 255 * 2 * math.pi, saturation * value / 65025) for hue, saturation, value in image.convert("HSV").get_flattened_data()]
    if sum(weight for _, weight in pixels) < len(pixels) * 0.06:
        return "#d9362b"
    return min(ACCENT_HUES, key=lambda accent: sum(weight * (1 + math.cos(hue - math.radians(ACCENT_HUES[accent]))) ** 4 for hue, weight in pixels))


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
        return RedirectResponse("/admin", status_code=303)
    return templates.TemplateResponse(request, "login.html", {"error": True}, status_code=401)


@app.post("/logout")
def logout(request: Request):
    request.session.clear()
    return RedirectResponse("/", status_code=303)


@app.get("/", dependencies=[Depends(require_viewer)])
def index(request: Request, db: Session = Depends(get_db)):
    albums = db.scalars(
        select(Album)
        .outerjoin(Submission)
        .where(Album.archived.is_(False), or_(Submission.id.is_(None), Submission.status == "accepted"))
        .options(selectinload(Album.photos))
        .order_by(Album.created_at.desc())
    ).all()
    tiles = [photo for group in zip_longest(*[album.photos[:12] for album in albums]) for photo in group if photo]
    return templates.TemplateResponse(request, "index.html", {"albums": albums, "tiles": tiles})


@app.post("/albums", dependencies=[Depends(require_admin)])
def create_album(title: str = Form(...), description: str = Form(""), db: Session = Depends(get_db)):
    album = Album(title=title.strip(), description=description.strip())
    db.add(album)
    db.commit()
    return RedirectResponse(f"/admin/albums/{album.id}", status_code=303)


@app.get("/albums/{album_id}", dependencies=[Depends(require_viewer)])
def album_detail(request: Request, album_id: int, db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    if album.unpublished:
        raise HTTPException(status_code=404)
    return templates.TemplateResponse(request, "album.html", {"album": album})


@app.get("/admin", dependencies=[Depends(require_admin)])
def admin_albums(request: Request, estado: str = "", db: Session = Depends(get_db)):
    albums = db.scalars(select(Album).options(selectinload(Album.photos), selectinload(Album.submission)).order_by(Album.created_at.desc())).all()
    counts = {state: sum(album.state == state for album in albums) for state in ALBUM_STATES}
    return templates.TemplateResponse(
        request,
        "admin.html",
        {"albums": [album for album in albums if not estado or album.state == estado], "counts": counts, "total": len(albums), "estado": estado, "states": ALBUM_STATES},
    )


@app.get("/admin/albums/{album_id}", dependencies=[Depends(require_admin)])
def admin_album(request: Request, album_id: int, db: Session = Depends(get_db)):
    return templates.TemplateResponse(request, "admin_album.html", {"album": get_album(album_id, db), "states": ALBUM_STATES, "max_mb": MAX_PHOTO_MB})


@app.post("/albums/{album_id}/archive", dependencies=[Depends(require_admin)])
def archive_album(album_id: int, next: str = Form("/admin"), db: Session = Depends(get_db)):
    get_album(album_id, db).archived = True
    db.commit()
    return RedirectResponse(safe_next(next), status_code=303)


@app.post("/albums/{album_id}/publish", dependencies=[Depends(require_admin)])
def publish_album(album_id: int, next: str = Form("/admin"), db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    album.archived = False
    if album.submission:
        album.submission.status = "accepted"
    db.commit()
    return RedirectResponse(safe_next(next), status_code=303)


@app.post("/albums/{album_id}", dependencies=[Depends(require_admin)])
def update_album(album_id: int, title: str = Form(...), description: str = Form(""), film: str = Form(""), film_url: str = Form(""), db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    album.title = title.strip()
    album.description = description.strip()
    album.film = film.strip()[:120]
    album.film_url = film_url.strip()[:500] if film_url.strip().startswith(("https://", "http://")) else ""
    db.commit()
    return RedirectResponse(f"/admin/albums/{album_id}", status_code=303)


@app.post("/albums/{album_id}/delete", dependencies=[Depends(require_admin)])
def delete_album(album_id: int, db: Session = Depends(get_db)):
    remove_album(get_album(album_id, db), db)
    return RedirectResponse("/admin", status_code=303)


@app.post("/albums/{album_id}/share", dependencies=[Depends(require_admin)])
def share_album(album_id: int, db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    album.share_token = secrets.token_urlsafe(16)
    db.commit()
    return RedirectResponse(f"/admin/albums/{album_id}", status_code=303)


@app.post("/albums/{album_id}/unshare", dependencies=[Depends(require_admin)])
def unshare_album(album_id: int, db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    album.share_token = None
    db.commit()
    return RedirectResponse(f"/admin/albums/{album_id}", status_code=303)


@app.post("/albums/{album_id}/photos", dependencies=[Depends(require_admin)])
def upload_photos(album_id: int, files: list[UploadFile], db: Session = Depends(get_db)):
    album = get_album(album_id, db)
    for position, upload in enumerate(files, start=len(album.photos)):
        add_photo(album, upload, position, db)
    return RedirectResponse(f"/admin/albums/{album_id}", status_code=303)


@app.post("/photos/{photo_id}/cover", dependencies=[Depends(require_admin)])
def set_cover(request: Request, photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    make_cover(photo, db)
    return photo_done(request, photo, f"/admin/albums/{photo.album_id}#photo-{photo.id}")


@app.post("/photos/{photo_id}/rotate", dependencies=[Depends(require_admin)])
def rotate_admin_photo(request: Request, photo_id: int, turns: int = Form(...), db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    rotate_photo(photo, turns, db)
    return photo_done(request, photo, f"/admin/albums/{photo.album_id}#photo-{photo.id}")


@app.post("/photos/{photo_id}/delete", dependencies=[Depends(require_admin)])
def delete_photo(request: Request, photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    album_id = photo.album_id
    remove_photo(photo, db)
    return photo_done(request, photo, f"/admin/albums/{album_id}")


@app.get("/photos/{photo_id}/download", dependencies=[Depends(require_viewer)])
def download_photo(request: Request, photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo or (photo.album.unpublished and not request.session.get("admin")):
        raise HTTPException(status_code=404)
    return RedirectResponse(storage.url(photo.original_key, photo.filename))


@app.get("/s/{token}")
def shared_album(request: Request, token: str, db: Session = Depends(get_db)):
    album = db.scalar(select(Album).where(Album.share_token == token))
    if not album or album.archived:
        raise HTTPException(status_code=404)
    return templates.TemplateResponse(request, "shared.html", {"album": album})


@app.get("/s/{token}/photos/{photo_id}/download")
def download_shared_photo(token: str, photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo or photo.album.share_token != token or photo.album.archived:
        raise HTTPException(status_code=404)
    return RedirectResponse(storage.url(photo.original_key, photo.filename))



@app.get("/invites", dependencies=[Depends(require_admin)])
def invites(request: Request, db: Session = Depends(get_db)):
    return templates.TemplateResponse(
        request,
        "invites.html",
        {
            "invites": db.scalars(select(Invite).order_by(Invite.created_at.desc())).all(),
            "durations": dict(sorted(INVITE_DURATIONS.items(), key=lambda item: item[0] or float("inf"))),
            "default_days": INVITE_DAYS,
        },
    )


@app.post("/invites", dependencies=[Depends(require_admin)])
def create_invite(label: str = Form(""), days: int = Form(INVITE_DAYS), db: Session = Depends(get_db)):
    expires_at = datetime.now(UTC).replace(tzinfo=None) + timedelta(days=days) if days > 0 else None
    db.add(Invite(token=secrets.token_urlsafe(12), label=label.strip(), expires_at=expires_at))
    db.commit()
    return RedirectResponse("/invites", status_code=303)


@app.post("/invites/{invite_id}/delete", dependencies=[Depends(require_admin)])
def delete_invite(invite_id: int, db: Session = Depends(get_db)):
    invite = db.get(Invite, invite_id)
    if invite:
        db.delete(invite)
        db.commit()
    return RedirectResponse("/invites", status_code=303)


@app.post("/submissions/{submission_id}/reopen", dependencies=[Depends(require_admin)])
def reopen_submission(submission_id: int, next: str = Form("/admin"), db: Session = Depends(get_db)):
    submission = get_submission(submission_id, db)
    submission.status = "open"
    submission.album.archived = False
    db.commit()
    return RedirectResponse(safe_next(next), status_code=303)


@app.get("/subir")
def quick_upload(request: Request, enviado: int = 0, db: Session = Depends(get_db)):
    return quick_upload_page(request, db, sent=bool(enviado))


@app.post("/subir")
def create_quick_upload(
    request: Request,
    files: list[UploadFile],
    name: str = Form(...),
    title: str = Form(...),
    description: str = Form(""),
    db: Session = Depends(get_db),
):
    if quick_upload_used(request, db):
        return quick_upload_page(request, db, status_code=429)
    uploads = [upload for upload in files if upload.filename]
    if not uploads:
        return quick_upload_page(request, db, error="Elige al menos una foto.", status_code=400)
    if len(uploads) > QUICK_UPLOAD_PHOTOS:
        return quick_upload_page(request, db, error=f"Puedes subir hasta {QUICK_UPLOAD_PHOTOS} fotos.", status_code=400)
    heavy = [upload.filename for upload in uploads if (upload.size or 0) > MAX_PHOTO_MB * 1024 * 1024]
    if heavy:
        return quick_upload_page(request, db, error=f"Pesan más de {MAX_PHOTO_MB} MB: {', '.join(heavy)}.", status_code=400)
    album = Album(title=title.strip()[:200], description=description.strip())
    db.add(Submission(album=album, name=name.strip()[:200], status="pending", client_ip=client_ip(request)))
    db.commit()
    try:
        for position, upload in enumerate(uploads):
            add_photo(album, upload, position, db)
    except HTTPException as error:
        remove_album(album, db)
        return quick_upload_page(request, db, error=f"{error.detail}.", status_code=400)
    response = RedirectResponse("/subir?enviado=1", status_code=303)
    response.set_cookie("quick_upload", "1", max_age=QUICK_UPLOAD_DAYS * 24 * 60 * 60, httponly=True, samesite="lax", secure=bool(os.getenv("RAILWAY_ENVIRONMENT")))
    return response


@app.get("/i/{token}")
def invite_page(request: Request, token: str, closed: int = 0, db: Session = Depends(get_db)):
    invite = get_invite(token, db)
    if not invite:
        return templates.TemplateResponse(request, "invite.html", {"invite": None, "email": CONTACT_EMAIL}, status_code=410)
    submissions = db.scalars(
        select(Submission)
        .where(Submission.invite_id == invite.id)
        .options(selectinload(Submission.album).selectinload(Album.photos))
        .order_by(Submission.created_at.desc())
    ).all()
    return templates.TemplateResponse(
        request,
        "invite.html",
        {
            "invite": invite,
            "drafts": [submission for submission in submissions if submission.status == "open"],
            "last_name": submissions[0].name if submissions else "",
            "closed": next((submission.album.title for submission in submissions if submission.album_id == closed and submission.status != "open"), ""),
        },
    )


@app.post("/i/{token}/albums")
def create_submission(token: str, name: str = Form(...), title: str = Form(...), description: str = Form(""), db: Session = Depends(get_db)):
    invite = get_invite(token, db)
    if not invite:
        raise HTTPException(status_code=410, detail="Este link ya expiró")
    album = Album(title=title.strip()[:200], description=description.strip())
    db.add(Submission(album=album, invite_id=invite.id, name=name.strip()[:200]))
    db.commit()
    return RedirectResponse(f"/i/{token}/albums/{album.id}", status_code=303)


@app.get("/i/{token}/albums/{album_id}")
def invite_album(request: Request, token: str, album_id: int, db: Session = Depends(get_db)):
    return templates.TemplateResponse(
        request,
        "invite_album.html",
        {"token": token, "album": get_open_album(token, album_id, db), "max_mb": MAX_PHOTO_MB, "max_photos": MAX_SUBMISSION_PHOTOS},
    )


@app.post("/i/{token}/albums/{album_id}")
def edit_invite_album(token: str, album_id: int, title: str = Form(...), description: str = Form(""), db: Session = Depends(get_db)):
    album = get_open_album(token, album_id, db)
    album.title = title.strip()[:200]
    album.description = description.strip()
    db.commit()
    return RedirectResponse(f"/i/{token}/albums/{album_id}", status_code=303)


@app.post("/i/{token}/albums/{album_id}/photos")
def upload_invite_photos(token: str, album_id: int, files: list[UploadFile], db: Session = Depends(get_db)):
    album = get_open_album(token, album_id, db)
    for upload in files:
        if len(album.photos) >= MAX_SUBMISSION_PHOTOS:
            raise HTTPException(status_code=413, detail=f"Máximo {MAX_SUBMISSION_PHOTOS} fotos por álbum")
        if (upload.size or 0) > MAX_PHOTO_MB * 1024 * 1024:
            raise HTTPException(status_code=413, detail=f"{upload.filename} pesa más de {MAX_PHOTO_MB} MB")
        add_photo(album, upload, len(album.photos), db)
    return JSONResponse({"photos": len(album.photos)}, status_code=201)


@app.post("/i/{token}/photos/{photo_id}/delete")
def delete_invite_photo(request: Request, token: str, photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    album = get_open_album(token, photo.album_id, db)
    remove_photo(photo, db)
    return photo_done(request, photo, f"/i/{token}/albums/{album.id}")


@app.post("/i/{token}/photos/{photo_id}/cover")
def set_invite_cover(request: Request, token: str, photo_id: int, db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    album = get_open_album(token, photo.album_id, db)
    make_cover(photo, db)
    return photo_done(request, photo, f"/i/{token}/albums/{album.id}")


@app.post("/i/{token}/photos/{photo_id}/rotate")
def rotate_invite_photo(request: Request, token: str, photo_id: int, turns: int = Form(...), db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if not photo:
        raise HTTPException(status_code=404)
    album = get_open_album(token, photo.album_id, db)
    rotate_photo(photo, turns, db)
    return photo_done(request, photo, f"/i/{token}/albums/{album.id}#photo-{photo.id}")


@app.post("/i/{token}/albums/{album_id}/finish")
def finish_invite_album(token: str, album_id: int, db: Session = Depends(get_db)):
    album = get_open_album(token, album_id, db)
    if not album.photos:
        return RedirectResponse(f"/i/{token}/albums/{album_id}", status_code=303)
    album.submission.status = "pending"
    db.commit()
    return RedirectResponse(f"/i/{token}?closed={album.id}", status_code=303)


with SessionLocal() as db:
    for photo in db.scalars(select(Photo).where(Photo.accent_color.is_(None))):
        photo.accent_color = photo_accent(storage.get(photo.thumb_key))
    db.commit()

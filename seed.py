import os
from pathlib import Path

from sqlalchemy import select

from app import storage
from app.db import Album, Photo, SessionLocal
from app.main import render_variants

SAMPLES_DIR = Path(__file__).parent / "samples"
SAMPLE_ALBUMS = {
    "rocosas-canadienses": ("Rocosas canadienses", "Lagos, pinos y un amanecer frío."),
    "desierto": ("Desierto", "Dunas, mesas y una noche estrellada."),
    "costa": ("Costa", "Horizonte, acantilados y atardecer."),
}

if os.getenv("SEED_SAMPLES", "").lower() == "true":
    with SessionLocal() as db:
        for folder, (title, description) in SAMPLE_ALBUMS.items():
            album = db.scalar(select(Album).where(Album.title == title)) or Album(title=title, description=description)
            db.add(album)
            db.flush()
            existing = {photo.filename for photo in album.photos}
            for path in sorted((SAMPLES_DIR / folder).glob("*.jpg")):
                if path.name in existing:
                    continue
                data = path.read_bytes()
                width, height, variants = render_variants(data)
                photo = Photo(
                    album=album,
                    filename=path.name,
                    content_type="image/jpeg",
                    original_key=f"originals/{album.id}/{path.stem}.jpg",
                    web_key=f"web/{album.id}/{path.stem}.jpg",
                    thumb_key=f"thumbs/{album.id}/{path.stem}.jpg",
                    width=width,
                    height=height,
                    size_bytes=len(data),
                    position=len(album.photos),
                )
                storage.put(photo.original_key, data, photo.content_type)
                storage.put(photo.web_key, variants["web"], "image/jpeg")
                storage.put(photo.thumb_key, variants["thumb"], "image/jpeg")
                db.add(photo)
            db.commit()
        print("Álbumes de muestra al día")

import os
from pathlib import Path

from sqlalchemy import func, select

from app import storage
from app.db import Album, Photo, SessionLocal
from app.main import render_variants

SAMPLES_DIR = Path(__file__).parent / "samples"
SAMPLE_ALBUMS = {
    "rocosas-canadienses": ("Rocosas canadienses", "Lagos, pinos y un amanecer frío."),
    "desierto": ("Desierto", "Dunas, mesas y una noche estrellada."),
    "costa": ("Costa", "Horizonte, acantilados y atardecer."),
}

with SessionLocal() as db:
    if os.getenv("SEED_SAMPLES", "").lower() == "true" and not db.scalar(select(func.count(Album.id))):
        for folder, (title, description) in SAMPLE_ALBUMS.items():
            album = Album(title=title, description=description)
            db.add(album)
            db.flush()
            for position, path in enumerate(sorted((SAMPLES_DIR / folder).glob("*.jpg"))):
                data = path.read_bytes()
                width, height, variants = render_variants(data)
                stem = path.stem
                photo = Photo(
                    album=album,
                    filename=path.name,
                    content_type="image/jpeg",
                    original_key=f"originals/{album.id}/{stem}.jpg",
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
        print("Álbumes de muestra creados")

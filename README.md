# Traveler Gallery

Álbum digital para fotos de rollo y de viajes: álbumes, subida de fotos, enlaces para compartir un álbum con quien sea (sin cuenta) y descarga del original.

## Stack

- **FastAPI** con plantillas Jinja y un solo `style.css` (todo el diseño sale de las variables en `:root`, así que reestilizar es cambiar esas variables y el CSS).
- **Postgres** para álbumes y fotos (SQLite en local si no hay `DATABASE_URL`).
- **Bucket S3 compatible** (Railway Storage Buckets, Cloudflare R2, MinIO…) para las fotos. Se guardan tres versiones por foto: el original intacto, una de 2048 px para verla en grande y una miniatura de 720 px para la cuadrícula. Las imágenes se sirven con URLs firmadas directo desde el bucket.

## Cómo funciona

- `/`: exploración de álbumes. Las fotos de todos los álbumes se mezclan en una rejilla escalonada de 5 columnas (3 en el teléfono): cada foto cabe en una caja de alto fijo sin recortarse, y las columnas impares bajan media o una caja y media, así que se ve suelta aunque tiene un orden. El nombre del sitio queda fijo al centro y las fotos pasan encima. Abajo hay un índice con los nombres de los álbumes.
- `/albums/{id}`: dentro del álbum cada foto se ve a su tamaño natural, con alturas y desplazamientos que varían por foto, y se queda fija al hacer scroll mientras la siguiente sube y la tapa. El título del álbum queda detrás, grande. Al tocar una foto se abre el visor con anterior, siguiente y descarga del original.
- `+` arriba al centro (solo con sesión): crear álbum, subir fotos, editar, compartir y borrar.
- `/s/{token}`: vista pública de un álbum compartido. "Nuevo enlace" invalida el anterior.
- `/login`: entra el dueño con `ADMIN_PASSWORD`.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `ADMIN_PASSWORD` | Contraseña para entrar como dueño |
| `PUBLIC_GALLERY` | `true` para que cualquiera con la dirección vea la exploración y los álbumes (sin poder editar) |
| `SECRET_KEY` | Firma de la cookie de sesión (cadena larga y aleatoria) |
| `DATABASE_URL` | Conexión a Postgres |
| `S3_ENDPOINT` | Endpoint del bucket |
| `S3_BUCKET` | Nombre del bucket |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | Credenciales del bucket |
| `S3_REGION` | Región (`auto` en Railway y R2) |
| `S3_URL_STYLE` | `virtual` (Railway) o `path` (MinIO) |
| `S3_URL_EXPIRES_SECONDS` | Vigencia de las URLs firmadas, 3600 por defecto |

## Desplegar en Railway

1. Crea un servicio desde este repo. Usa el `Dockerfile` y el healthcheck `/health` de `railway.json`.
2. Agrega una base Postgres y referencia `DATABASE_URL=${{Postgres.DATABASE_URL}}`.
3. Agrega un Storage Bucket y copia sus credenciales de la pestaña Credentials a las variables `S3_*`.
4. Define `ADMIN_PASSWORD` y `SECRET_KEY`.
5. Genera un dominio público para el servicio.

Las tablas se crean solas al arrancar.

## Local

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --env-file .env
```

Para el bucket en local sirve MinIO (`S3_ENDPOINT=http://localhost:9000`, `S3_URL_STYLE=path`).

## Álbumes de muestra

Con `SEED_SAMPLES=true`, al arrancar se crean tres álbumes con las fotos de `samples/`, solo si la base no tiene álbumes. Puedes quitar la variable cuando subas tus fotos.

# Traveler Gallery

Álbum digital para fotos de rollo y de viajes: álbumes, subida de fotos, enlaces para compartir un álbum con quien sea (sin cuenta) y descarga del original.

## Stack

- **FastAPI** con plantillas Jinja y un solo `style.css` (todo el diseño sale de las variables en `:root`, así que reestilizar es cambiar esas variables y el CSS).
- **Postgres** para álbumes y fotos (SQLite en local si no hay `DATABASE_URL`).
- **Bucket S3 compatible** (Railway Storage Buckets, Cloudflare R2, MinIO…) para las fotos. Se guardan tres versiones por foto: el original intacto, una de 2048 px para verla en grande y una miniatura de 720 px para la cuadrícula. Las imágenes se sirven con URLs firmadas directo desde el bucket.

## Cómo funciona

- `/`: exploración de álbumes. Las fotos de todos los álbumes se mezclan en una rejilla escalonada de 5 columnas (3 en el teléfono): cada foto cabe en una caja de alto fijo sin recortarse, y las columnas impares bajan media o una caja y media, así que se ve suelta aunque tiene un orden. El nombre del sitio queda fijo al centro y las fotos pasan encima. Abajo hay un índice con los nombres de los álbumes.
- `/albums/{id}`: dentro del álbum cada foto se ve a su tamaño natural, con alturas y desplazamientos que varían por foto, y se queda fija al hacer scroll mientras la siguiente sube y la tapa. El título del álbum queda detrás, grande. Al tocar una foto se abre el visor con anterior, siguiente y descarga del original. Si el álbum tiene película, abajo aparece un distintivo con un rollo girando y el texto "Estas fotografías fueron tomadas con" y la película; si además tiene enlace de compra, el distintivo lo abre.
- `/s/{token}`: vista pública de un álbum compartido. "Nuevo enlace" invalida el anterior.
- `/login`: entra el dueño con `ADMIN_PASSWORD` y llega al panel. No hay enlace visible: se escribe la dirección a mano. Con sesión, la galería se ve igual que para cualquier visitante, y arriba quedan **Panel**, **Invitaciones** y **Salir**.
- `/subir`: cualquier visitante sube un álbum de hasta `QUICK_UPLOAD_PHOTOS` fotos (5 si no se define), una vez cada `QUICK_UPLOAD_DAYS` días (7 si no se define). Se limita por cookie y por IP. El álbum queda en **Por revisar** del panel. La página siempre muestra `CONTACT_EMAIL` con un botón para copiarlo, para mandar más fotos o pedir un link de invitación.
- `/admin`: panel con todos los álbumes y su estado (publicado, por revisar, abierto, archivado), con filtros. Desde ahí se crea un álbum, se acepta o reabre uno que vino de un link, se archiva (deja de verse en la galería y por su enlace, sin borrar nada), se vuelve a publicar y se elimina.
- `/admin/albums/{id}`: editor del álbum: subir carpeta o fotos, elegir portada (la foto pasa al inicio), girar de 90 en 90, quitar fotos, cambiar nombre, poner la película con la que se tomaron (y un enlace de compra opcional), compartir, archivar o publicar y eliminar. Portada, girar y quitar se guardan sin recargar la página.
- `/invites` (solo con sesión): creas links de invitación con duración (1 día, 3 días, 1 semana, 2 semanas, 1 mes o sin vencimiento; la de `INVITE_DAYS` queda elegida, y `INVITE_DAYS=0` hace que la elegida sea sin vencimiento). Cualquier link se puede borrar. Los álbumes que llegan por un link se revisan en `/admin`.
- `/i/{token}`: página del link de invitación. Muestra los álbumes abiertos creados con ese link y deja crear uno nuevo. Dentro de un álbum abierto se agregan carpetas o fotos (se suben una por una con barra de progreso), se elige la portada, se giran o se quitan fotos (sin recargar la página) y se cambia el nombre. **Terminar álbum** lo cierra: ya no se modifica, deja de aparecer en el link y pasa a revisión. Mientras no lo aceptes, nadie más lo ve. Si el link expiró o se borró, la página avisa y ofrece escribir a `CONTACT_EMAIL` para mandar las fotos o pedir un link nuevo.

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
| `INVITE_DAYS` | Duración por defecto de los links de invitación, en días (7 por defecto) |
| `CONTACT_EMAIL` | Correo que aparece cuando alguien abre un link expirado |
| `MAX_PHOTO_MB` | Tamaño máximo por foto en los envíos con invitación (60 por defecto) |
| `MAX_SUBMISSION_PHOTOS` | Máximo de fotos por envío (500 por defecto) |
| `AUTO_ACCENT` | `true` para que el título del cierre del álbum tome el color automático de su última foto; apagado, siempre es rojo (ver abajo) |

## Color automático del cierre (en pausa)

Al terminar un álbum aparece su nombre en grande. Hoy es siempre rojo (`--accent: #d9362b` en `style.css`). Se exploró que el color saliera de la última foto, y quedó guardado pero apagado para retomarlo.

Qué se probó (15 de diciembre de 2026):

1. **Color dominante de la foto**, ajustado de luz y saturación. Se mezclaba con la foto en lugar de resaltar: Tren, Italia y Arenas movedizas salían en azul (asientos y cielo).
2. **El acento que menos aparece en la foto**, de una paleta fija de seis: rojo `#d9362b`, naranja `#e8590c`, amarillo dorado `#b07d00`, verde `#18a558`, azul `#1f5cff` y magenta `#d6187a`. Se mide cuánto de cada tono hay en la miniatura (pesado por saturación y brillo) y gana el que más lejos queda de todos; si la foto es casi gris, rojo. Resultado: verde en Tren, magenta en Italia y en Arenas movedizas. Resalta, pero todavía no convenció tanto como el rojo fijo.

Dónde está:

- `photo_accent` y `ACCENT_HUES` en `app/main.py`. Se calcula al subir cada foto y se guarda en `photos.accent_color`; al arrancar se llenan las fotos que no lo tengan.
- `app/templates/_stack.html` pasa `--accent` al cierre solo si `AUTO_ACCENT=true`.

Para retomarlo: pon `AUTO_ACCENT=true`, reinicia y revisa el cierre de varios álbumes. Ideas pendientes: usar todas las fotos del álbum en vez de solo la última, o limitar la paleta a rojo y amarillo.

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

Con `SEED_SAMPLES=true`, al arrancar se crean los tres álbumes de muestra con las fotos de `samples/` y se agregan las que falten. Ponla en `false` cuando no la necesites.

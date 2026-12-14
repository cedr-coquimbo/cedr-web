# Sitio web del CEDR

Centro de Estudios para el Desarrollo Regional · Región de Coquimbo

Sitio estático con panel de administración en `/admin`. Funciona igual que Radar Diario: el código vive en GitHub, Cloudflare Pages lo publica gratis y cada cambio que haces en el panel se guarda como un commit en el repositorio.

## Qué se puede editar desde el panel

- **Noticias y columnas**: crear, editar, eliminar, guardar como borrador y subir una imagen.
- **Publicaciones**: crear, editar, eliminar, reordenar, marcar una como destacada y subir PDF.
- **Portada y cifras**: título, texto principal y las cifras de la franja vino.
- **Observatorio**: frase del corte, ejes temáticos y autoridades en seguimiento.
- **Contacto y redes**: correo, ubicación, Instagram, Facebook y X. Las redes vacías no se muestran.

Lo demás (líneas de trabajo, Brújula Vecinal, Nosotros) se cambia editando `index.html`.

## Puesta en marcha (una sola vez)

### 1. Crear el repositorio en GitHub

1. Entra a GitHub → **New repository**. Nombre sugerido: `cedr-web`. Puede ser público o privado.
2. En el repositorio vacío, pulsa **uploading an existing file**.
3. Descomprime el zip y arrastra **el contenido** de la carpeta `cedr-web` (no la carpeta misma): `index.html`, `noticias.html`, `robots.txt`, `README.md` y las carpetas `admin`, `assets` y `data`.
4. Pulsa **Commit changes**.

### 2. Publicar con Cloudflare Pages

1. En Cloudflare: **Workers & Pages** → **Create** → pestaña **Pages** → **Connect to Git**.
2. Elige el repositorio `cedr-web`.
3. Configuración de compilación: **Framework preset: None**, **Build command:** vacío, **Build output directory:** `/`.
4. **Save and Deploy**. Quedará en `cedr-web.pages.dev`.
5. Opcional: en **Custom domains** puedes conectar un dominio propio (por ejemplo `cedr.cl`).

### 3. Crear el token para el panel

1. GitHub → tu foto → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. **Repository access** → **Only select repositories** → `cedr-web`.
3. **Permissions → Repository permissions → Contents → Read and write**.
4. Genera y copia el token. Guárdalo en un lugar seguro: quien lo tenga puede cambiar el sitio.

### 4. Entrar al panel

Abre `https://cedr-web.pages.dev/admin` (o tu dominio + `/admin`), escribe tu usuario de GitHub, el repositorio (`cedr-web`), la rama (`main`) y pega el token.

Cada vez que pulsas **Guardar y publicar**, el cambio queda en GitHub y Cloudflare actualiza el sitio en uno o dos minutos.

## Para otras personas del equipo

Cada persona que vaya a editar necesita acceso al repositorio en GitHub (Settings → Collaborators) y su propio token. No compartan un mismo token.

## Formato del texto de las noticias

- Línea en blanco entre párrafos
- `## Subtítulo`
- `**negrita**` y `*cursiva*`
- `- punto de lista`
- `> cita destacada`
- `[texto del enlace](https://...)`

## Estructura

```
index.html          Portada
noticias.html       Lista de noticias y cada noticia (noticias.html#id)
admin/index.html    Panel de administración
assets/             Logo, flor, favicon y funciones compartidas (cedr.js)
data/noticias.json      Noticias y columnas
data/publicaciones.json Publicaciones
data/sitio.json         Portada, cifras, observatorio y contacto
img/noticias/       Imágenes subidas desde el panel (se crea sola)
docs/               PDF subidos desde el panel (se crea sola)
```

## Pendientes

- Reemplazar el correo de ejemplo `contacto@cedr.cl` y agregar las redes (desde el panel → Contacto y redes).
- Conectar los formularios de boletín y contacto a un servicio de formularios.
- Tipografía: se usa Familjen Grotesk en lugar de Agrandir Narrow, que no está en Google Fonts. Si tienen la licencia web de Agrandir, se puede incorporar.

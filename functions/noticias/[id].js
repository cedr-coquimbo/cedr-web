/* Cada noticia tiene su propia dirección: cedr.cl/noticias/<direccion>.
   Esta función entrega la misma página de noticias, pero con el título, la
   descripción, la foto y el texto ya puestos en el HTML, para que Google y las
   vistas previas de WhatsApp, Facebook o X muestren la noticia correcta. */

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
const idOf = o => o.id ? (slug(o.id) || o.id) : (o.titulo && o.fecha ? String(o.fecha).slice(0, 10) + '-' + slug(o.titulo) : '');
const plain = s => String(s || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/==/g, '').replace(/[*_`>#]/g, '').trim();

export async function onRequestGet({ request, params, env }) {
  const url = new URL(request.url);
  const want = decodeURIComponent(String(params.id || ''));

  const [list, page] = await Promise.all([
    env.ASSETS.fetch(new URL('/data/noticias.json', url)).then(r => (r.ok ? r.json() : [])).catch(() => []),
    env.ASSETS.fetch(new URL('/noticias', url)),
  ]);
  const items = Array.isArray(list) ? list.filter(o => o && o.titulo && !o.borrador) : [];
  const n = items.find(o => idOf(o) === want) || items.find(o => idOf(o) === slug(want));

  if (!n) {
    /* Noticia inexistente o en borrador: se muestra el listado, marcado como 404. */
    return new Response(page.body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } });
  }

  const id = idOf(n);
  if (id !== want) return Response.redirect(new URL('/noticias/' + id, url).toString(), 301);

  const canonical = url.origin + '/noticias/' + id;
  const title = n.titulo + ' · CEDR';
  const desc = n.resumen || plain(n.cuerpo).slice(0, 180);
  /* Imagen para la vista previa (WhatsApp lee mejor JPG livianos y direcciones sin tildes):
     1) si existe una copia .jpg junto a la foto, se usa esa;
     2) si la foto es .webp, se pide a Cloudflare una versión JPG (si la función está activada);
     3) si no hay foto, la imagen del Centro. */
  let img = String(n.imagen || '').trim();
  let ogImg = url.origin + '/assets/og-cedr.jpg', ogW = 1200, ogH = 630;
  if (img && /^https?:/i.test(img)) { ogImg = encodeURI(decodeURI(img)); ogW = ogH = 0; }
  else if (img) {
    const path = encodeURI(decodeURI((img.startsWith('/') ? '' : '/') + img));
    img = url.origin + path; ogImg = img; ogW = ogH = 0;
    if (/\.webp$/i.test(path)) {
      const jpg = path.replace(/\.webp$/i, '.jpg');
      const has = await env.ASSETS.fetch(new URL(jpg, url), { method: 'HEAD' }).then(r => r.ok && /image/.test(r.headers.get('content-type') || '')).catch(() => false);
      ogImg = url.origin + (has ? jpg : '/cdn-cgi/image/width=1200,quality=80,format=jpeg' + path);
    }
  }
  const ld = {
    '@context': 'https://schema.org', '@type': 'NewsArticle', headline: n.titulo, description: desc,
    datePublished: n.fecha || undefined, image: [ogImg], mainEntityOfPage: canonical,
    author: { '@type': 'Organization', name: n.autor || 'Centro de Estudios para el Desarrollo Regional' },
    publisher: { '@type': 'Organization', name: 'Centro de Estudios para el Desarrollo Regional', logo: { '@type': 'ImageObject', url: url.origin + '/assets/logo-color.png' } },
  };
  const head =
    '<link rel="canonical" href="' + esc(canonical) + '">' +
    '<meta property="og:type" content="article">' +
    '<meta property="og:site_name" content="CEDR · Centro de Estudios para el Desarrollo Regional">' +
    '<meta property="og:locale" content="es_CL">' +
    '<meta property="og:title" content="' + esc(n.titulo) + '">' +
    '<meta property="og:description" content="' + esc(desc) + '">' +
    '<meta property="og:url" content="' + esc(canonical) + '">' +
    '<meta property="og:image" content="' + esc(ogImg) + '">' +
    '<meta property="og:image:secure_url" content="' + esc(ogImg) + '">' +
    '<meta property="og:image:type" content="image/jpeg">' +
    (ogW ? '<meta property="og:image:width" content="' + ogW + '"><meta property="og:image:height" content="' + ogH + '">' : '') +
    '<meta property="og:image:alt" content="' + esc(n.titulo) + '">' +
    (n.fecha ? '<meta property="article:published_time" content="' + esc(n.fecha) + '">' : '') +
    '<meta name="twitter:card" content="summary_large_image">' +
    '<script type="application/ld+json">' + JSON.stringify(ld).replace(/</g, '\\' + 'u003c') + '</script>';
  const body = String(n.cuerpo || '').replace(/\r/g, '').split(/\n{2,}/).map(plain).filter(Boolean).map(p => '<p>' + esc(p) + '</p>').join('');

  const out = new HTMLRewriter()
    .on('title', { element: e => e.setInnerContent(title) })
    .on('meta[name="description"]', { element: e => e.setAttribute('content', desc) })
    .on('meta[property^="og:"], meta[name^="twitter:"], link[rel="canonical"]', { element: e => e.remove() })
    .on('meta[charset]', { element: e => e.after(head, { html: true }) })
    .on('#v-list', { element: e => e.setAttribute('hidden', '') })
    .on('#v-art', { element: e => e.removeAttribute('hidden') })
    .on('#a-title', { element: e => e.setInnerContent(n.titulo) })
    .on('#a-lead', { element: e => e.setInnerContent(n.resumen || '') })
    .on('#a-body', { element: e => e.setInnerContent(body, { html: true }) })
    .transform(new Response(page.body, page));

  const h = new Headers(out.headers);
  h.set('content-type', 'text/html; charset=utf-8');
  h.set('cache-control', 'public, max-age=60');
  return new Response(out.body, { status: 200, headers: h });
}

/* Mapa del sitio para Google: portada, noticias y cada noticia publicada. */
const slug = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
const idOf = o => o.id ? (slug(o.id) || o.id) : (o.titulo && o.fecha ? String(o.fecha).slice(0, 10) + '-' + slug(o.titulo) : '');
const xml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const list = await env.ASSETS.fetch(new URL('/data/noticias.json', url)).then(r => (r.ok ? r.json() : [])).catch(() => []);
  const items = (Array.isArray(list) ? list : []).filter(o => o && o.titulo && !o.borrador);
  const last = items.map(o => String(o.fecha || '').slice(0, 10)).filter(Boolean).sort().pop();
  const urls = [
    { loc: url.origin + '/', lastmod: last },
    { loc: url.origin + '/noticias', lastmod: last },
    { loc: url.origin + '/nexos/' },
    { loc: url.origin + '/nexos/piloto/' },
    ...items.map(o => ({ loc: url.origin + '/noticias/' + idOf(o), lastmod: String(o.fecha || '').slice(0, 10) })),
  ];
  const body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(u => '  <url><loc>' + xml(u.loc) + '</loc>' + (u.lastmod ? '<lastmod>' + xml(u.lastmod) + '</lastmod>' : '') + '</url>').join('\n') +
    '\n</urlset>\n';
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=600' } });
}

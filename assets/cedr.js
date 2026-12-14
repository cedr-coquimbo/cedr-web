/* Utilidades compartidas del sitio CEDR (portada y noticias). */
(function (w) {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Fecha "AAAA-MM-DD" en hora local, sin desfase UTC. */
  const parseDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const fmtDate = s => { const d = parseDate(s); return d ? d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; };
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  /* Solo enlaces web o rutas del propio sitio. */
  const safeUrl = u => { u = String(u || '').trim(); return /^(https?:\/\/|\/|\.\/|[a-z0-9_-]+\/|#)/i.test(u) && !/^javascript:/i.test(u) ? u : ''; };

  /* Markdown sencillo (lo que escribe el panel): títulos, negrita, cursiva, ==resaltado==,
     enlaces, imágenes, listas, citas y saltos de línea. */
  const inline = t => esc(t)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, alt, url) => { const u = safeUrl(url.replace(/&amp;/g, '&')); return u ? '<img src="' + esc(u) + '" alt="' + alt + '" loading="lazy">' : ''; })
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, txt, url) => { const u = safeUrl(url.replace(/&amp;/g, '&')); return u ? '<a href="' + esc(u) + '" rel="noopener">' + txt + '</a>' : txt; })
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/(\*\*|__)(.+?)\1/g, '<strong>$2</strong>')
    .replace(/==(?!\s)(.+?)==/g, '<mark>$1</mark>')
    .replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_(?!\s)(.+?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, '$1');
  const md = src => String(src || '').replace(/\r/g, '').split(/\n{2,}/).map(b => {
    b = b.replace(/^\n+|\s+$/g, ''); if (!b.trim()) return '';
    let m;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(b)) && !b.includes('\n')) { const lv = Math.min(4, Math.max(2, m[1].length)); return '<h' + lv + '>' + inline(m[2]) + '</h' + lv + '>'; }
    if (/^>\s?/.test(b)) return '<blockquote>' + inline(b.replace(/^>\s?/gm, '')).replace(/\n/g, '<br>') + '</blockquote>';
    const lines = b.split('\n');
    if (lines.every(l => /^\s*[-*+]\s+/.test(l))) return '<ul>' + lines.map(l => '<li>' + inline(l.replace(/^\s*[-*+]\s+/, '')) + '</li>').join('') + '</ul>';
    if (lines.every(l => /^\s*\d+[.)]\s+/.test(l))) return '<ol>' + lines.map(l => '<li>' + inline(l.replace(/^\s*\d+[.)]\s+/, '')) + '</li>').join('') + '</ol>';
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(b)) return '<figure>' + inline(b) + '</figure>';
    return '<p>' + lines.map(l => inline(l.replace(/\s{2,}$/, ''))).join('<br>') + '</p>';
  }).join('');

  const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);

  /* Completa lo que el panel puede dejar vacío: la dirección de cada noticia
     y el enlace de las publicaciones con PDF. */
  const normalize = list => Array.isArray(list) ? list.map(it => {
    if (!it || typeof it !== 'object') return it;
    const o = Object.assign({}, it);
    if (o.titulo && !o.id && o.fecha) o.id = String(o.fecha).slice(0, 10) + '-' + slug(o.titulo);
    else if (o.id) o.id = slug(o.id) || o.id;
    if (o.archivo) o.enlace = o.archivo;
    /* Rutas de imágenes siempre desde la raíz del sitio, para que funcionen en /noticias/… */
    const abs = u => (typeof u === 'string' && /^[a-z0-9_-]+\//i.test(u) && !/^https?:/i.test(u)) ? '/' + u : u;
    if (o.imagen) o.imagen = abs(o.imagen);
    if (o.enlace) o.enlace = abs(o.enlace);
    if (Array.isArray(o.galeria)) o.galeria = o.galeria.map(g => typeof g === 'string' ? abs(g) : (g && g.imagen ? Object.assign({}, g, { imagen: abs(g.imagen) }) : g));
    return o;
  }) : list;

  /* Carga un JSON del sitio; si falla (archivo abierto sin servidor), usa el respaldo incrustado. */
  const loadJSON = async (path, fallbackId) => {
    let data;
    try { const r = await fetch(path, { cache: 'no-store' }); if (!r.ok) throw 0; data = await r.json(); }
    catch (e) { const el = fallbackId && document.getElementById(fallbackId); try { data = el ? JSON.parse(el.textContent) : []; } catch (_) { data = []; } }
    return normalize(data);
  };

  const byDate = (a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''));

  w.CEDR = { esc, fmtDate, parseDate, today, safeUrl, md, slug, loadJSON, byDate };
})(window);

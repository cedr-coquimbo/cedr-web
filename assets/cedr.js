/* Utilidades compartidas del sitio CEDR (portada, noticias y panel). */
(function (w) {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Fecha "AAAA-MM-DD" en hora local, sin desfase UTC. */
  const parseDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const fmtDate = s => { const d = parseDate(s); return d ? d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; };
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  /* Solo enlaces web o rutas del propio sitio. */
  const safeUrl = u => { u = String(u || '').trim(); return /^(https?:\/\/|\/|\.\/|[a-z0-9_-]+\/|#)/i.test(u) && !/^javascript:/i.test(u) ? u : ''; };

  /* Texto con formato simple: párrafos separados por línea en blanco,
     "## " subtítulo, "> " cita, "- " lista, **negrita**, *cursiva*, [texto](enlace). */
  const inline = t => esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) => { const u = safeUrl(url.replace(/&amp;/g, '&')); return u ? '<a href="' + esc(u) + '" rel="noopener">' + txt + '</a>' : txt; });
  const md = src => String(src || '').replace(/\r/g, '').split(/\n{2,}/).map(b => {
    b = b.trim(); if (!b) return '';
    if (b.startsWith('## ')) return '<h2>' + inline(b.slice(3)) + '</h2>';
    if (b.startsWith('> ')) return '<blockquote>' + inline(b.replace(/^> ?/gm, '')) + '</blockquote>';
    if (/^- /.test(b)) return '<ul>' + b.split('\n').map(l => '<li>' + inline(l.replace(/^- /, '')) + '</li>').join('') + '</ul>';
    return '<p>' + inline(b).replace(/\n/g, '<br>') + '</p>';
  }).join('');

  const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);

  /* Carga un JSON del sitio; si falla (archivo abierto sin servidor), usa el respaldo incrustado. */
  const loadJSON = async (path, fallbackId) => {
    try { const r = await fetch(path, { cache: 'no-store' }); if (!r.ok) throw 0; return await r.json(); }
    catch (e) { const el = fallbackId && document.getElementById(fallbackId); try { return el ? JSON.parse(el.textContent) : []; } catch (_) { return []; } }
  };

  const byDate = (a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''));

  w.CEDR = { esc, fmtDate, parseDate, today, safeUrl, md, slug, loadJSON, byDate };
})(window);

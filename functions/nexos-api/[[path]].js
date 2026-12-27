// API de NEXOS (piloto La Serena) · Centro de Estudios para el Desarrollo Regional
// Rutas públicas:  GET  /nexos-api/publico            datos aprobados para el mapa y los paneles
//                  GET  /nexos-api/seguimiento?codigo= estado de un reporte por su código
//                  POST /nexos-api/reporte | /precio | /opinion
// Moderación:      /nexos-api/mod/...  (cabecera Authorization: Bearer <clave>)
// Requiere en Cloudflare Pages: binding D1 "DB" y variable secreta "NEXOS_MOD_KEY" (16+ caracteres).

const CATS = ['Seguridad pública','Seguridad vial','Infraestructura urbana','Transporte público','Salud','Educación','Medioambiente','Servicios básicos','Alumbrado público','Economía familiar','Empleo','Vivienda','Espacios públicos','Atención institucional','Comunidad'];
const SECTORES = ['Las Compañías','Centro','La Pampa','La Antena','La Florida','Avenida del Mar','Cerro Grande','Caleta San Pedro','Algarrobito','Altovalsol'];
const PRODUCTOS = ['Pan corriente','Tomates','Papas','Gasolina 93','Gas licuado 15 kg','Arroz','Huevos'];
const IMPACTOS = ['Bajo','Medio','Alto'];
const ESTADOS = ['Recibido','Clasificado','Verificado','Orientado','Con respuesta','Resuelto'];
const AV_TIPOS = ['Electricidad','Agua potable','Meteorología','Emergencias','Transporte','Salud','Telecomunicaciones'];
const AV_CLASES = ['Interrupción imprevista','Corte programado','Emergencia','Alerta','Aviso preventivo','Información'];
const AV_CANALES = ['Sitio web','Facebook','Instagram','X / Twitter','WhatsApp oficial','Otro canal oficial'];
const LIMITE_HORA = 8; // envíos por hora y por conexión

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS reportes(id TEXT PRIMARY KEY, cat TEXT NOT NULL, sector TEXT NOT NULL, descripcion TEXT NOT NULL, referencia TEXT, impacto TEXT, lat REAL, lng REAL, estado TEXT NOT NULL DEFAULT 'Recibido', moderacion TEXT NOT NULL DEFAULT 'pendiente', nota TEXT, creado TEXT NOT NULL, revisado TEXT, ip_hash TEXT)`,
  `CREATE TABLE IF NOT EXISTS precios(id TEXT PRIMARY KEY, producto TEXT NOT NULL, monto INTEGER NOT NULL, comercio TEXT NOT NULL, sector TEXT NOT NULL, fecha TEXT NOT NULL, moderacion TEXT NOT NULL DEFAULT 'pendiente', creado TEXT NOT NULL, revisado TEXT, ip_hash TEXT)`,
  `CREATE TABLE IF NOT EXISTS opiniones(id TEXT PRIMARY KEY, cat TEXT NOT NULL, comentario TEXT, moderacion TEXT NOT NULL DEFAULT 'pendiente', creado TEXT NOT NULL, revisado TEXT, ip_hash TEXT)`,
  `CREATE TABLE IF NOT EXISTS avisos(id TEXT PRIMARY KEY, tipo TEXT NOT NULL, sector TEXT NOT NULL, clase TEXT NOT NULL, detalle TEXT NOT NULL, inicio TEXT NOT NULL, fin TEXT, emisor TEXT NOT NULL, canal TEXT, fuente TEXT NOT NULL, cerrado INTEGER NOT NULL DEFAULT 0, creado TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS rep_mod ON reportes(moderacion, creado)`,
  `CREATE INDEX IF NOT EXISTS pre_mod ON precios(moderacion, creado)`,
  `CREATE INDEX IF NOT EXISTS opi_mod ON opiniones(moderacion, creado)`,
  `CREATE TABLE IF NOT EXISTS medicamentos(id TEXT PRIMARY KEY, producto TEXT NOT NULL, monto INTEGER NOT NULL, oferta INTEGER, farmacia TEXT NOT NULL, sector TEXT NOT NULL, fecha TEXT NOT NULL, moderacion TEXT NOT NULL DEFAULT 'pendiente', creado TEXT NOT NULL, revisado TEXT, ip_hash TEXT)`,
  `CREATE INDEX IF NOT EXISTS med_mod ON medicamentos(moderacion, creado)`
];
let listo = false;
async function esquema(db) {
  if (listo) return;
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  listo = true;
}

const H = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: H });
const err = (msg, status = 400) => json({ ok: false, error: msg }, status);
const ahora = () => new Date().toISOString();
const txt = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const de = (v, lista) => lista.includes(v) ? v : null;

function codigo(prefijo) {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(7));
  return prefijo + '-' + Array.from(b, x => a[x % a.length]).join('');
}

// Datos personales evidentes: se rechazan para proteger a quien escribe y a terceros.
function datoPersonal(s) {
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(s)) return 'un correo electrónico';
  if (/(\+?56\s?)?(9[\s.-]?\d{4}[\s.-]?\d{4})\b/.test(s)) return 'un número de teléfono';
  if (/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/.test(s)) return 'un RUT';
  return null;
}

async function sha(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), x => x.toString(16).padStart(2, '0')).join('');
}

// Control de abuso: huella de la conexión del día (no la IP), borrada a las 24 horas.
async function controlEnvio(db, request) {
  const ip = request.headers.get('cf-connecting-ip') || 'sin-ip';
  const h = await sha('nexos|' + new Date().toISOString().slice(0, 10) + '|' + ip);
  const limite = new Date(Date.now() - 864e5).toISOString();
  const hora = new Date(Date.now() - 36e5).toISOString();
  const rechazo = new Date(Date.now() - 90 * 864e5).toISOString();
  await db.batch(['reportes', 'precios', 'opiniones', 'medicamentos'].flatMap(t => [
    db.prepare(`UPDATE ${t} SET ip_hash=NULL WHERE ip_hash IS NOT NULL AND creado < ?`).bind(limite),
    db.prepare(`DELETE FROM ${t} WHERE moderacion='rechazado' AND revisado < ?`).bind(rechazo) // rechazados: se borran a los 90 días
  ]));
  const r = await db.prepare(`SELECT (SELECT COUNT(*) FROM reportes WHERE ip_hash=?1 AND creado>?2)+(SELECT COUNT(*) FROM precios WHERE ip_hash=?1 AND creado>?2)+(SELECT COUNT(*) FROM opiniones WHERE ip_hash=?1 AND creado>?2)+(SELECT COUNT(*) FROM medicamentos WHERE ip_hash=?1 AND creado>?2) AS n`).bind(h, hora).first();
  return { h, excedido: (r?.n || 0) >= LIMITE_HORA };
}

async function leerCuerpo(request) {
  const ct = request.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw new Error('Formato no válido');
  const t = await request.text();
  if (t.length > 8000) throw new Error('Mensaje demasiado largo');
  return JSON.parse(t);
}

function antiSpam(b) {
  if (b.sitio) return 'spam';                 // campo trampa
  if (typeof b.t === 'number' && b.t < 2500) return 'rapido'; // enviado en menos de 2,5 s
  return null;
}

async function autorizado(request, env) {
  const clave = env.NEXOS_MOD_KEY || '';
  if (clave.length < 16) return { ok: false, res: err('La clave de moderación no está configurada en Cloudflare (mínimo 16 caracteres).', 503) };
  const m = (request.headers.get('authorization') || '').match(/^Bearer (.+)$/);
  if (!m) return { ok: false, res: err('Falta la clave de moderación.', 401) };
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(m[1])), crypto.subtle.digest('SHA-256', enc.encode(clave))]);
  if (!crypto.subtle.timingSafeEqual(a, b)) {
    await new Promise(r => setTimeout(r, 800));
    return { ok: false, res: err('Clave incorrecta.', 401) };
  }
  return { ok: true };
}

// ---------- rutas públicas ----------
async function publico(db) {
  const [rep, pre, votos, av, med] = await db.batch([
    db.prepare(`SELECT id, cat, sector, descripcion, referencia, impacto, lat, lng, estado, creado FROM reportes WHERE moderacion='aprobado' ORDER BY creado DESC LIMIT 500`),
    db.prepare(`SELECT producto, monto, comercio, sector, fecha FROM precios WHERE moderacion='aprobado' ORDER BY fecha DESC LIMIT 500`),
    db.prepare(`SELECT cat, COUNT(*) AS n FROM opiniones WHERE moderacion<>'rechazado' GROUP BY cat`),
    db.prepare(`SELECT id, tipo, sector, clase, detalle, inicio, fin, emisor, canal, fuente FROM avisos WHERE cerrado=0 ORDER BY inicio DESC LIMIT 50`),
    db.prepare(`SELECT producto, monto, oferta, farmacia, sector, fecha FROM medicamentos WHERE moderacion='aprobado' ORDER BY fecha DESC LIMIT 500`)
  ]);
  return json({ ok: true, generado: ahora(), reportes: rep.results, precios: pre.results, votos: votos.results, avisos: av.results, medicamentos: med.results }, 200);
}

async function seguimiento(db, url) {
  const c = txt(url.searchParams.get('codigo'), 20).toUpperCase();
  if (!/^NX-[A-Z0-9]{7}$/.test(c)) return err('Código no válido.');
  const r = await db.prepare(`SELECT id, cat, sector, estado, moderacion, creado, revisado FROM reportes WHERE id=?`).bind(c).first();
  if (!r) return err('No encontramos ese código.', 404);
  return json({ ok: true, reporte: r });
}

async function nuevoReporte(db, request) {
  const b = await leerCuerpo(request);
  if (antiSpam(b)) return json({ ok: true, id: codigo('NX') });
  if (!b.consentimiento) return err('Debes aceptar la política de privacidad.');
  const cat = de(b.cat, CATS), sector = de(b.sector, SECTORES), impacto = de(b.impacto, IMPACTOS) || 'Medio';
  const descripcion = txt(b.descripcion, 1000), referencia = txt(b.referencia, 160);
  if (!cat || !sector) return err('Revisa la temática y el sector.');
  if (descripcion.length < 10) return err('Describe la situación con un poco más de detalle.');
  const dp = datoPersonal(descripcion + ' ' + referencia);
  if (dp) return err('Tu texto parece incluir ' + dp + '. Por tu seguridad, quítalo y vuelve a enviar.');
  let lat = Number(b.lat), lng = Number(b.lng);
  if (!(Number.isFinite(lat) && Number.isFinite(lng) && lat >= -30.2 && lat <= -29.5 && lng >= -71.5 && lng <= -70.7)) { lat = null; lng = null; }
  else { lat = Math.round(lat * 1000) / 1000; lng = Math.round(lng * 1000) / 1000; }
  const { h, excedido } = await controlEnvio(db, request);
  if (excedido) return err('Recibimos muchos envíos desde tu conexión. Intenta en una hora.', 429);
  const id = codigo('NX');
  await db.prepare(`INSERT INTO reportes(id,cat,sector,descripcion,referencia,impacto,lat,lng,creado,ip_hash) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, cat, sector, descripcion, referencia || null, impacto, lat, lng, ahora(), h).run();
  return json({ ok: true, id });
}

async function nuevoPrecio(db, request) {
  const b = await leerCuerpo(request);
  if (antiSpam(b)) return json({ ok: true });
  if (!b.consentimiento) return err('Debes aceptar la política de privacidad.');
  const producto = de(b.producto, PRODUCTOS), sector = de(b.sector, SECTORES);
  const monto = Math.round(Number(b.monto)), comercio = txt(b.comercio, 100), fecha = txt(b.fecha, 10);
  if (!producto || !sector) return err('Revisa el producto y el sector.');
  if (!(monto > 0 && monto < 1000000)) return err('Revisa el precio.');
  if (comercio.length < 2) return err('Indica el comercio o feria.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > ahora().slice(0, 10)) return err('Revisa la fecha.');
  const { h, excedido } = await controlEnvio(db, request);
  if (excedido) return err('Recibimos muchos envíos desde tu conexión. Intenta en una hora.', 429);
  await db.prepare(`INSERT INTO precios(id,producto,monto,comercio,sector,fecha,creado,ip_hash) VALUES(?,?,?,?,?,?,?,?)`)
    .bind(codigo('PR'), producto, monto, comercio, sector, fecha, ahora(), h).run();
  return json({ ok: true });
}

async function nuevoMedicamento(db, request) {
  const b = await leerCuerpo(request);
  if (antiSpam(b)) return json({ ok: true });
  if (!b.consentimiento) return err('Debes aceptar la política de privacidad.');
  const producto = txt(b.producto, 100), farmacia = txt(b.farmacia, 100), sector = de(b.sector, SECTORES), fecha = txt(b.fecha, 10);
  const monto = Math.round(Number(b.monto)), oferta = b.oferta === '' || b.oferta == null ? null : Math.round(Number(b.oferta));
  if (producto.length < 3) return err('Indica el medicamento o producto (nombre, dosis y cantidad).');
  if (farmacia.length < 2) return err('Indica la farmacia.');
  const dp = datoPersonal(producto + ' ' + farmacia);
  if (dp) return err('Tu aporte parece incluir ' + dp + '. Quítalo y vuelve a enviar.');
  if (!sector) return err('Revisa el sector.');
  if (!(monto > 0 && monto < 2000000)) return err('Revisa el precio.');
  if (oferta !== null && !(oferta > 0 && oferta < monto)) return err('El precio con descuento debe ser menor que el precio normal.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > ahora().slice(0, 10)) return err('Revisa la fecha.');
  const { h, excedido } = await controlEnvio(db, request);
  if (excedido) return err('Recibimos muchos envíos desde tu conexión. Intenta en una hora.', 429);
  await db.prepare(`INSERT INTO medicamentos(id,producto,monto,oferta,farmacia,sector,fecha,creado,ip_hash) VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(codigo('MD'), producto, monto, oferta, farmacia, sector, fecha, ahora(), h).run();
  return json({ ok: true });
}

async function nuevaOpinion(db, request) {
  const b = await leerCuerpo(request);
  if (antiSpam(b)) return json({ ok: true });
  if (!b.consentimiento) return err('Debes aceptar la política de privacidad.');
  const cat = de(b.cat, CATS), comentario = txt(b.comentario, 500);
  if (!cat) return err('Elige una necesidad.');
  const dp = datoPersonal(comentario);
  if (dp) return err('Tu comentario parece incluir ' + dp + '. Quítalo y vuelve a enviar.');
  const { h, excedido } = await controlEnvio(db, request);
  if (excedido) return err('Recibimos muchos envíos desde tu conexión. Intenta en una hora.', 429);
  await db.prepare(`INSERT INTO opiniones(id,cat,comentario,moderacion,creado,ip_hash) VALUES(?,?,?,?,?,?)`)
    .bind(codigo('OP'), cat, comentario || null, comentario ? 'pendiente' : 'aprobado', ahora(), h).run();
  return json({ ok: true });
}

// ---------- moderación ----------
const TABLAS = { reportes: 'reportes', precios: 'precios', opiniones: 'opiniones', medicamentos: 'medicamentos' };

async function modListado(db) {
  const [rp, pp, op, ra, av, md] = await db.batch([
    db.prepare(`SELECT id,cat,sector,descripcion,referencia,impacto,lat,lng,estado,moderacion,creado FROM reportes WHERE moderacion='pendiente' ORDER BY creado`),
    db.prepare(`SELECT id,producto,monto,comercio,sector,fecha,creado FROM precios WHERE moderacion='pendiente' ORDER BY creado`),
    db.prepare(`SELECT id,cat,comentario,creado FROM opiniones WHERE moderacion='pendiente' ORDER BY creado`),
    db.prepare(`SELECT id,cat,sector,descripcion,referencia,impacto,estado,nota,creado,revisado FROM reportes WHERE moderacion='aprobado' ORDER BY creado DESC LIMIT 300`),
    db.prepare(`SELECT * FROM avisos ORDER BY cerrado, inicio DESC LIMIT 100`),
    db.prepare(`SELECT id,producto,monto,oferta,farmacia,sector,fecha,creado FROM medicamentos WHERE moderacion='pendiente' ORDER BY creado`)
  ]);
  return json({ ok: true, reportes: rp.results, precios: pp.results, opiniones: op.results, publicados: ra.results, avisos: av.results, medicamentos: md.results });
}

async function modAccion(db, request) {
  const b = await leerCuerpo(request);
  const tabla = TABLAS[b.tabla];
  const id = txt(b.id, 20);
  if (!tabla || !id) return err('Solicitud incompleta.');
  const t = ahora();
  switch (b.accion) {
    case 'aprobar':
    case 'rechazar': {
      const estado = b.accion === 'aprobar' ? 'aprobado' : 'rechazado';
      if (tabla === 'reportes' && b.accion === 'aprobar' && typeof b.descripcion === 'string') {
        const d = txt(b.descripcion, 1000);
        if (d.length < 5) return err('La descripción quedó vacía.');
        await db.prepare(`UPDATE reportes SET descripcion=?, referencia=?, moderacion='aprobado', estado=CASE WHEN estado='Recibido' THEN 'Clasificado' ELSE estado END, revisado=? WHERE id=?`)
          .bind(d, txt(b.referencia, 160) || null, t, id).run();
      } else if (tabla === 'opiniones' && b.accion === 'rechazar') {
        // El voto se mantiene; solo se descarta el comentario.
        await db.prepare(`UPDATE opiniones SET comentario=NULL, moderacion='aprobado', revisado=? WHERE id=?`).bind(t, id).run();
      } else {
        await db.prepare(`UPDATE ${tabla} SET moderacion=?, revisado=? WHERE id=?`).bind(estado, t, id).run();
      }
      return json({ ok: true });
    }
    case 'estado': {
      if (tabla !== 'reportes') return err('Solo los reportes tienen estado.');
      const e = de(b.estado, ESTADOS);
      if (!e) return err('Estado no válido.');
      await db.prepare(`UPDATE reportes SET estado=?, nota=?, revisado=? WHERE id=?`).bind(e, txt(b.nota, 300) || null, t, id).run();
      return json({ ok: true });
    }
    case 'despublicar':
      await db.prepare(`UPDATE ${tabla} SET moderacion='rechazado', revisado=? WHERE id=?`).bind(t, id).run();
      return json({ ok: true });
    case 'borrar':
      await db.prepare(`DELETE FROM ${tabla} WHERE id=?`).bind(id).run();
      return json({ ok: true });
    default:
      return err('Acción no válida.');
  }
}

async function modAviso(db, request) {
  const b = await leerCuerpo(request);
  if (b.cerrar) {
    await db.prepare(`UPDATE avisos SET cerrado=1 WHERE id=?`).bind(txt(b.cerrar, 20)).run();
    return json({ ok: true });
  }
  const tipo = de(b.tipo, AV_TIPOS), sector = de(b.sector, SECTORES), clase = de(b.clase, AV_CLASES), canal = de(b.canal, AV_CANALES);
  const detalle = txt(b.detalle, 300), emisor = txt(b.emisor, 100), inicio = txt(b.inicio, 16), fin = txt(b.fin, 16);
  let fuente;
  try { const u = new URL(txt(b.fuente, 500)); if (u.protocol !== 'https:') throw 0; fuente = u.href; } catch { return err('La fuente debe ser un enlace https.'); }
  if (!tipo || !sector || !clase || !detalle || !emisor || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(inicio)) return err('Completa todos los campos obligatorios.');
  if (fin && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(fin) || fin < inicio)) return err('Revisa la hora de reposición.');
  await db.prepare(`INSERT INTO avisos(id,tipo,sector,clase,detalle,inicio,fin,emisor,canal,fuente,creado) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(codigo('AV'), tipo, sector, clase, detalle, inicio, fin || null, emisor, canal, fuente, ahora()).run();
  return json({ ok: true });
}

async function modExportar(db) {
  const [r, p, o, m] = await db.batch([
    db.prepare(`SELECT id,cat,sector,descripcion,referencia,impacto,lat,lng,estado,moderacion,nota,creado,revisado FROM reportes ORDER BY creado`),
    db.prepare(`SELECT id,producto,monto,comercio,sector,fecha,moderacion,creado FROM precios ORDER BY creado`),
    db.prepare(`SELECT id,cat,comentario,moderacion,creado FROM opiniones ORDER BY creado`),
    db.prepare(`SELECT id,producto,monto,oferta,farmacia,sector,fecha,moderacion,creado FROM medicamentos ORDER BY creado`)
  ]);
  return json({ ok: true, exportado: ahora(), reportes: r.results, precios: p.results, opiniones: o.results, medicamentos: m.results });
}


// ---------- datos automáticos (sin base de datos, con caché) ----------
async function conCache(ctx, clave, segundos, generar) {
  const cache = caches.default;
  const key = new Request('https://cache.nexos.cedr.cl/' + clave);
  const hit = await cache.match(key);
  if (hit) return hit;
  const data = await generar();
  const res = new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=' + segundos } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

const RUMBOS = { N: 'N', NNE: 'NNE', NE: 'NE', ENE: 'ENE', E: 'E', ESE: 'ESE', SE: 'SE', SSE: 'SSE', S: 'S', SSW: 'SSO', SW: 'SO', WSW: 'OSO', W: 'O', WNW: 'ONO', NW: 'NO', NNW: 'NNO' };
function lugarES(t) {
  return String(t || '').replace(/^(\d+) km ([NSEW]{1,3}) of (.+?)(, Chile)?$/, (m, km, r, l) => `${km} km al ${RUMBOS[r] || r} de ${l}`).replace(/, Chile$/, '');
}

async function sismos() {
  const desde = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  const u = 'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&orderby=time&minmagnitude=2.5&minlatitude=-32.4&maxlatitude=-28.9&minlongitude=-72.6&maxlongitude=-69.7&starttime=' + desde;
  const r = await fetch(u, { cf: { cacheTtl: 300 } });
  if (!r.ok) throw new Error('USGS ' + r.status);
  const d = await r.json();
  return {
    ok: true, fuente: 'Servicio Geológico de EE.UU. (USGS)', actualizado: ahora(),
    sismos: d.features.slice(0, 50).map(f => ({ mag: f.properties.mag, lugar: lugarES(f.properties.place), hora: new Date(f.properties.time).toISOString(), lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], prof: Math.round(f.geometry.coordinates[2]), url: f.properties.url }))
  };
}


// Focos de calor por satélite (NASA FIRMS, archivos abiertos sin clave). Se filtran a la Región de Coquimbo.
const FIRMS = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/';
const FIRMS_ARCH = [['NOAA-20', 'noaa-20-viirs-c2/csv/J1_VIIRS_C2_South_America_7d.csv'], ['NOAA-21', 'noaa-21-viirs-c2/csv/J2_VIIRS_C2_South_America_7d.csv'], ['Suomi NPP', 'suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_South_America_7d.csv']];
function filtrarFIRMS(txt, sat, out) {
  let i = txt.indexOf('\n') + 1;
  while (i > 0 && i < txt.length) {
    const j = txt.indexOf('\n', i); const fin = j < 0 ? txt.length : j;
    // filtro rápido por latitud: solo líneas que empiezan con -28.9 a -32.4
    if (txt.charCodeAt(i) === 45 && (txt.charCodeAt(i + 1) === 50 || txt.charCodeAt(i + 1) === 51) && txt.charCodeAt(i + 3) === 46) {
      const c = txt.slice(i, fin).split(',');
      const lat = +c[0], lng = +c[1];
      if (lat > -32.4 && lat < -28.9 && lng > -72.6 && lng < -69.7) {
        const h = c[6].padStart(4, '0');
        out.push({ lat, lng, hora: `${c[5]}T${h.slice(0, 2)}:${h.slice(2)}:00Z`, sat, conf: c[8], frp: +c[11], dia: c[12] === 'D' });
      }
    }
    i = j < 0 ? -1 : j + 1;
  }
}
async function focos() {
  const out = []; let ok = 0;
  for (const [sat, ruta] of FIRMS_ARCH) {
    try { const r = await fetch(FIRMS + ruta, { cf: { cacheTtl: 1800 } }); if (!r.ok) continue; filtrarFIRMS(await r.text(), sat, out); ok++; } catch (e) { console.log('firms', sat, e && e.message); }
  }
  if (!ok) throw new Error('FIRMS sin respuesta');
  out.sort((a, b) => b.hora.localeCompare(a.hora));
  return { ok: true, fuente: 'NASA FIRMS (VIIRS 375 m)', actualizado: ahora(), focos: out.slice(0, 300) };
}


const ODEPA = 'https://datos.odepa.gob.cl/api/3/action/';
async function odepaJSON(accion, params) {
  const u = new URL(ODEPA + accion);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  const r = await fetch(u, { cf: { cacheTtl: 3600 } });
  if (!r.ok) throw new Error('ODEPA ' + r.status);
  const d = await r.json();
  if (!d.success) throw new Error('ODEPA sin éxito');
  return d.result;
}
const num = v => Number(String(v ?? '').replace(',', '.'));
async function odepa() {
  const pkg = await odepaJSON('package_show', { id: 'precios-consumidor' });
  const recursos = pkg.resources.filter(r => r.datastore_active && /(\d{4})/.test(r.name)).map(r => ({ id: r.id, anio: +r.name.match(/(\d{4})/)[1] })).sort((a, b) => b.anio - a.anio);
  if (!recursos.length) throw new Error('ODEPA sin recursos');
  let rec = recursos[0];
  let ult = await odepaJSON('datastore_search', { resource_id: rec.id, filters: { 'ID region': '4' }, sort: '_id desc', limit: '1' });
  if (!ult.records.length && recursos[1]) { rec = recursos[1]; ult = await odepaJSON('datastore_search', { resource_id: rec.id, filters: { 'ID region': '4' }, sort: '_id desc', limit: '1' }); }
  const u0 = ult.records[0];
  if (!u0) throw new Error('ODEPA sin datos de la región');
  const semana = u0.Semana, anio = u0.Anio;
  const [act, prev] = await Promise.all([
    odepaJSON('datastore_search', { resource_id: rec.id, filters: { 'ID region': '4', Anio: anio, Semana: semana }, limit: '3000' }),
    +semana > 1 ? odepaJSON('datastore_search', { resource_id: rec.id, filters: { 'ID region': '4', Anio: anio, Semana: String(+semana - 1) }, limit: '3000' }) : Promise.resolve({ records: [] })
  ]);
  const k = r => r.Sector + '|' + r['Tipo de punto monitoreo'] + '|' + r.Producto;
  const antes = new Map(prev.records.map(r => [k(r), num(r['Precio promedio'])]));
  return {
    ok: true, fuente: 'ODEPA, Ministerio de Agricultura · Precios al consumidor · licencia CC BY',
    enlace: 'https://datos.odepa.gob.cl/dataset/precios-consumidor', actualizado: ahora(),
    anio, semana, inicio: u0['Fecha inicio'], termino: u0['Fecha termino'],
    filas: act.records.map(r => ({ s: r.Sector, t: r['Tipo de punto monitoreo'], g: r.Grupo, p: r.Producto, u: r.Unidad, min: num(r['Precio minimo']), max: num(r['Precio maximo']), prom: Math.round(num(r['Precio promedio'])), antes: antes.has(k(r)) ? Math.round(antes.get(k(r))) : null }))
  };
}


// ---- Empleo: Encuesta Nacional de Empleo y ESI del INE, vía su API SDMX abierta ----
async function empleo() {
  const B = 'https://sdmx.ine.gob.cl/rest/data/CL01,';
  const Q = {
    tdes: 'DF_TDES_SEXO,1.0/M.TDES.04+_T.AS+F+M?lastNObservations=13',
    conur: 'DF_TDES_CONUR,1.0/_T.M.TDES.SC?lastNObservations=13',
    tocu: 'DF_TOCU_SEXO,1.0/M.TOCU.04+_T.AS+F+M?lastNObservations=13',
    toi: 'DF_TOI_SEXO,1.0/M.TOI.04+_T.AS+F+M?lastNObservations=13',
    ocu: 'DF_OCU_SEXO,1.0/M.OCU.04.AS+F+M?lastNObservations=13',
    prov: 'DF_TDES_PROVINCIAS,1.0/M.TDES.041+042+043?lastNObservations=13',
    ingreso: 'DF_YMEDIANOOCU_SEXO,1.0/A.YMEDIANOOCU.04+_T.AS+F+M?lastNObservations=2'
  };
  const out = { fuente: 'Instituto Nacional de Estadísticas (INE), Encuesta Nacional de Empleo y Encuesta Suplementaria de Ingresos', actualizado: new Date().toISOString() };
  await Promise.all(Object.entries(Q).map(async ([k, q]) => {
    const r = await fetch(B + q + '&detail=dataonly', { headers: { accept: 'application/vnd.sdmx.data+csv;version=1.0.0', 'user-agent': 'NEXOS-CEDR/1.0 (+https://cedr.cl/nexos/)' }, cf: { cacheTtl: 3600 } });
    if (!r.ok) throw new Error('INE ' + k + ' ' + r.status);
    const filas = (await r.text()).trim().split(/\r?\n/).map(l => l.split(','));
    const h = filas.shift(), iT = h.indexOf('TIME_PERIOD'), iV = h.indexOf('OBS_VALUE');
    const dims = h.slice(1, iT).map((d, i) => [d, i + 1]).filter(([d]) => d !== 'FREQ' && d !== 'INDICADOR');
    const series = {};
    for (const f of filas) {
      const v = parseFloat(f[iV]); if (!isFinite(v)) continue;
      const key = dims.map(([, i]) => f[i]).join('.');
      (series[key] = series[key] || []).push([f[iT].slice(0, 7), Math.round(v * 100) / 100]);
    }
    for (const s of Object.values(series)) s.sort((a, b) => a[0] < b[0] ? -1 : 1);
    out[k] = series;
  }));
  return out;
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const ruta = (params.path || []).join('/');
  const url = new URL(request.url);
  if (request.method === 'GET' && (ruta === 'sismos' || ruta === 'odepa' || ruta === 'focos' || ruta === 'empleo')) {
    try {
      if (ruta === 'focos') return await conCache(context, 'focos-v1', 3600, focos);
      if (ruta === 'empleo') return await conCache(context, 'empleo-v1', 21600, empleo);
      return ruta === 'sismos' ? await conCache(context, 'sismos-v1', 600, sismos) : await conCache(context, 'odepa-v1', 21600, odepa);
    } catch (e) {
      console.log('nexos-api datos', e && e.message);
      return json({ ok: false, error: 'La fuente no respondió. Intenta más tarde.', detalle: String(e && e.message || e).slice(0, 200) }, 503);
    }
  }
  if (!env.DB) return err('La base de datos aún no está conectada.', 503);
  if (request.method === 'POST') {
    const origen = request.headers.get('origin');
    if (origen && origen !== url.origin) return err('Origen no permitido.', 403);
  }
  try {
    await esquema(env.DB);
    if (ruta.startsWith('mod/')) {
      const a = await autorizado(request, env);
      if (!a.ok) return a.res;
      if (ruta === 'mod/listado' && request.method === 'GET') return modListado(env.DB);
      if (ruta === 'mod/accion' && request.method === 'POST') return modAccion(env.DB, request);
      if (ruta === 'mod/aviso' && request.method === 'POST') return modAviso(env.DB, request);
      if (ruta === 'mod/exportar' && request.method === 'GET') return modExportar(env.DB);
      return err('Ruta no encontrada.', 404);
    }
    if (ruta === 'publico' && request.method === 'GET') return publico(env.DB);
    if (ruta === 'seguimiento' && request.method === 'GET') return seguimiento(env.DB, url);
    if (ruta === 'reporte' && request.method === 'POST') return nuevoReporte(env.DB, request);
    if (ruta === 'precio' && request.method === 'POST') return nuevoPrecio(env.DB, request);
    if (ruta === 'medicamento' && request.method === 'POST') return nuevoMedicamento(env.DB, request);
    if (ruta === 'opinion' && request.method === 'POST') return nuevaOpinion(env.DB, request);
    return err('Ruta no encontrada.', 404);
  } catch (e) {
    if (e instanceof SyntaxError || /Formato|largo/.test(e.message)) return err(e.message === 'Mensaje demasiado largo' ? e.message : 'Formato no válido.');
    console.log('nexos-api', e && e.stack || e);
    return err('Error interno. Intenta de nuevo en unos minutos.', 500);
  }
}

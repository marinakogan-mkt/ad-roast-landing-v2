// Primer origen de cada lead (Marina, 4 dic 2026, adroast-1204-medir-visitas, punto 2 de
// reports/2026-12-04-origen-de-leads.md en gtm-flywheel).
//
// El beacon de visitas (index.html) guarda, la PRIMERA vez que ve a un navegador, una cookie `ar_ft`
// con el primer utm_source, utm_campaign, referrer, pagina de entrada y el id de visitante (ar_vid).
// La cookie viaja sola con cada pedido al sitio, asi que cualquier endpoint que conoce el mail de la
// persona (deja el mail, crea la cuenta, roastea, abre el checkout) la lee aca y la pega al lead.
//
// Se guarda en UN hash de Redis, `ft:leads`, un campo por mail:
//   { first_touch: {src, camp, med, ref, host, path, vid, ts, previo}, etapas: {mail, cuenta, roast, checkout, pago}, ts }
// El primer origen no se pisa nunca: si ya hay uno, se queda. Las etapas guardan solo la primera vez.
// El pago llega muchas veces por webhook de Stripe, sin cookie: marca la etapa y no toca el origen.
// Underscore => no es su propia funcion de Vercel (tope de 12 en Hobby). Nunca tira error.
import { PORTAL_ROLES } from './auth/_allowlist.js';

export const FT_KEY = 'ft:leads';
export const FT_COOKIE = 'ar_ft';
export const FT_ETAPAS = ['mail', 'cuenta', 'roast', 'checkout', 'pago'];

const ADMIN = new Set(((PORTAL_ROLES.find(r => r.mode === 'master') || {}).emails || []).map(e => String(e).toLowerCase()));
const cut = (v, n) => (typeof v === 'string' ? v.slice(0, n) : (typeof v === 'number' ? v : ''));

/* Lee la cookie ar_ft del pedido. Devuelve el objeto limpio o null. */
export function leerFirstTouch(req) {
  try {
    const c = String((req && req.headers && req.headers.cookie) || '');
    const m = c.match(/(?:^|;\s*)ar_ft=([^;]+)/);
    if (!m) return null;
    const o = JSON.parse(decodeURIComponent(m[1]));
    if (!o || typeof o !== 'object') return null;
    const ft = {
      src: cut(o.src, 80), camp: cut(o.camp, 120), med: cut(o.med, 80),
      ref: cut(o.ref, 300), host: cut(o.host, 120), path: cut(o.path, 300),
      vid: cut(o.vid, 40), ts: (typeof o.ts === 'number' && o.ts > 0) ? o.ts : 0,
      previo: !!o.previo,   // el navegador ya habia visitado antes de que existiera la cookie
    };
    if (!ft.path && !ft.src && !ft.host) return null;
    return ft;
  } catch (e) { return null; }
}

/* Marca que este mail llego a una etapa y, si todavia no tiene, le pega el primer origen. */
export async function marcarLead(redis, email, etapa, req) {
  try {
    if (!redis) return;
    const em = String(email || '').trim().toLowerCase().slice(0, 160);
    if (!em || em.indexOf('@') < 1 || ADMIN.has(em)) return;
    if (FT_ETAPAS.indexOf(etapa) === -1) return;
    const raw = await redis.hget(FT_KEY, em);
    const rec = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : { etapas: {}, ts: Date.now() };
    if (!rec.etapas || typeof rec.etapas !== 'object') rec.etapas = {};
    let cambio = !raw;
    if (!rec.first_touch && req) {
      const ft = leerFirstTouch(req);
      if (ft) { rec.first_touch = ft; cambio = true; }
    }
    if (!rec.etapas[etapa]) { rec.etapas[etapa] = Date.now(); cambio = true; }
    if (cambio) await redis.hset(FT_KEY, { [em]: JSON.stringify(rec) });
  } catch (e) {}
}

/* Todos los leads con su primer origen, para el reporte de visitas (solo admin, lo llama roast-view). */
export async function leerLeads(redis) {
  try {
    const all = (await redis.hgetall(FT_KEY)) || {};
    return Object.keys(all).map(email => {
      const v = all[email];
      let r = null; try { r = typeof v === 'string' ? JSON.parse(v) : v; } catch (e) {}
      return r ? { email, first_touch: r.first_touch || null, etapas: r.etapas || {}, ts: r.ts || 0 } : null;
    }).filter(Boolean).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  } catch (e) { return []; }
}

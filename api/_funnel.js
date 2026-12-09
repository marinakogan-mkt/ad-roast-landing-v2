// Embudo propio de AdRoast (auditoria del 30 nov 2026, punto 39c): donde se corta el camino de un
// board al dinero. Siete eventos, contados por dia en `funnel:day:YYYY-MM-DD` (hash, 400 dias) y los
// ultimos 5000 en `funnel:log`. Se leen en /visits (seccion Funnel), solo admin.
//   board_open       una persona abrio un link /b/ (lo cuenta el beacon de visitas, ya sin bots)
//   cta_click        toco "15 min: I'll show you the 2 ads I'd fix" en el board
//   calendly_open    dejo su mail y le aparecio el Calendly (board o home)
//   calendly_booked  agendo la llamada
//   signup           cuenta nueva (magic link o Google), solo la primera vez
//   checkout_start   abrio el checkout de Stripe
//   checkout_paid    pago (una vez por sesion de Stripe)
// Underscore => no es su propia funcion de Vercel (el tope de 12 de Hobby esta lleno).
// Nunca tira error ni demora la respuesta de quien la llama.
import { PORTAL_ROLES } from './auth/_allowlist.js';

export const FUNNEL_EVENTS = ['board_open', 'cta_click', 'calendly_open', 'calendly_booked', 'signup', 'checkout_start', 'checkout_paid', 'budget_lt5k', 'budget_5k20k', 'budget_20k', 'fix_book'];
// budget_* y fix_book: bloque "Want these fixed?" al final del board (9 dic 2026), con el slug en funnel:log.
// Los que puede mandar el navegador. Los demas los cuenta solo el servidor, donde no se pueden inventar.
export const FUNNEL_CLIENT_EVENTS = ['cta_click', 'calendly_open', 'calendly_booked', 'budget_lt5k', 'budget_5k20k', 'budget_20k', 'fix_book'];

const ADMIN = new Set(((PORTAL_ROLES.find(r => r.mode === 'master') || {}).emails || []).map(e => String(e).toLowerCase()));
const cut = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

export async function funnelEv(redis, ev, info = {}) {
  try {
    if (!redis || FUNNEL_EVENTS.indexOf(ev) === -1) return;
    const email = cut(info.email, 160).toLowerCase();
    if (email && ADMIN.has(email)) return; // lo de Marina no cuenta
    const day = new Date().toISOString().slice(0, 10);
    const k = 'funnel:day:' + day;
    const p = redis.pipeline();
    p.hincrby(k, ev, 1);
    p.expire(k, 60 * 60 * 24 * 400);
    p.lpush('funnel:log', JSON.stringify({ ts: Date.now(), ev, slug: cut(info.slug, 160), vid: cut(info.vid, 40), email }));
    p.ltrim('funnel:log', 0, 4999);
    await p.exec();
  } catch (e) {}
}

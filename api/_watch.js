// Avisos del board (Marina, 9 dic 2026): la franja "Catch {company}'s new ads while they're fresh"
// debajo de los tres numeros de /b/<slug>. Quien deja el mail queda anotado para ESE board, con la
// frase exacta que acepto (prueba del consentimiento, sin TTL), y el mail semanal le avisa solo si
// la empresa cambio sus ads. Las altas, la baja y la lectura admin son actions de api/lead.js.
// Underscore => no es su propia funcion de Vercel (el tope de 12 de Hobby esta lleno).
//
// Claves en Upstash:
//   watch:optin:<mail>|<slug>  registro { email, slug, company, ts, frase, source }
//   watch:optins               set con todos los "<mail>|<slug>" (el indice para leer todo)
// El respaldo nocturno (_r2.js RESPALDO_PREFIJOS) cubre las dos con el prefijo 'watch:optin'.
import crypto from 'node:crypto';
import { link } from './_mail.js';

export const WATCH_KEY = 'watch:optin:';
export const WATCH_INDEX = 'watch:optins';

// El copy de la franja, igual que en index.html (WatchStrip). Si cambia alla, cambia aca.
export const WATCH_COPY = {
  title: (co) => co + "'s next ad, roasted",
  sub: 'When they launch one, you get the roast. Free.',
  check: (co) => 'Email me when ' + co + ' launches a new ad', // la casilla: lo que acepta quien la marca
  button: 'Email me their next roast',
  fine: "We'll email you when they launch a new ad."
};
// La frase guardada es lo que la persona acepto: la casilla, mas el boton y la letra chica que vio.
export const watchFrase = (co) => WATCH_COPY.check(co) + ' | ' + WATCH_COPY.button + ' | ' + WATCH_COPY.fine;

// Slug del board = dominio normalizado (avoma.com), el mismo que usa el board para su URL canonica.
export function watchSlug(raw) {
  let s = String(raw || '').trim().toLowerCase();
  try { s = decodeURIComponent(s); } catch (e) {}
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[\/?#].*$/, '');
  if (s && s.indexOf('.') === -1) s += '.com'; // /b/avoma -> avoma.com, como expandDom del cliente
  return /^[a-z0-9][a-z0-9.-]{0,99}\.[a-z]{2,}$/.test(s) ? s : '';
}

// Nombre visible de la empresa: texto plano, corto.
export function watchCompany(raw, slug) {
  const c = String(raw || '').replace(/[<>"\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return c || String(slug || '').split('.')[0];
}

export const watchMember = (email, slug) => email + '|' + slug;

/* Link de baja firmado. HMAC-SHA256 con una clave derivada del token de Upstash (ya existe en Vercel y
   sin el no hay altas que borrar), asi que no hace falta un env var nuevo. Si algun dia se rota ese
   token, los links viejos dejan de validar: la persona igual puede contestar el mail. */
function unsubKey() {
  const base = process.env.UPSTASH_REDIS_REST_TOKEN || '';
  return base ? crypto.createHash('sha256').update('adroast-watch-unsub|' + base).digest() : null;
}
const b64u = (s) => Buffer.from(s, 'utf8').toString('base64url');

export function watchUnsubToken(email, slug) {
  const k = unsubKey();
  if (!k) return '';
  const payload = b64u(watchMember(email, slug));
  const sig = crypto.createHmac('sha256', k).update(payload).digest('base64url').slice(0, 32);
  return payload + '.' + sig;
}
export const watchUnsubUrl = (email, slug) =>
  'https://www.adroast.in/api/lead?action=watch-unsub&u=' + encodeURIComponent(watchUnsubToken(email, slug));

// Devuelve { email, slug } si el token es valido, si no null.
export function watchUnsubVerify(token) {
  const k = unsubKey();
  const t = String(token || '');
  const dot = t.lastIndexOf('.');
  if (!k || dot < 1) return null;
  const payload = t.slice(0, dot), sig = t.slice(dot + 1);
  const want = crypto.createHmac('sha256', k).update(payload).digest('base64url').slice(0, 32);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  let m = '';
  try { m = Buffer.from(payload, 'base64url').toString('utf8'); } catch (e) { return null; }
  const bar = m.lastIndexOf('|');
  if (bar < 1) return null;
  return { email: m.slice(0, bar), slug: m.slice(bar + 1) };
}

/* Confirmacion del mail (doble opt-in, Marina 9 dic 2026: "chequear que el mail sea veridico enviandoles
   verificacion"). Al apretar el boton se guarda el alta SIN confirmar y se manda un mail con este link; el
   aviso solo queda activo cuando se abre. Mismo esquema firmado que la baja, con otra sal, asi un link de
   baja no sirve para confirmar ni al reves. */
function confirmKey() {
  const base = process.env.UPSTASH_REDIS_REST_TOKEN || '';
  return base ? crypto.createHash('sha256').update('adroast-watch-confirm|' + base).digest() : null;
}
export function watchConfirmToken(email, slug) {
  const k = confirmKey();
  if (!k) return '';
  const payload = b64u(watchMember(email, slug));
  const sig = crypto.createHmac('sha256', k).update(payload).digest('base64url').slice(0, 32);
  return payload + '.' + sig;
}
export const watchConfirmUrl = (email, slug) =>
  'https://www.adroast.in/api/lead?action=watch-confirm&c=' + encodeURIComponent(watchConfirmToken(email, slug));
export function watchConfirmVerify(token) {
  const k = confirmKey();
  const t = String(token || '');
  const dot = t.lastIndexOf('.');
  if (!k || dot < 1) return null;
  const payload = t.slice(0, dot), sig = t.slice(dot + 1);
  const want = crypto.createHmac('sha256', k).update(payload).digest('base64url').slice(0, 32);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  let m = '';
  try { m = Buffer.from(payload, 'base64url').toString('utf8'); } catch (e) { return null; }
  const bar = m.lastIndexOf('|');
  if (bar < 1) return null;
  return { email: m.slice(0, bar), slug: m.slice(bar + 1) };
}
// El unico mail que sale solo: pedir que confirme. No promete frecuencia.
// link() keeps the address behind a phrase (api/_mail.js).
export function watchConfirmMail(company, url, unsubUrl) {
  return {
    subject: 'Confirm your email for ' + company + ' ad alerts',
    message:
`You asked to hear from AdRoast when ${company} launches a new ad.

Confirm your email to turn it on:

${link('Confirm my email', url)}

Until you confirm, we won't send you anything. If it wasn't you, ignore this email and nothing happens.
${unsubUrl ? '\nChanged your mind later? ' + link('Unsubscribe', unsubUrl) + '\n' : ''}
AdRoast`
  };
}

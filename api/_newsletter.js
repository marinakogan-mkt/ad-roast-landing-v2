// Opt-in a Message Drift (Substack). Auditoria del 30 nov 2026, punto 34; Marina eligio el 2 dic
// "A: las dos cosas": la casilla, siempre sin marcar, en el reporte, el registro con mail y la
// reserva de llamada, mas una tarjeta unica para quien se registra con Google.
// Cada si se guarda con la frase exacta que la persona acepto (prueba del consentimiento, sin TTL)
// y entra a una cola. Substack no deja suscribir a terceros desde un servidor (POST /api/v1/free da
// 403 desde un datacenter), asi que la cola la vacia una tarea nocturna en la Mac de Marina
// (gtm-flywheel-main/campaigns/substack/bin/optin_substack.py) con su propia sesion.
// Underscore => no es su propia funcion de Vercel (el tope de 12 de Hobby esta lleno).
export const NEWS_OPTIN_KEY = 'news:optin:';            // registro por mail
export const NEWS_OPTIN_PENDING = 'news:optin:pending'; // cola para Substack
export const NEWS_ASK_KEY = 'news:ask:';                // tarjeta pendiente para cuenta nueva de Google
export const NEWS_CONSENT_REPORT = 'Also send me the weekly teardown: one real B2B ad and the landing page it sends to.';
export const NEWS_CONSENT = "Send me Message Drift, Marina's weekly newsletter on B2B ads.";
export const NEWS_CONSENT_CARD = "Want Message Drift, Marina's weekly newsletter on B2B ads? (answered Yes, send it)";

export async function storeNewsletterOptIn(redis, email, source, consent) {
  const em = String(email || '').trim().toLowerCase();
  if (!redis || !em || em.indexOf('@') === -1) return false;
  try {
    const rec = { email: em, ts: Date.now(), source: source || 'unknown', consent: consent || NEWS_CONSENT };
    await redis.set(NEWS_OPTIN_KEY + em, rec);
    await redis.sadd(NEWS_OPTIN_PENDING, em);
    return true;
  } catch (e) { console.error('[newsletter] opt-in store error:', e.message); return false; }
}

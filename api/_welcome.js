import { funnelEv } from './_funnel.js';
import { link, SIGNATURE, sendMail } from './_mail.js';
/**
 * Onboarding + lifecycle emails for roast accounts. Underscore-prefixed so
 * Vercel treats it as a shared module, not a serverless function (12-function
 * Hobby cap).
 *
 * Channels:
 *   - New-signup welcome: only for people who have NOT roasted (Marina, 29 Dec 2026).
 *     Sign-up puts the address in a queue; the daily sweep (api/lead.js followup-sweep,
 *     15:00 UTC) sends it, or drops it when that person already ran a roast. Loops when
 *     LOOPS_API_KEY is set, else a single EmailJS email.
 *   - Roast result: right after a fresh roast, the scores, top fixes and report link
 *     to the signed-in person who ran it. Once per report. OFF unless ROAST_RESULT_EMAIL=on.
 *   - Credits-renewed email: transactional, always via EmailJS.
 *
 * Every function is fail-open: an email/Loops failure must never block or slow
 * a sign-in, a roast, or a webhook.
 */
function normEmail(e) { return String(e || '').trim().toLowerCase(); }

// Previews and tests share production's Redis and keys: only production writes to a customer.
const canSend = () => process.env.VERCEL_ENV === 'production';

/* ---- Welcome + drip ------------------------------------------------------- */

const WELCOME_SUBJECT = 'Your AdRoast account is live';
export const WELCOME_MESSAGE = `You are in.

AdRoast does one thing: it tells you, honestly, whether your ad and landing page convert the right buyer, and it hands you the exact fixes.

Paste an ad and its landing page. In about two minutes you get:

- An ad score, a landing-page score, and an ad-to-page match score
- The specific issues holding each one back, ranked by severity
- A Fix Kit: rewritten ad and landing-page messaging, ready to ship

Your first roast is free. No call, no card.

${link('Run your first roast', 'https://www.adroast.in/?utm_source=mail&utm_campaign=bienvenida')}

Talk soon,
${SIGNATURE}`;

/* Add the contact to Loops and fire the "signed_up" event so the Loops loop
   sends the full welcome + drip sequence. No-op (returns false) if Loops is not
   configured, so the caller can fall back to the EmailJS welcome. */
async function loopsSignup(email) {
  const key = process.env.LOOPS_API_KEY;
  if (!key) return false;
  const headers = { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' };
  try {
    await fetch('https://app.loops.so/api/v1/contacts/update', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ email, source: 'adroast', userGroup: 'roast-users', subscribed: true })
    });
    await fetch('https://app.loops.so/api/v1/events/send', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, eventName: 'signed_up' })
    });
    return true;
  } catch (e) { return false; }
}

/* Register a brand-new roast account, once ever (NX flag, so an email prefetch + the real click can't
   double-fire); existing accounts are skipped. Nothing is sent here: most people sign in because they are
   about to roast, so the welcome waits in the queue and sweepWelcomes decides. */
const WELCOME_QUEUE = 'roast:welcome_pending'; // hash: email -> sign-up time (ms)
const WELCOME_WAIT_MS = 60 * 60 * 1000;
const WELCOME_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export async function onNewSignup(redis, rawEmail) {
  const email = normEmail(rawEmail);
  if (!email) return;
  try {
    const claimed = await redis.set(`roast:welcomed:${email}`, '1', { nx: true, ex: 60 * 60 * 24 * 365 });
    if (!claimed) return;               // already onboarded (or claim in flight)
    const acct = await redis.get(`roast:acct:${email}`);
    if (acct) return;                   // returning customer: never welcome
  } catch (e) {
    return;                             // Redis down: skip rather than risk a dupe
  }
  await funnelEv(redis, 'signup', { email });
  try { await redis.hset(WELCOME_QUEUE, { [email]: Date.now() }); } catch (e) { /* no welcome, never a broken sign-in */ }
  return true; // cuenta nueva de verdad (lo usa Google para la tarjeta del newsletter)
}

/* Daily: welcome whoever signed up over an hour ago and still has no roast. roast:last:<email> is written by
   every completed roast and lives 30 days, longer than anything stays in this queue. */
export async function sweepWelcomes(redis) {
  const out = { sent: 0, roasted: 0, failed: 0 };
  if (!canSend()) return out;
  const queue = (await redis.hgetall(WELCOME_QUEUE)) || {};
  for (const [email, ts] of Object.entries(queue)) {
    const age = Date.now() - Number(ts || 0);
    if (age < WELCOME_WAIT_MS) continue;
    try {
      const roasted = await redis.get(`roast:last:${email}`);
      if (!(await redis.hdel(WELCOME_QUEUE, email))) continue; // another run took it
      if (roasted) { out.roasted++; continue; }
      if (age > WELCOME_MAX_AGE_MS) continue;
      if ((await loopsSignup(email)) || (await sendMail(email, WELCOME_SUBJECT, WELCOME_MESSAGE))) { out.sent++; continue; }
      out.failed++;
      await redis.hset(WELCOME_QUEUE, { [email]: ts }); // try again tomorrow
    } catch (e) { out.failed++; }
  }
  return out;
}

/* ---- Roast result --------------------------------------------------------- */

const line = (v, n) => {
  const t = String(v == null ? '' : v).replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '...' : t;
};
const score = (v) => { const n = Number(v); return n > 0 ? n : null; }; // 0 = not scored (no landing page read)

export function roastResultEmail(result, { reportId, company }) {
  const r = result || {}, lp = r.landing_page_roast || {};
  const ad = score(r.overall_score), page = score(lp.overall_score), match = score((r.ad_landing_mismatch || {}).alignment_score);
  const name = line(company, 60);
  // The template HTML-escapes the subject too, so no characters that would arrive as "&#x2F;".
  const subjName = name.replace(/[&<>"'`=/]/g, ' ').replace(/\s+/g, ' ').trim();
  const steps = (Array.isArray(r.next_steps) ? r.next_steps : []).filter((x) => x && x.step)
    .map((x) => { const step = line(x.step, 120).replace(/[.:]$/, ''), d = line(x.detail, 320); return d ? `${step}. ${d}` : step; });
  const fixes = (steps.length ? steps : (Array.isArray(lp.quick_wins) ? lp.quick_wins : []).map((x) => line(x, 200)).filter(Boolean)).slice(0, 3);
  const scores = [ad && `Ad: ${ad} out of 10`, page && `Landing page: ${page} out of 10`, match && `Ad-to-page match: ${match} out of 10`].filter(Boolean);
  const subject = `Your ${subjName ? subjName + ' ' : ''}roast is ready${ad ? `: ad ${ad} of 10` : ''}${ad && page ? `, landing page ${page} of 10` : ''}`;
  const text = [
    `Here is your roast${name ? ` of ${name}` : ''}.`,
    scores.join('\n'),
    fixes.length ? `What to fix first:\n\n${fixes.map((f, i) => `${i + 1}. ${f}`).join('\n\n')}` : '',
    link('See the full roast and the rewrites', `https://www.adroast.in/report/${encodeURIComponent(reportId)}?utm_source=mail&utm_campaign=roast`),
    `Talk soon,\n${SIGNATURE}`
  ].filter(Boolean).join('\n\n');
  return { subject, text };
}

/* Email a fresh roast to the signed-in person who ran it. Once per report; a failed send frees the claim.
   OFF until Marina oks the text (set ROAST_RESULT_EMAIL=on in Vercel). Never throws, and runs after the response where Vercel allows it. */
export async function sendRoastResultEmail(redis, rawEmail, result, { reportId, company } = {}) {
  const email = normEmail(rawEmail);
  if (!email || !reportId || !canSend() || process.env.ROAST_RESULT_EMAIL !== 'on') return false;
  const { subject, text } = roastResultEmail(result, { reportId, company }); // read now: the caller keeps editing result
  const p = (async () => {
    const key = `roast:result_mail:${reportId}`;
    try {
      if (!(await redis.set(key, '1', { nx: true, ex: 60 * 60 * 24 * 90 }))) return false;
      if (await sendMail(email, subject, text)) return true;
      await redis.del(key);
    } catch (e) { /* fail open */ }
    return false;
  })();
  try {
    const ctx = globalThis[Symbol.for('@vercel/request-context')];
    const c = ctx && typeof ctx.get === 'function' ? ctx.get() : null;
    if (c && typeof c.waitUntil === 'function') { c.waitUntil(p); return true; }
  } catch (e) {}
  return p;
}

/* ---- Credits renewed (monthly cycle / lifetime monthly grant) ------------- */

const RENEWED_SUBJECT = 'Your AdRoast roasts just renewed';
function renewedMessage(plan, tokens) {
  const lead = plan === 'lifetime' ? "This month's roast credits just landed in your account."
                                   : 'Your monthly roast credits just renewed.';
  return `${lead}

You now have ${tokens} roasts ready to use.

${link('Run your next roast', 'https://www.adroast.in/?utm_source=mail&utm_campaign=renovacion')}

Paste an ad and its landing page and get your score plus the exact fixes in about two minutes.

Talk soon,
${SIGNATURE}`;
}

/* Transactional "your credits renewed" email. Idempotency is enforced by the
   caller (once per billing cycle), so this just sends. */
export async function sendCreditsRenewedEmail(redis, rawEmail, plan, tokens) {
  const email = normEmail(rawEmail);
  if (!email) return;
  await sendMail(email, RENEWED_SUBJECT, renewedMessage(plan, tokens));
}

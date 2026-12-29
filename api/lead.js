import { isValidEmail, checkRealEmail } from './_email.js';
import { sweepWelcomes } from './_welcome.js';
import { link, SIGNATURE, sendMail, sendAlert, MARINA_LINKEDIN } from './_mail.js';
import { LI_PLACEHOLDER_SLUGS } from './_roaster.js';
import { Redis } from '@upstash/redis';
import { storeNewsletterOptIn as _storeNews, NEWS_OPTIN_KEY, NEWS_OPTIN_PENDING, NEWS_ASK_KEY, NEWS_CONSENT, NEWS_CONSENT_REPORT, NEWS_CONSENT_CARD } from './_newsletter.js';
import { readSessionCookie, PORTAL_ROLES } from './auth/_allowlist.js';
import { marcarLead } from './_firsttouch.js';
import { WATCH_KEY, WATCH_INDEX, watchFrase, watchSlug, watchCompany, watchMember, watchUnsubVerify, watchUnsubUrl, watchConfirmUrl, watchConfirmVerify, watchConfirmMail } from './_watch.js';
const LEAD_ADMIN = new Set(((PORTAL_ROLES.find(r => r.mode === 'master') || {}).emails || []).map(e => String(e).toLowerCase()));

// Notion database: AdRoast V2 Internal
const NOTION_DATABASE_ID = 'ca2dbc99d48c4ca8ab59375cf76d62cb';

// Upstash Redis backs the booking-flow lead capture (null if not configured).
const redis = (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)
  ? new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN })
  : null;

// Booking-flow constants + EmailJS (mirrors the client config).
const BI_PREFIX = 'bi:';
const BI_PENDING = 'bi:pending';
const FOLLOWUP_DELAY_MS = 1000 * 60 * 60 * 20; // nudge non-bookers ~20h after they filled the form
const RECORD_TTL = 60 * 60 * 24 * 30;          // keep lead records 30 days
const CALENDLY_URL = 'https://calendly.com/marina-kogan-adroast/30min';


/* ---- Newsletter opt-in (Substack) ----------------------------------------
   The roast report form asks for an email to send the permanent link, and that
   screen promises "no spam, ever". So the weekly teardown needs its own, explicit
   consent: an unchecked box next to that field. When it is ticked we store the
   address here with the exact sentence the person agreed to, and a scheduled job
   adds those addresses to Substack from Marina's own session.
   Substack has no server-to-server subscribe: POST /api/v1/free answers 403 from a
   datacenter IP, which is why this is a queue and not a direct call. */
// Claves, frases y guardado viven en _newsletter.js (compartido con auth.js).
async function storeNewsletterOptIn(email, source, consent) {
  return _storeNews(redis, email, source, consent || (source === 'roast-report' ? NEWS_CONSENT_REPORT : NEWS_CONSENT));
}
async function sessionEmail(req) {
  try {
    const tok = readSessionCookie(req);
    if (!tok || !redis) return '';
    const raw = await redis.get('auth:session:' + tok);
    const sess = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
    return String((sess && sess.email) || '').toLowerCase();
  } catch (e) { return ''; }
}

/* Admin-only read of the pending opt-ins, same key mechanism as /api/roast-view
   (roast:apikey:<key> -> email). Header only, never ?key= in the URL. */
async function isAdminKeyLead(req) {
  const authz = req.headers.authorization || '';
  const m = /^Bearer\s+(ak_[A-Za-z0-9_]+)/i.exec(authz);
  const key = (m && m[1]) || req.headers['x-api-key'] || '';
  if (!key || !/^ak_[A-Za-z0-9_]+$/.test(String(key)) || !redis) return false;
  try {
    const em = await redis.get(`roast:apikey:${key}`);
    // Cualquiera de los mails admin (los dos de Marina), igual que /visits y el funnel.
    return !!(em && LEAD_ADMIN.has(String(em).toLowerCase()));
  } catch (e) { return false; }
}

// Generate short ID (8 chars)
const generateId = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let id = '';
  for (let i = 0; i < 8; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
};

/* ---- Anti-fake lead capture: reject junk emails + placeholder LinkedIn ----
   The booking/report forms used to accept any non-empty string, so leads like
   abc@gmail.com + linkedin.com/in/yourname sailed through. These are a cheap,
   zero-friction first gate (format + disposable domains + obvious placeholders);
   they do NOT prove the mailbox exists (that is the verify step on booking). */
/* The email rules now live in api/_email.js (Marina, 18 dic 2026): one validator shared with the sign-in link. */
/* Normalize a LinkedIn URL. '' => blank (LinkedIn is OPTIONAL). null => junk/placeholder
   the caller should reject. Otherwise a clean canonical linkedin.com URL. */
function cleanLinkedIn(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  const m = v.match(/linkedin\.com\/(in|company|pub|school)\/([A-Za-z0-9\-_%.]+)/i);
  if (!m) return null;
  const kind = m[1].toLowerCase();
  const slug = decodeURIComponent(m[2]).toLowerCase().replace(/\/+$/, '');
  if (!slug || slug.length < 3) return null;
  if (LI_PLACEHOLDER_SLUGS.has(slug)) return null;
  return 'https://www.linkedin.com/' + kind + '/' + m[2].replace(/\/+$/, '');
}

export default async function handler(req, res) {
  // ---- Booking-flow lead capture (Redis) — handled before the Notion report path ----
  const action = req.method === 'GET' ? (req.query && req.query.action) : (req.body && req.body.action);

  // ---- Avisos del board (franja de /b/<slug>): alta, baja y lectura admin. Detalle en _watch.js ----
  // La baja llega por GET desde el link del mail, o por POST de un click (List-Unsubscribe-Post) con
  // la action en la URL, por eso se mira tambien req.query.
  if (action === 'watch-unsub' || (req.query && req.query.action === 'watch-unsub')) {
    res.setHeader('Cache-Control', 'no-store');
    const wantsJson = (req.query && req.query.format === 'json') || /application\/json/.test(String(req.headers.accept || ''));
    const reply = (code, msg) => {
      if (wantsJson) return res.status(code).json(code === 200 ? { ok: true, message: msg } : { ok: false, error: msg });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(code).send('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>AdRoast</title></head>'
        + '<body style="font-family:system-ui,-apple-system,sans-serif;background:#f6f8fb;color:#111827;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;box-sizing:border-box">'
        + '<div style="background:#fff;border:1px solid #e8ecf1;border-radius:16px;padding:28px 24px;max-width:420px;text-align:center"><p style="font-size:17px;font-weight:700;margin:0 0 8px">' + msg + '</p>'
        + '<a href="https://www.adroast.in" style="color:#0a66c2;font-size:14px">adroast.in</a></div></body></html>');
    };
    const tok = (req.query && req.query.u) || (req.body && req.body.u) || '';
    const who = watchUnsubVerify(tok);
    if (!who) return reply(400, 'That unsubscribe link is not valid.');
    if (redis) {
      try {
        const m = watchMember(who.email, who.slug);
        await redis.del(WATCH_KEY + m);
        await redis.srem(WATCH_INDEX, m);
      } catch (e) { console.error('[Lead API] watch-unsub error:', e.message); return reply(500, 'Something went wrong. Reply to the email and we will take you off.'); }
    }
    return reply(200, "You're unsubscribed.");
  }

  if (action === 'watch-optin') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const b = req.body || {};
    // Campo trampa invisible: una persona nunca lo llena. Se contesta ok sin guardar nada.
    if (b.hp) return res.status(200).json({ ok: true });
    const email = String(b.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) return res.status(400).json({ ok: false, error: 'invalid email', field: 'email', message: 'Please enter a valid work email.' });
    // Sin la casilla marcada no hay alta: lo que se guarda es lo que la persona acepto.
    if (b.consent !== true) return res.status(400).json({ ok: false, error: 'consent required', field: 'consent', message: 'Tick the box so we know you want these emails.' });
    const slug = watchSlug(b.slug);
    if (!slug) return res.status(400).json({ ok: false, error: 'invalid board' });
    const company = watchCompany(b.company, slug);
    const frase = watchFrase(company);
    const m = watchMember(email, slug);
    const rec = { email, slug, company, ts: new Date().toISOString(), frase, source: 'board-strip', confirmed: false };
    // Lo que el navegador dice que mostro, solo si no coincide (asi se ve si el copy de index.html y el
    // de _watch.js se separaron).
    if (typeof b.frase === 'string' && b.frase && b.frase !== frase) rec.frase_cliente = b.frase.slice(0, 600);
    if (!redis) return res.status(200).json({ ok: true, stored: false });
    try {
      // NX: la segunda alta del mismo mail al mismo board no pisa la fecha ni la frase originales.
      const fresh = await redis.set(WATCH_KEY + m, rec, { nx: true });
      await redis.sadd(WATCH_INDEX, m);
      const cur = fresh ? rec : ((await redis.get(WATCH_KEY + m)) || rec);
      if (cur.confirmed) return res.status(200).json({ ok: true, already: true, confirmed: true });
      // Doble opt-in: el aviso no esta activo hasta que abra el link. Un reenvio como mucho cada 10 min.
      const gate = await redis.set('watch:vsent:' + m, 1, { nx: true, ex: 600 });
      if (!gate) return res.status(200).json({ ok: true, already: !fresh, confirm: 'recent' });
      const mail = watchConfirmMail(company, watchConfirmUrl(email, slug), watchUnsubUrl(email, slug));
      const sent = await sendMail(email, mail.subject, mail.message);
      if (!sent) {
        await redis.del('watch:vsent:' + m);
        return res.status(502).json({ ok: false, error: 'mail not sent', message: "We couldn't send the confirmation email. Try again in a minute." });
      }
      return res.status(200).json({ ok: true, already: !fresh, confirm: 'sent' });
    } catch (e) {
      console.error('[Lead API] watch-optin store error:', e.message);
      return res.status(500).json({ ok: false, error: 'store failed', message: 'Something went wrong. Try again in a minute.' });
    }
  }

  // Confirmacion del mail: llega por GET desde el link del mail de verificacion.
  if (action === 'watch-confirm' || (req.query && req.query.action === 'watch-confirm')) {
    res.setHeader('Cache-Control', 'no-store');
    const page = (code, msg) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(code).send('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>AdRoast</title></head>'
        + '<body style="font-family:system-ui,-apple-system,sans-serif;background:#f6f8fb;color:#111827;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;box-sizing:border-box">'
        + '<div style="background:#fff;border:1px solid #e8ecf1;border-radius:16px;padding:28px 24px;max-width:420px;text-align:center"><p style="font-size:17px;font-weight:700;margin:0 0 8px">' + msg + '</p>'
        + '<a href="https://www.adroast.in" style="color:#0a66c2;font-size:14px">adroast.in</a></div></body></html>');
    };
    const who = watchConfirmVerify((req.query && req.query.c) || '');
    if (!who) return page(400, 'That confirmation link is not valid.');
    if (!redis) return page(200, 'Confirmed.');
    try {
      const m = watchMember(who.email, who.slug);
      const cur = await redis.get(WATCH_KEY + m);
      if (!cur) return page(410, 'This sign-up is no longer active. You can sign up again from the company page.');
      if (!cur.confirmed) {
        await redis.set(WATCH_KEY + m, Object.assign({}, cur, { confirmed: true, confirmed_ts: new Date().toISOString() }));
        await marcarLead(redis, who.email, 'mail', req);
      }
      return page(200, "Confirmed. When " + (cur.company || 'this company') + " launches a new ad, you'll hear from us.");
    } catch (e) { console.error('[Lead API] watch-confirm error:', e.message); return page(500, 'Something went wrong. Try the link again in a minute.'); }
  }

  if (action === 'watch-optins') {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await isAdminKeyLead(req))) return res.status(401).json({ error: 'unauthorized' });
    if (!redis) return res.status(200).json({ optins: [], count: 0 });
    try {
      const members = ((await redis.smembers(WATCH_INDEX)) || []).sort();
      const recs = [];
      for (let i = 0; i < members.length; i += 50) {
        const part = members.slice(i, i + 50);
        const vals = await redis.mget(...part.map(x => WATCH_KEY + x));
        part.forEach((x, j) => {
          const bar = x.lastIndexOf('|');
          recs.push(vals[j] || { email: x.slice(0, bar), slug: x.slice(bar + 1), missing: true });
        });
      }
      const confirmed = recs.filter(x => x.confirmed === true).length;
      return res.status(200).json({ optins: recs, count: recs.length, confirmed });
    } catch (e) { return res.status(200).json({ optins: [], error: e.message }); }
  }

  // ---- Tarjeta unica de newsletter para cuentas nuevas de Google ----
  if (action === 'newsletter-ask' || action === 'newsletter-ask-answer') {
    res.setHeader('Cache-Control', 'no-store');
    const em = await sessionEmail(req);
    if (!em || !redis) return res.status(200).json({ ask: false });
    try {
      const pend = await redis.get(NEWS_ASK_KEY + em);
      if (action === 'newsletter-ask') return res.status(200).json({ ask: !!pend });
      if (!pend) return res.status(200).json({ ok: true });
      await redis.del(NEWS_ASK_KEY + em);
      if (req.body && req.body.yes === true) await storeNewsletterOptIn(em, 'google-card', NEWS_CONSENT_CARD);
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(200).json({ ask: false }); }
  }

  // ---- Newsletter opt-ins: queue for the Substack import ----
  if (action === 'newsletter-optins') {
    if (!(await isAdminKeyLead(req))) return res.status(401).json({ error: 'unauthorized' });
    if (!redis) return res.status(200).json({ pending: [] });
    try {
      const emails = (await redis.smembers(NEWS_OPTIN_PENDING)) || [];
      const recs = [];
      for (const em of emails) {
        const r = await redis.get(NEWS_OPTIN_KEY + em);
        recs.push(r || { email: em });
      }
      return res.status(200).json({ pending: recs, count: recs.length });
    } catch (e) { return res.status(200).json({ pending: [], error: e.message }); }
  }

  if (action === 'newsletter-optins-done') {
    if (!(await isAdminKeyLead(req))) return res.status(401).json({ error: 'unauthorized' });
    const done = Array.isArray(req.body && req.body.emails) ? req.body.emails : [];
    if (!redis || !done.length) return res.status(200).json({ ok: true, removed: 0 });
    try {
      await redis.srem(NEWS_OPTIN_PENDING, ...done);
      return res.status(200).json({ ok: true, removed: done.length });
    } catch (e) { return res.status(200).json({ ok: false, error: e.message }); }
  }

  // ---- Landing por empresa (/r/<dominio>): vistas, clicks y el mail de la pantalla final. Solo guarda; no manda nada ----
  if (action === 'lp-lead' || action === 'lp-view' || action === 'lp-click' || action === 'lp-step') {
    const lpSlug = String((req.body && req.body.slug) || '').toLowerCase().replace(/[^a-z0-9.\-]/g, '').slice(0, 80);
    if (!redis || !lpSlug) return res.status(200).json({ ok: true });
    try {
      const lpIp = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
      const lpN = await redis.incr('lp:rl:' + lpIp + ':' + Math.floor(Date.now() / 3600000));
      if (lpN === 1) await redis.expire('lp:rl:' + lpIp + ':' + Math.floor(Date.now() / 3600000), 7200);
      if (lpN > 120) return res.status(200).json({ ok: true });
      if (action !== 'lp-lead') { await redis.hincrby('lp:stats:' + lpSlug, action, 1); return res.status(200).json({ ok: true }); }
      const lpEmail = String((req.body && req.body.email) || '').trim().toLowerCase();
      /* The board sign-in lead is saved in the verify step (api/auth.js) once the emailed link is clicked,
         never here at submit (Marina, 18 dic 2026). An old cached entry page may still send it: ignored. */
      if (String(req.body.ref || '') === 'signin-link') return res.status(200).json({ ok: true, pending: 'verify' });
      const lpChk = await checkRealEmail(lpEmail);
      if (!lpChk.ok) return res.status(400).json({ ok: false, message: lpChk.error });
      await redis.set('lp:lead:' + lpEmail, { email: lpEmail, slug: lpSlug, first: String(req.body.first || '').slice(0, 60), last: String(req.body.last || '').slice(0, 60), ts: Date.now(), ref: String(req.body.ref || '').slice(0, 200) });
      await redis.sadd('lp:leads', lpEmail);
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(200).json({ ok: true }); }
  }

  /* "Book a call" tapped at the end of a roast report: one short notice to Marina with the roast it came from (the same
     EmailJS notice template the other lead alerts use). A signed-in visitor is named by the session email; anonymous
     visitors are just counted by the roast. One notice per visitor and roast per day (no spam on repeat taps). */
  if (action === 'book-click') {
    const rid = String((req.body && req.body.reportId) || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    const em = await sessionEmail(req);
    const who = em || 'an anonymous visitor';
    try {
      const day = new Date().toISOString().slice(0, 10);
      const k = 'bookclick:' + day + ':' + rid + ':' + (em || req.headers['x-forwarded-for'] || 'anon');
      if (redis) { const first = await redis.set(k, 1, { nx: true, ex: 60 * 60 * 36 }); if (!first) return res.status(200).json({ ok: true, dup: true }); }
    } catch (e) {}
    const roastUrl = rid ? 'https://www.adroast.in/report/' + rid : '-';
    const co = String((req.body && req.body.company) || '').slice(0, 80);
    await sendAlert('📞 AdRoast: ' + who + ' tapped Book a call' + (co ? ' (' + co + ')' : ''),
      who + ' tapped "Book a call" at the end of a roast.\n\n🏢 Company: ' + (co || '-') + '\n📱 Platform: ' + String((req.body && req.body.platform) || '-').slice(0, 20) + '\n📊 Ad ' + (req.body && req.body.adScore) + '/10 · LP ' + (req.body && req.body.lpScore) + '/10\n\n🔗 Roast they came from\n' + roastUrl
    );
    return res.status(200).json({ ok: true });
  }

  /* Team review on the roast report ("Want the team to weigh in?"): LinkedIn + email. A signed-in visitor already
     verified the email at sign-in, so the session email is used and nothing is asked; a visitor on a direct link types
     one, which gets the same real-email check as every other form (format, temp domains, placeholders, MX). */
  if (action === 'team-review') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const li = cleanLinkedIn(req.body && req.body.linkedin);
    if (!li) return res.status(400).json({ ok: false, field: 'linkedin', message: 'That LinkedIn link does not look right. Paste your profile URL.' });
    let em = await sessionEmail(req); const verified = !!em;
    if (!em) {
      em = String((req.body && req.body.email) || '').trim().toLowerCase();
      const chk = await checkRealEmail(em);
      if (!chk.ok) return res.status(400).json({ ok: false, field: 'email', message: chk.error });
    }
    try { if (redis) await redis.set('team:review:' + em, { email: em, linkedin: li, verified, ts: Date.now() }, { ex: 60 * 60 * 24 * 90 }); } catch (e) {}
    return res.status(200).json({ ok: true, email: em, verified });
  }

  if (action === 'book-intent' || action === 'book-mark') {
    if (!redis) return res.status(200).json({ ok: true, stored: false });
    // Leads are keyed by email (the auto-nudge channel); LinkedIn is stored alongside.
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'email required' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'invalid email', field: 'email', message: 'Please enter a real work email.' });
    const linkedin = cleanLinkedIn(req.body && req.body.linkedin);
    if (linkedin === null) return res.status(400).json({ error: 'invalid linkedin', field: 'linkedin', message: 'That LinkedIn link does not look right. Paste your profile URL or leave it blank.' });
    const key = BI_PREFIX + email;
    try {
      if (action === 'book-intent') {
        const rec = { email, linkedin, ts: Date.now(), booked: false, followedUp: false };
        await redis.set(key, rec, { ex: RECORD_TTL });
        await redis.sadd(BI_PENDING, email);
        await marcarLead(redis, email, 'mail', req);
        // Casilla del newsletter en la reserva (sin marcar por defecto).
        if (req.body && req.body.subscribeNewsletter === true) await storeNewsletterOptIn(email, 'booking');
      } else {
        const rec = (await redis.get(key)) || { email, linkedin: '', ts: Date.now(), followedUp: false };
        rec.booked = true;
        await redis.set(key, rec, { ex: RECORD_TTL });
        await redis.srem(BI_PENDING, email);
      }
      return res.status(200).json({ ok: true });
    } catch (e) {
      console.error('[Lead API] booking store error:', e.message);
      return res.status(200).json({ ok: false });
    }
  }

  /* Emails the site used to send straight from the browser. They come through here so the links can sit on a phrase
     (the HTML template's id never reaches the page). The browser falls back to its old direct send on any failure. */
  if (action === 'mail-alert' || action === 'report-mail') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const b = req.body || {};
    try {
      if (!redis) return res.status(503).json({ ok: false });
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
      const rk = 'mail:rl:' + action + ':' + ip + ':' + Math.floor(Date.now() / 3600000);
      const n = await redis.incr(rk); if (n === 1) await redis.expire(rk, 7200);
      if (n > 40) return res.status(429).json({ ok: false });
      if (action === 'mail-alert') {
        const subject = String(b.subject || '').replace(/\s+/g, ' ').trim().slice(0, 250), message = String(b.message || '').slice(0, 20000);
        if (!subject || !message) return res.status(400).json({ ok: false });
        return res.status(200).json({ ok: await sendAlert(subject, message) });
      }
      const to = String(b.email || '').trim().toLowerCase(), id = String(b.reportId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
      if (!isValidEmail(to) || !id) return res.status(400).json({ ok: false });
      const sc = (v) => (Number(v) > 0 && Number(v) <= 10 ? Number(v) + '/10' : 'N/A');
      const url = 'https://www.adroast.in/report/' + id + (b.portal === true ? '?portal=1' : '');
      const text = `Here's your personalized ad roast report:\n\n${link('Open my roast report', url)}\n\nYour Scores:\n• Ad Score: ${sc(b.adScore)}\n• Landing Page: ${sc(b.lpScore)}\n• Ad-LP Match: ${sc(b.matchScore)}\n\nBookmark this link to access your report anytime.\n\nWant help fixing your ads?\n${link('Connect with me on LinkedIn', MARINA_LINKEDIN)}`;
      return res.status(200).json({ ok: await sendMail(to, '🔥 Your AdRoast Report is Ready!', text) });
    } catch (e) { console.error('[Lead API] mail error:', e.message); return res.status(500).json({ ok: false }); }
  }

  if (action === 'followup-sweep') {
    if (!redis) return res.status(200).json({ ok: true, swept: 0 });
    let welcomes = null;
    try { welcomes = await sweepWelcomes(redis); } catch (e) { console.error('[Lead API] welcome sweep error:', e.message); }
    try {
      const emails = (await redis.smembers(BI_PENDING)) || [];
      let emailed = 0, cleared = 0;
      for (const email of emails) {
        const rec = await redis.get(BI_PREFIX + email);
        if (!rec || rec.booked || rec.followedUp) { await redis.srem(BI_PENDING, email); cleared++; continue; }
        if (Date.now() - (rec.ts || 0) < FOLLOWUP_DELAY_MS) continue; // still in the grace window
        const hrs = Math.round((Date.now() - (rec.ts || 0)) / 3600000);
        // Auto-nudge the lead — same server-side EmailJS path magic-link/welcome emails use.
        const leadMsg = `Hey,\n\nYou started booking a call with us but didn't finish, no stress, life happens.\n\nIf you're putting real budget into ads and aren't sure they're converting the right buyer, that call is where we tell you straight what's working and what's leaking. About 20 minutes, no pitch.\n\n${link('Grab a time whenever it suits', CALENDLY_URL)}\n\nOr just reply to this email with your ad + landing page and I'll take a look.\n\n${SIGNATURE}\nAdRoast`;
        const sent = await sendMail(email, 'You checked out the roast. Want the fix?', leadMsg);
        // Heads-up to Marina either way, with the LinkedIn for a direct reach-out.
        await sendAlert(
          `⏰ AdRoast: ${sent ? 'nudged' : 'COULD NOT nudge'} ${email} (form ${hrs}h ago, no booking)`,
          `${email} opened the calendar ~${hrs}h ago and hadn't booked, so we ${sent ? 'sent them a follow-up email' : 'FAILED to email them, follow up manually'}.\n\n🔗 LinkedIn: ${rec.linkedin || '-'}\n\nReach out on LinkedIn while it's warm.`
        );
        rec.followedUp = true;
        await redis.set(BI_PREFIX + email, rec, { ex: RECORD_TTL });
        await redis.srem(BI_PENDING, email);
        emailed++;
      }
      return res.status(200).json({ ok: true, emailed, cleared, pending: emails.length, welcomes });
    } catch (e) {
      console.error('[Lead API] sweep error:', e.message);
      return res.status(200).json({ ok: false, error: e.message });
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const NOTION_API_KEY = process.env.NOTION_API_KEY;
  if (!NOTION_API_KEY) {
    console.error('NOTION_API_KEY not configured');
    return res.status(500).json({ error: 'Server configuration error' });
  }

  try {
    const { platform, adScore, lpScore, matchScore, roastData, icp } = req.body;
    // Explicit, unticked-by-default consent from the roast report form.
    if (req.body && req.body.subscribeNewsletter) {
      const em = String(req.body.email || '').trim().toLowerCase();
      if (em && isValidEmail(em)) await storeNewsletterOptIn(em, 'roast-report');
    }
    
    const reportId = generateId();
    
    const platformMap = {
      'meta': 'Meta',
      'linkedin': 'LinkedIn', 
      'google': 'Google',
      'twitter': 'X/Twitter'
    };

    const properties = {
      'Lead': { title: [{ text: { content: `Report ${reportId}` } }] },
      'Report ID': { rich_text: [{ text: { content: reportId } }] },
      'Date': { date: { start: new Date().toISOString().split('T')[0] } }
    };

    if (platform && platformMap[platform]) properties['Platform'] = { select: { name: platformMap[platform] } };
    if (adScore && adScore !== 'N/A') properties['Ad Score'] = { number: parseFloat(adScore) };
    if (lpScore && lpScore !== 'N/A') properties['LP Score'] = { number: parseFloat(lpScore) };
    if (matchScore && matchScore !== 'N/A') properties['Match Score'] = { number: parseFloat(matchScore) };

    // Build content blocks
    const children = [];
    
    // JSON block for retrieval
    const roastJson = JSON.stringify({ result: roastData, icp, platform });
    const chunks = [];
    for (let i = 0; i < roastJson.length; i += 2000) {
      chunks.push(roastJson.substring(i, i + 2000));
    }
    chunks.forEach(chunk => {
      children.push({
        object: 'block',
        type: 'code',
        code: {
          rich_text: [{ type: 'text', text: { content: chunk } }],
          language: 'json'
        }
      });
    });

    // Divider
    children.push({ object: 'block', type: 'divider', divider: {} });

    // Readable summary
    if (roastData) {
      children.push({
        object: 'block',
        type: 'heading_2',
        heading_2: { rich_text: [{ type: 'text', text: { content: '🎯 Target Audience' } }] }
      });
      children.push({
        object: 'block',
        type: 'paragraph',
        paragraph: { rich_text: [{ type: 'text', text: { content: icp || 'Not specified' } }] }
      });

      children.push({
        object: 'block',
        type: 'heading_2',
        heading_2: { rich_text: [{ type: 'text', text: { content: '📊 Scores' } }] }
      });
      children.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: [{ type: 'text', text: { content: `Ad Score: ${roastData.overall_score || 'N/A'}/10` } }] }
      });
      children.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: [{ type: 'text', text: { content: `Landing Page: ${roastData.landing_page_roast?.overall_score || 'N/A'}/10` } }] }
      });
      children.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: [{ type: 'text', text: { content: `Ad-LP Match: ${roastData.ad_landing_mismatch?.alignment_score || 'N/A'}/10` } }] }
      });
    }

    console.log('[Lead API] Saving to Notion:', { reportId, blocks: children.length });

    const response = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${NOTION_API_KEY}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28'
      },
      body: JSON.stringify({
        parent: { database_id: NOTION_DATABASE_ID },
        properties: properties,
        children: children
      })
    });

    const responseData = await response.json();

    if (!response.ok) {
      console.error('[Lead API] Notion error:', JSON.stringify(responseData));
      return res.status(500).json({ error: 'Failed to save', details: responseData });
    }

    console.log('[Lead API] Success:', reportId);
    return res.status(200).json({ success: true, reportId });
  } catch (error) {
    console.error('[Lead API] Error:', error.message);
    return res.status(500).json({ error: 'Internal server error', message: error.message });
  }
}

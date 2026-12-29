/* One email check for every form that takes an email (Marina, 18 dic 2026, pedido-1218-entry-email-verificado):
   the entry page sign-in (api/auth.js roast-link) and the entry page leads (api/lead.js lp-lead) use the same rules.
   1) format, 2) temporary-inbox domains, 3) placeholder names (abc@, test@, asdf@...), 4) the domain must
   publish a mail server (MX) in DNS. Step 4 fails closed: no MX, a "null MX", or a DNS error = rejected.
   Passing this does NOT prove the mailbox exists: that is the emailed sign-in link. Underscore file = not a
   Vercel function (the Hobby plan is at its function limit). */
import { promises as dns } from 'dns';

export const REAL_EMAIL_MSG = 'Please use a real work email.';

export const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.info', 'guerrillamailblock.com', 'sharklasers.com', 'grr.la',
  '10minutemail.com', '10minutemail.net', 'temp-mail.org', 'tempmail.com', 'tempmail.net', 'tmpmail.org',
  'yopmail.com', 'yopmail.fr', 'throwawaymail.com', 'getnada.com', 'nada.email', 'maildrop.cc',
  'dispostable.com', 'mailnesia.com', 'trashmail.com', 'trashmail.de', 'mintemail.com',
  'fakeinbox.com', 'tempinbox.com', 'mailcatch.com', 'mohmal.com', 'emailondeck.com',
  'spam4.me', 'tempr.email', 'discard.email', 'moakt.com', 'tempmailo.com', '1secmail.com',
  'inboxkitten.com', 'mailpoof.com', 'burnermail.io', 'tempmailaddress.com', 'mail-temp.com', 'inboxbear.com'
]);

// Local-parts that are obvious placeholders / test junk, not a real person.
export const PLACEHOLDER_LOCALPARTS = new Set([
  'test', 'tests', 'testing', 'abc', 'abcd', 'asdf', 'asd', 'qwe', 'qwerty', 'example',
  'sample', 'noreply', 'no-reply', 'donotreply', 'none', 'null', 'na', 'xxx', 'aaa', 'fake',
  'foo', 'bar', 'baz', 'user', 'username', 'email', 'mail', 'name', 'yourname', 'your', 'me',
  'admin', 'demo', 'xyz', '123', '1234', 'abc123', 'nobody', 'anonymous', 'hello'
]);

export function normEmail(raw) { return String(raw || '').trim().toLowerCase(); }

/* Sync part: format + temporary domains + placeholders. Kept sync for the old callers in api/lead.js. */
export function isValidEmail(raw) {
  const email = normEmail(raw);
  if (email.length > 254) return false;
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) return false;
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!local || !domain || domain.indexOf('..') !== -1 || domain.startsWith('.') || domain.startsWith('-')) return false;
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return false;
  // Strip +tag and dots to catch "a.b.c" / "test+1" placeholder spellings.
  const core = local.split('+')[0].replace(/\./g, '');
  if (PLACEHOLDER_LOCALPARTS.has(core)) return false;
  // A single repeated character (aaaa@, xxxx@) is never a real mailbox.
  if (/^(.)\1{2,}$/.test(core)) return false;
  return true;
}

/* MX lookup with a short timeout. Results are kept in memory for the life of the function instance
   (warm instances skip DNS for repeat domains; no Redis, no cost). */
const _mxCache = new Map();
const MX_TIMEOUT_MS = 3500;
export async function domainHasMx(domain, resolver = dns.resolveMx) {
  const d = String(domain || '').toLowerCase();
  if (!d) return false;
  const hit = _mxCache.get(d);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.ok;
  let ok = false, transient = false;
  try {
    const recs = await Promise.race([
      resolver(d),
      new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('mx timeout'), { code: 'ETIMEOUT' })), MX_TIMEOUT_MS))
    ]);
    // RFC 7505 "null MX" (exchange "" or ".") means the domain accepts no mail.
    ok = Array.isArray(recs) && recs.some(r => r && r.exchange && r.exchange !== '.');
  } catch (e) {
    ok = false;
    transient = !['ENOTFOUND', 'ENODATA', 'ENOTIMP', 'EREFUSED'].includes(e && e.code);
  }
  // Do not remember a timeout or SERVFAIL as "no mail": the next try asks DNS again.
  if (!transient) _mxCache.set(d, { ok, at: Date.now() });
  return ok;
}

/* Full check. Returns { ok: true, email } or { ok: false, error }. Fails closed. */
export async function checkRealEmail(raw, opts = {}) {
  const email = normEmail(raw);
  if (!isValidEmail(email)) return { ok: false, error: REAL_EMAIL_MSG, reason: 'format' };
  const domain = email.slice(email.lastIndexOf('@') + 1);
  const mx = await domainHasMx(domain, opts.resolver);
  if (!mx) return { ok: false, error: REAL_EMAIL_MSG, reason: 'mx' };
  return { ok: true, email };
}

/* Entry page lead (Marina, 18 dic 2026): saved only after the person clicks the emailed link, here in verify
   (or in the Google callback), never when they type the email. The entry sends next=/b/<dom>?from=entry. */
export async function saveEntryLead(redisClient, email, next, ref) {
  const m = String(next || '').match(/^\/b\/([a-z0-9][a-z0-9.-]{0,99})(?:\/(?:linkedin|google|meta))?\?from=entry$/);
  if (!m || !email) return false;
  try {
    await redisClient.set('lp:lead:' + email, { email, slug: m[1], ts: Date.now(), ref: ref || 'signin-link', verified: true });
    await redisClient.sadd('lp:leads', email);
    return true;
  } catch (e) { return false; }
}

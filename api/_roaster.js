/* Who is roasting (Marina, 29 Dec 2026, ped-1229-roast-pide-nombre-empresa-linkedin): before a signed-in
   person's roast runs on the website we ask, once, for their company, name and LinkedIn profile, one question
   per screen. The answers live on the ACCOUNT (roast:profile:<email>), never in a report: reports are public
   by link. api/roast.js only hands them back to that same signed-in person's browser, which puts them in
   Marina's new-roast email. API keys, the MCP server, Apify, migrations and the admin audit are never asked.
   Underscore file = not a Vercel function (the Hobby plan is at its function limit). */
export const ROASTER_KEY = 'roast:profile:';
export const ROASTER_FIELDS = ['company', 'name', 'linkedin'];

const norm = (e) => String(e || '').trim().toLowerCase();
const text = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

/* One answer. Returns { ok: true, value } or { ok: false, error }. */
export function cleanRoasterField(field, raw) {
  if (field === 'company') {
    const v = text(raw);
    return v.length >= 2 && /[\p{L}\p{N}]/u.test(v) ? { ok: true, value: v } : { ok: false, error: 'Enter your company name.' };
  }
  if (field === 'name') {
    const v = text(raw);
    return v.length >= 2 && /\p{L}/u.test(v) ? { ok: true, value: v } : { ok: false, error: 'Enter your name.' };
  }
  if (field === 'linkedin') {
    const s = String(raw == null ? '' : raw).trim();
    const m = s.length <= 600 && s.match(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)?linkedin\.com\/in\/([\p{L}\p{N}\p{M}_%-]{2,150})(?:[/?#]\S*)?$/iu);
    return m ? { ok: true, value: 'https://www.linkedin.com/in/' + m[1] } : { ok: false, error: 'Use your profile link: linkedin.com/in/yourname' };
  }
  return { ok: false, error: 'Unknown field.' };
}

export function roasterComplete(p) { return !!p && ROASTER_FIELDS.every((f) => !!p[f]); }

/* Only the public shape, never extra stored fields. Throws when Redis is down (callers fail open). */
export async function readRoaster(redis, email) {
  const raw = await redis.get(ROASTER_KEY + norm(email));
  const p = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {};
  const out = {};
  for (const f of ROASTER_FIELDS) out[f] = (p && p[f]) || '';
  return out;
}

/* Saves whichever answers came in (each screen saves its own), on top of what is stored. */
export async function saveRoaster(redis, email, answers) {
  const next = await readRoaster(redis, email);
  let n = 0;
  for (const f of ROASTER_FIELDS) {
    if (!answers || answers[f] === undefined) continue;
    const c = cleanRoasterField(f, answers[f]);
    if (!c.ok) return { ok: false, field: f, error: c.error };
    next[f] = c.value; n++;
  }
  if (!n) return { ok: false, error: 'Nothing to save.' };
  await redis.set(ROASTER_KEY + norm(email), JSON.stringify({ ...next, ts: Date.now() }));
  return { ok: true, profile: next, complete: roasterComplete(next) };
}

/* A verified email change takes the answers along. */
export async function moveRoaster(redis, oldEmail, newEmail) {
  const raw = await redis.get(ROASTER_KEY + norm(oldEmail));
  if (!raw) return;
  if (!(await redis.get(ROASTER_KEY + norm(newEmail)))) await redis.set(ROASTER_KEY + norm(newEmail), typeof raw === 'string' ? raw : JSON.stringify(raw));
  await redis.del(ROASTER_KEY + norm(oldEmail));
}

/* Who is roasting (Marina, 29 Dec 2026, ped-1229-roast-pide-nombre-empresa-linkedin): before a signed-in
   person's roast runs on the website we ask, once, for their company, name and LinkedIn profile, one question
   per screen. The answers live on the ACCOUNT (roast:profile:<email>), never in a report: reports are public
   by link. api/roast.js only hands them back to that same signed-in person's browser, which puts them in
   Marina's new-roast email. API keys, the MCP server, Apify, migrations and the admin audit are never asked.
   Underscore file = not a Vercel function (the Hobby plan is at its function limit). */
import { promises as dns } from 'dns';
import { PLACEHOLDER_LOCALPARTS } from './_email.js';
import { verify } from './_verify.js';
import { seenInSearch } from './_people.js';

// Placeholder LinkedIn slugs people type to get past a required field.
export const LI_PLACEHOLDER_SLUGS = new Set([
  'yourname', 'your-name', 'yourprofile', 'your-profile', 'username', 'user-name', 'name',
  'fullname', 'full-name', 'firstname-lastname', 'profile', 'me', 'in', 'example', 'test',
  'johndoe', 'john-doe', 'janedoe', 'jane-doe', 'user', 'company', 'yourcompany', 'your-company'
]);
export const ROASTER_KEY = 'roast:profile:';
export const ROASTER_FIELDS = ['company', 'name', 'linkedin'];

const norm = (e) => String(e || '').trim().toLowerCase();
const text = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
// "José Pérez" -> "joseperez"; anything outside a-z0-9 is dropped, so a non-Latin value gives ''.
const slug = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/* ---- Fake entries (Marina, 29 Dec 2026: "make sure that they don't add ABC or something fake") ----
   Two kinds of answer. A HARD no is only for text nobody would give as the truth (abc, test, asdf, aaaa,
   yourname). Anything that merely could not be confirmed is a SOFT no: we ask once, and pressing Next again
   accepts it, marked "unconfirmed" in Marina's email. A failed or slow lookup never stops anyone.
   All of it is free: our own lists, DNS, and opening the public profile and website (api/_verify.js). The one
   lookup that refuses is LinkedIn itself answering that the profile does not exist. */
const JUNK_WORDS = new Set(['test', 'tests', 'testing', 'abc', 'abcd', 'abcde', 'asdf', 'asd', 'asdfg', 'asdfgh', 'qwe', 'qwer', 'qwerty', 'zxcv', 'xxx', 'xyz', 'aaa', 'null', 'undefined', 'blah', 'lorem', 'ipsum']);
function junk(word) {
  return JUNK_WORDS.has(word) || /^(.)\1{2,}$/.test(word) || /^(.{2,4})\1{2,}$/.test(word) || /^(abc|test|asdf|qwerty)\d+$/.test(word) || /^(asdf|qwer|zxcv|hjkl)[a-z]*$/.test(word) || /^12345?\d*$/.test(word);
}
const placeholder = (v) => PLACEHOLDER_LOCALPARTS.has(v) || junk(v);
const FAKE_NAMES = new Set(['johndoe', 'janedoe', 'firstlast', 'firstnamelastname', 'yourname', 'fullname', 'myname']);
const FAKE_COMPANIES = new Set(['company', 'mycompany', 'yourcompany', 'companyname', 'business', 'nocompany', 'nothing']);

const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|web|proton|protonmail|pm|zoho|mail|yandex|qq|163|126|fastmail|hey|tutanota|naver)\.[a-z.]{2,6}$/;
const mailDomain = (email) => norm(email).split('@')[1] || '';
const workDomain = (email) => { const d = mailDomain(email); return d && !FREE_MAIL.test(d) ? d : ''; };
// mail.acme.co.uk -> acme
function domainCore(d) {
  const p = String(d || '').split('.').slice(0, -1);
  if (p.length > 1 && /^(com|co|org|net|ac|gov|edu)$/.test(p[p.length - 1])) p.pop();
  return slug(p[p.length - 1]);
}
function asDomain(v) {
  const m = String(v || '').trim().toLowerCase().match(/^(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(?:[/?#]\S*)?$/);
  return m ? m[1] : '';
}
const companySlug = (v) => slug(domainCore(asDomain(v)) || String(v || '').replace(/[,.]?\s+(inc|llc|ltd|limited|gmbh|corp|corporation|co|company|s\.?a\.?|b\.?v\.?|oü|ou|ag|plc|pty)\.?$/i, ''));
function companyMatchesDomain(company, domain) {
  const c = companySlug(company), d = domainCore(domain);
  if (!c || !d) return false;
  if (c === d || (c.length >= 4 && d.includes(c)) || (d.length >= 4 && c.includes(d))) return true;
  const initials = slug(String(company).split(/[\s-]+/).map((w) => w[0]).join(''));
  return initials.length >= 3 && initials === d;
}

/* Does this domain exist? true / false (DNS says there is no such name) / null (could not tell). */
const DNS_MS = 2500;
export async function domainExists(domain, resolver = dns) {
  const one = async (fn) => { try { const r = await fn(domain); return Array.isArray(r) && r.length > 0; } catch (e) { return ['ENOTFOUND', 'ENODATA'].includes(e && e.code) ? false : null; } };
  const late = new Promise((r) => { const t = setTimeout(() => r([null]), DNS_MS); if (t.unref) t.unref(); });
  const got = await Promise.race([Promise.all([one((d) => resolver.resolve4(d)), one((d) => resolver.resolve6(d))]), late]);
  return got.includes(true) ? true : got.includes(null) ? null : false;
}
/* The company's site: the domain they typed, their work email's domain, or the name on the usual endings.
   A guess only proves such a domain exists, not that it is theirs, so a guess never counts as a match. */
async function findSite(company, email, resolver) {
  const typed = asDomain(company);
  if (typed) { const ok = await domainExists(typed, resolver); return { site: ok ? typed : '', known: ok !== null }; }
  const work = workDomain(email);
  if (work && companyMatchesDomain(company, work)) return { site: work, known: true };
  const c = companySlug(company);
  if (c.length < 2) return { site: '', known: false }; // a name in another alphabet: nothing to look up
  const guesses = ['com', 'io', 'ai', 'co', 'net', 'org', 'dev', 'app'].map((t) => c + '.' + t);
  const got = await Promise.all(guesses.map((g) => domainExists(g, resolver)));
  const i = got.indexOf(true);
  return { site: i >= 0 ? guesses[i] : '', known: i >= 0 || !got.includes(null) };
}

/* One answer: format and placeholders, no lookups.
   Returns { ok: true, value, soft? } or { ok: false, error }. `soft` = ask once, then accept. */
export function cleanRoasterField(field, raw) {
  if (field === 'company') {
    const v = text(raw), s = asDomain(v) ? '' : slug(v);
    if (v.length < 2 || !/[\p{L}\p{N}]/u.test(v)) return { ok: false, error: 'Enter your company name.' };
    if (s && (placeholder(s) || FAKE_COMPANIES.has(s))) return { ok: false, error: "That doesn't look like a company. Type its full name, or its website like acme.com." };
    return { ok: true, value: v };
  }
  if (field === 'name') {
    const v = text(raw), words = v.split(' ').map(slug).filter(Boolean);
    if (v.length < 2 || !/\p{L}/u.test(v)) return { ok: false, error: 'Enter your name.' };
    // Two-word names made only of list words, or with one clear junk word. "Bar Li" or "Na Li" are real people.
    if (/[\d@]|https?:/.test(v) || FAKE_NAMES.has(slug(v)) || words.some(junk) || (words.length && words.every((w) => PLACEHOLDER_LOCALPARTS.has(w)))) return { ok: false, error: "That doesn't look like a name. Type your first and last name." };
    const latin = /^[\p{Script=Latin}\p{M}\s.'’-]+$/u.test(v);
    if (latin && v.split(/\s+/).length < 2) return { ok: true, value: v, soft: 'Add your last name too. Only one name? Press the button again.' };
    return { ok: true, value: v };
  }
  if (field === 'linkedin') {
    const s = String(raw == null ? '' : raw).trim();
    const m = s.length <= 600 && s.match(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)?linkedin\.com\/in\/([\p{L}\p{N}\p{M}_%-]{2,150})(?:[/?#]\S*)?$/iu);
    if (!m) return { ok: false, error: 'Use your profile link: linkedin.com/in/yourname' };
    let id = m[1]; try { id = decodeURIComponent(m[1]); } catch (e) {}
    id = id.toLowerCase();
    if (id === 'me') return { ok: false, error: 'That link only works for you. Open your profile and copy the address with your name in it.' };
    // LinkedIn's own rule for custom links is 3 to 100 characters.
    if (id.length < 3 || LI_PLACEHOLDER_SLUGS.has(id) || placeholder(slug(id) || id)) return { ok: false, error: "That doesn't look like a real profile link. Copy it from your LinkedIn profile page." };
    return { ok: true, value: 'https://www.linkedin.com/in/' + m[1] };
  }
  return { ok: false, error: 'Unknown field.' };
}

/* What Marina's email says next to each answer. "matches" always names what it matched; it is agreement
   between two things the person gave us, not proof of identity. */
export function roasterChecks(p, email) {
  const out = {}, work = workDomain(email);
  if (p.company) {
    const typed = asDomain(p.company);
    out.company = work && ((typed && (typed === work || work.endsWith('.' + typed))) || (!typed && companyMatchesDomain(p.company, work)))
      ? `matches the email domain ${work}`
      : `unconfirmed (${work ? 'the email is at ' + work : 'personal email'}; ${p.site ? (typed ? p.site + ' exists' : 'a site exists at ' + p.site + ', not checked to be theirs') : 'no website found'})`;
  }
  const words = String(p.name || '').split(/\s+/).map(slug).filter((w) => w.length > 1);
  const first = words[0] || '', last = words.length > 1 ? words[words.length - 1] : '';
  const has = (s) => !!(first && last && s && ((s.includes(first) && s.includes(last)) || s === first[0] + last || s === first + last[0]));
  if (p.name) {
    if (p.google && slug(p.google) && slug(p.google) === slug(p.name)) out.name = 'matches the name on their Google account';
    else if (has(slug(norm(email).split('@')[0]))) out.name = 'matches the email address';
    else out.name = `unconfirmed${p.google ? ' (their Google account says ' + p.google + ')' : ''}`;
  }
  if (p.linkedin) {
    let id = p.linkedin.split('/in/')[1] || ''; try { id = decodeURIComponent(id); } catch (e) {}
    const s = slug(id), seen = p.verified && p.verified.linkedin === true && p.verified.linkedinName;
    if (seen) out.linkedin = nameOnProfile(p.name, seen) ? `verified: the profile exists and the name on it is ${seen}` : `the profile exists but it belongs to ${seen}, not the name they gave`;
    else out.linkedin = first && last && s.includes(first) && s.includes(last) ? 'matches the name they gave (profile not opened)' : 'unconfirmed (the link does not contain their full name)';
  }
  return out;
}

// Every word of the shorter name is on the profile: "Maya Lindgren" and "Maya R. Lindgren, MBA" agree.
function nameOnProfile(given, seen) {
  const w = (v) => String(v || '').split(/[\s,.-]+/).map(slug).filter((x) => x.length > 1);
  const a = w(given), b = w(seen);
  if (!a.length || !b.length) return String(given || '').trim() === String(seen || '').trim();
  return a.every((x) => b.includes(x)) || b.every((x) => a.includes(x));
}

export function roasterComplete(p) { return !!p && ROASTER_FIELDS.every((f) => !!p[f]); }

async function readStored(redis, email) {
  const raw = await redis.get(ROASTER_KEY + norm(email));
  const p = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
  return p && typeof p === 'object' ? p : {};
}

/* The three answers, their checks, and a name to prefill from Google. Throws when Redis is down (callers fail open). */
export async function readRoaster(redis, email) {
  const p = await readStored(redis, email);
  const out = {};
  for (const f of ROASTER_FIELDS) out[f] = p[f] || '';
  out.checks = roasterChecks(p, email);
  if (p.companyPage) out.companyPage = p.companyPage;
  if (p.verified) out.verified = { linkedin: p.verified.linkedin === true && nameOnProfile(p.name, p.verified.linkedinName), website: p.verified.site === true ? p.site : '' };
  if (!out.name && p.google) out.suggest = { name: p.google };
  return out;
}

/* Google sign-in already told us their name: keep it to prefill the name screen and to compare. */
export async function rememberGoogleName(redis, email, name) {
  const n = text(name);
  if (!n) return;
  const p = await readStored(redis, email);
  if (p.google !== n) await redis.set(ROASTER_KEY + norm(email), JSON.stringify({ ...p, google: n }));
}

/* Saves whichever answers came in (each screen saves its own), on top of what is stored.
   confirm: the person pressed Next again on the same answer after a soft question. */
export async function saveRoaster(redis, email, answers, { resolver } = {}) {
  const next = await readStored(redis, email);
  const confirm = !!(answers && answers.confirm === true);
  let n = 0;
  for (const f of ROASTER_FIELDS) {
    if (!answers || answers[f] === undefined) continue;
    const c = cleanRoasterField(f, answers[f]);
    if (!c.ok) return { ok: false, field: f, error: c.error };
    let soft = c.soft || '';
    if (f === 'company') {
      let found = { site: '', known: false };
      try { found = await findSite(c.value, email, resolver); } catch (e) {}
      next.site = found.site;
      const page = answers.companyPage ? await seenInSearch(redis, 'company', answers.companyPage) : null;
      next.companyPage = page && page.name === c.value ? page.url : '';
      // A site we only guessed from the name says nothing about them, so it is not opened and never counts.
      const own = found.site && (asDomain(c.value) || found.site === workDomain(email));
      next.verified = { ...next.verified, site: own ? (await verify(redis, norm(email), 'site', found.site)).ok : null };
      if (!found.site && found.known) soft = asDomain(c.value) ? "We couldn't find that website. Check the spelling, or press Next again if it's right." : "We couldn't find a website for that company. Type it like acme.com, or press Next again if the name is right.";
    }
    if (f === 'linkedin') {
      const known = next.linkedin === c.value && next.verified && next.verified.linkedin === true;
      if (!known) {
        const pick = await seenInSearch(redis, 'person', c.value);
        const li = pick ? { ok: true, name: pick.name } : await verify(redis, norm(email), 'linkedin', c.value);
        if (li.ok === false) return { ok: false, field: f, error: "LinkedIn says that profile doesn't exist. Open your profile and copy the address again." };
        next.verified = { ...next.verified, linkedin: li.ok, linkedinName: li.name || '' };
      }
      const seen = next.verified.linkedinName;
      if (seen && next.name && !nameOnProfile(next.name, seen)) soft = `That profile belongs to ${seen}. Paste your own, or press the button again if it's right.`;
    }
    if (soft && !confirm) return { ok: false, field: f, error: soft, soft: true };
    next[f] = c.value; n++;
  }
  if (!n) return { ok: false, error: 'Nothing to save.' };
  await redis.set(ROASTER_KEY + norm(email), JSON.stringify({ ...next, ts: Date.now() }));
  return { ok: true, complete: roasterComplete(next) };
}

/* A verified email change takes the answers along. */
export async function moveRoaster(redis, oldEmail, newEmail) {
  const raw = await redis.get(ROASTER_KEY + norm(oldEmail));
  if (!raw) return;
  if (!(await redis.get(ROASTER_KEY + norm(newEmail)))) await redis.set(ROASTER_KEY + norm(newEmail), typeof raw === 'string' ? raw : JSON.stringify(raw));
  await redis.del(ROASTER_KEY + norm(oldEmail));
}

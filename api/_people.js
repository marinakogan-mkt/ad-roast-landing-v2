/* The list of people (or companies) that appears while someone types their name (Marina, 30 Dec 2026: "a list should
   appear with people with that name so they can select their profile"). It searches Exa's own index of public pages:
   no LinkedIn or MagicPost account is involved (Marina, 30 Dec: "nothing that comes up with my own account").
   Without EXA_API_KEY the list never appears and the person pastes their link, as before.
   Exa's free credit is $10 a month and a lite search costs $0.004: 80 a day stays inside it.
   Underscore file = not a Vercel function. */
export const SEARCH_CAPS = { user: 8, all: 80 };
export const MIN_CHARS = 3;
const KEEP = 7 * 86400;
const KINDS = {
  person: { path: 'linkedin.com/in', query: (q) => `LinkedIn profile of a person named ${q}`, url: /^https?:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/in\/([^/?#]{3,150})\/?(?:[?#].*)?$/i },
  company: { path: 'linkedin.com/company', query: (q) => `LinkedIn page of the company ${q}`, url: /^https?:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/company\/([^/?#]{2,150})\/?(?:[?#].*)?$/i }
};
const clean = (v) => String(v || '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
const fold = (v) => clean(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const slugOf = (s) => { try { return decodeURIComponent(s).toLowerCase(); } catch (e) { return String(s).toLowerCase(); } };
const seenKey = (kind, slug) => `people:seen:${kind}:${slug}`;
const parse = (raw) => (typeof raw === 'string' ? JSON.parse(raw) : raw);

// The index matches by meaning, so it also returns other names: keep those with every typed word.
export function nameMatches(name, q) {
  const have = fold(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return fold(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((w) => have.some((h) => h.startsWith(w)));
}
export function readResults(kind, q, json) {
  const out = [], got = new Set();
  for (const r of (json && json.results) || []) {
    const m = String(r.url || '').match(KINDS[kind].url);
    if (!m) continue;
    const slug = slugOf(m[1]);
    const title = clean(r.title).replace(/\s*\|\s*LinkedIn\s*$/i, '');
    const cut = title.match(/^(.*?)(?:\s+[-\u2013|]\s+|:\s+)(.*)$/);
    const name = (cut ? cut[1] : title).slice(0, 100);
    if (!name || got.has(slug) || !nameMatches(name, q)) continue;
    got.add(slug);
    out.push({ name, headline: (cut ? cut[2] : '').slice(0, 140), photo: /^https:\/\//.test(r.image || '') ? r.image : '', url: `https://www.linkedin.com/${kind === 'person' ? 'in' : 'company'}/${m[1]}` });
  }
  return out.slice(0, 6);
}

/* { available, results }. available: false = no key, over a limit, or the search failed: the browser stops asking. */
export async function searchPeople(redis, email, kind, raw) {
  const off = { available: false, results: [] };
  const key = process.env.EXA_API_KEY;
  if (!key || !KINDS[kind]) return off;
  const q = clean(raw).slice(0, 60);
  if (q.length < MIN_CHARS || !/\p{L}/u.test(q) || /[@/]/.test(q)) return { available: true, results: [] };
  try {
    const cacheKey = `people:q:${kind}:${fold(q)}`;
    const hit = await redis.get(cacheKey);
    if (hit) return { available: true, results: parse(hit) };
    if (await redis.get('people:pause')) return off;
    const day = new Date().toISOString().slice(0, 10);
    for (const [k, cap] of [[`people:u:${day}:${email}`, SEARCH_CAPS.user], [`people:all:${day}`, SEARCH_CAPS.all]]) {
      const n = Number(await redis.incr(k));
      if (n === 1) await redis.expire(k, 172800);
      if (!(n <= cap)) return off;
    }
    const r = await fetch('https://api.exa.ai/search', { method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({ query: KINDS[kind].query(q), type: 'lite', numResults: 10, includeDomains: [KINDS[kind].path] }) });
    if (!r.ok) {
      // Bad key, no credit left or too many requests: leave it alone for an hour.
      if ([401, 402, 403, 429].includes(r.status)) await redis.set('people:pause', '1', { ex: 3600 });
      console.error('[people] search failed:', r.status);
      return off;
    }
    const results = readResults(kind, q, await r.json());
    await Promise.all(results.map((p) => redis.set(seenKey(kind, slugOf(p.url.split('/').pop())), JSON.stringify({ name: p.name, url: p.url }), { ex: KEEP })));
    await redis.set(cacheKey, JSON.stringify(results), { ex: KEEP });
    return { available: true, results };
  } catch (e) { return off; }
}

/* A link our own search returned lately: { name, url } or null. The browser's word is never taken for it. */
export async function seenInSearch(redis, kind, url) {
  try {
    const m = String(url || '').match(KINDS[kind].url);
    const raw = m && await redis.get(seenKey(kind, slugOf(m[1])));
    return raw ? parse(raw) : null;
  } catch (e) { return null; }
}

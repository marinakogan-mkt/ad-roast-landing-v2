/* Is what they typed real? (Marina, 30 Dec 2026: "all that is verified, so it's not a fake.")
   Opens the public LinkedIn page and the company website from our server. No LinkedIn account, no Unipile, no paid
   service (Marina, 30 Dec: "No, there is no need to do that"). Each check answers true (seen), false (the site itself
   says it does not exist) or null (could not tell). LinkedIn often refuses servers with a 999: that is null, never a no.
   Real is not the same as theirs: a public page cannot prove who is typing.
   Underscore file = not a Vercel function. */
import https from 'https';
import { promises as dns } from 'dns';
import { BlockList, isIP } from 'net';

const MS = 6000, MAX_BODY = 300000;
const UA = 'AdRoast/1.0 (+https://www.adroast.in)';
export const CAPS = { user: 10, linkedin: 100, site: 300 };

const blocked = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, n, 'ipv4');
// Public IPv6 is 2000::/3 only; 6to4, Teredo and NAT64 can wrap a private IPv4, so they are refused as well.
const pub6 = new BlockList(); pub6.addSubnet('2000::', 3, 'ipv6');
const wrap6 = new BlockList(); wrap6.addSubnet('2002::', 16, 'ipv6'); wrap6.addSubnet('2001::', 32, 'ipv6');
export function isPublicIp(ip) {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, 'ipv4');
  return v === 6 && pub6.check(ip, 'ipv6') && !wrap6.check(ip, 'ipv6');
}
// The address is checked at the moment of connecting, so a name cannot answer public first and private later.
function publicLookup(host, opts, cb) {
  dns.lookup(host, { all: true }).then((all) => {
    const ok = all.filter((a) => isPublicIp(a.address));
    if (!ok.length || ok.length !== all.length) return cb(Object.assign(new Error('not a public address'), { code: 'EBLOCKED' }));
    if (opts && opts.all) cb(null, ok); else cb(null, ok[0].address, ok[0].family);
  }, cb);
}
function get(url, ms) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { lookup: publicLookup, headers: { 'user-agent': UA, accept: 'text/html' } }, (res) => {
      let body = '';
      const done = () => { clearTimeout(t); resolve({ status: res.statusCode, location: res.headers.location || '', body }); req.destroy(); };
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > MAX_BODY) done(); });
      res.on('end', done); res.on('error', done);
    });
    const t = setTimeout(() => req.destroy(new Error('timeout')), ms);
    req.on('error', (e) => { clearTimeout(t); reject(e); });
  });
}
// Follows a few redirects; every hop must be https, on the default port, to a host `allow` accepts.
async function open(url, allow, getter) {
  const end = Date.now() + MS;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(url);
    if (u.protocol === 'http:') u.protocol = 'https:';
    if (u.protocol !== 'https:' || u.port || u.username || isIP(u.hostname.replace(/^\[|\]$/g, '')) || !allow(u)) return null;
    const r = await getter(u.href, Math.max(1, end - Date.now()));
    if (r.status < 300 || r.status >= 400 || !r.location) return r;
    url = new URL(r.location, u).href;
  }
  return null;
}
const plain = (s) => String(s || '').replace(/&#(\d+);/g, (m, n) => (n < 0x110000 ? String.fromCodePoint(+n) : '')).replace(/&(amp|quot|#x27|apos);/g, (m, k) => ({ amp: '&', quot: '"' }[k] || "'")).replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();

export async function checkLinkedIn(profileUrl, getter = get) {
  try {
    const r = await open(profileUrl, (u) => /^([a-z]{2,3}\.)?linkedin\.com$/.test(u.hostname) && u.pathname.startsWith('/in/'), getter);
    if (!r) return { ok: null };
    if (r.status === 404 || r.status === 410) return { ok: false };
    const title = plain((r.body.match(/<meta property="og:title" content="([^"]*)"/i) || [])[1]);
    const name = title.replace(/\s*\|\s*LinkedIn\s*$/i, '').split(/\s[-\u2013]\s/)[0].slice(0, 100);
    const isProfile = /<link rel="canonical" href="https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\//i.test(r.body);
    return r.status === 200 && isProfile && name ? { ok: true, name } : { ok: null };
  } catch (e) { return { ok: null }; }
}

export async function checkSite(domain, getter = get) {
  let missing = 0;
  for (const h of [domain, 'www.' + domain]) {
    try {
      const r = await open('https://' + h + '/', () => true, getter);
      if (!r) continue;
      if (/domain (name )?(is|may be) for sale|buy this domain|this domain is parked/i.test(r.body)) return { ok: null };
      // 401, 403 and 429 are a live site refusing robots.
      if (r.status < 400 || [401, 403, 429].includes(r.status)) return { ok: true };
    } catch (e) { if (e && e.code === 'ENOTFOUND') missing++; }
  }
  return { ok: missing === 2 ? false : null };
}

// Tests replace these two, so they never touch the network.
export const probes = { linkedin: checkLinkedIn, site: checkSite };

/* Daily limits (UTC day). Over a limit, or with no counter, the check is skipped and the answer stays "not verified". */
export async function verify(redis, email, kind, value) {
  try {
    const day = new Date().toISOString().slice(0, 10);
    for (const [k, cap] of [[`verify:u:${day}:${email}`, CAPS.user], [`verify:${kind}:${day}`, CAPS[kind]]]) {
      const n = Number(await redis.incr(k));
      if (n === 1) await redis.expire(k, 172800);
      if (!(n <= cap)) return { ok: null, capped: true };
    }
    return await probes[kind](value);
  } catch (e) { return { ok: null }; }
}

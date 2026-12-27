// Vercel serverless function — infer a company's ICP from its website.
// Matches ad-roast-landing-v2 conventions: raw fetch to Anthropic (no SDK),
// x-api-key from env, regex-extracted JSON. Zero new dependencies.
//
//   POST /api/icp   { "url": "acme.com" }
//   → { brand, domain, url, summary, icp_text, tags: [] }
//
// Wire-up: call this when the user enters their site, then use `icp_text` to
// prefill the `icpDescription` field the roast already expects.

// Optimization #4: ICP detection is a simple extraction task, so run it on Haiku
// (~1/3 the input cost, ~1/3 the output cost of Sonnet) instead of the roast model.
// Output is editable by the user in the review step, so the quality tradeoff is safe.
// Its own env var (not the shared ANTHROPIC_MODEL) so it doesn't inherit Sonnet.
// The ICP is the backbone of the whole board: every ad is scored AGAINST it, so a thin or
// too-narrow ICP silently degrades every score (a real vertical ad reads as "off-target"). It is
// cached per URL for 60 days, so a stronger model here is a ONE-TIME cost per company that lifts
// the accuracy of the entire board. Sonnet 4.6 (accepts temperature 0) over Haiku for that reason.
const MODEL = process.env.ANTHROPIC_ICP_MODEL || 'claude-sonnet-4-6';

/* ICP cache (token optimization): the ICP inferred from a given page is stable, so we
   cache it and reuse it instead of re-running Haiku every roast. IMPORTANT: the page the
   user submits is almost always an AD-LIBRARY link (Meta / LinkedIn / Google), whose HOST
   is the shared ad platform — NOT the advertiser. Keying the cache by host therefore made
   every advertiser on the same platform collide (paste a Drop Zone ad, get back the Ionix
   ICP that was cached first under `facebook.com`). So we key by the FULL normalized URL
   (hashed): each distinct ad link gets its own entry, and re-detecting the exact same link
   still hits cache. Pass { refresh: true } to force a fresh inference. Redis is optional:
   if it's unavailable we just skip the cache and infer. */
import { withUsage, setUsageBoard, origenDelPedido } from './_usage.js';
import { anotarJina } from './_jinauso.js';
import { Redis } from '@upstash/redis';
import crypto from 'crypto';
import { fetchAdsViaJina, fetchAllAds, fetchGoogleAds, fetchLinkedInAds, fetchMetaAds, metaHasFootprint, metaImgKey, storeMetaImgCopy, storeImgObject, imgStoreReady, shrinkImg, dedupeBoardAds, META_ON, scoreAdsCached, prescorePrepare, prescoreCommit, dropJunkCreatives, isJunkCreative, ownedByAdvertiser, ownedPerPlatform, icpIsUnknown, collapseTemplateGroups, logClaudeUsage, modelParams, scoreKeyFn, rankAdsCheap, rankSig } from './_adlibrary.js';
import { logoCandidates, normDomain } from './_logo.js';
import { readSessionCookie, PORTAL_ROLES } from './auth/_allowlist.js';
import { funnelEv, FUNNEL_CLIENT_EVENTS } from './_funnel.js';
import { peekAccount } from './_tokens.js';
import { isAdminKey } from './_adminkey.js';
import { r2CountRead, r2Usage, r2Clean, r2PutShot, r2Ready, r2Backup } from './_r2.js';
import { pingNewBoard } from './_indexnow.js';
import { renderShot } from './_shot.js';
import { followReportTtl } from './_retention.js';

// Admin emails (the portal master role) — the only accounts allowed to force a re-score of a board.
const ADMIN_EMAILS = new Set(((PORTAL_ROLES.find(r => r.mode === 'master') || {}).emails || []).map(e => String(e).toLowerCase()));
async function icpIsAdmin(req, redis) {
  try {
    const tok = readSessionCookie(req);
    if (!tok || !redis) return false;
    const s = await redis.get('auth:session:' + tok);
    const sess = s ? (typeof s === 'string' ? JSON.parse(s) : s) : null;
    return !!(sess && sess.email && ADMIN_EMAILS.has(String(sess.email).toLowerCase()));
  } catch (e) { return false; }
}

/* Una clave de API que resuelve a una cuenta: admin (el motor, los scripts de Marina) o un cliente
   que paga. Una clave inventada no resuelve a nada y no gana nada. Compartido por el tope por IP y
   por el recorte de dos filas, para que las dos exenciones no se puedan separar por accidente. */
async function conClaveDeCuenta(req, redis) {
  try {
    if (!redis) return false;
    const h = req.headers || {};
    const m = /^Bearer\s+(ak_[A-Za-z0-9_]+)/i.exec(h.authorization || '');
    const k = String((m && m[1]) || h['x-api-key'] || '');
    if (!/^ak_[A-Za-z0-9_]+$/.test(k)) return false;
    return !!(await redis.get('roast:apikey:' + k));
  } catch (e) { return false; }
}

// Meta costs per ad, so only a signed-in roast account can trigger a pull. Free accounts get a daily limit.
const META_FREE_DAY = 3;
async function icpAccount(req, redis) {
  try {
    const tok = readSessionCookie(req);
    if (!tok || !redis) return null;
    const s = await redis.get('auth:session:' + tok);
    const sess = s ? (typeof s === 'string' ? JSON.parse(s) : s) : null;
    if (!sess || !sess.email || sess.mode !== 'roast') return null;
    const bal = await peekAccount(redis, sess.email);
    return { email: sess.email, plan: (bal && bal.plan) || 'free' };
  } catch (e) { return null; }
}
async function metaFreeLimitHit(redis, email) {
  try {
    const key = 'meta:free:' + new Date().toISOString().slice(0, 10) + ':' + email;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 60 * 60 * 48);
    return n > META_FREE_DAY;
  } catch (e) { return false; }
}

// The Ad Library fetch renders a page via Jina and runs a quick Haiku score, so allow headroom.
export const config = { maxDuration: 60 };
let _redis = null;
try {
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    _redis = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
  }
} catch (e) { _redis = null; }
// 180 days, DELIBERATELY the same as ADSCORE_TTL in _adlibrary.js, and that is the whole point.
// Measured 2026-11-18: the per-creative score key is `adscore:<icpHash>:<creativeSig>`, so the ICP
// TEXT is part of it. With the ICP cached 60 days and the scores 180, every board crossed day 61
// with a regenerated (and never byte-identical) ICP, the hash moved, and its 18 already-paid scores
// were orphaned: the next open re-scored the whole board at full price while the old scores sat in
// Redis for another 120 days. Probe over the oldest boards in the engine: of 4 boards first scored
// in September, 3 came back need=18 cached=0 under today's ICP; of 3 scored this week, 0 did. The
// cliff was about to land on October's 209 boards through December, ~29 USD of re-scoring that buys
// nothing. Aligning the two TTLs means the ICP and the scores expire together, so a board re-scores
// once every 180 days under a genuinely fresh ICP instead of every 60 under a cosmetically new one.
// What a visitor sees does not change: same model, same prompt, same scores, just not recomputed.
// If you ever shorten this, shorten ADSCORE_TTL with it or the leak comes back.
const ICP_CACHE_TTL = 60 * 60 * 24 * 180;

// A stored image address we may redirect to: our Vercel Blob store or our R2 bucket's public address.
function _storedImgUrlOk(u) {
  const r2 = String(process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\//i.test(u) || (!!r2 && /^https:\/\//.test(r2) && u.startsWith(r2 + '/'));
}
const ICP_LOTE_KEY = 'icplote:job:';
// Boards de la web que abrio algo que no parece persona: los puntua el motor de noche por lote (adroast-1202-vercel-2).
const LOTE_WEB_KEY = 'board:lote:web';
const LOTE_WEB_MAX = 300;

/* The tail of an ICP detection, shared by the live call and the Batch API commit (icp-commit) so both
   parse, clean and cache an answer the same way: what the batch writes is what the live call would
   have written for the same model text. Returns { status, json } for the caller to send. */
async function finishIcp(text, { brand, domain, url, metaPage, refresh, icpCacheKey, redis }) {
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return { status: 500, json: { error: 'Could not parse ICP response' } };
  }
  const icp = JSON.parse(jsonMatch[0]);

  /* Deterministic safety net (belt to the prompt's suspenders): if the model named a
     CDN / host / security / anti-bot vendor as the advertiser, and the page we fetched
     ISN'T that vendor's own site, it latched onto infrastructure (the Semgrep -> Cloudflare
     bug). Blank the company/website so the user fills them in, and never fabricate a brand. */
  const INFRA_VENDORS = ['cloudflare', 'akamai', 'fastly', 'imperva', 'incapsula', 'perimeterx', 'datadome', 'sucuri', 'distil', 'vercel', 'netlify', 'heroku', 'cloudfront', 'amazon web services', 'google cloud', 'microsoft azure'];
  const compLc = (icp.company || '').toLowerCase();
  const siteLc = (icp.website || '').toLowerCase();
  const inputIsVendor = INFRA_VENDORS.some(v => domain.includes(v.replace(/\s+/g, '')));
  const namedVendor = INFRA_VENDORS.some(v => compLc.includes(v) || siteLc.includes(v.replace(/\s+/g, '')));
  const poisoned = namedVendor && !inputIsVendor;
  if (poisoned) { icp.company = ''; icp.website = ''; }

  // An unreadable site (parked domain, empty page) must not pass for a buyer: blank it so the
  // board asks for the real site instead of scoring ads against "Cannot be determined".
  const icpUnknown = icpIsUnknown(icp.icp_text);
  if (icpUnknown) { icp.icp_text = ''; icp.company = ''; icp.icp_unknown = true; }

  /* ONE ICP PER COMPANY (Marina, costos-1206-r4, 20 Dec 2026: "Of course", and "if nothing changed it stays the
     same, if something changed re-roast only that"). The same company opened with a second link (its LinkedIn
     ad-library link and its Google one) used to build a second ICP text, and because scores are keyed by a hash of
     the ICP text, every ad was scored and paid again. Now, when this company already has a stored ICP (geo:icp:<its
     own site>), the new link reuses that text. The ads are the change check: an ad already scored under that text
     hits the score cache (no cost), a new or edited ad has no cached score and is scored alone. A manual Re-detect
     (refresh) still rebuilds it. */
  let icpReused = false;
  try {
    if (redis && !refresh && !poisoned && !icpUnknown && icp.company) {
      let host = '';
      try { host = new URL(/^https?:\/\//i.test(icp.website || '') ? icp.website : 'https://' + (icp.website || '')).hostname.replace(/^www\./, ''); } catch (e) {}
      const gk2 = String(host || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
      if (gk2 && gk2.includes('.')) {
        const raw = await redis.get('geo:icp:' + gk2);
        const prev = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
        if (prev && typeof prev.icp_text === 'string' && prev.icp_text.trim() && !icpIsUnknown(prev.icp_text)) {
          if (prev.icp_text !== icp.icp_text) icpReused = true;
          icp.icp_text = prev.icp_text;
          if (prev.summary) icp.summary = prev.summary;
          if (Array.isArray(prev.tags) && prev.tags.length) icp.tags = prev.tags;
          if (prev.company) icp.company = prev.company;
        }
      }
    }
  } catch (e) { /* best-effort: keep the fresh inference */ }

  // The Facebook page read off their own site, so the board can tell "running Meta ads", "not
  // currently running" and "no Meta presence on their site" apart, and pull by that page on demand.
  const result = { brand, domain, url, ...icp, metaPage: metaPage || null, ...(icpReused ? { icp_reused: true } : {}) };

  /* Cache a confident, clean inference. Also cache on an explicit refresh so the
     "Re-detect" button OVERWRITES a previously poisoned entry (e.g. the cached
     Cloudflare result) with the cleaned one, clearing it for good. Never cache the
     raw poisoned inference itself. */
  if (redis && !poisoned && !icpUnknown && (refresh || icp.company)) {
    try { await redis.set(icpCacheKey, JSON.stringify(result), { ex: ICP_CACHE_TTL }); } catch (e) {}
  }
  // GEO phase 2: a domain-keyed positioning record so /b/<domain> can render a crawlable
  // page even for a company with NO readable live ads. The ICP cache is keyed by URL hash,
  // which _board-og cannot reconstruct, so we persist a separate domain-keyed copy and add
  // the company to the sitemap set.
  if (redis && !poisoned && icp.company) {
    try {
      const gk = String(domain || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
      if (gk) {
        // Carry the Facebook page read off the site: lets the ads-fetch handler run the free Meta
        // pre-filter on a server render (crawler, og-image) that has no client to send metaPage.
        await redis.set('geo:icp:' + gk, JSON.stringify({ company: icp.company, website: icp.website || url, icp_text: icp.icp_text || '', summary: icp.summary || '', tags: Array.isArray(icp.tags) ? icp.tags.slice(0, 8) : [], metaPage: metaPage || null }), { ex: ICP_CACHE_TTL });
        if ((await redis.sadd('geo:companies', gk)) === 1) await pingNewBoard(redis, gk);
      }
      /* Also keep the first ICP under the company's OWN site host (the input may be an ad-library link, whose host is
         not the company), so a second link to the same company finds it and reuses it. Never overwrites. */
      let wh = '';
      try { wh = new URL(/^https?:\/\//i.test(icp.website || '') ? icp.website : 'https://' + (icp.website || '')).hostname.replace(/^www\./, '').toLowerCase().replace(/[^a-z0-9.]/g, ''); } catch (e) {}
      if (wh && wh.includes('.') && wh !== gk) {
        await redis.set('geo:icp:' + wh, JSON.stringify({ company: icp.company, website: icp.website || url, icp_text: icp.icp_text || '', summary: icp.summary || '', tags: Array.isArray(icp.tags) ? icp.tags.slice(0, 8) : [], metaPage: metaPage || null }), { nx: true, ex: ICP_CACHE_TTL });
      }
    } catch (e) {}
  }
  return { status: 200, json: result };
}

function normalizeUrl(input) {
  let raw = (input || '').trim();
  if (!raw) throw new Error('No URL provided.');
  if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
  const url = new URL(raw);
  const domain = url.hostname.replace(/^www\./, '');
  const brand = domain.split('.')[0];
  return { url: url.toString(), domain, brand: brand.charAt(0).toUpperCase() + brand.slice(1) };
}

/* Jina Reader fallback: when the direct fetch is blocked/rate-limited (429, Cloudflare, JS-only
   pages), render the page through r.jina.ai (same proxy that gets us past LinkedIn's block) and
   return its clean readable text. This is why sublime.security etc. now resolve a real ICP instead
   of "page content insufficient". */
async function fetchSiteViaJina(url) {
  const attempt = async (useKey) => {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 13000);
    try {
      const headers = { 'X-Return-Format': 'text', 'X-Timeout': '15' };
      if (useKey && process.env.JINA_API_KEY) headers['Authorization'] = 'Bearer ' + process.env.JINA_API_KEY;
      const r = await fetch('https://r.jina.ai/' + url, { headers, signal: c.signal });
      await anotarJina(r, 'icp', 'landing', useKey);
      if (!r.ok) return { ok: false, status: r.status };
      const raw = await r.text();
      const text = raw.replace(/\s+/g, ' ').trim().slice(0, 10000);
      if (text.length < 40) return { ok: false, status: 0 };
      return { ok: true, body: text, metaPage: extractMetaPage(raw) };
    } catch (e) { return { ok: false, status: -1 }; } finally { clearTimeout(t); }
  };
  const hasKey = !!process.env.JINA_API_KEY;
  let res = await attempt(hasKey);
  // A depleted/invalid key (402/401/403) must never be worse than no key: retry anonymously.
  if (!res.ok && hasKey && (res.status === 402 || res.status === 401 || res.status === 403)) res = await attempt(false);
  return res.ok ? { title: '', desc: '', body: res.body, blocked: false, metaPage: res.metaPage || null } : null;
}

/* Fetch a page as raw HTML through the Jina proxy (X-Return-Format: html), so we can read its
   links. LinkedIn/Google ad-library detail pages are datacenter-IP blocked and JS-rendered, so a
   direct fetch returns nothing; Jina renders them. Used by the ad-landing resolver to pull the
   real click destination (the first outbound href) off an ad's own detail page. */
async function fetchHtmlViaJina(url) {
  // `browser:true` asks Jina to render with a real headless browser on ITS servers (nothing local):
  // it gets past LinkedIn's Cloudflare far more often than the fast default engine, at the cost of a
  // few extra seconds. A rendered page >= 200 chars is a success; anything else is a transient miss.
  const attempt = async ({ useKey, browser }) => {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), browser ? 26000 : 15000);
    try {
      const headers = { 'X-Return-Format': 'html', 'X-Timeout': browser ? '25' : '20' };
      if (browser) headers['X-Engine'] = 'browser';
      if (useKey && process.env.JINA_API_KEY) headers['Authorization'] = 'Bearer ' + process.env.JINA_API_KEY;
      const r = await fetch('https://r.jina.ai/' + url, { headers, signal: c.signal });
      await anotarJina(r, 'icp', 'detalle', useKey);
      if (!r.ok) return { ok: false, status: r.status };
      const html = await r.text();
      if (!html || html.length < 200) return { ok: false, status: 0 };
      return { ok: true, html };
    } catch (e) { return { ok: false, status: -1 }; } finally { clearTimeout(t); }
  };
  // Escalating ladder so a transient miss on the fast engine still resolves within THIS call (the
  // first-time resolution a new user depends on, before any cache): fast -> browser -> browser retry.
  // A depleted/invalid key (401/402/403) drops the key and retries anonymously, as before.
  const hasKey = !!process.env.JINA_API_KEY;
  let res = await attempt({ useKey: hasKey, browser: false });
  if (!res.ok && hasKey && (res.status === 402 || res.status === 401 || res.status === 403)) res = await attempt({ useKey: false, browser: false });
  if (!res.ok) res = await attempt({ useKey: hasKey, browser: true });
  if (!res.ok) { await new Promise(r => setTimeout(r, 1200)); res = await attempt({ useKey: hasKey, browser: true }); }
  return res.ok ? res.html : null;
}

/* Read the advertiser's Facebook page off the page HTML we already fetched for the ICP, so Meta
   presence is derived from their own site at zero extra cost. Returns the numeric page id when the
   markup carries one (the common case: footer social links as profile.php?id=, /people/<name>/<id>,
   /pages/<name>/<id>, an og / al:ios fb://page/<id>, or a "pageID":"<id>" in an embedded widget), or
   a vanity handle (facebook.com/<handle>) to resolve to an id later, or null when there is no FB link
   at all. Numeric wins over vanity. NOTE: this reads the page LINKED on the site, which can differ
   from the page that actually runs the ads (an advertiser may run ads under a separate page). */
function extractMetaPage(html) {
  if (!html) return null;
  const s = String(html);
  let pageId = null, vanity = null, igHandle = null;
  const num = [
    /facebook\.com\/profile\.php\?id=(\d{6,})/i,
    /facebook\.com\/people\/[^"'<>\s/]+\/(\d{6,})/i,
    /facebook\.com\/pages\/[^"'<>\s/]+\/(\d{6,})/i,
    /["']pageID["']\s*:\s*["'](\d{6,})["']/i,
    /fb:\/\/(?:page|profile)\/(\d{6,})/i,
    /facebook\.com\/[^"'<>\s]*[?&]page_id=(\d{6,})/i,
  ];
  for (const re of num) { const m = s.match(re); if (m) { pageId = m[1]; break; } }
  // Vanity handle: facebook.com/<handle>, excluding the non-page paths FB also serves under its host.
  if (!pageId) {
    const NON_PAGE = /^(profile\.php|people|pages|sharer|share|dialog|plugins|tr|events|event|groups|group|watch|hashtag|permalink|story\.php|photo\.php|photo|media|login|help|policies|business|ads|gaming|marketplace|reel|reels|stories|about|privacy|legal|home\.php|flx|l\.php|recover|settings)$/i;
    const vm = s.match(/facebook\.com\/([A-Za-z0-9][A-Za-z0-9._-]{1,78})(?=["'<>\s/?#]|$)/i);
    if (vm) { const v = vm[1].replace(/\.$/, ''); if (v && !/^\d+$/.test(v) && !NON_PAGE.test(v)) vanity = v; }
  }
  // Instagram handle from the site's own social links. An advertiser whose Meta ads send clicks to an
  // Instagram profile (domain nowhere in the ad) is matched by this handle, so this is read for EVERY
  // board, not just ones with a Facebook link. Skip Instagram's own non-profile paths.
  const IG_NON = /^(p|reel|reels|explore|stories|tv|accounts|about|developer|developers|directory|web|direct|legal|privacy|graphql|api|your_activity|sitemap)$/i;
  const im = s.match(/instagram\.com\/([A-Za-z0-9._]{1,30})(?=["'<>\s/?#]|$)/i);
  if (im) { const h = im[1].replace(/\.$/, '').toLowerCase(); if (h && !IG_NON.test(h)) igHandle = h; }
  // Meta Pixel: the strongest free signal that they run Meta ads at all (the Pixel exists to optimise and
  // measure them). Either the loader script (connect.facebook.net/.../fbevents.js) or an fbq() call counts.
  const hasPixel = /connect\.facebook\.net\/[^"'<>\s]*fbevents\.js/i.test(s) || /\bfbq\s*\(/i.test(s);
  if (!pageId && !vanity && !igHandle && !hasPixel) return null;
  return { pageId, vanity, igHandle, hasPixel };
}

/* Turn a Facebook vanity handle (facebook.com/<handle>) into the numeric page id the Ad Library
   needs, the cheap way: read the page's own HTML through the Jina proxy (no Apify) and pull the id
   out of its embedded markup. Cached 30 days so a handle is resolved at most once. Best effort: if
   Facebook walls the fetch we return '' and the caller treats it as no detectable page. */
async function resolveFbVanity(vanity, redis) {
  const v = String(vanity || '').trim().replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
  if (!v || /^\d+$/.test(v)) return v && /^\d{6,}$/.test(v) ? v : '';
  const key = 'meta:fbvanity:' + v.toLowerCase();
  if (redis) { try { const hit = await redis.get(key); if (hit) return String(hit); } catch (e) {} }
  let html = null;
  try { html = await fetchHtmlViaJina('https://www.facebook.com/' + v); } catch (e) { html = null; }
  const pid = html ? (
    html.match(/["']pageID["']\s*:\s*["'](\d{6,})["']/i)?.[1] ||
    html.match(/fb:\/\/(?:page|profile)\/(\d{6,})/i)?.[1] ||
    html.match(/["'](?:page_id|pageID|entity_id|delegate_page_id)["']\s*:\s*["']?(\d{6,})/i)?.[1] ||
    ''
  ) : '';
  if (pid && redis) { try { await redis.set(key, pid, { ex: 60 * 60 * 24 * 30 }); } catch (e) {} }
  return pid;
}

async function fetchSite(url) {
  let direct = null;
  try { direct = await fetchSiteDirect(url); } catch (e) { direct = null; }
  if (direct && !direct.blocked && direct.body && direct.body.length >= 60) return direct;
  // Direct fetch blocked or thin -> try the Jina Reader proxy before giving up. Carry the Facebook
  // page we read from the direct HTML even when we fall back to Jina for the readable text (Jina's
  // text format drops most links, so the direct HTML is the better source for the FB link).
  const jina = await fetchSiteViaJina(url);
  if (jina && jina.body && jina.body.length >= 60) return { ...jina, metaPage: jina.metaPage || (direct && direct.metaPage) || null };
  return direct || { title: '', desc: '', body: '', blocked: true };
}

async function fetchSiteDirect(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      headers: {
        // Send the full set of headers a real Chrome sends, in a plausible order.
        // This won't beat a datacenter-IP block (LinkedIn/Meta Cloudflare), but it
        // clears the lighter bot checks some marketing sites run on their own pages.
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        'Sec-Ch-Ua': '"Google Chrome";v="125", "Chromium";v="125", "Not.A/Brand";v="24"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"Windows"',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-User': '?1',
        'Upgrade-Insecure-Requests': '1',
      },
      signal: controller.signal,
      redirect: 'follow',
    });
    clearTimeout(timeout);
    const html = await res.text();
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '').trim();
    const desc = (html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i)?.[1] || '').trim();
    const body = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z]+;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 10000);
    /* Bot-check / anti-bot interstitials (Cloudflare "Just a moment", Akamai, captcha,
       access-denied) are NOT the advertiser's content. If we return that text, the model
       reads "Cloudflare" and names the CDN as the company (the Semgrep -> Cloudflare bug).
       Treat a blocked page as no content so we don't feed the blocker's name to the model. */
    const probe = (title + ' ' + body).toLowerCase();
    // The Facebook page is read from the RAW html (links survive here; `body` has them stripped).
    const metaPage = extractMetaPage(html);
    // Challenge-page markers only (not bare vendor names), so a legit page that merely
    // mentions Cloudflare isn't wrongly treated as blocked.
    const blocked = /just a moment|checking (if the site connection is secure|your browser)|attention required! \| cloudflare|cloudflare ray id|cf-ray|enable javascript and cookies (to continue)?|verify you are (human|a human)|please (enable cookies|complete the security check)|complete the captcha|are you a robot|request (unsuccessful|blocked)|ddos protection by|generated by cloudflare|access to this page has been denied/i.test(probe);
    if (blocked || body.length < 40) return { title: '', desc: '', body: '', blocked: true, metaPage };
    return { title, desc, body, blocked: false, metaPage };
  } finally {
    clearTimeout(timeout);
  }
}

// User agents that are never a person reading a board (see the visit beacon).
const NOT_HUMAN_UA = /bot|crawl|spider|slurp|headless|Claude\/|Electron\/|python|curl|wget|lighthouse|facebookexternalhit|embedly|preview/i;

/* Modo ahorro de Vercel (11 dic 2026, brief costos-1210-vercel): un interruptor que alarga las caches del CDN
   y deja a los bots sin trabajo nuevo cuando el CPU del mes (Hobby, 4 h en 30 dias) se acerca al tope.
   Se prende con la variable AHORRO=1 o, sin redeploy, con la clave de Redis `vercel:ahorro` = '1' que escribe
   la vigilancia diaria (accion admin `ahorro`) a 90% y borra bajo 80%. Una persona no ve nada distinto: el
   board sigue igual, solo la copia del CDN dura mas y un bot no resuelve logos nuevos. Se lee a lo sumo una vez
   cada 5 minutos por proceso. */
let _ahorro = { v: false, t: 0 };
async function modoAhorro() {
  if (process.env.AHORRO === '1') return true;
  if (Date.now() - _ahorro.t < 5 * 60 * 1000) return _ahorro.v;
  let v = false;
  try { v = !!(_redis && String((await _redis.get('vercel:ahorro')) || '') === '1'); } catch (e) { v = _ahorro.v; }
  _ahorro = { v, t: Date.now() };
  return v;
}

// Per-platform numbers for the platform link preview (/b/<domain>/linkedin, /google, /meta). The outreach
// line says "the two linkedin ads I'd fix first are in here" and links the filtered view, so its card has
// to show THAT platform's two worst ads, not the whole board. Same cuts as the board-wide snapshot.
function ogByPlat(scoredAll) {
  const out = {};
  const key = (a) => String(a.head || a.headline || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const groups = {};
  for (const a of scoredAll) {
    const p = String(a.plat || '').toLowerCase();
    if (!p) continue;
    (groups[p] = groups[p] || []).push(a);
  }
  for (const p of Object.keys(groups)) {
    const list = groups[p];
    const cnt = list.length;
    const off = list.filter(a => a.score < 7).length; // ads to fix: below 7, same bands as the board (exactitud 23 dic)
    const crit = list.filter(a => a.score <= 4).length;
    const avg = Math.round((list.reduce((s, a) => s + a.score, 0) / cnt) * 10) / 10;
    // The two most urgent, conversion ads first, never the same ad twice (boards repeat a creative).
    const conv = list.filter(a => a.conversion !== false);
    const pool = (conv.length >= 2 ? conv : list).slice().sort((a, b) => a.score - b.score);
    const top = [];
    for (const a of pool) {
      const k = key(a);
      if (top.some(t => k && t._k && (t._k.startsWith(k) || k.startsWith(t._k)))) continue;
      top.push({ _k: k, score: a.score, head: String(a.head || a.headline || '').slice(0, 120), img: (a.img && /^https?:\/\//.test(String(a.img))) ? a.img : null });
      if (top.length === 2) break;
    }
    out[p] = { count: cnt, avg, off, crit, offPct: Math.round(off / cnt * 100), top: top.map(({ _k, ...t }) => t) };
  }
  return out;
}

export default withUsage(handler);
async function handler(req, res) {
  /* MCP server (/api/mcp, rewritten to /api/icp?mcp=1). Folded in here to stay under the Hobby
     12-function cap; the actual JSON-RPC handler lives in _mcp.js (an underscore helper). */
  if (req.query && req.query.mcp === '1') {
    const { mcpHandler } = await import('./_mcp.js');
    return mcpHandler(req, res);
  }
  /* Per-company link preview (/b/<slug> and /board/<slug>, rewritten to /api/icp?og=1&slug=<slug>).
     Serves the SPA shell with Open Graph tags rewritten for the company so a shared board link shows
     a card about THAT company, not the generic AdRoast card. Folded in here (helper _board-og.js) to
     stay under the Hobby 12-function cap, same pattern as the MCP handler above. */
  if (req.query && req.query.og !== undefined) {
    const { boardOgHandler } = await import('./_board-og.js');
    return boardOgHandler(req, res);
  }
  /* Services page (/services and /work-with-us, rewritten to /api/icp?services=1). Same pattern as
     the board OG above: serves the SPA shell with the services title/description/JSON-LD and crawlable
     body injected, so Google/LinkedIn and LLM bots read the positioning offer instead of the tool
     home's "free live-ad audit" shell with empty stats. Humans still boot the app (React clears #root). */
  if (req.query && req.query.services !== undefined) {
    const { servicesOgHandler } = await import('./_board-og.js');
    return servicesOgHandler(req, res);
  }
  /* Sitemap of the crawlable per-company board pages (/sitemap-boards.xml, rewritten to
     /api/icp?sitemap=boards). Lists every company that has a clean, scored GEO page, so
     search and LLM crawlers can discover them. Companies are added to geo:companies when
     their clean ad list is persisted (below). */
  if (req.query && req.query.sitemap === 'boards') {
    let doms = [];
    try { if (_redis) doms = (await _redis.smembers('geo:companies')) || []; } catch (e) { doms = []; }
    const base = 'https://www.adroast.in';
    const urls = doms.filter(Boolean).slice(0, 5000).map(d =>
      `  <url><loc>${base}/b/${encodeURIComponent(String(d))}</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>`
    ).join('\n');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    return res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`);
  }
  /* Crawlable HUB of every board (/boards, rewritten to /api/icp?hub=boards). Without it the
     /b/<company> pages are orphans: Search Console reported "Discovered, currently not indexed"
     with "Referring page: None detected", because nothing on the site links to them. */
  if (req.query && req.query.hub === 'boards') {
    let doms = [];
    try { if (_redis) doms = (await _redis.smembers('geo:companies')) || []; } catch (e) { doms = []; }
    doms = doms.filter(Boolean).map(String).sort();
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const items = doms.map(d => `      <li><a href="/b/${encodeURIComponent(d)}">${esc(d)}</a></li>`).join('\n');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=86400');
    return res.status(200).send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Live ad boards by company | AdRoast</title>
<meta name="description" content="Every company whose live LinkedIn, Google and Meta ads AdRoast has pulled and scored against their buyer. ${doms.length} boards and counting.">
<link rel="canonical" href="https://www.adroast.in/boards">
<link rel="stylesheet" href="/teardowns/roast.css">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"CollectionPage","name":"Live ad boards by company","url":"https://www.adroast.in/boards","description":"Companies whose live ads AdRoast has scored against their buyer.","isPartOf":{"@type":"WebSite","name":"AdRoast","url":"https://www.adroast.in/"}}</script>
</head><body>
<main class="wrap" style="max-width:860px;margin:0 auto;padding:48px 20px">
  <p><a href="/">AdRoast</a> / Boards</p>
  <h1>Live ad boards by company</h1>
  <p>Each board shows the ads a company is running right now on LinkedIn, Google and Meta, scored against the buyer those ads are meant to reach, and how much of the ad's promise survives on the landing page. Built from public ad libraries, no account access.</p>
  <p>${doms.length} companies so far. Want yours? <a href="/?library=1">Roast your ads free</a>, or read the <a href="/guides">guides</a> and the <a href="/teardowns">teardowns</a>.</p>
  <ul style="columns:2;line-height:1.9">
${items}
  </ul>
</main></body></html>`);
  }
  /* JSON list of companies that are ACTUALLY RUNNING ADS right now (/api/icp?boards=live), for the
     landing-page logo marquee. geo:companies mixes ad boards with positioning-only pages; a company
     has live scored ads only when ads:geo:<domain> exists, so we keep just those. */
  if (req.query && req.query.boards === 'live') {
    let doms = [];
    try { if (_redis) doms = (await _redis.smembers('geo:companies')) || []; } catch (e) { doms = []; }
    doms = doms.filter(Boolean).map(String);
    let live = [];
    try {
      if (_redis && doms.length) {
        const keys = doms.map((d) => 'ads:geo:' + d);
        const vals = await _redis.mget(...keys);
        live = doms.filter((d, i) => vals && vals[i]);
      }
    } catch (e) { live = doms; }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=86400, stale-while-revalidate=86400');
    return res.status(200).json({ companies: live.slice(0, 400) });
  }
  /* Per-company link-preview IMAGE (og:image), rewritten to /api/icp?ogimg=1&slug=<slug>. Renders a
     1200x630 PNG named for the company with its live board stats. Dynamic import so satori + resvg-wasm
     never load on the normal ICP/scoring path, and folded in here to stay under the Hobby 12-fn cap. */
  if (req.query && req.query.ogimg !== undefined) {
    const { boardOgImageHandler } = await import('./_board-og-image.mjs');
    return boardOgImageHandler(req, res);
  }
  /* Image proxy (GET /api/icp?img=<encoded url>). Ad creatives live on
     tpc.googlesyndication.com (Google) and media.licdn.com (LinkedIn) — hosts that every
     ad-blocker (uBlock, Brave, AdBlock) blocks by name, so hotlinked creatives silently
     vanish for anyone running one. Re-serving them from our own origin defeats that: the
     browser only ever sees adroast.in/api/icp?img=..., which no blocklist matches.
     Host-allowlisted + image-content-type-checked so it can't be used as an open proxy.
     Folded into this function (not a new one) to stay under the Hobby 12-function cap. */
  if (req.method === 'GET' && req.query && (req.query.img || req.query.p)) {
    try {
      let raw;
      if (req.query.p) {
        // base64url-encoded target so the blocked hostnames ("googlesyndication", "licdn")
        // never appear literally in the proxy URL — substring ad-blocker filters match the
        // whole URL incl. query, so ?img=https://...googlesyndication... was itself blocked.
        const b = Array.isArray(req.query.p) ? req.query.p[0] : req.query.p;
        raw = Buffer.from(b.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      } else {
        raw = Array.isArray(req.query.img) ? req.query.img[0] : req.query.img;
      }
      const u = new URL(raw);
      const ALLOW = /(^|\.)licdn\.com$|(^|\.)googlesyndication\.com$|(^|\.)gstatic\.com$|(^|\.)ggpht\.com$|(^|\.)fbcdn\.net$/i;
      if (u.protocol !== 'https:' || !ALLOW.test(u.hostname)) {
        return res.status(400).json({ error: 'Host not allowed' });
      }
      // Meta creatives live on Facebook's CDN behind a signed URL that dies ~4 days after the pull, so we
      // persist our own copy (keyed by the stable asset path) at pull time and keep it 30 days. Serve that
      // copy first: it is a free, stable read and it is the ONLY source once the signed link has expired.
      // Non-fbcdn hosts (Google/LinkedIn, whose links don't expire) get a null key and skip all of this.
      const fbKey = metaImgKey(raw);
      const serveStored = async () => {
        if (!fbKey || !_redis) return false;
        try {
          const s = await _redis.get(fbKey);
          const o = s ? (typeof s === 'string' ? JSON.parse(s) : s) : null;
          if (o && o.blob && _storedImgUrlOk(o.blob)) {
            r2CountRead(_redis, o.blob);
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
            res.redirect(302, o.blob);
            return true;
          }
          if (o && o.data) {
            res.setHeader('Content-Type', o.ct || 'image/jpeg');
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000, immutable');
            res.status(200).send(Buffer.from(o.data, 'base64'));
            return true;
          }
        } catch (e) {}
        return false;
      };
      if (await serveStored()) return;
      /* Google and LinkedIn creatives (Marina, 2 dic 2026, adroast-1202-vercel-1): the same treatment as Meta.
         Shrunk to the board size (640px WebP, ~65% lighter) and, when an image store is set up (R2, or Vercel
         Blob), kept there and handed out by redirect, so the bytes stop passing through this function. Their
         links don't expire, so the stored copy lives 30 days and Redis keeps only the pointer. */
      const otherKey = fbKey ? null : 'img:' + crypto.createHash('sha256').update(u.toString()).digest('hex').slice(0, 32);
      if (otherKey && _redis && imgStoreReady()) {
        try {
          const ptr = await _redis.get(otherKey);
          if (ptr && typeof ptr === 'string' && _storedImgUrlOk(ptr)) {
            r2CountRead(_redis, ptr);
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
            return res.redirect(302, ptr);
          }
        } catch (e) {}
      }
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 9000);
      let upstream;
      try {
        upstream = await fetch(u.toString(), {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36', Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
        });
      } finally { clearTimeout(t); }
      if (!upstream.ok) return res.status(502).json({ error: 'Upstream ' + upstream.status });
      const ct = upstream.headers.get('content-type') || 'image/jpeg';
      if (!/^image\//i.test(ct)) return res.status(415).json({ error: 'Not an image' });
      const buf = Buffer.from(await upstream.arrayBuffer());
      // Self-heal: if the pull-time store missed this creative (fetch failed then), keep the copy now while
      // the link still works. `nx` so a live full-res fetch never clobbers the copy already stored.
      if (fbKey && _redis && buf.length && buf.length < 2_000_000) {
        try { await storeMetaImgCopy(_redis, fbKey, { media_type: ct, data: buf.toString('base64') }); } catch (e) {}
      }
      if (otherKey && buf.length) {
        try {
          const st = await shrinkImg({ media_type: ct, data: buf.toString('base64') });
          if (_redis && imgStoreReady()) {
            const url = await storeImgObject('ad-img/' + otherKey.slice(4) + '.' + (st.media_type === 'image/webp' ? 'webp' : 'jpg'), st, _redis);
            if (url) {
              try { await _redis.set(otherKey, url, { ex: 60 * 60 * 24 * 30 }); } catch (e) {}
              r2CountRead(_redis, url);
              res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
              return res.redirect(302, url);
            }
          }
          res.setHeader('Content-Type', st.media_type);
          res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
          return res.status(200).send(Buffer.from(st.data, 'base64'));
        } catch (e) { /* fall through to the original bytes */ }
      }
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
      return res.status(200).send(buf);
    } catch (e) {
      return res.status(502).json({ error: 'Proxy failed' });
    }
  }

  /* Landing-page screenshot (GET /api/icp?shot=<url>), for the report showcase's "the page it
     lands on" window. Rendered by api/_shot.js: ScreenshotOne (cookie banners / ads / chats blocked,
     viewport only), and when its monthly quota runs out or it fails, Cloudflare Browser Rendering,
     then Microlink, then a thum.io redirect as last resort. Real images are cached 30d in Redis and
     pinned to the report. Folded in here (not a new function) to stay under the Hobby 12-function cap. */
  if (req.method === 'GET' && req.query && req.query.shot) {
    const rawShot = Array.isArray(req.query.shot) ? req.query.shot[0] : req.query.shot;
    let target;
    try { target = new URL(/^https?:\/\//i.test(rawShot) ? rawShot : 'https://' + rawShot); } catch (e) { return res.status(400).json({ error: 'Bad url' }); }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return res.status(400).json({ error: 'Bad url' });
    // A ?report=<id> pins this render to that report, so the landing shot is frozen alongside the
    // roast text and the ad creative (both already frozen at roast time). The first time a report is
    // viewed the current render is pinned to its id and then never changes again, even if the page
    // rotates its hero or the url cache expires. This is what stops the ad / LP / roast drifting out
    // of sync. Each roast has its own id, so a re-roast (new id) gets its own fresh pin.
    const repRaw = Array.isArray(req.query.report) ? req.query.report[0] : req.query.report;
    const reportId = (typeof repRaw === 'string' && /^[a-z0-9]{4,40}$/i.test(repRaw)) ? repRaw : null;
    const pinKey = reportId ? ('shot:report:' + reportId) : null;
    const sendImg = (buf, ct) => {
      res.setHeader('Content-Type', ct || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000, immutable');
      return res.status(200).send(buf);
    };
    /* Since 3 dic 2026 (adroast-1203-v4) both keys hold the R2 address of the image instead of its base64 bytes
       when R2 is set up; older entries still hold base64 and are served as before until they expire. */
    const sendStored = (val) => {
      if (/^https:\/\//.test(val) && _storedImgUrlOk(val)) {
        r2CountRead(_redis, val);
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
        res.redirect(302, val);
        return true;
      }
      if (/^https?:/.test(val)) return false;
      sendImg(Buffer.from(val, 'base64'), 'image/jpeg');
      return true;
    };
    // The value to keep in Redis for these bytes: their R2 address, or the base64 when R2 is not available.
    const storeVal = async (buf, ct) => {
      if (!buf || !buf.length || buf.length >= 800000) return null;
      if (r2Ready()) { const u = await r2PutShot(buf, ct || 'image/jpeg', _redis); if (u) return u; }
      return buf.toString('base64');
    };
    const pin = async (val) => {
      // The pin lives as long as its report (365 d for Marina's own roasts, 90 d otherwise: api/_retention.js).
      try {
        if (pinKey && _redis && val) {
          let left = -2; try { left = await _redis.ttl('roast:report:' + reportId); } catch (e) {}
          await _redis.set(pinKey, val, { ex: followReportTtl(left) });
        }
      } catch (e) {}
    };
    // A frozen per-report copy wins over the url cache and the live render, and is served even if the
    // key is now unset (the pin is a stored image, independent of the current key).
    try {
      if (pinKey && _redis) {
        let pinned = await _redis.get(pinKey);
        // An older pin still holding base64 moves to R2 the first time its report is opened again.
        if (pinned && typeof pinned === 'string' && !/^https?:/.test(pinned) && r2Ready()) {
          const moved = await storeVal(Buffer.from(pinned, 'base64'), 'image/jpeg');
          if (moved && /^https:/.test(moved)) { pinned = moved; try { await _redis.set(pinKey, moved, { keepTtl: true }); } catch (e) {} }
        }
        if (pinned && typeof pinned === 'string' && sendStored(pinned)) return;
      }
    } catch (e) { /* miss -> render/cache */ }
    // v2: v1 may hold a bot-wall page (Cloudflare "Performing security verification") rendered as if it
    // were the site, so those entries are orphaned rather than served again.
    const cacheKey = 'shot:v2:' + target.toString();
    const blockedKey = 'shot:blocked:' + target.toString();
    // A site that bot-walls our renderer has no honest screenshot: answer 404 so the report shows its
    // "Open <url>" fallback card instead of a challenge page that reads as the real landing.
    const sendBlocked = () => { res.setHeader('Cache-Control', 'public, max-age=3600'); return res.status(404).json({ error: 'blocked_by_site' }); };
    try { if (_redis && await _redis.get(blockedKey)) return sendBlocked(); } catch (e) {}
    try {
      if (_redis) {
        const hit = await _redis.get(cacheKey);
        if (hit && typeof hit === 'string') {
          // first view of this report freezes the current render to its id (an R2 address is shared, not copied)
          let val = hit;
          if (!/^https:/.test(hit) && r2Ready()) {
            const moved = await storeVal(Buffer.from(hit, 'base64'), 'image/jpeg');
            if (moved && /^https:/.test(moved)) { val = moved; try { await _redis.set(cacheKey, moved, { keepTtl: true }); } catch (e) {} }
          }
          await pin(val);
          if (sendStored(val)) return;
        }
      }
    } catch (e) { /* miss -> render */ }
    // ScreenshotOne first, then Cloudflare, then Microlink, thum.io last (see api/_shot.js).
    // Only a real image is cached and pinned; a total failure is answered with no-store so the
    // next open of the report asks again instead of keeping "no screenshot".
    const r = await renderShot(target.toString(), { deadlineMs: 50000, allowThumio: true, redis: _redis });
    if (r.walled) {
      try { if (_redis) await _redis.set(blockedKey, '1', { ex: 60 * 60 * 6 }); } catch (e) {}
      return sendBlocked();
    }
    if (r.buf) {
      const val = await storeVal(r.buf, r.ct);
      try { if (_redis && val) await _redis.set(cacheKey, val, { ex: 60 * 60 * 24 * 30 }); } catch (e) {}
      await pin(val); // freeze this fresh render to the report id too
      return sendImg(r.buf, r.ct);
    }
    if (r.redirect) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Location', r.redirect);
      return res.status(302).end();
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({ error: 'render_failed' });
  }

  /* Company-logo resolver + proxy (GET /api/icp?logo=<domain>). The real logo of a company is the
     one it declares on its OWN site (apple-touch-icon / schema.org logo / favicon); the browser can't
     read another domain's HTML because of CORS, so the board calls this instead. We resolve the
     ordered candidate list (declared-on-site first, Logo.dev + Google favicon as safety net), fetch
     the first that yields a real image, and re-serve the bytes from our own origin so hotlink
     protection and ad-blockers can't drop it. The winning URL is cached per domain (30d), so it's one
     fetch after the first hit. Folded into this function to stay under the Hobby 12-function cap. */
  if (req.method === 'GET' && req.query && req.query.logo !== undefined) {
    const domain = normDomain(Array.isArray(req.query.logo) ? req.query.logo[0] : req.query.logo);
    if (!domain) return res.status(400).json({ error: 'No domain' });
    const winKey = 'logo:winner:v2:' + domain; // v2: re-resolve now that Logo.dev ranks above a tiny declared favicon (v1 cached the favicon winner)
    const tryFetch = async (u) => {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 8000);
      try {
        const up = await fetch(u, { signal: c.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36', Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' } });
        if (!up.ok) return null;
        const ct = up.headers.get('content-type') || '';
        if (!/^image\//i.test(ct)) return null;
        const buf = Buffer.from(await up.arrayBuffer());
        if (buf.length < 100) return null; // 1x1 tracker / empty placeholder
        return { buf, ct };
      } catch (e) { return null; } finally { clearTimeout(t); }
    };
    const serve = (img) => {
      res.setHeader('Content-Type', img.ct);
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400');
      return res.status(200).send(img.buf);
    };
    /* Logos from R2 (Marina, 3 dic 2026, adroast-1203-cpu2): logos were the biggest CPU line on Vercel (~60% of
       the sampled function CPU), because every CDN miss downloaded the image from the company's site and re-sent
       the bytes. Now the first resolve stores the bytes in R2 once and later misses only read one Redis key and
       redirect there, like the landing screenshots. */
    const r2Key = 'logo:r2:v1:' + domain;
    const keep = async (img) => {
      if (!_redis || !r2Ready()) return;
      try { const u = await r2PutShot(img.buf, img.ct, _redis); if (u) await _redis.set(r2Key, u, { ex: 60 * 60 * 24 * 30 }); } catch (e) {}
    };
    try {
      if (_redis && r2Ready()) {
        try {
          const stored = await _redis.get(r2Key);
          if (stored && /^https:\/\//.test(stored)) {
            r2CountRead(_redis, stored);
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400');
            return res.redirect(302, stored);
          }
        } catch (e) {}
      }
      // Modo ahorro: un bot no dispara la resolucion de un logo nuevo (bajar la imagen del sitio y guardarla);
      // recibe el favicon de Google como cuando no se encuentra nada. Las personas siguen igual.
      if (NOT_HUMAN_UA.test(String((req.headers || {})['user-agent'] || '')) && await modoAhorro()) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.redirect(302, 'https://www.google.com/s2/favicons?sz=128&domain=' + domain);
      }
      // Fast path: a previously resolved winner for this domain.
      if (_redis) {
        try {
          const cached = await _redis.get(winKey);
          if (cached) { const img = await tryFetch(cached); if (img) { await keep(img); return serve(img); } }
        } catch (e) {}
      }
      const candidates = await logoCandidates(domain);
      for (const u of candidates) {
        const img = await tryFetch(u);
        if (img) {
          if (_redis) { try { await _redis.set(winKey, u, { ex: 60 * 60 * 24 * 30 }); } catch (e) {} }
          await keep(img);
          return serve(img);
        }
      }
      // Nothing resolved: redirect to the Google favicon so an <img> still shows something.
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.redirect(302, 'https://www.google.com/s2/favicons?sz=128&domain=' + domain);
    } catch (e) {
      return res.redirect(302, 'https://www.google.com/s2/favicons?sz=128&domain=' + domain);
    }
  }

  /* A finished board by GET (Marina, 2 dic 2026, adroast-1202-vercel2 opcion 2): the SAME ads-fetch handler,
     with the body read from the query string, so Vercel's CDN can keep a complete anonymous board for an hour
     and the next visitor gets it without running this function. Only the main ads-fetch return marks it
     cacheable, and only when nothing was bought, nothing is pending and nobody is signed in (see _cdnOk). */
  const _getBoard = req.method === 'GET' && !!req.query && req.query.action === 'ads-fetch';
  if (req.method !== 'POST' && !_getBoard) {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = _getBoard ? {
    action: 'ads-fetch',
    domain: String(req.query.domain || '').slice(0, 200),
    company: String(req.query.company || '').slice(0, 200),
    icp: String(req.query.icp || '').slice(0, 4000),
    metaPage: (() => { try { return req.query.metaPage ? JSON.parse(String(req.query.metaPage)) : null; } catch (e) { return null; } })(),
  } : req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  if (!body || typeof body !== 'object') body = {};

  // First-party VISIT beacon: who entered and by which door (homepage vs a shared board/roast link),
  // where they came from (referrer + UTM), which link, approx geo, and their email if signed in.
  // Public and best-effort: it must never block or error the page. Stored capped in Redis; the admin
  // reads it at /api/roast-view?action=visits.
  // Second beacon from the same page: the visitor stayed 10s visible, scrolled, clicked or typed.
  // Link scanners and crawl sweeps open the page and leave, so they never send it.
  if (body.action === 'engaged') {
    try {
      const h = req.headers || {};
      const vid = typeof body.vid === 'string' ? body.vid.slice(0, 40) : '';
      const path = typeof body.path === 'string' ? body.path.slice(0, 300) : '';
      if (_redis && vid && !NOT_HUMAN_UA.test(String(h['user-agent'] || ''))) {
        await _redis.lpush('visits:eng', JSON.stringify({ ts: Date.now(), vid, path }));
        await _redis.ltrim('visits:eng', 0, 9999);
      }
    } catch (e) {}
    res.setHeader('Cache-Control', 'no-store');
    return res.status(204).end();
  }

  /* Embudo (api/_funnel.js): los tres eventos que solo ve el navegador (click al CTA del board,
     Calendly abierto, llamada agendada). Mismo filtro que el beacon de visitas: ni Marina, ni el
     navegador marcado ar_notrack, ni bots. Lo demas del embudo lo cuenta el servidor. */
  if (body.action === 'funnel') {
    try {
      const h = req.headers || {};
      const ev = String(body.ev || '');
      const _noTrack = /(?:^|;\s*)ar_notrack=1(?:;|$)/.test(String(h.cookie || ''));
      if (_redis && FUNNEL_CLIENT_EVENTS.indexOf(ev) !== -1 && !_noTrack && !NOT_HUMAN_UA.test(String(h['user-agent'] || '')) && body.wd !== true) {
        let email = '';
        try {
          const tok = readSessionCookie(req);
          if (tok) { const s = await _redis.get('auth:session:' + tok); const sess = s ? (typeof s === 'string' ? JSON.parse(s) : s) : null; email = (sess && sess.email) || ''; }
        } catch (e) {}
        await funnelEv(_redis, ev, { slug: typeof body.slug === 'string' ? body.slug : '', vid: typeof body.vid === 'string' ? body.vid : '', email });
      }
    } catch (e) {}
    res.setHeader('Cache-Control', 'no-store');
    return res.status(204).end();
  }

  if (body.action === 'visit') {
    try {
      if (_redis) {
        const h = req.headers || {};
        const clean = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
        let email = '';
        try {
          const tok = readSessionCookie(req);
          if (tok) { const s = await _redis.get('auth:session:' + tok); const sess = s ? (typeof s === 'string' ? JSON.parse(s) : s) : null; email = (sess && sess.email) || ''; }
        } catch (e) {}
        // Never log the admin's own visits: they'd swamp the real signal. Skipped either when the
        // session is an admin email, or when this browser carries the ar_notrack cookie (set the first
        // time the admin opens /visits, so even logged-out browsing from that browser is excluded).
        const _selfAdmin = !!email && ADMIN_EMAILS.has(String(email).toLowerCase());
        const _noTrack = /(?:^|;\s*)ar_notrack=1(?:;|$)/.test(String((req.headers || {}).cookie || ''));
        const _marcarPersona = async () => {
          try {
            const ipv = String(h['x-real-ip'] || h['x-forwarded-for'] || '').split(',')[0].trim();
            if (ipv) await _redis.set('board:persona:' + Buffer.from(ipv).toString('base64url').slice(0, 24), 1, { ex: 1800 });
          } catch (e) {}
        };
        if (_selfAdmin || _noTrack) {
          if (!(NOT_HUMAN_UA.test(String(h['user-agent'] || '')) || body.wd === true)) await _marcarPersona();
          res.setHeader('Cache-Control', 'no-store'); return res.status(204).end();
        }
        // Not a person: declared crawlers (Ahrefs, GPTBot...), headless automation (Playwright),
        // the Claude app's built-in browser, and anything the page saw as navigator.webdriver.
        // They stay free to CRAWL the site (GEO needs them); they just don't count as visits.
        if (NOT_HUMAN_UA.test(String(h['user-agent'] || '')) || body.wd === true) { res.setHeader('Cache-Control', 'no-store'); return res.status(204).end(); }
        /* Marca de persona para el freno global de boards (Marina, 2 dic 2026: "si, pero para bots").
           Este aviso lo manda el navegador al cargar la pagina, antes de pedir los ads, y ya paso los
           filtros de arriba (no es crawler declarado, no es navegador automatizado). Un script que
           llama directo a la API para puntuar boards nunca lo manda. Dura 30 minutos por IP. */
        /* 2 dic 2026 (adroast-1202-vercel-2): vale para cualquier pagina, no solo /b/. Desde ahora lo que no
           parece persona se puntua en el lote de la noche, y quien arma su board desde la home tiene que
           seguir viendolo completo al instante. */
        await _marcarPersona();
        const u = (body.utm && typeof body.utm === 'object') ? body.utm : {};
        const rec = {
          ts: Date.now(),
          path: clean(body.path, 300),
          entry: clean(body.entry, 24),          // 'home' | 'board' | 'report' | 'other'
          slug: clean(body.slug, 160),           // company slug or report id the link points at
          ref: clean(body.ref, 400),             // document.referrer
          refHost: clean(body.refHost, 120),
          utm: { source: clean(u.source, 80), medium: clean(u.medium, 80), campaign: clean(u.campaign, 120), term: clean(u.term, 80), content: clean(u.content, 120) },
          vid: clean(body.vid, 40),              // first-party visitor id (localStorage)
          ret: !!body.ret,                       // returning visitor
          dev: clean(body.dev, 16),              // 'mobile' | 'desktop'
          ua: clean(h['user-agent'], 200),
          geo: { country: clean(h['x-vercel-ip-country'], 8), region: clean(h['x-vercel-ip-country-region'], 16), city: (() => { try { return decodeURIComponent(clean(h['x-vercel-ip-city'], 80)); } catch (e) { return clean(h['x-vercel-ip-city'], 80); } })() },
          email,
        };
        await _redis.lpush('visits:log', JSON.stringify(rec));
        if (rec.entry === 'board') await funnelEv(_redis, 'board_open', { slug: rec.slug, vid: rec.vid, email });
        await _redis.ltrim('visits:log', 0, 9999); // keep the last ~10k visits
      }
    } catch (e) {}
    res.setHeader('Cache-Control', 'no-store');
    return res.status(204).end();
  }

  /* Resolve the landing page an ad points to, server-side (POST { action:'ad-landing', plat,
     detailUrl, adId, body, dom }). The board can't read another domain's ad-library detail page in
     the browser (CORS), so it asks the server. Mechanism proven in the outreach-engine's
     check_landings: the click destination is the FIRST outbound href on the ad's own detail page
     (LinkedIn/Google), and when the page exposes none, a URL the advertiser printed in the ad copy.
     We NEVER assume the homepage: if nothing resolves, we return null and the board asks the user for
     it (Marina's rule). Result cached per ad (7d). Meta already carries its ctaUrl, so the board
     never calls this for Meta. */
  if (body.action === 'ad-landing') {
    const plat = String(body.plat || '').toLowerCase();
    const detailUrl = String(body.detailUrl || '').trim();
    const adId = String(body.adId || '').trim();
    const adBody = String(body.body || '');
    const cacheKey = adId ? 'adland:v3:' + plat + ':' + adId : null; // v3: re-resolve now that we unwrap redirect/tracker wrappers and drop bot-walls (v2 cached raw tracker URLs)
    // Hosts that are the ad PLATFORM's own site/CDN/chrome — never the landing page. We do NOT
    // exclude link shorteners (lnkd.in) or the advertiser's social pages: lnkd.in is the real click
    // destination the advertiser used and redirects to the landing (roast follows it). Mirrors the
    // outreach-engine's proven filter (linkedin.com/licdn.com), plus the Google Transparency chrome.
    // Platform chrome AND spec/infra domains: the browser-engine render includes inline SVG/markup
    // whose xmlns/href point at w3.org, schema.org, etc. Those are NEVER a landing page, so a naive
    // "first external href" would grab w3.org/2000/svg. Exclude them (same set roast.js gates on).
    const OWN = /(^|\.)(linkedin\.com|licdn\.com|google\.com|gstatic\.com|googlesyndication\.com|googleadservices\.com|doubleclick\.net|youtube\.com|adstransparency\.google\.com|w3\.org|schema\.org|purl\.org|xmlns\.com|ogp\.me|gmpg\.org|creativecommons\.org|example\.com|example\.org)$/i;
    const isLanding = (u) => { try { const x = new URL(u); return (x.protocol === 'https:' || x.protocol === 'http:') && /\./.test(x.hostname) && !OWN.test(x.hostname); } catch (e) { return false; } };
    const trim = (u) => String(u).replace(/[.,)\]]+$/, '');
    const fromHtml = (html) => { for (const m of String(html).matchAll(/href="(https?:\/\/[^"]+)"/gi)) { if (isLanding(m[1])) return m[1]; } return null; };
    const fromText = (t) => { for (const u of (String(t).match(/https?:\/\/[^\s<>"')]+/gi) || [])) { const c = trim(u); if (isLanding(c)) return c; } return null; };
    // --- Click-wrapper resolution. An ad's click destination is often a redirect/tracker, NOT the
    // landing. Unwrap the ones we can; drop the ones we can't (a bot-wall carries no destination in the
    // URL), so we never hand back a tracker stub to pre-fill or score as the advertiser's page. A real
    // page that merely blocks our fetch is KEPT (the roast's own landing gate handles unreadable), so
    // only CLEAR wrappers are dropped. Case in point: li.protechts.net/index.html?ts=... is a PerimeterX
    // bot sensor (no content, no destination) that was being served as Softlandia's landing.
    const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };
    const DEST_PARAMS = ['url', 'u', 'target', 'dest', 'destination', 'redirect', 'redirect_url', 'redirecturl', 'r', 'to', 'link'];
    const unwrapQuery = (u) => { try { const q = new URL(u).searchParams; for (const k of DEST_PARAMS) { const v = q.get(k); if (v && /^https?:\/\//i.test(v) && isLanding(v)) return trim(v); } } catch (e) {} return null; };
    const SENSOR_HOST = /(^|\.)(protechts\.net|perimeterx\.net|px-cdn\.net|px-cloud\.net|humansecurity\.com)$/i; // PerimeterX / HUMAN bot walls
    const SENSOR_BODY = /_pxparam|_pxappid|client\.protechts|window\._px\b|perimeterx|px-captcha|local sensor injection/i;
    const WRAPPED = (u) => { try { const x = new URL(u); return SENSOR_HOST.test(hostOf(u)) || /^(li|lnk|click|clk|go|track|trk|ad|ads|r|t|e|link|redir|redirect)\./i.test(x.hostname) || /\/(redirect|redir|click|r)(\/|$)/i.test(x.pathname) || (/^\/(index\.html)?$/i.test(x.pathname) && !!x.search) || DEST_PARAMS.some(k => x.searchParams.has(k)); } catch (e) { return false; } };
    const resolveTracker = async (u, depth = 0) => {
      if (!u || depth > 2) return u || null;
      const q = unwrapQuery(u); if (q) return resolveTracker(q, depth + 1);        // destination carried in the query
      if (SENSOR_HOST.test(hostOf(u))) return null;                                // bot-wall host, nothing to follow
      if (!WRAPPED(u)) return u;                                                    // looks like a real page: keep, don't fetch
      try {
        const c = new AbortController(); const tt = setTimeout(() => c.abort(), 6000);
        const r = await fetch(u, { redirect: 'follow', signal: c.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36', Accept: 'text/html,*/*' } });
        clearTimeout(tt);
        const finalUrl = r.url && r.url !== u ? r.url : null;
        const html = await r.text().catch(() => '');
        if (SENSOR_BODY.test(html)) return null;                                    // PerimeterX / sensor stub: unresolvable
        const mref = html.match(/http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'>]+)/i);
        const js = html.match(/(?:window\.)?location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)["']/i) || html.match(/location\.replace\(\s*["'](https?:\/\/[^"']+)["']/i);
        const lit = (mref && mref[1]) || (js && js[1]);
        if (lit && isLanding(lit)) return resolveTracker(trim(lit), depth + 1);     // meta/JS redirect to a real page
        if (finalUrl && isLanding(finalUrl) && hostOf(finalUrl) !== hostOf(u)) return trim(finalUrl); // HTTP-redirected to a real page
        const text = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (text.length < 40 && /<script/i.test(html)) return null;                 // script-only redirect/sensor stub
        return u;                                                                   // real content (or a page that blocks us): keep
      } catch (e) { return u; }                                                     // network hiccup: keep, never drop a real page
    };
    try {
      if (_redis && cacheKey) {
        try { const c = await _redis.get(cacheKey); if (c != null) { res.setHeader('Cache-Control', 'no-store'); return res.status(200).json({ landingUrl: c === '__none__' ? null : c, source: 'cache' }); } } catch (e) {}
      }
      let landing = null, source = null, definitive = false;
      // 1. The ad's own detail page: its first outbound href is the real click destination. Guard
      //    against a challenge/error shell (Jina hitting a Cloudflare 5xx, a "Failed to load" render):
      //    those carry bogus hrefs (e.g. cloudflare.com/5xx-error-landing) and must NOT be extracted
      //    or cached. Only a page that actually rendered is a definitive answer.
      if (detailUrl) {
        const html = await fetchHtmlViaJina(detailUrl);
        const broken = !html || html.length < 1500 || /just a moment|attention required|cloudflare ray|cf-ray|5xx-error-landing|\/error-landing|failed to load|enable javascript and cookies/i.test(html);
        if (html && !broken) {
          definitive = true;
          landing = fromHtml(html);
          if (landing) source = 'detail';
          else { const t2 = fromText(html); if (t2) { landing = t2; source = 'detail-text'; } }
        }
      }
      // 2. Fallback: a URL the advertiser printed in the ad copy (lead-gen ads expose no href). This
      //    is always a definitive read (it comes from data we already hold, not a live fetch).
      if (!landing && adBody) { const b = fromText(adBody); if (b) { landing = b; source = 'body'; definitive = true; } }
      // Unwrap/resolve redirect & tracker wrappers, and drop unresolvable bot-walls (PerimeterX etc.)
      // so we never hand back a tracker stub as the landing. A real page that only blocks our read is kept.
      if (landing) { const resolved = await resolveTracker(landing); if (!resolved) { landing = null; source = null; } else if (resolved !== landing) { landing = resolved; source = (source || 'detail') + '+resolved'; } }
      // Cache only a definitive result (found, or a real page that genuinely had none). A transient
      // fetch failure returns null WITHOUT caching, so the next click retries instead of asking for 7d.
      if (_redis && cacheKey && definitive) { try { await _redis.set(cacheKey, landing || '__none__', { ex: 60 * 60 * 24 * 7 }); } catch (e) {} }
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ landingUrl: landing, source: landing ? source : null });
    } catch (e) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ landingUrl: null, source: null });
    }
  }

  /* Cola del lote de la noche para boards de la web (adroast-1202-vercel-2), admin API key only. Devuelve
     los boards en cola; con `borrar` saca los que el motor ya puntuo. */
  if (body.action === 'boards-lote-cola') {
    if (!(await isAdminKey(req, _redis))) return res.status(403).json({ ok: false, error: 'admin only' });
    res.setHeader('Cache-Control', 'no-store');
    if (!_redis) return res.status(200).json({ ok: false, reason: 'no_redis' });
    try {
      const borrar = Array.isArray(body.borrar) ? body.borrar.map(String).slice(0, 500) : [];
      if (borrar.length) await _redis.hdel(LOTE_WEB_KEY, ...borrar);
      const h = (await _redis.hgetall(LOTE_WEB_KEY)) || {};
      const cola = Object.entries(h).map(([k, v]) => { let o = v; try { o = typeof v === 'string' ? JSON.parse(v) : v; } catch (e) {} return { key: k, ...(o || {}) }; });
      return res.status(200).json({ ok: true, borrados: borrar.length, cola });
    } catch (e) { return res.status(200).json({ ok: false, reason: String(e.message).slice(0, 120) }); }
  }

  /* R2 brake (Marina, 2 dic 2026; see api/_r2.js), admin API key only. r2-uso: usage against the free tier
     (contar:true lists the bucket and fixes the stored total, the weekly review). r2-limpiar: frees space
     down to 30%, modo 'huerfanas' (objects no board points to) or 'viejas' (oldest first). */
  if (body.action === 'r2-uso' || body.action === 'r2-limpiar') {
    if (!(await isAdminKey(req, _redis))) return res.status(403).json({ ok: false, error: 'admin only' });
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (body.action === 'r2-uso') return res.status(200).json({ ok: true, ...(await r2Usage(_redis, { contar: !!body.contar })) });
      return res.status(200).json(await r2Clean(_redis, { modo: body.modo === 'viejas' ? 'viejas' : 'huerfanas', token: body.token || null, hasta: body.hasta }));
    } catch (e) { return res.status(200).json({ ok: false, reason: String(e.message).slice(0, 120) }); }
  }

  /* Almacen (Marina, 3 dic 2026, adroast-1203-v4), admin API key only, called by the daily job on Marina's Mac.
     redis-uso: Upstash's memory against the free 250 MB (the job warns at 80%). respaldo: nightly copy of the
     data that cannot be rebuilt to R2 (api/_r2.js r2Backup). cpu-uso: the sampled processing log per kind of
     request (api/_usage.js), last `dias` days. */
  /* Interruptor del modo ahorro (ver modoAhorro). {action:'ahorro'} lo lee; {action:'ahorro', on:true|false} lo cambia. */
  if (body.action === 'ahorro') {
    if (!(await isAdminKey(req, _redis))) return res.status(403).json({ ok: false, error: 'admin only' });
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (body.on === true) await _redis.set('vercel:ahorro', '1', { ex: 60 * 60 * 24 * 14 });
      else if (body.on === false) await _redis.del('vercel:ahorro');
      _ahorro = { v: false, t: 0 };
      return res.status(200).json({ ok: true, ahorro: await modoAhorro(), env: process.env.AHORRO === '1' });
    } catch (e) { return res.status(500).json({ ok: false, error: String(e && e.message || e) }); }
  }
  if (body.action === 'redis-uso' || body.action === 'respaldo' || body.action === 'cpu-uso') {
    if (!(await isAdminKey(req, _redis))) return res.status(403).json({ ok: false, error: 'admin only' });
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (body.action === 'respaldo') return res.status(200).json(await r2Backup(_redis));
      if (body.action === 'cpu-uso') {
        const dias = Math.max(1, Math.min(14, Number(body.dias) || 3));
        const out = {};
        for (let i = 0; i < dias; i++) {
          const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
          try { out[d] = (await _redis.hgetall('cpu:day:' + d)) || {}; } catch (e) { out[d] = {}; }
        }
        return res.status(200).json({ ok: true, muestra: 10, dias: out });
      }
      const LIM = 250 * 1024 * 1024;
      const url = String(process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
      let info = '';
      try {
        const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + process.env.UPSTASH_REDIS_REST_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(['INFO']) });
        const j = await r.json(); info = String((j && j.result) || '');
      } catch (e) {}
      const num = (k) => { const m = info.match(new RegExp('^' + k + ':(\\d+)', 'm')); return m ? Number(m[1]) : null; };
      let keys = null; try { keys = await _redis.dbsize(); } catch (e) {}
      /* INFO used_memory on Upstash does not match the data size its console bills (5 MB against ~175 MB on
         3 dic 2026), so the size is estimated: MEMORY USAGE of 400 random keys, scaled to the key count.
         Rough (a few very big keys move it), good enough to warn at 80%. One script call. */
      let bytes = null, muestra = 0;
      try {
        const est = await _redis.eval("local t, n = 0, 0 for i = 1, tonumber(ARGV[1]) do local k = redis.call('RANDOMKEY') if k then t = t + (redis.call('MEMORY', 'USAGE', k) or 0) n = n + 1 end end return {t, n}", [], ['400']);
        muestra = Number(est && est[1]) || 0;
        if (muestra && keys) bytes = Math.round(Number(est[0]) / muestra * keys);
      } catch (e) {}
      return res.status(200).json({ ok: true, bytes, limite: LIM, pct: bytes != null ? Math.round(1000 * bytes / LIM) / 10 : null, keys, muestra, infoUsedMemory: num('used_memory') });
    } catch (e) { return res.status(200).json({ ok: false, reason: String(e.message).slice(0, 120) }); }
  }

  /* Batch API ICP, step 2 (admin API key only): the text the batch answered for an icpLote job goes through
     finishIcp, the live path's own parser, cleaner and cache write. No model call happens here. If somebody
     opened the board meanwhile and the live detection already cached an ICP, that one stays. */
  if (body.action === 'icp-commit') {
    if (!(await isAdminKey(req, _redis))) return res.status(403).json({ ok: false, error: 'admin only' });
    const jobId = String(body.jobId || '');
    if (!_redis || !/^[0-9a-f]{16}$/.test(jobId)) return res.status(200).json({ ok: false, reason: 'bad_job' });
    let job = null;
    try { const raw = await _redis.get(ICP_LOTE_KEY + jobId); job = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null; } catch (e) {}
    if (!job) return res.status(200).json({ ok: false, reason: 'job_expired_or_done' });
    if (typeof body.texto !== 'string') return res.status(200).json({ ok: false, reason: 'no_text' });
    if (body.usage) logClaudeUsage('icp-lote', MODEL, { usage: body.usage });
    try { await _redis.del(ICP_LOTE_KEY + jobId); } catch (e) { /* expires in 48h */ }
    try { if (await _redis.get(job.icpCacheKey)) return res.status(200).json({ ok: true, alreadyThere: true }); } catch (e) {}
    try {
      const fin = await finishIcp(body.texto, { ...job, refresh: false, redis: _redis });
      return res.status(200).json({ ok: fin.status === 200, written: !!(fin.status === 200 && fin.json.company && !fin.json.icp_unknown), icp: fin.json });
    } catch (e) { return res.status(200).json({ ok: false, reason: 'parse: ' + String(e.message).slice(0, 80) }); }
  }

  /* Batch API pre-scoring, step 2 (admin API key only; see prescorePrepare in _adlibrary.js). The outreach
     engine ran the requests prepare handed it through the Batch API and posts the answers here; they go
     through the live scorer's own parser into the same adscore keys. No model call happens here. */
  if (body.action === 'prescore-commit') {
    if (!(await isAdminKey(req, _redis))) return res.status(403).json({ ok: false, error: 'admin only' });
    return res.status(200).json(await prescoreCommit(String(body.jobId || ''), body.results, _redis));
  }

  // Ad Library dashboard (real ad creatives, free) is served from this same function to stay
  // under the Hobby 12-function cap. It carries no url, so handle it before normalizeUrl
  // (which requires one). Pulls LinkedIn (Jina) + Google (Ads Transparency RPC) in parallel,
  // scores them together, returns one merged list.
  if (body.action === 'ads-fetch') {
    /* Two-layer cache so the board is real-time on WHICH ads are live, while spending model
       tokens only on genuinely new creatives:

       Layer A — the raw creative LIST (`ads:pull:<domain>`). Pulling the list is FREE (Jina /
       Google RPC / Meta API, no LLM), so we cache it only briefly: long enough not to hammer
       Jina's rate limit, short enough that a creative the advertiser ADDS or REMOVES surfaces
       within ~90min. This is the "is the account still the same?" check the board needs — done
       without any tokens.

       Layer B — the per-creative SCORE (`adscore:<icpHash>:<creativeSig>`, handled in
       scoreAdsCached, 30d TTL). After re-pulling the list we only send creatives we've never
       scored to the model; unchanged ones reuse their cached score (0 tokens), removed ones are
       just gone. So refreshing the list is nearly free even though the list itself is current.

       refresh:true (the 'change'/Retry buttons) bypasses Layer A only: it re-pulls the LIST so
       added/paused ads surface, but scoring stays incremental (only new creatives are scored, old
       ones keep their cached score). A full re-score from scratch would blow Vercel's 60s limit with
       the Sonnet scorer, so it is never forced; a changed ICP re-scores on its own via the icpHash. */
    const domKey = String(body.domain || body.company || '').trim().toLowerCase().replace(/[^a-z0-9.]/g, '');
    setUsageBoard(domKey); // spend per board, read with /api/roast-view?action=usage&boards=1
    /* Junk slugs from a scraper that concatenates a missing variable: the 17 Nov visits briefing
       logged one hitting `/b/<domain>undefined` over and over. There is no such company, so a pull
       and an ICP detection would be bought for nothing. Answer empty and free. */
    if (/undefined$|^undefined/.test(domKey)) {
      return res.status(200).json({ ok: true, ads: [], sources: {}, notes: {}, fresh: { checked: Date.now(), checkedAt: null, stale: true, listCached: false, count: 0, scoredNew: 0, reused: 0, pending: 0, junk: true } });
    }
    const pullKey = 'ads:pull:v8:' + domKey; // v8: capture the advertiser's /company/<vanity> per card so the exact-homonym guard can drop a same-named different company's ads. v7: template-campaign variants kept + scored, folded to the worst after scoring
    const wantScore = !!body.icp; // the board always sends the ICP; display-only calls don't
    // Batch pre-scoring, step 1 (admin API key only): run the normal list pull, then answer with the Batch
    // requests for the creatives that are not scored yet INSTEAD of scoring them here. Never reaches a
    // live scorer call: the `only` branches below score inline, so they are refused for this mode.
    const prescoreOk = body.prescore === 'prepare' && wantScore && !body.only;
    const prescoreAdmin = prescoreOk && await isAdminKey(req, _redis);
    if (body.prescore && !prescoreAdmin) return res.status(prescoreOk ? 403 : 400).json({ ok: false, error: 'prescore needs prescore:"prepare", an icp, no "only" and an admin API key' });
    const refresh = !!body.refresh;
    // A company's live ads barely change day-to-day, and pulling them costs money/rate-limit (Jina).
    // So we DON'T re-pull on every visit: we keep the last successful pull durably (30d) and SHOW it
    // instantly. We only go live when the user hits Refresh, or the copy is older than a week (a soft
    // weekly re-check). And if a live pull fails, we keep showing the last copy — never an error or a
    // blank/sample board. `_checkedAt` on the cached object drives the "checked X ago" freshness.
    const FRESH_MS = 7 * 24 * 60 * 60 * 1000; // re-check at most ~once a week on entry
    const CACHE_TTL = 60 * 60 * 24 * 30;      // keep the last pull for 30 days (durable "last seen")

    // Load whatever we last saw for this company (any age).
    let cachedCopy = null;
    if (_redis && domKey) {
      try { const raw = await _redis.get(pullKey); cachedCopy = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null; } catch (e) {}
      if (!(cachedCopy && cachedCopy.ads && cachedCopy.ads.length)) cachedCopy = null;
    }
    // Last copy from an OLDER cache version, used only to carry a platform forward when a live pull
    // misses it. Without this, every cache-version bump (v7 -> v8) made the next pull start from
    // nothing, and a flaky LinkedIn read at that moment left the board Google-only for a week
    // (Palo Alto Networks, 5 oct). Never shown as fresh on its own; the ownership guards below
    // still run over it.
    let prevCopy = cachedCopy;
    if (!prevCopy && _redis && domKey) {
      for (const v of ['v7', 'v6']) {
        try {
          const raw = await _redis.get('ads:pull:' + v + ':' + domKey);
          const o = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
          if (o && Array.isArray(o.ads) && o.ads.length) { prevCopy = o; break; }
        } catch (e) {}
      }
    }
    const cacheAge = (cachedCopy && cachedCopy._checkedAt) ? (Date.now() - cachedCopy._checkedAt) : Infinity;
    // A LinkedIn creative can carry a signed image link with a real expiry (`e=<unix seconds>`; most use
    // 2147483647, i.e. never). Once it passes, the image proxy gets a 403 and the card shows no creative
    // (QA 27 nov: augury/sectigo LinkedIn 502s). Treat such a list as due for a re-pull, but at most once
    // a day so a library that keeps handing back old links can't make every open re-pull.
    const _imgExpired = (a) => { const m = /[?&]e=(\d{9,10})(?:&|$)/.exec(String((a && a.img) || '')); return !!m && Number(m[1]) < 2147483647 && Number(m[1]) * 1000 < Date.now(); };
    /* Sectigo, 3 dic 2026 (QA: 24 image 502s on /b/sectigo.com/linkedin): a visitor the cached path serves (bot,
       revisor, over the hourly limit) never triggers the re-pull above, so the board kept handing out signed
       LinkedIn links past their expiry and every one became a failed image request. If the link is dead and
       no stored copy was kept while it still worked (the 'img:' pointer the image proxy writes), drop the image
       and keep the copy: the card shows the ad as text instead of an empty frame or a broken request. */
    const _sinImgVencida = async (ads) => {
      try {
        const dead = (ads || []).filter(a => (a.plat || '') === 'LinkedIn' && _imgExpired(a));
        if (!dead.length || !_redis) return ads;
        const keys = dead.map(a => { try { return 'img:' + crypto.createHash('sha256').update(new URL(a.img).toString()).digest('hex').slice(0, 32); } catch (e) { return 'img:x'; } });
        const vals = await _redis.mget(...keys);
        const sinCopia = new Set(dead.filter((a, i) => !(vals && vals[i])));
        if (!sinCopia.size) return ads;
        return ads.map(a => sinCopia.has(a) ? { ...a, img: null, imgVencida: true } : a);
      } catch (e) { return ads; }
    };
    const _liAge = cachedCopy ? Date.now() - (cachedCopy._liAt || cachedCopy._checkedAt || 0) : 0;
    const _hasDeadImg = !!cachedCopy && _liAge > 24 * 60 * 60 * 1000 && (cachedCopy.ads || []).some(a => (a.plat || '') === 'LinkedIn' && _imgExpired(a));
    const cacheFresh = !!cachedCopy && cacheAge < FRESH_MS;
    // Admin-only manual RE-SCORE: re-run the risk score on an already-pulled board on demand (the button
    // Marina sees). Uses the cached ad LIST (no re-pull) and forces a fresh score of every creative in
    // one call. Gated to admin so a prospect viewing a shared board can't trigger expensive re-scores.
    const adminRescore = !!body.rescore && await icpIsAdmin(req, _redis);

    /* Bots & link-preview crawlers (facebookexternalhit, embedly, lighthouse, headless, Claude/,
       Electron/, python/curl, etc.) hit ads-fetch the same way a person does, but they never buy and a
       shared-board preview card is built from the page's static OG meta, not from this scored JSON. So
       we NEVER spend scorer tokens on them: serve the last board we have as-is (0 tokens, no re-pull, no
       scoring), or an empty board if we've never pulled this company. `pending:0` stops the client loop
       from re-calling. Admin re-score is exempt. Measured 2026-11-16: web-bot was ~15% of AdRoast spend
       (100 board-score calls / 3 days), pure waste since a bot can't convert. */
    const _isBot = NOT_HUMAN_UA.test(String((req.headers || {})['user-agent'] || ''));
    /* The User-Agent gate above only catches a crawler that admits to being one, and a disguise costs
       nothing to put on: measured 2026-11-18, one visitor sending a plain Firefox-on-Windows UA opened
       14 different boards in 49 seconds, 3.3 s apart, with no scroll and no click, and 78 of the 196
       board visits in five days (40%) never interacted at all, several of them from Microsoft, Amazon
       and Google datacenters. Behaviour cannot be disguised the way a header can, so count distinct
       boards per visitor per hour and, past the limit, fall into the same cached-and-free path the
       declared bots already take. This is NOT a spending cap: nothing is blocked, the board still
       opens with every creative we already paid to score, only the fresh buying stops. A prospect
       opens the single board we linked them and never comes near the limit; a signed-in account is
       exempt, and so is anything with an API key, which is how the outreach engine calls in. */
    const BOARDS_POR_HORA = 5;
    const BOARDS_ANON_POR_HORA = 12; // freno global para lo que no parece persona, ver abajo
    let _toomany = false, _needHuman = false, _aLote = false;
    const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET_KEY || '';
    const TURNSTILE_SITE = process.env.TURNSTILE_SITE_KEY || '';
    if (!_isBot && wantScore && _redis && domKey) {
      try {
        const h = req.headers || {};
        const ip = String(h['x-real-ip'] || h['x-forwarded-for'] || '').split(',')[0].trim();
        const logueado = !!readSessionCookie(req);
        /* An API key is an account, admin or paying, and it is also how the outreach engine asks for
           boards: a discovery run walks dozens of companies from one IP in minutes, so the limit was
           starving exactly the caller it was never meant to touch. Measured 2026-11-18 at 13:45, hours
           after the limit shipped: tarjetas_cron got Basware back with 10 ads and 0 of them scored, and
           cast.ai, which had been returning reused 18, came back bot:true and reused 0. A key that does
           not resolve to an account earns no exemption. */
        const conClave = await conClaveDeCuenta(req, _redis);
        if (ip && !logueado && !conClave) {
          const kv = 'board:ritmo:' + Buffer.from(ip).toString('base64url').slice(0, 24);
          const vistos = await _redis.sadd(kv, domKey);
          if (vistos === 1) await _redis.expire(kv, 3600);
          const n = await _redis.scard(kv);
          _toomany = n > BOARDS_POR_HORA;
        }
        /* Freno global (Costos, 30 nov 2026; aprobado por Marina el 27 nov como "recorte 1"). El tope
           por IP no ve a quien cambia de IP en cada pedido: el 26 nov `web` pidio puntaje fresco para
           189 empresas distintas (250 pedidos, 6,34 USD) contra 6 empresas en un dia normal (25 nov),
           y en 14 dias `web` fue el 58% del gasto de AdRoast. Asi que ademas se cuentan los boards
           DISTINTOS que piden puntaje fresco sin cuenta ni clave en la hora (UTC, en punto), de todos
           los visitantes juntos. Pasado el tope, un board NUEVO de esa hora cae en el mismo camino gratis
           que los bots: abre con todo lo ya pagado y no compra puntajes. Un board que ya entro en la
           hora sigue puntuando normal, asi que el que esta mirando uno no ve cortarse la carga a mitad.
           No es tope de gasto: nada se bloquea, y cuentas, claves (el motor) y admin no cuentan. */
        /* 2 dic 2026, Marina: el freno global es "para bots", no para personas. Persona = este mismo
           navegador mando el aviso de visita de un board en los ultimos 30 minutos (ver
           'board:persona:' en action 'visit') Y el pedido trae los encabezados que pone un navegador
           real en un fetch de la propia pagina (sec-fetch-site same-origin). A una persona solo la
           sigue limitando el tope por IP de arriba (5 boards distintos por hora), que alguien mirando
           el board que le mandaron nunca toca. El freno global queda para lo demas: scripts contra la
           API, navegadores automatizados, barridos que cambian de IP. Cuentas, claves (el motor,
           renovar_geo) y admin siguen exentos como antes. */
        let _persona = false;
        if (!_toomany && !logueado && !conClave && ip && String(h['sec-fetch-site'] || '') === 'same-origin') {
          try { _persona = !!(await _redis.get('board:persona:' + Buffer.from(ip).toString('base64url').slice(0, 24))); } catch (e) {}
        }
        if (!_toomany && !logueado && !conClave && !_persona) {
          const hora = new Date().toISOString().slice(0, 13);
          const kg = 'board:anon:hora:' + hora;
          const ya = await _redis.sismember(kg, domKey);
          if (!ya) {
            if ((await _redis.scard(kg)) >= BOARDS_ANON_POR_HORA) {
              _toomany = true;
              const kf = 'board:anon:frenados:' + hora.slice(0, 10);
              await _redis.hincrby(kf, hora.slice(11, 13), 1);
              await _redis.expire(kf, 60 * 60 * 24 * 30);
            } else {
              await _redis.sadd(kg, domKey);
              await _redis.expire(kg, 2 * 3600);
            }
          }
          /* Lote de la noche (Marina, 2 dic 2026, adroast-1202-vercel-2: "si, tambien los de la web... solo si
             son bots"). Lo que no parece persona ya no compra puntajes en vivo: ve lo ya pagado y su board
             entra en la cola que el motor puntua de noche por la Batch API, a mitad de precio. Solo entra lo
             que antes se puntuaba en vivo (dentro del freno de la hora), asi que el volumen no sube: baja el
             precio. Una persona real (aviso de visita de su navegador) sigue al instante, como siempre. */
          if (!_toomany && body.domain && body.company) {
            _toomany = true; _aLote = true;
            try {
              if ((await _redis.hlen(LOTE_WEB_KEY)) < LOTE_WEB_MAX) {
                await _redis.hsetnx(LOTE_WEB_KEY, domKey, JSON.stringify({ domain: String(body.domain).slice(0, 120), company: String(body.company).slice(0, 120), ts: Date.now() }));
              }
            } catch (e) {}
          }
        }
        /* Navegador real (Turnstile invisible de Cloudflare, Costos 30 nov 2026). En la ultima semana
           casi todas las aperturas de /b/ vinieron de centros de datos (Ashburn, Council Bluffs,
           Boydton...) con UA de Chrome falso, y el 26 nov hubo 250 pedidos de puntaje con 7 beacons:
           ni el porton por UA ni los topes de arriba los ven. Antes de COMPRAR puntajes para alguien
           sin cuenta ni clave, el board tiene que mandar un token de Turnstile que se valida aca. Sin
           token valido sirve lo ya pagado (el camino de bots) y avisa `fresh.human` con la sitekey para
           que el navegador saque el token y vuelva a pedir. Un token vale una vez, asi que al validarlo
           la IP queda marcada como humana una hora y las vueltas del puntaje progresivo no lo piden de
           nuevo. Falla cerrado para el gasto: si Cloudflare no contesta, se sirve lo cacheado. Apagado
           mientras falten TURNSTILE_SECRET_KEY y TURNSTILE_SITE_KEY en Vercel. */
        if (!_toomany && !logueado && !conClave && TURNSTILE_SECRET && TURNSTILE_SITE) {
          _needHuman = true; // hasta probar lo contrario: si algo tropieza aca, no se compra nada
          const kh = 'board:humano:' + Buffer.from(ip || 'sin-ip').toString('base64url').slice(0, 24);
          if (ip && (await _redis.get(kh))) _needHuman = false;
          else {
            let humano = false;
            const tok = typeof body.human === 'string' ? body.human.slice(0, 2048) : '';
            if (tok) {
              try {
                const fd = new URLSearchParams({ secret: TURNSTILE_SECRET, response: tok });
                if (ip) fd.set('remoteip', ip);
                const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
                const vr = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: fd, signal: ctl.signal }).then(r => r.json()).finally(() => clearTimeout(t));
                humano = !!(vr && vr.success);
              } catch (e) { humano = false; }
            }
            if (humano) { _needHuman = false; if (ip) await _redis.set(kh, 1, { ex: 3600 }); }
            else _toomany = true;
          }
        }
      } catch (e) { _toomany = false; } // medir nunca niega el board
      if (_needHuman) _toomany = true; // el chequeo de humano falla cerrado aunque Redis tropiece despues
    }
    /* Revisor de boards (adroast-qa/qa.py; Marina, 3 dic 2026, adroast-1203-1: "x tokens en vez de api no? api no").
       It must see a board exactly as a visitor does, with every score already paid for, and never buy one:
       the same free cached path as a bot, but answered without the bot mark so the review can judge it.
       Nothing to protect behind it (a bot already gets this exact answer), so no key is needed. */
    const _revisor = String((req.headers || {})['x-adroast-revisor'] || '') === '1';
    if (_revisor) res.setHeader('Cache-Control', 'no-store');
    if ((_isBot || _toomany || _revisor) && !adminRescore && !prescoreAdmin && wantScore) {
      if (cachedCopy) {
        let _botAds = dedupeBoardAds(collapseTemplateGroups(dropJunkCreatives(cachedCopy.ads || [])));
        // Attach every score already paid for (free: one mget, no model call), so the saved board reads
        // the same as it does for a person, instead of a grid of "Not scored yet".
        if (body.icp && !icpIsUnknown(body.icp)) {
          try {
            const _scB = await scoreAdsCached(_botAds, body.icp, _redis, { cacheOnly: true });
            _botAds = dedupeBoardAds(dropJunkCreatives(_scB.ads).filter(a => a.flag !== 'capture_fail' && !a._captureFail));
          } catch (e) {}
        }
        _botAds = await _sinImgVencida(_botAds);
        // The saved copy's per-platform counts can name ads this list no longer carries (a platform
        // merged in later, or dropped as junk here). Report what is actually served, so a platform tab
        // never opens onto "No ads on this platform" next to a count of 2 (onit.security/google, QA 26 nov).
        const _botCnt = (k) => _botAds.filter(a => String(a.plat || '').toLowerCase() === k).length;
        const _botTot = { linkedin: _botCnt('linkedin'), google: _botCnt('google'), meta: _botCnt('meta') };
        return res.status(200).json({ ...cachedCopy, totals: _botTot, sources: { ...(cachedCopy.sources || {}), ..._botTot }, ads: _botAds, fresh: { checked: Date.now(), checkedAt: cachedCopy._checkedAt || null, stale: cacheAge >= FRESH_MS, listCached: true, count: _botAds.length, scoredNew: 0, reused: 0, pending: 0, bot: !_revisor, ...(_revisor ? { revisor: true } : {}), ...(_aLote ? { lote: true } : {}), ...(_needHuman ? { human: TURNSTILE_SITE } : {}) } });
      }
      return res.status(200).json({ ok: true, ads: [], sources: {}, notes: {}, fresh: { checked: Date.now(), checkedAt: null, stale: true, listCached: false, count: 0, scoredNew: 0, reused: 0, pending: 0, bot: !_revisor, ...(_revisor ? { revisor: true } : {}), ...(_aLote ? { lote: true } : {}), ...(_needHuman ? { human: TURNSTILE_SITE } : {}) } });
    }

    // LinkedIn-only retry: Google and the ICP are already done, so "Retry LinkedIn" should re-pull ONLY
    // LinkedIn and merge it with the cached Google/Meta — not redo everything. Needs a cached copy to
    // merge into; without one we fall through to a normal full pull.
    /* Dead LinkedIn image links on an otherwise fresh list: re-read ONLY LinkedIn (Jina, ~20-30s) and
       merge it into the saved list, instead of the full LinkedIn + Google + Meta pull, which with a
       45s Meta run inside a 60s function timed out (QA 28 nov: damani 72s, sectigo 67s, 504).
       `_liAt` marks the attempt either way, so a library that keeps serving old links costs at most
       one LinkedIn read a day. Bots and the hourly limit never get here (they returned above). */
    let _liRetried = false;
    /* Lista fija mientras se arma la tanda (Marina, costos-1205-1, 6 dic 2026): el prepare del motor deja
       `ads:prepfijo:<dominio>` 48 h, y mientras exista las llamadas con clave admin (el motor) no releen
       LinkedIn por imagenes vencidas. Antes la vuelta que seguia al prepare traia otros creativos (okta,
       aprimo, envoy, coad, sentry, redpoints) y esos se pagaban enteros fuera del lote. Las personas siguen
       igual: para ellas la relectura no cambia. */
    const _prepFijo = async () => {
      try { return !!(_redis && domKey && await _redis.get('ads:prepfijo:' + domKey) && await isAdminKey(req, _redis)); } catch (e) { return false; }
    };
    if (cacheFresh && _hasDeadImg && wantScore && !adminRescore && !prescoreAdmin && !body.only && !(await _prepFijo())) {
      _liRetried = true;
      try {
        const liPull = await fetchLinkedInAds({ company: body.company, domain: body.domain, limit: 12 }).catch(() => ({ ok: false, ads: [] }));
        const gotLi = !!(liPull.ok && liPull.ads && liPull.ads.length);
        const nonLi = (cachedCopy.ads || []).filter(a => (a.plat || '') !== 'LinkedIn');
        const liAds = gotLi ? liPull.ads : (cachedCopy.ads || []).filter(a => (a.plat || '') === 'LinkedIn');
        cachedCopy = { ...cachedCopy, ads: [...liAds, ...nonLi], sources: { ...(cachedCopy.sources || {}), linkedin: liAds.length }, _liAt: Date.now() };
        if (_redis && domKey) { try { await _redis.set(pullKey, JSON.stringify(cachedCopy), { ex: CACHE_TTL }); } catch (e) {} }
      } catch (e) {}
    }

    if (refresh && body.only === 'linkedin' && cachedCopy) {
      const liPull = await fetchLinkedInAds({ company: body.company, domain: body.domain, limit: 12 }).catch(() => ({ ok: false, ads: [] }));
      const gotLi = !!(liPull.ok && liPull.ads && liPull.ads.length);
      const nonLi = (cachedCopy.ads || []).filter(a => (a.plat || '') !== 'LinkedIn');
      const liAds = gotLi ? liPull.ads : (cachedCopy.ads || []).filter(a => (a.plat || '') === 'LinkedIn'); // keep last-seen if still blocked
      const merged = {
        ok: true, ads: [...liAds, ...nonLi],
        sources: { ...(cachedCopy.sources || {}), linkedin: liAds.length },
        notes: { ...(cachedCopy.notes || {}), linkedin: gotLi ? 'ok' : (liPull.reason || 'no_ads'), linkedin_apify: liPull._apify || null },
        _checkedAt: Date.now(),
        _metaAt: cachedCopy._metaAt,
      };
      // Keep the 1-Meta-per-board scoring cap on a LinkedIn retry too: send LinkedIn/Google + only the
      // first Meta ad to the scorer, and carry the extra (greyed) Meta ads along UNSCORED, exactly as the
      // full board does. Without this, a retry would score the greyed Meta extras the main path holds back.
      const _mRetry = merged.ads.filter(a => (a.plat || '') === 'Meta');
      const _toScoreRetry = [...merged.ads.filter(a => (a.plat || '') !== 'Meta'), ..._mRetry.slice(0, 1)];
      const scM = await scoreAdsCached(_toScoreRetry, body.icp, _redis, { force: false, limit: 3 });
      const mergedAll = dropJunkCreatives(scM.ads).concat(_mRetry.slice(1)); // keep every template variant in the cache; collapse only what we return
      merged.ads = collapseTemplateGroups(mergedAll);
      if (_redis && domKey) { try { await _redis.set(pullKey, JSON.stringify({ ...merged, ads: mergedAll }), { ex: CACHE_TTL }); } catch (e) {} }
      return res.status(200).json({ ...merged, fresh: { checked: Date.now(), checkedAt: merged._checkedAt, stale: false, listCached: false, count: merged.ads.length, scoredNew: scM.scoredNew, reused: scM.reused, pending: scM.pending, scoreError: scM.scoreError || null, rateLimited: !!scM.rateLimited } });
    }

    // Progressive first paint: a cold board's slow part is LinkedIn (Jina, ~30s); Google is fast (~3s).
    // On a fresh open the client asks for `only:'google'` FIRST so the board paints in seconds, then
    // does the normal full pull (LinkedIn included) behind it. This branch pulls + scores ONLY Google
    // and does NOT write the pull cache (the follow-up full pull writes the authoritative merged set),
    // so it never masks LinkedIn from the next pull. Per-creative scores ARE cached, so the full pull
    // reuses them for free.
    if (body.only === 'google') {
      const gg = await fetchGoogleAds({ domain: body.domain, company: body.company, limit: 12 }).catch(() => ({ ok: false, ads: [] }));
      const gads = dropJunkCreatives(gg.ads || []);
      if (!gads.length) return res.status(200).json({ ok: false, ads: [], _fast: true });
      if (!wantScore) return res.status(200).json({ ok: true, ads: gads, sources: { google: gads.length }, notes: { google: 'ok' }, _fast: true });
      const scG = await scoreAdsCached(gads, body.icp, _redis, { force: false, limit: 6 });
      const scGads = dropJunkCreatives(scG.ads);
      return res.status(200).json({ ok: true, ads: scGads, sources: { google: scGads.length }, notes: { google: 'ok' }, _fast: true, fresh: { checked: Date.now(), checkedAt: null, stale: false, listCached: false, count: scGads.length, scoredNew: scG.scoredNew, reused: scG.reused, pending: scG.pending, scoreError: scG.scoreError || null, rateLimited: !!scG.rateLimited } });
    }

    // Meta is pulled INLINE now (in fetchAllAds, alongside LinkedIn and Google) -- no button, no sign-in,
    // and no Meta-only refresh: it rides the board's own weekly cadence (Layer A) like the other two. The
    // free footprint pre-filter inside fetchAllAds needs the Pixel / Facebook page / social handles read
    // off the advertiser's own site during the ICP build. The client sends `metaPage` on the full pull;
    // for a server render (crawler, og-image) that has no client, fall back to the domain-keyed GEO record.
    let metaPage = (body.metaPage && typeof body.metaPage === 'object') ? body.metaPage : null;
    if (!metaPage && _redis && domKey) {
      try { const g = await _redis.get('geo:icp:' + domKey); const go = g ? (typeof g === 'string' ? JSON.parse(g) : g) : null; metaPage = (go && go.metaPage) || null; } catch (e) {}
    }
    // AUTO-MIGRATE the Meta footprint. Boards whose ICP was cached before extractMetaPage existed have no
    // metaPage -- not in the cached ICP the client echoes back, not in the stored geo:icp record -- so the
    // footprint gate would skip Meta on them FOREVER (meta_tried:false, no_meta_footprint), with no re-detect.
    // When we have no footprint, re-read it straight from the site HTML (we fetch that HTML during an ICP
    // build anyway; here once, only when it is missing) and persist it back into geo:icp so later opens are
    // free. Fixes every old board on its next open/refresh, not just Damani. A footprint already present
    // (new boards) returns immediately -- no fetch. Only called when we are about to pull Meta live.
    const ensureFootprint = async () => {
      if (metaHasFootprint(metaPage) || !body.domain) return;
      try {
        const _siteUrl = /^https?:\/\//i.test(String(body.domain)) ? String(body.domain) : 'https://' + String(body.domain).replace(/^www\./i, '');
        const _site = await fetchSite(_siteUrl);
        if (_site && metaHasFootprint(_site.metaPage)) {
          metaPage = _site.metaPage;
          if (_redis && domKey) {
            try {
              const g = await _redis.get('geo:icp:' + domKey);
              const go = g ? (typeof g === 'string' ? JSON.parse(g) : g) : null;
              if (go && typeof go === 'object') { go.metaPage = metaPage; await _redis.set('geo:icp:' + domKey, JSON.stringify(go), { ex: ICP_CACHE_TTL }); }
            } catch (e) {}
          }
        }
      } catch (e) {}
    };

    // ADMIN-ONLY Meta pull trace (body.metaDebug, behind the admin check -- never public). Forces one fresh
    // Meta pull and returns the full diagnostic: every actor call's input + HTTP status + raw item count +
    // error body, and how many items each filter (30-day window, 4-signal ownership) kept. One call tells us
    // whether an empty board is an actor input error, a transient failure, or our own filtering. Side-effect
    // free: it does not write the board cache or persist images.
    if (body.metaDebug && await icpIsAdmin(req, _redis)) {
      await ensureFootprint();
      const d = await fetchMetaAds({ company: body.company, domain: body.domain, hintPageId: (metaPage && metaPage.pageId) || '', hintIg: (metaPage && metaPage.igHandle) || '', hintFb: (metaPage && metaPage.vanity) || '', limit: 12, redis: _redis, refresh: true, debug: true }).catch((e) => ({ ok: false, reason: 'debug_threw:' + String(e && e.message || e).slice(0, 80), ads: [], _debug: null }));
      return res.status(200).json({ ok: !!d.ok, reason: d.reason || null, meta_on: META_ON, metaPage, metaHasFootprint: metaHasFootprint(metaPage), adsFound: (d.ads || []).length, ads: (d.ads || []).slice(0, 12).map(a => ({ head: a.head, advertiser: a.advertiser, adPageId: a.adPageId, linkDomain: a.linkDomain, img: a.img, lastDeliveredAt: a.lastDeliveredAt })), debug: d._debug });
    }

    /* Meta that FAILED (Apify run FAILED / TIMED-OUT / 4xx) on an otherwise fresh list: the saved copy
       kept the error note for the whole week until the next full pull (QA 28 nov: sectigo and damani
       showed the same dead run ids for days). Retry ONLY Meta, at most every 6h per board, and merge it
       into the saved list. Not on a call that already re-read LinkedIn (60s budget), never for bots. */
    {
      const _mNote = String((cachedCopy && cachedCopy.notes && cachedCopy.notes.meta) || '');
      const _mFailed = !!_mNote && !/^(ok|no_ads|no_meta_footprint|meta_off)$/.test(_mNote);
      if (META_ON && cacheFresh && !refresh && _mFailed && !_liRetried && wantScore && !adminRescore && !prescoreAdmin && !body.only
        && Date.now() - Number(cachedCopy._metaRetryAt || 0) > 6 * 60 * 60 * 1000 && !(await _prepFijo())) {
        try {
          await ensureFootprint();
          const mt = await fetchMetaAds({ company: body.company, domain: body.domain, hintPageId: (metaPage && metaPage.pageId) || '', hintIg: (metaPage && metaPage.igHandle) || '', hintFb: (metaPage && metaPage.vanity) || '', limit: 12, redis: _redis }).catch(() => ({ ok: false, reason: 'meta_fetch_failed', ads: [] }));
          const got = !!(mt && mt.ads && mt.ads.length);
          const nonMeta = (cachedCopy.ads || []).filter(a => (a.plat || '') !== 'Meta');
          const oldMeta = (cachedCopy.ads || []).filter(a => (a.plat || '') === 'Meta');
          const newMeta = got ? mt.ads : oldMeta;
          const ads = dedupeBoardAds([...nonMeta, ...newMeta]);
          const nMeta = ads.filter(a => (a.plat || '') === 'Meta').length;
          cachedCopy = {
            ...cachedCopy, ads,
            sources: { ...(cachedCopy.sources || {}), meta: nMeta },
            totals: cachedCopy.totals ? { ...cachedCopy.totals, meta: nMeta } : cachedCopy.totals,
            notes: { ...(cachedCopy.notes || {}), meta: got ? 'ok' : (oldMeta.length ? 'ok' : ((mt && mt.reason) || 'no_ads')) },
            _metaRetryAt: Date.now(),
            _metaAt: got ? Date.now() : cachedCopy._metaAt,
          };
          if (_redis && domKey) { try { await _redis.set(pullKey, JSON.stringify(cachedCopy), { ex: CACHE_TTL }); } catch (e) {} }
        } catch (e) { /* a Meta retry never breaks the board */ }
      }
    }
    let pull = null, listCached = false, stale = false, lastChecked = null;
    if ((!refresh && cacheFresh) || (adminRescore && cachedCopy && cachedCopy.ads && cachedCopy.ads.length)) {
      // Fresh enough (< a week), OR an admin re-score: show the last-seen list instantly, no live pull.
      pull = cachedCopy; listCached = true; lastChecked = cachedCopy._checkedAt;
    } else {
      // Go live: the user asked to refresh, or the copy is stale (>1 week), or we've never pulled.
      // Re-read the Meta footprint from the site HTML if the stored one is missing (auto-migrates old
      // boards -- see ensureFootprint above). A footprint already present skips the fetch.
      await ensureFootprint();
      // `metaPage` lets fetchAllAds run the free footprint pre-filter and pull Meta inline when it passes.
      // Pass `refresh` so a manual Refresh force-busts the Meta run cache too (not just Layer A): a stale
      // empty from before a detection fix corrects on demand instead of waiting out the 7-day empty TTL.
      const r = await fetchAllAds({ company: body.company, domain: body.domain, metaPage, redis: _redis, refresh });
      if (r && r.ok && r.ads && r.ads.length) {
        // Preserve last-seen ads PER PLATFORM: a pull that got Google but not LinkedIn (LinkedIn
        // flaky this run) must not wipe the LinkedIn ads we already had — otherwise the LinkedIn card
        // would flip back to an error. Carry forward each platform we lost from the previous copy.
        if (prevCopy && Array.isArray(prevCopy.ads)) {
          for (const plat of ['LinkedIn', 'Google', 'Meta']) {
            const gotNow = r.ads.some(a => (a.plat || '') === plat);
            // Meta: a pull that actually ran and found none is a REAL negative -- don't resurrect the
            // last-seen Meta ads (that would flip a stopped advertiser back to "running"). Only carry Meta
            // forward when we did NOT pull it this run (pre-filter skipped it / no metaPage), same intent
            // as keeping a flaky LinkedIn fetch's last-seen list.
            // A run that FAILED (Apify FAILED / TIMED-OUT, cut) is not a negative: keep last-seen Meta.
            if (plat === 'Meta' && r.notes && r.notes.meta_tried && /^(ok|no_ads)$/.test(String(r.notes.meta || ''))) continue;
            if (!gotNow) {
              const prev = prevCopy.ads.filter(a => (a.plat || '') === plat);
              if (prev.length) {
                r.ads = r.ads.concat(prev);
                r.sources = { ...(r.sources || {}), [plat.toLowerCase()]: prev.length };
                r.notes = { ...(r.notes || {}), [plat.toLowerCase()]: 'ok' }; // show the last seen, not an error
              }
            }
          }
        }
        r._checkedAt = Date.now();
        // Timestamp the last real Meta pull (debug / freshness only now that Meta rides the weekly cadence).
        r._metaAt = (r.notes && r.notes.meta_tried) ? Date.now() : (prevCopy && prevCopy._metaAt);
        pull = r; lastChecked = r._checkedAt;
        if (_redis && domKey) { try { await _redis.set(pullKey, JSON.stringify(r), { ex: CACHE_TTL }); } catch (e) {} }
      } else if (cachedCopy) {
        // Live pull failed (LinkedIn/Jina unreachable) but we have a previous copy: SHOW IT, don't error.
        pull = cachedCopy; listCached = true; stale = true; lastChecked = cachedCopy._checkedAt;
      } else {
        // Nothing cached and the pull failed — genuinely nothing to show yet.
        return res.status(200).json(r || { ok: false, ads: [] });
      }
    }

    // (Meta no longer has a warm per-board refresh. Facebook's signed creative links die ~4 days out, but
    // we persist our own copy of each image at pull time -- see persistMetaImgs in _adlibrary.js and the
    // image proxy above -- so a cached board keeps showing them without a Meta-only re-pull. Meta re-pulls
    // only when the whole board goes live on its weekly cadence, exactly like Google and LinkedIn.)

    // Strip Google "collapsed ad" placeholders from whatever we're about to show (fresh OR a cached
    // copy from before this filter existed), so they never count toward "ads to fix" / "badly off".
    // Then drop homonym advertisers the LinkedIn name-search pulls in: searching "Wiz" returns Wizz
    // Air, WizCommerce, Wizard of Ads and unrelated wholesale ads. This is the SAME guard the GEO board
    // page uses; applying it here too keeps the customer-facing board showing only THIS company's ads,
    // not just the crawlable /b/ page. Runs on fresh AND cached lists, so old contaminated caches clean
    // up on next view.
    if (pull && Array.isArray(pull.ads)) {
      pull.ads = dropJunkCreatives(pull.ads);
      // Per platform: a LinkedIn name match must not drop Google's domain-matched ads. Meta is held out
      // of this name guard on purpose: its ownership is already settled at fetch (an exact page-id pull,
      // or a domain pull the actor already filtered to this brand's destination domain). Re-checking Meta
      // by advertiser NAME here would wrongly drop a brand's ads that run under a differently named page
      // (Damani's ads run under a "Damani Consulting Services" page the name/partner guard rejects).
      const keptNonMeta = new Set(ownedPerPlatform(pull.ads.filter(a => (a.plat || '') !== 'Meta'), { domain: body.domain, company: body.company }));
      pull.ads = pull.ads.filter(a => (a.plat || '') === 'Meta' || keptNonMeta.has(a));
      // No dead-image backstop any more: a Meta ad that stopped running is dropped at the source by the
      // 30-day delivery window (_adlibrary.js), and a still-live ad's image survives via our stored copy.
    }

    // Layer B: score only the creatives we've never scored (new ads). Reuse the rest for free.
    // ALWAYS incremental (force:false), even on Refresh. Refresh re-pulls the LIST (so added ads get
    // scored and paused ones drop off), but it must NOT re-score every creative from scratch: with the
    // Sonnet scorer + 20 ads that one call blows Vercel's 60s limit, the function is killed, nothing is
    // saved and the user sees an error. Keeping the old scores and scoring only what's new stays well
    // under the limit. (A changed ICP still re-scores everything on its own, via the icpHash in the key.)
    if (!wantScore) return res.status(200).json({ ...pull, ads: collapseTemplateGroups(pull.ads), _listCached: listCached, _stale: stale, _checkedAt: lastChecked });
    // Cap new scoring per call so pull + Sonnet vision fits Vercel's 60s limit on a big fresh board.
    // `fresh.pending` tells the client how many creatives are still unscored; it re-calls ads-fetch
    // (list now cached, so no pull) to score the next batch until pending hits 0.
    // Fewer per call when this call also did the pull (~30s of the budget); more when the list was
    // served from cache (no pull, so almost the whole 60s is free for scoring).
    // Admin re-score forces a fresh score of every creative in one call (list is cached, so the whole
    // 60s budget is free for scoring); normal loads score incrementally and reuse cached scores.
    // Score only the first SCORE_CAP creatives (the ones shown in full + a buffer); the rest ride along
    // UNSCORED for the greyed/locked gallery, so a big board (60+ ads) never scores -- and bills -- all of
    // them. The client's progressive re-call scores the unscored ones WITHIN this batch, not the extras.
    const SCORE_CAP = 18;
    // Meta ads were asked for by hand, so they don't compete for the cap with a big board, but only
    // the first few get scored; the rest ride along greyed like any other extras.
    const _meta = pull.ads.filter(a => (a.plat || '') === 'Meta');
    const _notMeta = pull.ads.filter(a => (a.plat || '') !== 'Meta');
    // 2026-11-09, Marina: 6 -> 1. Scoring is the expensive part of a board (Sonnet 4.6 vision, 89%
    // of the Anthropic bill in the 30 days to 5 Nov), and Meta went live on 1 Nov, the same day the
    // daily top-ups started. One scored Meta ad is what the /b/<domain>/meta card and the outreach
    // cover need; the rest ride along greyed like any other extras, same as before.
    /* 2026-12-03, Marina: "siempre las 3 plataformas tienen que tener los mismos criterios". Meta deja
       de tener su tope de 1 y pasa por las mismas dos filas que LinkedIn y Google (6 para quien mira
       gratis, hasta SCORE_CAP con clave o plan), con su propio tope para no quitarle lugar a las otras
       dos: el recorte de LinkedIn y Google queda exactamente como estaba. Costo medido: ~1,2 centavos
       por ad nuevo, pagado una sola vez (cache de 30 dias por creativo). */
    /* Point the cap at creatives we have ALREADY paid to score.
       The cap is a slice over `pull.ads`, and that list's order is NOT stable between pulls: when the
       list is re-pulled the "first SCORE_CAP" is a DIFFERENT set, so a board that was fully scored two
       days ago comes back and buys SCORE_CAP fresh scores while the ones it already owns sit in the
       cache, still on the board, asked for by nobody.
       Measured 2026-11-17 on boards opened on the 14th and not since: chilipiper.com (43 ads) reused
       3 of 18 and re-scored the rest, while cast.ai (25) and cloudprotection.com (6) reused
       everything. Creative rotation is NOT the cause: both of those boards carry `adId` on 100% of
       their ads, so `creativeSig` is stable; what changed is WHICH 18 the slice picked.
       NO slot is reserved for unscored creatives. Reserving some was this fix's first shape and it was
       wrong twice over, which the counter below showed with 85 real requests on 2026-11-18: the old
       ordering bought 1.62 unscored creatives per request and the reserved slots bought 4.12, so the
       reordering cost 212 extra scores in half a day. 62 of those 85 requests were boards whose cap
       was ALREADY full of paid creatives, and on those the reservation bought 4 scores the old order
       would never have bought. A board that is full inside the cap did not score a late-arriving
       creative before this fix either, so reserving slots was not a cost cut with the same output, it
       was buying a different, more complete board. Marina asked for the first, not the second.
       What is left is only the ordering: already-paid creatives take the paid slots first, unscored
       ones fill whatever is left. The window can then never hold fewer paid creatives than the
       original order did, so this is provably never worse, and the ceiling it can save is exactly
       what the old order was buying: 138 creatives in half a day, about 32 USD/mes. */
    const _NEW_SLOTS = 0;
    /* Quienes ya estan pagos, en UNA sola lectura del cache, compartida por el orden del cap y por el
       recorte de dos filas de mas abajo. Antes cada uno hacia su propio mget. Importa que sea la
       misma lectura: las dos decisiones tienen que estar de acuerdo sobre que creativo ya se pago, o
       el recorte podria dejar afuera del board un puntaje que ya esta comprado. */
    // Same test as _isBrandAd in index.html: the board hides these after scoring.
    const _BRAND_RE = /\bnot a (direct )?demand[\s-]?gen\b|\bbrand \/ culture (post|story)\b|\bbrand or culture (post|story)\b|\bemployer[\s-]brand(ing)?\b/i;
    const _caidos = new Set();
    const _pagos = await (async () => {
      try {
        if (!_redis) return null;
        const todos = [..._notMeta, ..._meta];
        if (!todos.length) return null;
        const keyOf = scoreKeyFn(body.icp);
        const vals = await _redis.mget(...todos.map(keyOf));
        const set = new Set();
        todos.forEach((a, i) => {
          if (!(vals && vals[i])) return;
          set.add(a);
          // Pagos que el board despues saca (captura fallida, aviso de empleo, post de marca, sin
          // numero): no tienen que gastar uno de los lugares de su plataforma en _dosFilas.
          try {
            const o = typeof vals[i] === 'string' ? JSON.parse(vals[i]) : vals[i];
            if (!o || typeof o.score !== 'number' || o.flag === 'capture_fail' || o._captureFail
              || isJunkCreative({ ...a, ...o }) || _BRAND_RE.test(String(o.verdict || ''))) _caidos.add(a);
          } catch (e) { /* sin leer, cuenta como pago normal */ }
        });
        return set;
      } catch (e) { return null; }
    })();
    const preferScored = (ads) => {
      if (!_pagos || !Array.isArray(ads) || ads.length <= SCORE_CAP) return ads;
      try {
        const paid = ads.filter(a => _pagos.has(a));
        const nuevos = ads.filter(a => !_pagos.has(a));
        if (!paid.length || !nuevos.length) return ads;
        const keep = Math.max(0, SCORE_CAP - _NEW_SLOTS);
        const orden = [...paid.slice(0, keep), ...nuevos, ...paid.slice(keep)];
        /* Exact count of what the reordering saves on THIS request, so the saving never has to be
           inferred from a week of billing: `ads_viejo` is how many fresh scores the OLD order would
           have bought here, `ads_nuevo` how many this order buys. The difference, times the measured
           ~0.0078 USD per creative, is the money saved. Read it with
           /api/roast-view?action=usage (`slice` in the response, Redis key `usage:slice:<day>`).
           Fire and forget: never awaited, cannot throw, cannot delay the board. */
        try {
          const viejo = ads.slice(0, SCORE_CAP).filter(a => !_pagos.has(a)).length;
          const nuevo = orden.slice(0, SCORE_CAP).filter(a => !_pagos.has(a)).length;
          const kk = 'usage:slice:' + new Date().toISOString().slice(0, 10);
          const pl = _redis.pipeline();
          pl.hincrby(kk, 'llamadas', 1);
          pl.hincrby(kk, 'ads_viejo', viejo);
          pl.hincrby(kk, 'ads_nuevo', nuevo);
          // Paid-so-far and how often the cap was already full: the two numbers that showed the
          // reserved slots were buying scores instead of saving them.
          pl.hincrby(kk, 'pagos', paid.length);
          if (paid.length >= SCORE_CAP) pl.hincrby(kk, 'llamadas_cap_lleno', 1);
          pl.expire(kk, 60 * 60 * 24 * 120);
          Promise.resolve(pl.exec()).catch(() => {});
        } catch (e) { /* medir nunca rompe el board */ }
        return orden;
      } catch (e) { return ads; }
    };
    const _notMetaRanked = preferScored(_notMeta);
    const _metaRanked = preferScored(_meta);
    /* DOS FILAS POR PLATAFORMA para quien mira el board sin clave y sin plan (Marina, 18 nov 2026).
       La grilla de cada plataforma entra 3 tarjetas por fila en el ancho del board, y a quien no tiene
       plan le destapa 6 (FREE_LIMIT en index.html): de la septima en adelante la tarjeta se renderiza
       borrosa detras de "Unlock with Pro". O sea que el puntaje de la 7 a la 18 se compraba y se
       publicaba ilegible. Dos filas es exactamente lo que se puede leer.
       Medido el 18 nov sobre 10 boards cacheados, sin gastar un token: 166 creativos puntuados con el
       cap de 18 contra 112 con este corte, un 33% menos. El reparto real de esos 10 boards fue Google
       94, LinkedIn 71 y Meta 1, sobre 422 creativos bajados, asi que el corte muerde donde esta el
       volumen (Google: 333 bajados, 94 puntuados) y casi no toca LinkedIn, que ya entra completo.
       Meta pasa por las mismas dos filas desde el 3 dic (antes tenia un tope propio de 1).
       NO se le aplica a una clave de API (el motor, los scripts, los clientes que pagan) ni a una
       cuenta con plan: ahi se leen TODOS los puntajes, el gate de envio del motor juzga solo los ads
       puntuados (memoria board-v2-gate-grises) y el motor los compra por Batch API a mitad de precio.
       Los dos caminos COMPARTEN los puntajes, porque el cache es por creativo: un board que entro
       recortado y despues lo pide el motor paga solo los que faltan, nunca dos veces los mismos. */
    const CAP_POR_PLAT = 6;
    const _conPlan = async () => {
      try {
        if (!readSessionCookie(req)) return false;
        const a = await icpAccount(req, _redis);
        return !!(a && a.plan && a.plan !== 'free');
      } catch (e) { return false; }
    };
    const _recorte = !(adminRescore || prescoreAdmin
      || await conClaveDeCuenta(req, _redis) || await _conPlan());
    /* El cap limita lo que se COMPRA, no lo que se muestra, y esa distincion es la que salva el
       outreach: un prospecto al que Marina le manda el link abre el board como visitante anonimo, o
       sea por este mismo camino. Si el recorte sacara del board puntajes ya pagados, ese prospecto
       veria 12 ads puntuados en lugar de 18 y los numeros del encabezado le cambiarian, sobre un
       board que el motor ya pago entero. Asi que primero entran TODOS los que ya estan en el cache,
       que no cuestan nada, y despues se completa hasta `cap` por plataforma con los que habria que
       comprar. Un board ya puntuado no compra nada y no pierde nada; uno nuevo compra dos filas. */
    /* `tope` es el total y `cap` las dos filas por plataforma, y el orden de las dos reglas importa.
       Primero entran los que ya estan pagos, hasta `tope`: no cuestan nada y sacarlos del board le
       cambiaria los numeros del encabezado a un prospecto sobre un board que el motor ya pago. Solo
       si queda lugar bajo `tope` se completa con los que habria que comprar, hasta `cap` por
       plataforma, contando los pagos que esa plataforma ya tiene.
       `tope` esta por una razon concreta, encontrada verificando en produccion el 18 nov: sin el,
       cast.ai devolvia 18 creativos puntuados con la clave del motor y 25 sin clave, porque el
       camino exento corta en 18 y el otro se quedaba con los 25 pagos. Ninguno de los dos gastaba
       un token, pero el promedio y el "cuantos hay que arreglar" del board salian calculados sobre
       distinto numero, y el DM del motor cita los suyos. Con `tope` los dos caminos coinciden.
       Y el tope va ANTES de comprar, no despues: al reves se pagaba una segunda fila que el corte
       final dejaba afuera del board. */
    /* 28 nov 2026: las dos filas de cada plataforma van PRIMERO. Antes los pagos llenaban `tope`
       sin mirar la plataforma, y en sectigo.com los 18 lugares eran Google ya pagos: los 13 de
       LinkedIn nunca entraban, pending daba 0 y el board mostraba "Not scored yet" para siempre
       (QA D01, tambien surveymonkey y augury). Ahora: 1) por plataforma, hasta `cap`, pagos
       primero y despues los que hay que comprar; 2) con lo que sobre de `tope`, el resto de los
       pagos, que no cuestan nada. Lo que se compra sigue siendo como mucho `cap` por plataforma. */
    const _dosFilas = (lista, cap, tope, completar = false) => {
      const usado = {}, elegido = new Set();
      const pago = (a) => !!(_pagos && _pagos.has(a));
      /* Dos ads del mismo grupo (mismo tpl, o mismo texto: collapseTemplateGroups y dedupeBoardAds
         los juntan en UNA tarjeta despues de puntuar) cuentan como un solo lugar. Sectigo mandaba 6
         de LinkedIn pagos y el board mostraba 5, porque dos eran el mismo creativo. Uno nuevo de un
         grupo que ya entro no se compra: se iba a juntar igual. */
      const _nrm = (x) => String(x || '').toLowerCase().replace(/[^\w ]+/g, ' ').replace(/\s+/g, ' ').trim();
      const _grupo = (a) => {
        if (a.tpl) return (a.plat || '') + '|tpl:' + a.tpl;
        const t = (_nrm(a.head || a.headline) + ' ' + _nrm(a.body)).trim();
        return t.length >= 12 ? (a.plat || '') + '|t:' + t.slice(0, 180) : null;
      };
      const grupos = new Set();
      let enTope = 0; // tarjetas que se ven: un repetido o uno que se cae no gasta el tope
      const tomar = (filtro, porPlat) => {
        for (const a of lista) {
          if (enTope >= tope) break;
          if (elegido.has(a) || !filtro(a)) continue;
          const g = _grupo(a);
          const repetido = !!(g && grupos.has(g));
          if (repetido && !pago(a)) continue;
          const k = a.plat || '?';
          if (porPlat && !repetido && (usado[k] || 0) >= cap) continue;
          if (!_caidos.has(a) && !repetido) usado[k] = (usado[k] || 0) + 1;
          if (g && !_caidos.has(a)) grupos.add(g);
          if (!_caidos.has(a) && !repetido) enTope++;
          elegido.add(a);
        }
      };
      tomar(pago, true);
      // Comprar primero los que tienen la imagen viva: uno con el link de LinkedIn vencido no se
      // puede puntuar, se queda con el lugar y la tarjeta sale "Not scored yet" en cada visita
      // (sectigo, 28 nov). Los vencidos entran solo si sobra lugar.
      tomar((a) => !pago(a) && !_imgExpired(a), true);
      tomar((a) => !pago(a), true);
      // completar (clave de API o plan): el resto de `tope` se llena en el orden de la lista, que
      // ya trae los pagos primero (preferScored), igual que el slice de antes.
      tomar(completar ? () => true : pago, false);
      const dentro = [], fuera = [];
      for (const a of lista) (elegido.has(a) ? dentro : fuera).push(a);
      return [dentro, fuera];
    };
    let _toRank, _extras;
    if (_recorte) {
      const [_dentro, _fuera] = _dosFilas(_notMetaRanked, Math.min(CAP_POR_PLAT, SCORE_CAP), SCORE_CAP);
      const [_mDentro, _mFuera] = _dosFilas(_metaRanked, Math.min(CAP_POR_PLAT, SCORE_CAP), CAP_POR_PLAT);
      /* Opcion b de roast3b (Marina, Guardar del 7 dic 2026): el visitante anonimo ya no compra dos filas
         por plataforma con el modelo de siempre. Entran gratis los que ya estan pagos (como antes: el
         prospecto ve los numeros que cita el DM) y el resto se ORDENA con el modelo barato, del peor al
         mejor, sin numero a la vista. Del modelo de siempre se compran solo los 3 peores de todo el board,
         con numero y explicacion. Lo de abajo (_dosFilas) queda para medir y para los pagos. */
      _toRank = [..._dentro, ..._mDentro].filter(a => _pagos && _pagos.has(a));
      _extras = [..._fuera, ..._mFuera, ..._dentro.filter(a => !(_pagos && _pagos.has(a))), ..._mDentro.filter(a => !(_pagos && _pagos.has(a)))];
      /* Lo que el recorte hace de verdad, contado en el momento, para no tener que inferirlo de una
         semana de facturacion: `dentro` entra al board, `compra` es lo que este pedido paga de nuevo
         y `cap_18` es lo que habria pagado el cap de 18. La diferencia, por los ~0,0078 USD por
         creativo, es la plata. `top_up` cuenta los pedidos donde el recorte compro MAS que el cap
         viejo, que pasa cuando una plataforma no llegaba a dos filas y esta regla la completa.
         Se lee con /api/roast-view?action=usage. Nunca se espera, no puede romper el board. */
      try {
        if (_redis && _pagos) {
          const compra = _dentro.filter(a => !_pagos.has(a)).length;
          const cap18 = _notMetaRanked.slice(0, SCORE_CAP).filter(a => !_pagos.has(a)).length;
          const kk = 'usage:recorte:' + new Date().toISOString().slice(0, 10);
          const pl = _redis.pipeline();
          pl.hincrby(kk, 'llamadas', 1);
          pl.hincrby(kk, 'dentro', _dentro.length);
          pl.hincrby(kk, 'fuera', _fuera.length);
          pl.hincrby(kk, 'compra', compra);
          pl.hincrby(kk, 'cap_18', cap18);
          if (compra > cap18) pl.hincrby(kk, 'top_up', 1);
          pl.expire(kk, 60 * 60 * 24 * 120);
          Promise.resolve(pl.exec()).catch(() => {});
        }
      } catch (e) { /* medir nunca rompe el board */ }
    } else {
      // Mismo arreglo del 28 nov: el slice de 18 sobre una lista con los pagos primero dejaba a
      // LinkedIn afuera cuando Google ya tenia 18 pagos. Cada plataforma entra con sus dos filas.
      /* Boards que piden los chats de Marina por el MCP con su clave (origen mcp-marina): hasta 3 por
         plataforma, no 18 (Marina, bandeja costos-1209-1, "3 x plataforma"). Como en el recorte, el cap
         limita lo que se COMPRA: los ya pagos entran igual hasta 18 (completar=false solo suma pagos).
         El motor, la clave de clientes, el MCP de clientes y las cuentas con plan siguen igual. */
      let _mcpMarina = false;
      try { _mcpMarina = !adminRescore && !prescoreAdmin && (await origenDelPedido(req)) === 'mcp-marina'; } catch (e) {}
      const _capPlat = _mcpMarina ? 3 : Math.min(CAP_POR_PLAT, SCORE_CAP);
      const [_dentro, _fuera] = _dosFilas(_notMetaRanked, _capPlat, SCORE_CAP, !_mcpMarina);
      const [_mDentro, _mFuera] = _dosFilas(_metaRanked, _capPlat, SCORE_CAP, !_mcpMarina);
      _toRank = [..._dentro, ..._mDentro];
      _extras = [..._fuera, ..._mFuera];
    }
    if (prescoreAdmin) {
      if (_redis && domKey) { try { await _redis.set('ads:prepfijo:' + domKey, String(Date.now()), { ex: 48 * 60 * 60 }); } catch (e) {} }
      const prep = await prescorePrepare(_toRank, body.icp, _redis);
      return res.status(200).json({ ...prep, listCount: pull.ads.length, rankCount: _toRank.length, listCached });
    }
    // cache_only (renovar_geo, boards nobody visits): refresh the list, the og stats and ads:geo with the
    // scores already paid for, buy none. New creatives stay unscored and off the GEO page until a
    // person opens the board or a full renewal runs. Admin re-score ignores it.
    const _cacheOnly = body.cache_only === true && !adminRescore;
    /* Orden barato + los 3 peores (solo el camino anonimo). 1) los pagos, gratis, del cache. 2) el barato
       pone numero a los demas (hasta RANK_TOPE por board; mas alla el board ya los muestra bloqueados).
       3) con el orden completo, se compran del modelo de siempre los 3 peores que no esten pagos. Si el
       orden no termino en esta llamada no se compra nada todavia: el cliente re-llama (pending) y los 3
       peores se eligen sobre el orden entero, nunca sobre la mitad. */
    let _rank = null, _rankPend = 0, _rankErr = null, _rkPago = {};
    if (_recorte && !_cacheOnly && body.icp && !icpIsUnknown(body.icp)) {
      const RANK_TOPE = 60;
      try {
        const _cand = _extras.filter(a => !_caidos.has(a)).slice(0, RANK_TOPE);
        const rk = await rankAdsCheap(_cand, body.icp, _redis, { limit: listCached ? 42 : 14 });
        _rank = rk.bySig; _rankPend = rk.pendientes; _rankErr = rk.error || null;
        _rkPago = (await rankAdsCheap(_toRank, body.icp, _redis, { cacheOnly: true })).bySig;
        if (!_rankPend) {
          const _pg = await scoreAdsCached(_toRank, body.icp, _redis, { cacheOnly: true });
          /* Todos se comparan en la escala del barato cuando la tienen: el de siempre puntua mas alto, y
             si un ad comprado volviera con su numero nuevo, otro pasaria a ser de los 3 peores y se
             compraria en cada apertura. Con el numero barato guardado, los 3 peores son siempre los mismos. */
          const _clave = (a) => (typeof _rkPago[rankSig(a)] === 'number' ? _rkPago[rankSig(a)] : typeof a.score === 'number' ? a.score : null);
          const pool = [
            ..._pg.ads.filter(a => _clave(a) != null).map(a => ({ a, k: _clave(a), pago: true })),
            ..._cand.filter(a => typeof _rank[rankSig(a)] === 'number').map(a => ({ a, k: _rank[rankSig(a)], pago: false })),
          ].sort((x, y) => x.k - y.k);
          const comprar = pool.slice(0, 3).filter(x => !x.pago).map(x => x.a);
          if (comprar.length) {
            _toRank = [..._toRank, ...comprar];
            _extras = _extras.filter(a => !comprar.includes(a));
          }
        }
      } catch (e) { _rankErr = String(e.message || e).slice(0, 160); }
    }
    const sc = await scoreAdsCached(_toRank, body.icp, _redis, { force: adminRescore, limit: adminRescore ? 0 : (listCached ? 8 : 3), touch: !listCached, cacheOnly: _cacheOnly });
    /* El numero barato viaja como `rank` (solo para ordenar; el board nunca lo muestra ni lo promedia), en
       TODOS los ads que lo tienen, tambien en los 3 explicados: el barato puntua mas bajo que el de siempre,
       y si el board ordenara a unos por `score` y a otros por `rank`, un ad sin numero podia quedar arriba
       de los 3 peores. Ordenados todos en la misma escala, los 3 peores quedan arriba. */
    if (_rank) {
      const _rk = { ..._rkPago, ..._rank };
      const _conRank = (a) => (typeof _rk[rankSig(a)] === 'number' ? { ...a, rank: _rk[rankSig(a)] } : a);
      _extras = _extras.map(_conRank);
      sc.ads = sc.ads.map(_conRank);
    }
    // Drop capture_fail ads (homonym / wrong-advertiser / scrape artifact) from the board ENTIRELY,
    // not just from the OG image and worst-pick: a different company that merely shares the name
    // (a conveyor-belt maker under "Conveyor" the SaaS, a trademark-filing firm under "Clutch") must
    // never appear on this company's board or inflate its metrics. The scorer flags these; here we
    // remove them. Unscored extras carry no flag yet and stay as greyed teasers; they clear as the
    // board finishes scoring (the client re-calls ads-fetch until pending hits 0).
    const scAds = dedupeBoardAds(collapseTemplateGroups(dropJunkCreatives(sc.ads))
      .filter(a => a.flag !== 'capture_fail' && !a._captureFail) // talent (hiring) posts already dropped by dropJunkCreatives
      .concat(_extras)); // scored batch (template-folded, homonyms removed) + unscored extras, shown greyed/locked; then same-creative dupes collapsed
    // Persist a compact stats snapshot for the link-preview image (og:image). The pull cache stores
    // UNSCORED ads, so the preview can't derive metrics from it; write the scored numbers + the worst
    // creative here, on every board render, so the shared card is always current. Cheap single set.
    let _geoCount = null; // ads published on the GEO page by this call (null = not written)
    if (_redis && domKey) {
      try {
        const scoredAll = scAds.filter(a => typeof a.score === 'number');
        if (scoredAll.length) {
          const _conv = scoredAll.filter(a => a.conversion !== false); // worst = a conversion ad when there is one
          const _withImg = (_conv.length ? _conv : scoredAll).filter(a => a.img && /^https?:\/\//.test(String(a.img)) && a.plat !== 'Meta').sort((a, b) => a.score - b.score);
          const worst = _withImg[0] || null;
          // The board link card shows their two worst ads side by side, so keep both here. Same
          // de-dupe as ogByPlat: a board often repeats one creative across several ad records, and
          // two identical cards would read as a bug.
          const _hk = (a) => String(a.head || a.headline || '').toLowerCase().replace(/\s+/g, ' ').trim();
          const worst2 = [];
          for (const a of _withImg) {
            const k = _hk(a);
            if (worst2.some(t => t.img === a.img || (k && t._k && (t._k.startsWith(k) || k.startsWith(t._k))))) continue;
            worst2.push({ _k: k, score: a.score, img: a.img, plat: a.plat || null });
            if (worst2.length === 2) break;
          }
          // Same numbers the board overview cards show, so the link preview mirrors them exactly:
          // off = "ads to fix" (below 7: Critical + Needs work, exactitud 23 dic 2026), crit = wrong buyer (<= 4).
          const cnt = scoredAll.length;
          const off = scoredAll.filter(a => a.score < 7).length;
          const crit = scoredAll.filter(a => a.score <= 4).length;
          const og = {
            count: cnt,
            avg: Math.round((scoredAll.reduce((s, a) => s + a.score, 0) / cnt) * 10) / 10,
            off,
            crit,
            offPct: Math.round(off / cnt * 100),
            toFix: crit, // legacy field
            worstImg: worst ? worst.img : null,
            worstPlat: worst ? (worst.plat || null) : null,
            worst2: worst2.map(({ _k, ...t }) => t),
            byPlat: ogByPlat(scoredAll),
            at: Date.now(),
          };
          await _redis.set('ads:ogstats:' + domKey, JSON.stringify(og), { ex: 60 * 60 * 24 * 30 });
          // Clean, scored, non-artifact ads for the public GEO page (/b/<domain>), read by
          // _board-og. Excludes capture_fail (a wrong-advertiser or scrape artifact) so the
          // crawlable page never publishes an ad that isn't really this company's.
          // Belt-and-suspenders: also require the ad's advertiser to match this company, so a
          // stranger's ad that slipped past the pull-time filter (or an older contaminated cache)
          // never gets published publicly under this company's name.
          const ownScored = ownedPerPlatform(
            scoredAll.filter(a => a.flag !== 'capture_fail' && (a.head || a.headline)),
            { domain: body.domain, company: body.company }
          );
          const geoAds = ownScored
            .slice(0, 24)
            .map(a => ({ head: String(a.head || a.headline).slice(0, 200), score: a.score, verdict: a.verdict ? String(a.verdict).slice(0, 200) : '', plat: a.plat || '' }));
          _geoCount = geoAds.length;
          if (geoAds.length) {
            await _redis.set('ads:geo:' + domKey, JSON.stringify(geoAds), { ex: 60 * 60 * 24 * 30 });
            // First time this board is public: ping IndexNow (deduped, capped, never throws).
            try { if ((await _redis.sadd('geo:companies', domKey)) === 1) await pingNewBoard(_redis, domKey); } catch (e) {}
            // Display name for the public board title when there is no positioning record
            // ("Orca Security", not "Orcasecurity"). Only kept when it matches the domain label,
            // so a caller can't put an arbitrary name on a public, indexable page.
            try {
              const nm = String(body.company || '').trim();
              const flat = nm.toLowerCase().replace(/[^a-z0-9]/g, '');
              const label = domKey.split('.')[0].replace(/[^a-z0-9]/g, '');
              if (nm && nm.length <= 60 && flat.length >= 3 && (label === flat || label.indexOf(flat) !== -1 || flat.indexOf(label) === 0)) {
                await _redis.set('geo:name:' + domKey, nm, { ex: 60 * 60 * 24 * 30 });
              }
            } catch (e) {}
          }
        }
      } catch (e) {}
    }
    // The per-platform totals/sources come from the raw pull, BEFORE the scorer drops homonyms and
    // scrape artifacts (capture_fail) and before template collapsing. A platform whose every ad was
    // dropped there still reported "2 Google ads", so its tab opened onto "No ads on this platform"
    // (onit.security/google, QA 26 nov). Discount what this request removed, never below what is shown.
    const _pk = (a) => String((a && a.plat) || '').toLowerCase();
    const _cnt = (arr, k) => arr.filter(a => _pk(a) === k).length;
    const _fix = (obj) => {
      if (!obj || typeof obj !== 'object') return obj;
      const out = { ...obj };
      for (const k of ['linkedin', 'google', 'meta']) {
        if (typeof out[k] !== 'number') continue;
        const removed = Math.max(0, _cnt(_toRank, k) - _cnt(scAds, k) + _cnt(_extras, k));
        out[k] = Math.max(_cnt(scAds, k), out[k] - removed);
      }
      return out;
    };
    const _cdnOk = _getBoard && !refresh && !_cacheOnly && scAds.length > 0 && !sc.scoredNew && !sc.pending && !_rankPend && !sc.scoreError && !stale
      && !readSessionCookie(req) && !(await conClaveDeCuenta(req, _redis));
    res.setHeader('Cache-Control', _cdnOk ? ((await modoAhorro()) ? 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400' : 'public, max-age=0, s-maxage=3600') : 'no-store');
    return res.status(200).json({
      ...pull,
      totals: _fix(pull.totals),
      geoCount: _geoCount == null ? 0 : _geoCount,
      cacheOnly: _cacheOnly || undefined,
      sources: _fix(pull.sources),
      ads: await _sinImgVencida(scAds),
      fresh: { checked: Date.now(), checkedAt: lastChecked, stale, listCached, count: scAds.length, scoredNew: sc.scoredNew, reused: sc.reused, pending: sc.pending + _rankPend, rankPending: _rankPend || undefined, rankError: _rankErr || undefined, scoreError: sc.scoreError || null, rateLimited: !!sc.rateLimited,
        // which ads went to the scorer, per platform, and how many paid ones the board drops (QA D01)
        rank: (() => { const m = {}; for (const a of _toRank) { const k = (a.plat || '?') + (_pagos && _pagos.has(a) ? (_caidos.has(a) ? ':caido' : ':pago') : ':nuevo'); m[k] = (m[k] || 0) + 1; } return m; })(), recorte: _recorte },
    });
  }

  let brand, domain, url;
  try {
    ({ brand, domain, url } = normalizeUrl(body.url));
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }

  const icpLote = body.icpLote === 'prepare';
  if (body.icpLote && !(icpLote && _redis && await isAdminKey(req, _redis))) return res.status(403).json({ ok: false, error: 'icpLote needs icpLote:"prepare" and an admin API key' });

  // Reuse a previously inferred ICP for this exact page (skip the Haiku call entirely)
  // unless the caller explicitly asked to refresh it. Keyed by the FULL url, not the
  // host, so different ad-library links on the same platform never collide.
  const urlHash = crypto.createHash('sha256').update(url).digest('hex').slice(0, 32);
  // v2 (2026-09-12): bumped so boards regenerate their ICP under the richer, less-shrunk prompt
  // (multi-vertical, role-and-pain based). Regeneration is lazy per board on open, and because the
  // scores are keyed by a hash of the ICP, a changed ICP also re-scores that board (batched, safe).
  const icpCacheKey = `icp:v2:url:${urlHash}`;
  if (_redis && !body.refresh) {
    try {
      const raw = await _redis.get(icpCacheKey);
      const cached = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
      if (cached && cached.icp_text && !icpIsUnknown(cached.icp_text)) {
        // Backfill the domain-keyed GEO positioning record even when the ICP is served from
        // cache (the fresh path below also writes it), so no-ad companies get their page.
        if (cached.company) {
          try {
            const gk = String(cached.domain || domain || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
            if (gk) {
              // Carry metaPage through: a fresh build stored it on the cached ICP, and rewriting geo:icp
              // without it would CLOBBER the footprint, re-breaking the Meta gate on the next open.
              await _redis.set('geo:icp:' + gk, JSON.stringify({ company: cached.company, website: cached.website || cached.url || '', icp_text: cached.icp_text || '', summary: cached.summary || '', tags: Array.isArray(cached.tags) ? cached.tags.slice(0, 8) : [], metaPage: cached.metaPage || null }), { ex: ICP_CACHE_TTL });
              if ((await _redis.sadd('geo:companies', gk)) === 1) await pingNewBoard(_redis, gk);
            }
          } catch (e) {}
        }
        return res.status(200).json({ ...cached, _cached: true });
      }
    } catch (e) { /* cache miss / outage -> infer below */ }
  }

  /* A declared crawler that lands on a company we have never analysed still got the paid ICP
     detection: the board scorer's bot gate sits further down, after this point. Measured 2026-11-18:
     board-score calls from `web-bot` went 87 -> 8 -> 0 once that gate shipped, while `icp` calls from
     the same bots stayed at 16 a day. A crawler reads whatever is cached, and a cache miss costs it
     nothing from here on. Nothing is written to the cache, so the next real visitor still gets a
     proper detection. */
  if (NOT_HUMAN_UA.test(String((req.headers || {})['user-agent'] || ''))) {
    return res.status(200).json({ company: '', website: '', summary: '', icp_text: '', tags: [], _bot: true });
  }
  /* Freno de bots tambien en el ICP (Marina, costos-1204-2, 6 dic 2026): la misma condicion del freno de
     puntajes de ads-fetch. Pasan la sesion, la clave de cuenta (el motor) y la persona: este navegador mando el
     aviso de visita en los ultimos 30 minutos y el pedido viene de la propia pagina (sec-fetch-site same-origin).
     Lo demas (scripts, navegadores automatizados con UA de Chrome) se lleva lo guardado, que ya se sirvio arriba,
     o nada, y no se escribe nada en el cache. El aviso de visita y el pedido del ICP salen casi juntos al abrir un
     board, asi que antes de frenar se espera 1,5 s y se vuelve a mirar: esperar no gasta procesamiento. */
  if (_redis && !icpLote && !readSessionCookie(req) && !(await conClaveDeCuenta(req, _redis)) && !(await isAdminKey(req, _redis))) {
    const h = req.headers || {};
    const ip = String(h['x-real-ip'] || h['x-forwarded-for'] || '').split(',')[0].trim();
    const kp = ip ? 'board:persona:' + Buffer.from(ip).toString('base64url').slice(0, 24) : '';
    const esPersona = async () => { try { return !!(kp && String(h['sec-fetch-site'] || '') === 'same-origin' && await _redis.get(kp)); } catch (e) { return false; } };
    let persona = await esPersona();
    if (!persona && kp && String(h['sec-fetch-site'] || '') === 'same-origin') { await new Promise(r => setTimeout(r, 1500)); persona = await esPersona(); }
    if (!persona) {
      try { const kf = 'icp:frenados:' + new Date().toISOString().slice(0, 10); await _redis.hincrby(kf, 'n', 1); await _redis.expire(kf, 60 * 60 * 24 * 30); } catch (e) {}
      return res.status(200).json({ company: '', website: '', summary: '', icp_text: '', tags: [], _bot: true });
    }
  }

  // Fetch the site (best-effort — if it fails we infer from the domain alone).
  let site = { title: brand, desc: '', body: '' };
  try { site = await fetchSite(url); } catch (e) { /* keep fallback */ }

  const systemPrompt = `You are a B2B go-to-market analyst. From a page, identify the advertiser company and infer its Ideal Customer Profile, the buyer its ads should target. Be concrete about the buyer role or roles, the account profile, the sweet-spot segments, and the core pain. Do not invent facts that contradict the content.

CAPTURE THE FULL BUYER, DO NOT SHRINK IT. The single most common mistake is collapsing a company that sells across several industries or buyer roles into one narrow persona (e.g. calling a CIAM platform that serves retail, ecommerce, finance, travel, healthcare, government and B2B partner portals just "SaaS companies"). That narrow ICP makes the company's legitimate vertical or segment ads look "off-target" and silently breaks every ad score. Instead: capture the buyer by their DEFINING SITUATION and PAIN (what they operate, what breaks, why they buy), not by a narrow industry guess; name the buyer ROLES the company actually sells to (several related titles when true, not one); and name the sweet-spot INDUSTRIES or SEGMENTS when the company clearly serves more than one, so a vertical-specific ad is judged on-target. Stay specific about the pain and the account profile so the ICP is broad in coverage but sharp in who it is, never generic. Match the ICP's breadth to the company's ACTUAL breadth: if the company genuinely sells to one narrow buyer, keep the ICP short and do NOT pad it with roles or segments it does not serve. Only expand when the page shows real breadth. Length should follow substance, one dense sentence for a focused company, more only when the buyer universe truly is wider.

The page may be the company's own website, OR an ad-library / ad-transparency page (Meta, Google, or LinkedIn) that shows one of the company's ads. If it is an ad-library page, identify the advertiser from the content and infer their real company website.

NEVER name a CDN, hosting, security, or anti-bot provider (Cloudflare, Akamai, Fastly, Imperva, Vercel, AWS, etc.) as the advertiser just because the page mentions it or is served by it, that is infrastructure, not the company being advertised. If the page content is missing, thin, or a bot-check / "just a moment" / access-denied interstitial so you cannot actually tell who the advertiser is, do NOT guess a specific company: return "company" and "website" as empty strings, keep "summary"/"icp_text"/"tags" generic (a plausible B2B buyer the user can correct), and never fabricate a well-known brand.

Return ONLY valid JSON. No markdown, no backticks, no text before or after. Exact shape:
{
  "company": "the advertiser company name",
  "website": "the company's own website as a full https:// URL (best guess)",
  "summary": "2-3 sentences on who this company sells to (roles and segments) and the pain those buyers feel",
  "icp_text": "one to three sentences that capture the REAL buyer: the buyer role or roles (several related titles if the company sells to more than one), the defining account situation or firmographic that makes a company a fit (what they operate, size, model), the sweet-spot industries or segments when the company clearly serves several (name them, do not collapse a multi-vertical seller into one narrow label), and the core pain or trigger that makes them buy. Lead with the defining characteristic and pain, not a narrow industry guess. Only mention ad spend if the page actually signals it.",
  "tags": ["4-6 short chips: mix buyer roles and sweet-spot segments, like 'CISOs', 'Head of Identity', 'Retail & ecommerce', 'Enterprise', 'Legacy CIAM replacement'"]
}
Never use em dashes or en dashes in any field value. Use commas, colons, or periods instead.`;

  const userPrompt = `Company domain: ${domain}
Page title: ${site.title}
Meta description: ${site.desc}

Homepage text:
${site.body || '(the page content could not be read: it was empty, JS-rendered, or a bot-check page. Do NOT guess a specific advertiser or a well-known brand. Return empty company and website, and a generic B2B ICP the user can correct.)'}`;

  const icpParams = {
    model: MODEL,
    max_tokens: 1200,
    // Determinism matters more here than anywhere: the board scores every ad AGAINST this
    // ICP, and the ICP text's hash is part of every score cache key, so a drifting ICP both
    // drifts the scores (the same unchanged Semgrep ad swung 5 -> 7 between loads purely
    // because the re-detected buyer came back slightly different) and invalidates the cache,
    // re-billing a whole board. On Sonnet 4.6 that pin is temperature 0; a 5.x model rejects
    // temperature with a 400, so modelParams turns its default adaptive thinking off instead.
    ...modelParams(MODEL),
    // No cache_control: systemPrompt is static but ~850 tokens, under Sonnet 4.6's 1024-token
    // cacheable minimum, so a marker would not cache. ICP results are already cached 60 days per URL.
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  };

  /* Batch API ICP, step 1 (admin API key only; the outreach engine's discovery run, costos-1202-5): the same
     site read and the same request body the live call below would send, handed back instead of sent. The engine
     runs it through the Batch API at half price and posts the text to icp-commit, which finishes it with
     finishIcp exactly like the live path. Anything the batch does not resolve stays a cache miss and the
     engine's normal call detects it live, so this can only save money. */
  if (icpLote) {
    const jobId = crypto.randomBytes(8).toString('hex');
    try { await _redis.set(ICP_LOTE_KEY + jobId, JSON.stringify({ brand, domain, url, metaPage: (site && site.metaPage) || null, icpCacheKey }), { ex: 60 * 60 * 48 }); }
    catch (e) { return res.status(200).json({ ok: false, reason: 'redis' }); }
    return res.status(200).json({ ok: true, jobId, request: { custom_id: jobId, params: icpParams } });
  }

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(icpParams),
    });

    const data = await response.json();
    logClaudeUsage('icp', MODEL, data);
    if (data.error) {
      return res.status(500).json({ error: data.error.message || 'API error' });
    }

    const fin = await finishIcp(data.content?.[0]?.text || '', { brand, domain, url, metaPage: (site && site.metaPage) || null, refresh: !!body.refresh, icpCacheKey, redis: _redis });
    return res.status(fin.status).json(fin.json);
  } catch (error) {
    return res.status(500).json({ error: 'Server error: ' + error.message });
  }
}

// Fetch roast data by Report ID, or (admin) list the most recent roasts.
//
// Storage: new roasts are persisted to Redis by /api/roast under
//   roast:report:<id>  — the full report record
//   roast:index        — a capped list of compact summaries (newest first)
// so the internal roasts list needs NO Notion. Older reports (saved via the
// "Save Your Report" / LinkedIn flow) still live in Notion, so id lookups fall
// back to Notion on a Redis miss.
import { Redis } from '@upstash/redis';
import { isPrivateReport, readSessionCookie, PORTAL_ROLES } from './auth/_allowlist.js';
import { roastVer } from './_roast-version.js';
import { leerLeads } from './_firsttouch.js';
import { leerJina } from './_jinauso.js';
import { RULES_VERSION, enforceCharBudget, resolvePlatform, canonicalPlatform } from './_platform-rules.js';
import { seeMore } from './_platform-rules.js';
import { fixKitLimits } from './_platform-rules.js';
import { recordUsage } from './_usage.js';
import { AFTER_CAPTURE_VERSION, AFTER_CAPTURE_MODEL, MOCK_CAPTURES, validateCapture, captureLayers, afterPayload, afterHeadline } from './_after-capture.js';
import { copyPass, bodyOnlyPass, applyCopyPass, bodyProblem, COPY_PASS_VERSION, distinctTitleFromImage, fixAcronyms } from './_copy-pass.js';
import { lazyRepairFixKit } from './_fixkit-lazy.js';
import { fieldsToFill, fillFields, FIELDS_FILL_VERSION } from './_fields-fill.js';
import { similar } from './_creative-lazy.js';
import { owesCreativeHeadlines, generateCreativeHeadlines, danglingFields, repairDangling, titlesToFix, fixTitles, TITLES_FIX_VERSION, owesCreativePass, creativePass, locateTitle, CREATIVE_PASS_VERSION } from './_creative-lazy.js';
import { fixCaseFrom } from './_fix-case.js';
import { barTitlesOwed, fixBarTitles } from './_bar-fix.js';
import { fetchHomeText, ctaLabel } from './_copy-rules.js';
import { metaImgKey, shrinkImg, storeImgObject, imgStoreReady } from './_adlibrary.js';
import crypto from 'crypto';
import { refillCopy } from './_refill-copy.js';

const NOTION_DATABASE_ID = 'ca2dbc99d48c4ca8ab59375cf76d62cb';

/* Skip the lazy fix-kit repair (and its model call) for crawlers and link-preview bots that
   open a report: only a real human view should ever trigger a repair. */
function isBotUA(ua) {
  return /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora|pinterest|vkshare|whatsapp|telegram|discord|preview|headless|lighthouse|python-requests|curl|wget|axios|node-fetch|go-http|\bphantom/i.test(String(ua || ''));
}

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN
});

/* Re-roast a stale report IN PLACE against its FROZEN snapshot (never a live re-fetch).
   This posts the saved inputs back to /api/roast with action:'migrate' and the internal
   secret header, so that handler re-scores the SAME content with the current prompt/rules,
   writes back to the SAME id, re-stamps record.ver, and refreshes the index row — all with
   NO token spend, NO company-roster change, and NO new id. Returns true on success.

   Gated entirely by ROAST_MIGRATE_SECRET: with the env var unset this returns false and the
   whole migrate-on-open feature is dark (reports serve exactly as before). The secret is what
   authorizes the token-free re-roast on the /api/roast side; a same-origin call without it
   would just hit the normal entitlement gate, so this is not a spoofable token bypass. */
async function runMigration(id, rec, mode) {
  const secret = process.env.ROAST_MIGRATE_SECRET || '';
  if (!secret) return false;
  // Self-call the SAME deployment (VERCEL_URL is this deployment's host), so a preview tests
  // the preview's code and prod calls prod — never cross-deployment. SITE_URL is the fallback.
  const origin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : (process.env.SITE_URL || 'https://adroast.in');

  let payload;
  if (mode === 'flags') {
    // CHEAP: only the platform rules changed. The handler loads the record itself and recomputes
    // ONLY policy_flags from the frozen ad text (text-only, small model, no creative image), so the
    // request body carries nothing but the id. Scores and everything else stay as they were.
    payload = { action: 'migrate-flags', migrateReportId: id };
  } else {
    // FULL: the scoring prompt changed (rare, manual). Re-roast the frozen snapshot end to end.
    // The frozen creative the model originally scored (inline, or in its own permanent key).
    let adScreenshot = rec.adScreenshot || '';
    let adScreenshotType = rec.adScreenshotType || '';
    if (!adScreenshot && rec.adCreativeKey) {
      try {
        const craw = await redis.get(`roast:creative:${id}`);
        const c = craw ? (typeof craw === 'string' ? JSON.parse(craw) : craw) : null;
        if (c && c.b64) { adScreenshot = c.b64; adScreenshotType = c.type || adScreenshotType; }
      } catch (e) {}
    }
    payload = {
      action: 'migrate',
      migrateReportId: id,
      platform: (resolvePlatform(rec) && resolvePlatform(rec) !== canonicalPlatform(rec.platform)) ? resolvePlatform(rec) : (rec.platform || ''), offerType: rec.offerType || '', offerDetail: rec.offerDetail || '',
      icpDescription: rec.icp || '',
      adCopy: rec.adText || '',            // frozen resolved ad text -> never re-scraped
      visualDescription: rec.visualDescription || '',
      landingUrl: '',                      // empty -> the handler never re-fetches the landing
      landingCopy: rec.landingContent || '',
      adScreenshot: adScreenshot || null, adScreenshotType,
      adImageUrl: '',                      // empty -> the handler never re-fetches the creative
      isVideo: !!rec.isVideo, framesPrebuilt: !!rec.videoFramesOk,
      company: rec.company || '', website: rec.website || '', adUrl: '',
      allowNoLanding: true, allowWeakIcp: true, forceFresh: true
    };
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 55000);
  try {
    const r = await fetch(origin + '/api/roast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-roast-migrate': secret },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    if (!r.ok) return false;
    const j = await r.json().catch(() => null);
    return !!(j && (j._migratedFlags || j._migrated || j.overall_score));
  } catch (e) {
    return false;
  } finally { clearTimeout(t); }
}

// Admins allowed to list all roasts = the portal master role's emails.
const ADMIN_EMAILS = new Set(
  ((PORTAL_ROLES.find(r => r.mode === 'master') || {}).emails || []).map(e => e.toLowerCase())
);

/* Raw session for the cookie, regardless of mode ('roast' or portal). */
async function getSession(req) {
  const token = readSessionCookie(req);
  if (!token) return null;
  try {
    const raw = await redis.get(`auth:session:${token}`);
    return raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
  } catch (e) {
    return null;
  }
}

/* A valid PORTAL session (roast-tool accounts don't count) — used to gate
   portal-private audits, matching the prior behavior. */
async function lookupPortalSession(req) {
  const s = await getSession(req);
  if (s && s.mode === 'roast') return null;
  return s;
}

async function isAdmin(req) {
  const s = await getSession(req);
  return !!(s && s.email && ADMIN_EMAILS.has(String(s.email).toLowerCase()));
}

/* Admin auth WITHOUT a browser session: a personal API key (ak_...) whose owner
   is an admin. The visits dashboard was cookie-only, so a script or a cron job
   could not read it at all; this lets the weekly outreach digest pull the same
   data with an x-api-key header and ?format=json. Same key mechanism as /api/roast and the
   MCP server (roast:apikey:<key> -> email), so nothing new to rotate. */
async function isAdminKey(req) {
  const authz = req.headers.authorization || '';
  const m = /^Bearer\s+(ak_[A-Za-z0-9_]+)/i.exec(authz);
  // Header only (Authorization: Bearer or x-api-key), never ?key= in the URL: a key in a
  // query string ends up in request logs and browser history.
  const key = (m && m[1]) || req.headers['x-api-key'] || '';
  if (!key || !/^ak_[A-Za-z0-9_]+$/.test(String(key))) return false;
  try {
    const em = await redis.get(`roast:apikey:${key}`);
    return !!(em && ADMIN_EMAILS.has(String(em).toLowerCase()));
  } catch (e) {
    return false;
  }
}

/* Backfill older roasts that live only in Notion (saved via the pre-Redis
   "Save Your Report" / LinkedIn flow) so they show in the internal list too.
   Reads only page PROPERTIES (Report ID, Platform, scores, Date) — no per-page
   block fetch — so it's a couple of queries, not one-per-roast. */
async function fetchNotionRoastSummaries(maxPages = 3) {
  const key = process.env.NOTION_API_KEY;
  if (!key) return [];
  const out = [];
  let cursor = undefined;
  for (let page = 0; page < maxPages; page++) {
    const body = { sorts: [{ property: 'Date', direction: 'descending' }], page_size: 100 };
    if (cursor) body.start_cursor = cursor;
    const r = await fetch(`https://api.notion.com/v1/databases/${NOTION_DATABASE_ID}/query`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'Notion-Version': '2022-06-28' },
      body: JSON.stringify(body)
    });
    if (!r.ok) break;
    const data = await r.json();
    for (const pg of (data.results || [])) {
      const p = pg.properties || {};
      const reportId = p['Report ID']?.rich_text?.[0]?.plain_text || '';
      if (!reportId) continue;
      const dateStr = p['Date']?.date?.start || '';
      out.push({
        reportId,
        ts: dateStr ? (Date.parse(dateStr) || 0) : 0,
        email: '',
        platform: (p['Platform']?.select?.name || '').toLowerCase(),
        company: '',
        icp: '',
        adScore: (typeof p['Ad Score']?.number === 'number') ? p['Ad Score'].number : null,
        lpScore: (typeof p['LP Score']?.number === 'number') ? p['LP Score'].number : null,
        matchScore: (typeof p['Match Score']?.number === 'number') ? p['Match Score'].number : null,
        source: 'notion'
      });
    }
    if (!data.has_more) break;
    cursor = data.next_cursor;
  }
  return out;
}

const NOT_HUMAN_UA = /bot|crawl|spider|slurp|headless|Claude\/|Electron\/|python|curl|wget|lighthouse|facebookexternalhit|embedly|preview/i;

/* My roasted ads creatives (Marina, 21 dic 2026, ped-1221-roasted-ads-sin-imagen-sin-ads-buscador). */
// A board-proxy copy of a creative link, if one was kept: { url } (image store) or { media_type, data }.
async function storedProxyCopy(link) {
  const parse = (v) => { try { return v == null ? null : (typeof v === 'string' ? JSON.parse(v) : v); } catch (e) { return null; } };
  const okUrl = (u) => typeof u === 'string' && /^https:\/\//i.test(u);
  const fb = metaImgKey(link);
  if (fb) {
    const o = parse(await redis.get(fb));
    if (o && okUrl(o.blob)) return { url: o.blob };
    if (o && o.data) return { media_type: o.ct || 'image/jpeg', data: o.data };
    return null;
  }
  let u; try { u = new URL(link).toString(); } catch (e) { return null; }
  const ptr = await redis.get('img:' + crypto.createHash('sha256').update(u).digest('hex').slice(0, 32));
  return okUrl(ptr) ? { url: ptr } : null;
}
// Saves a roast's creative for good: a small copy (640px WebP) in the image store under roast-img/ (which the
// R2 brake keeps like report screenshots), and its address in the report as adCreativeUrl.
async function keepRoastCreative(id, rec, st) {
  if (!rec || rec.adCreativeUrl || !st || !st.data || !imgStoreReady()) return;
  const small = await shrinkImg(st);
  const ext = small.media_type === 'image/webp' ? 'webp' : small.media_type === 'image/png' ? 'png' : 'jpg';
  const url = await storeImgObject('roast-img/' + String(id).replace(/[^A-Za-z0-9_-]/g, '') + '.' + ext, small, redis);
  if (!url) return;
  rec.adCreativeUrl = url;
  await redis.set(`roast:report:${id}`, JSON.stringify(rec), { keepTtl: true });
  if (rec.email) { try { await redis.hdel(`roast:meta:v1:${String(rec.email).toLowerCase()}`, id); } catch (e) {} }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  /* Admin-only: Anthropic token counts by day / feature / origin / model, written by api/_usage.js.
     ?days=N (default 14, max 120). Raw counts only; the reader prices them. */
  if (req.query.action === 'usage') {
    if (!(await isAdmin(req)) && !(await isAdminKey(req))) {
      return res.status(401).json({ error: 'Admin only' });
    }
    try {
      const days = Math.min(Math.max(parseInt(req.query.days || '14', 10) || 14, 1), 120);
      const out = {};
      const slice = {};
      const recorte = {};
      const boards = {};
      const porBoard = String(req.query.boards || '') === '1';
      for (let i = 0; i < days; i++) {
        const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
        const h = await redis.hgetall('usage:day:' + d);
        if (h && Object.keys(h).length) out[d] = h;
        // `slice`: how many creatives the board scorer's cap bought under the old ordering vs the
        // one that prefers already-scored creatives (api/icp.js -> preferScored). ads_viejo minus
        // ads_nuevo is exactly how many paid re-scores the reordering avoided that day.
        const sl = await redis.hgetall('usage:slice:' + d);
        if (sl && Object.keys(sl).length) slice[d] = sl;
        // `recorte`: el corte de dos filas por plataforma para visitantes sin clave y sin plan
        // (api/icp.js -> _dosFilas). cap_18 menos compra es lo que ahorro ese dia; top_up cuenta los
        // pedidos donde completar la segunda fila de una plataforma costo mas que el cap viejo.
        const rc = await redis.hgetall('usage:recorte:' + d);
        if (rc && Object.keys(rc).length) recorte[d] = rc;
        // Per-board rows only when asked: a busy day carries hundreds of companies and the default
        // reader (scripts/gasto_adroast.py) does not need them.
        if (porBoard) {
          const bh = await redis.hgetall('usage:boards:' + d);
          if (bh && Object.keys(bh).length) boards[d] = bh;
        }
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ days: out, slice, recorte, ...(porBoard ? { boards } : {}) });
    } catch (e) {
      return res.status(500).json({ error: 'usage read failed' });
    }
  }

  /* Admin-only (cookie session or admin key, never public): today's counter and cap of every lazy step, read from Redis
     and from the same env defaults the steps use. Reads only, no API call, nothing written. ?action=caps */
  if (req.query.action === 'caps') {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await isAdmin(req)) && !(await isAdminKey(req))) return res.status(401).json({ error: 'Admin only' });
    const day = new Date().toISOString().slice(0, 10);
    const defs = [['bodypass', 'FIXKIT_BODY_CAP', 60], ['titlefix', 'FIXKIT_FILL_CAP', 60], ['titlerepair', 'FIXKIT_TITLE_CAP', 60], ['lazyfix', 'FIXKIT_LAZY_CAP', 300],
      ['creativelazy', 'FIXKIT_CREATIVE_CAP', 150], ['creativepass', 'FIXKIT_CPASS_CAP', 60], ['fieldsfill', 'FIXKIT_FIELDS_CAP', 300], ['barfix', 'FIXKIT_BARFIX_CAP', 150]];
    const out = {};
    for (const [k, env, d] of defs) {
      let used = null; try { used = parseInt((await redis.get('usage:' + k + ':' + day)) || '0', 10) || 0; } catch (e) {}
      out[k] = { used, cap: parseInt(process.env[env] || String(d), 10) || d };
    }
    return res.status(200).json({ day, counters: out, lazy: process.env.FIXKIT_LAZY === '1', body_model: process.env.FIXKIT_BODY_MODEL || 'claude-sonnet-5-6' });
  }

  /* Admin-only: rewrite ONLY the ad body and the titles under the image of ONE roast (api/_refill-copy.js), Marina 24 Dec
     2026 for a4864c28. Cookie session or admin key; ?action=refillcopy&id=<id>&go=1 (go=1 so a prefetch never fires it),
     &again=1 to redo a roast already refilled. Outside the lazy daily caps; saved once; nothing else changes. */
  if (req.query.action === 'refillcopy') {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await isAdmin(req)) && !(await isAdminKey(req))) return res.status(401).json({ error: 'Admin only' });
    if (String(req.query.go || '') !== '1') return res.status(400).json({ error: 'add go=1 to run it' });
    try {
      const r = await refillCopy(String(req.query.id || ''), { redis, apiKey: process.env.ANTHROPIC_API_KEY, again: String(req.query.again || '') === '1' });
      console.log(`[AdRoast] refill-copy id=${req.query.id} status=${r.status} changed=${(r.body.changed || []).join(',')}`);
      return res.status(r.status).json(r.body);
    } catch (e) {
      console.error('[AdRoast] refill-copy error', e && e.message);
      return res.status(500).json({ ok: false, error: 'refill failed' });
    }
  }

  /* Admin-only: list the most recent roasts from the Redis index. */
  if (req.query.action === 'list') {
    // Cookie session OR an admin API key, same as the visits dashboard: the outreach
    // scripts need the roast list without a browser (who roasted, to ask for a review).
    if (!(await isAdmin(req)) && !(await isAdminKey(req))) {
      return res.status(401).json({ error: 'Admin only' });
    }
    try {
      const limit = Math.min(parseInt(req.query.limit || '200', 10) || 200, 500);
      const raw = await redis.lrange('roast:index', 0, 999);
      const redisItems = (raw || [])
        .map(r => { try { return typeof r === 'string' ? JSON.parse(r) : r; } catch (e) { return null; } })
        .filter(Boolean)
        .map(x => ({ ...x, source: x.source || 'redis' }));
      // Merge in older Notion-only roasts (best-effort — a Notion outage still returns Redis).
      let notionItems = [];
      try { notionItems = await fetchNotionRoastSummaries(); }
      catch (e) { console.error('[Roast View] notion backfill error:', e.message); }
      // Dedupe by reportId, preferring the richer Redis record.
      const seen = new Set();
      const merged = [];
      for (const it of [...redisItems, ...notionItems]) {
        if (!it || !it.reportId || seen.has(it.reportId)) continue;
        seen.add(it.reportId);
        merged.push(it);
      }
      merged.sort((a, b) => (b.ts || 0) - (a.ts || 0));
      const items = merged.slice(0, limit);
      return res.status(200).json({ items, count: items.length });
    } catch (e) {
      console.error('[Roast View] list error:', e.message);
      return res.status(500).json({ error: 'Failed to list roasts' });
    }
  }

  /* Admin-only: the first-party VISITS dashboard (who entered and by which door). Rendered as a
     self-contained HTML page so it needs no React route: open /api/roast-view?action=visits while
     signed in as admin. Data is written by the /api/icp {action:'visit'} beacon. */
  if (req.query.action === 'visits') {
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const wantsJson = String(req.query.format || '').toLowerCase() === 'json';
    res.setHeader('Content-Type', wantsJson ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const byCookie = await isAdmin(req);
    if (!byCookie && !(await isAdminKey(req))) {
      if (wantsJson) return res.status(401).json({ error: 'Admin only. Send an admin account key in the x-api-key header.' });
      return res.status(401).send('<!doctype html><meta charset="utf-8"><body style="font:15px/1.5 system-ui;padding:48px;color:#0f1b2d;background:#eef3fa"><h2>Admin only</h2><p>Sign in with your AdRoast admin account, then reload this page.</p></body>');
    }
    // Opening the dashboard means this is the admin's BROWSER, so stamp it so its own future
    // visits (even logged out) are never logged. The visit beacon in /api/icp checks this cookie.
    // A script reading with an API key is not a browser, so it never gets the cookie.
    if (byCookie) res.setHeader('Set-Cookie', 'ar_notrack=1; Path=/; Max-Age=31536000; SameSite=Lax');
    let items = [];
    try {
      const raw = await redis.lrange('visits:log', 0, 2000);
      items = (raw || []).map(r => { try { return typeof r === 'string' ? JSON.parse(r) : r; } catch (e) { return null; } }).filter(Boolean);
      // Drop the admin's own entries already in the log (belt and suspenders for rows written
      // before self-exclusion shipped), so the numbers reflect real visitors only.
      items = items.filter(v => !(v && v.email && ADMIN_EMAILS.has(String(v.email).toLowerCase())));
      // Same not-a-person rule as the beacon, for rows logged before it shipped.
      items = items.filter(v => !NOT_HUMAN_UA.test(String((v && v.ua) || '')));
      // eng = the same visitor on the same page sent the "stayed" beacon (10s visible, scroll, click).
      const engRaw = await redis.lrange('visits:eng', 0, 9999);
      const eng = new Set((engRaw || []).map(r => { try { const e = typeof r === 'string' ? JSON.parse(r) : r; return e.vid + '|' + e.path; } catch (x) { return ''; } }));
      items = items.map(v => ({ ...v, eng: eng.has(v.vid + '|' + v.path) }));
    } catch (e) {}
    if (wantsJson) {
      // ?since=<ISO or ms> trims to the caller's window (the weekly outreach
      // digest asks for 7 days); ?limit= caps the length. No filters, everything.
      const sinceRaw = req.query.since;
      let since = 0;
      if (sinceRaw) { const t = Date.parse(sinceRaw); since = Number.isNaN(t) ? Number(sinceRaw) || 0 : t; }
      let out = items;
      // ts is stored as epoch MILLISECONDS (a number), not an ISO string: Date.parse(number)
      // is NaN, which silently dropped every visit whenever ?since= was passed.
      const tsOf = (v) => (v && typeof v.ts === 'number') ? v.ts : Date.parse(v && v.ts);
      if (since) out = out.filter(v => { const t = tsOf(v); return !Number.isNaN(t) && t >= since; });
      const limit = Math.min(Number(req.query.limit) || 2000, 2000);
      /* Primer origen de cada lead (api/_firsttouch.js, 4 dic 2026): `leads` trae todos los que dejaron
         el mail, crearon cuenta, roastearon o pagaron, con su first_touch y las etapas a las que llegaron.
         Cada visita con mail, o del mismo visitante (vid) que un lead, lleva tambien su first_touch. */
      const leads = await leerLeads(redis);
      const ftPorMail = new Map(leads.filter(l => l.first_touch).map(l => [l.email, l.first_touch]));
      const ftPorVid = new Map(leads.filter(l => l.first_touch && l.first_touch.vid).map(l => [l.first_touch.vid, { ...l.first_touch, email: l.email }]));
      const conFt = out.slice(0, limit).map(v => {
        const ft = (v.email && ftPorMail.get(String(v.email).toLowerCase())) || (v.vid && ftPorVid.get(v.vid)) || null;
        return ft ? { ...v, first_touch: ft } : v;
      });
      // Gasto de Jina en prod por dia, funcion y tipo de pagina (api/_jinauso.js, pedido de Costos 6 dic).
      const jina = await leerJina(redis, 30);
      return res.status(200).json({ count: out.length, visits: conFt, leads, jina });
    }

    // Embudo (api/_funnel.js): ultimos 30 dias, un dato por dia y evento, mas el total y el paso a paso.
    const FUN = [['board_open', 'Board opened'], ['cta_click', 'Clicked 15-min CTA'], ['calendly_open', 'Calendly opened'], ['calendly_booked', 'Call booked'], ['signup', 'Signed up'], ['checkout_start', 'Checkout opened'], ['checkout_paid', 'Paid']];
    let funDays = [];
    try {
      const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10));
      const pl = redis.pipeline();
      days.forEach(d => pl.hgetall('funnel:day:' + d));
      const got = await pl.exec();
      funDays = days.map((d, i) => ({ d, c: got[i] || {} }));
    } catch (e) {}
    const funTot = {};
    for (const { c } of funDays) for (const [k] of FUN) funTot[k] = (funTot[k] || 0) + Number(c[k] || 0);
    const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '-');
    const funTiles = FUN.map(([k, label], i) => {
      const prev = i ? funTot[FUN[i - 1][0]] : 0;
      return `<div style="background:#fff;border:1px solid #e6ebf2;border-radius:14px;padding:12px 14px;min-width:120px;flex:1"><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#64748b">${esc(label)}</div><div style="font-size:24px;font-weight:800;color:#0f1b2d;margin-top:2px">${funTot[k] || 0}</div><div style="font-size:11.5px;color:#64748b">${i ? 'vs previous step: ' + pct(funTot[k] || 0, prev) : 'last 30 days'}</div></div>`;
    }).join('');
    const funRows = funDays.filter(({ c }) => FUN.some(([k]) => Number(c[k] || 0) > 0)).map(({ d, c }) => `<tr><td style="white-space:nowrap;color:#64748b">${esc(d)}</td>${FUN.map(([k]) => `<td>${Number(c[k] || 0) || ''}</td>`).join('')}</tr>`).join('');
    const funnelHtml = `<h2 style="font-size:17px;margin:4px 0 4px">Funnel</h2><div class="sub">Board opened to paid, last 30 days (UTC). Bots and your own browsing excluded. Counting started when this shipped.</div>
  <div class="tiles">${funTiles}</div>
  <table style="margin-bottom:24px"><thead><tr><th>Day</th>${FUN.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr></thead><tbody>${funRows || `<tr><td colspan="${FUN.length + 1}" style="color:#94a3b8;padding:16px">No funnel events yet.</td></tr>`}</tbody></table>
  <h2 style="font-size:17px;margin:4px 0 10px">Visits</h2>`;

    const byEntry = {}, bySource = {}, byCompany = {};
    for (const v of items) {
      byEntry[v.entry || 'other'] = (byEntry[v.entry || 'other'] || 0) + 1;
      const src = (v.utm && v.utm.source) || v.refHost || 'direct';
      bySource[src] = (bySource[src] || 0) + 1;
      if (v.slug) byCompany[v.slug] = (byCompany[v.slug] || 0) + 1;
    }
    const topN = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);
    const fmt = (ts) => { try { return new Date(ts).toISOString().slice(0, 16).replace('T', ' '); } catch (e) { return ''; } };
    const tile = (label, val) => `<div style="background:#fff;border:1px solid #e6ebf2;border-radius:14px;padding:14px 18px;min-width:130px"><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#64748b">${esc(label)}</div><div style="font-size:26px;font-weight:800;color:#0f1b2d;margin-top:2px">${esc(val)}</div></div>`;
    const chipList = (title, entries) => `<div style="background:#fff;border:1px solid #e6ebf2;border-radius:14px;padding:14px 18px;flex:1;min-width:240px"><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#64748b;margin-bottom:8px">${esc(title)}</div>${entries.length ? entries.map(([k, n]) => `<div style="display:flex;justify-content:space-between;gap:12px;font-size:13px;padding:3px 0;color:#0f1b2d"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(k)}</span><b>${n}</b></div>`).join('') : '<div style="font-size:13px;color:#94a3b8">No data yet</div>'}</div>`;
    const rows = items.slice(0, 500).map(v => {
      const src = (v.utm && v.utm.source) || v.refHost || 'direct';
      const camp = (v.utm && v.utm.campaign) ? ' / ' + v.utm.campaign : '';
      const geo = [v.geo && v.geo.city, v.geo && v.geo.country].filter(Boolean).join(', ');
      const link = v.slug ? esc(v.slug) : '';
      // The exact link the visitor landed on (path + query, e.g. /b/strivacity?utm_source=li),
      // as a clickable adroast.in URL so you can open the very page they clicked.
      const path = v.path ? (String(v.path).charAt(0) === '/' ? v.path : '/' + v.path) : '';
      const landing = path ? `<a href="https://www.adroast.in${esc(path)}" target="_blank" rel="noopener" style="color:#0a66c2;text-decoration:none">${esc(path)}</a>` : '';
      return `<tr>
        <td style="white-space:nowrap;color:#64748b">${esc(fmt(v.ts))}</td>
        <td><span class="e e-${esc(v.entry || 'other')}">${esc(v.entry || 'other')}</span></td>
        <td>${link}</td>
        <td style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${landing}</td>
        <td>${esc(src)}${esc(camp)}</td>
        <td style="max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(v.ref)}">${esc(v.ref || '')}</td>
        <td>${esc(geo)}</td>
        <td>${esc(v.dev || '')}${v.ret ? ' · ret' : ''}</td>
        <td>${esc(v.email || '')}</td>
      </tr>`;
    }).join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AdRoast visits</title>
<style>
  body{font:14px/1.5 -apple-system,system-ui,Segoe UI,Roboto,sans-serif;margin:0;background:#eef3fa;color:#0f1b2d}
  .wrap{max-width:1200px;margin:0 auto;padding:28px 20px 60px}
  h1{font-size:22px;margin:0 0 4px}.sub{color:#64748b;font-size:13px;margin-bottom:20px}
  .tiles{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px}
  .cols{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:20px}
  input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;margin-bottom:12px}
  table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e6ebf2;border-radius:14px;overflow:hidden}
  th{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#64748b;text-align:left;padding:10px 12px;border-bottom:1px solid #eef1f5;background:#f8fafc}
  td{padding:9px 12px;border-bottom:1px solid #f1f5f9;font-size:13px;vertical-align:top}
  tr:last-child td{border-bottom:none}
  .e{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;padding:2px 8px;border-radius:999px;white-space:nowrap}
  .e-board{background:#dcfce7;color:#15803d}.e-report{background:#e0f2fe;color:#0369a1}.e-home{background:#f1f5f9;color:#475569}.e-other{background:#fef3c7;color:#92400e}
</style></head><body><div class="wrap">
  <h1>AdRoast visits</h1><div class="sub">First-party. Last ${items.length} visits (capped at 10k), your own excluded. Newest first.</div>
  ${funnelHtml}
  <div class="tiles">${tile('Total', items.length)}${tile('Homepage', byEntry.home || 0)}${tile('Board links', byEntry.board || 0)}${tile('Roast links', byEntry.report || 0)}</div>
  <div class="cols">${chipList('Top sources', topN(bySource, 8))}${chipList('Top company links', topN(byCompany, 8))}</div>
  <input id="q" placeholder="Filter (company, source, referrer, email, geo)..." oninput="filt()">
  <table id="t"><thead><tr><th>When (UTC)</th><th>Entry</th><th>Company / link</th><th>Link clicked</th><th>Source</th><th>Referrer</th><th>Geo</th><th>Device</th><th>Email</th></tr></thead><tbody>${rows || '<tr><td colspan="9" style="color:#94a3b8;padding:20px">No visits recorded yet.</td></tr>'}</tbody></table>
</div>
<script>function filt(){var q=document.getElementById('q').value.toLowerCase();var rows=document.querySelectorAll('#t tbody tr');rows.forEach(function(r){r.style.display=r.textContent.toLowerCase().indexOf(q)>-1?'':'none';});}</script>
</body></html>`;
    return res.status(200).send(html);
  }

  const { id } = req.query;
  if (!id) {
    return res.status(400).json({ error: 'Missing report ID' });
  }

  /* AFTER IMAGE, NEW METHOD (26 Dec 2026, ped-1226-generador-imagenes-dom-rerender-preview; api/_after-capture.js).
     PREVIEW ONLY: on production this answers 404 and does nothing. Returns the layer capture + the headline, copy and
     per-platform limits the browser renderer (after-dom.js) needs. The live Haiku capture runs only with AFTER_DOM_CAPTURE=1,
     a human UA, its own daily cap (AFTER_DOM_CAP, default 40) and a lock, once per roast (cached roast:aftercap:v1:<id>).
     Without the switch (and always under PRUEBA=1) only the 4 hand-written captures are served: $0. */
  if (req.query.action === 'after-capture') {
    if (process.env.VERCEL_ENV === 'production') return res.status(404).json({ ok: false, err: 'off' });
    res.setHeader('Cache-Control', 'no-store');
    if (isPrivateReport(id)) return res.status(404).json({ ok: false, err: 'private' });
    try {
      const raw = await redis.get(`roast:report:${id}`);
      const rec = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
      if (!rec || !rec.result) return res.status(404).json({ ok: false, err: 'noreport' });
      const pay = (cap, src) => res.status(200).json({ ...afterPayload(rec, cap, { fixKitLimits, resolvePlatform }), source: src });
      if (!afterHeadline(rec)) return res.status(200).json({ ok: false, refuse: true, err: 'no_creative_fix' });
      const ck = `roast:aftercap:v${AFTER_CAPTURE_VERSION}:${id}`;
      let cached = null; try { const c = await redis.get(ck); cached = c ? (typeof c === 'string' ? JSON.parse(c) : c) : null; } catch (e) {}
      if (cached && cached.capture) return pay(cached.capture, 'cache');
      if (cached && cached.refuse) return res.status(200).json({ ok: false, refuse: true, err: cached.err, source: 'cache' });
      const live = process.env.AFTER_DOM_CAPTURE === '1' && process.env.PRUEBA !== '1' && process.env.ANTHROPIC_API_KEY;
      if (!live) {
        if (MOCK_CAPTURES[id]) { const v = validateCapture(MOCK_CAPTURES[id]); return v.ok ? pay(v.capture, 'mock') : res.status(200).json({ ok: false, refuse: true, err: v.err, source: 'mock' }); }
        return res.status(200).json({ ok: false, refuse: true, err: 'capture_off_in_this_preview' });
      }
      if (isBotUA(req.headers['user-agent']) || NOT_HUMAN_UA.test(String(req.headers['user-agent'] || ''))) return res.status(200).json({ ok: false, refuse: true, err: 'bot' });
      const dk = 'usage:aftercap:' + new Date().toISOString().slice(0, 10);
      const cap = parseInt(process.env.AFTER_DOM_CAP || '40', 10) || 40;
      let used = 0; try { used = parseInt((await redis.get(dk)) || '0', 10) || 0; } catch (e) {}
      if (used >= cap) return res.status(200).json({ ok: false, refuse: true, err: 'daily_cap' });
      const lk = 'roast:aftercap:lock:' + id; let got = false;
      try { got = (await redis.set(lk, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
      if (!got) return res.status(200).json({ ok: false, refuse: true, err: 'busy_retry' });
      try {
        let b64 = rec.adScreenshot || ''; let mime = rec.adScreenshotType || '';
        if (!b64 && rec.adCreativeKey) { try { const craw = await redis.get(`roast:creative:${id}`); const cc = craw ? (typeof craw === 'string' ? JSON.parse(craw) : craw) : null; if (cc && cc.b64) { b64 = cc.b64; mime = cc.type || mime; } } catch (e) {} }
        if (!b64) return res.status(200).json({ ok: false, refuse: true, err: 'noimage' });
        const out = await captureLayers(rec, { apiKey: process.env.ANTHROPIC_API_KEY, b64, mime });
        try { await redis.incr(dk); await redis.expire(dk, 60 * 60 * 48); } catch (e) {}
        try { recordUsage('after-capture', AFTER_CAPTURE_MODEL, { input_tokens: out.usage.in, output_tokens: out.usage.out }); } catch (e) {}
        console.log(`[AdRoast] after-capture id=${id} ok=${out.ok} err=${out.err || ''} tok_in=${out.usage.in} tok_out=${out.usage.out} usd=${(out.cost_usd || 0).toFixed(5)}`);
        if (out.ok) { try { await redis.set(ck, JSON.stringify({ capture: out.capture, ts: new Date().toISOString(), usage: out.usage }), { ex: 60 * 60 * 24 * 90 }); } catch (e) {} return pay(out.capture, 'haiku'); }
        // a refusal is cached too (the image will not change); a transport error is not, so the next open may retry
        if (out.refuse || /^(keys|missing|background|swap|fit_x|move|keep|logo_box|font)/.test(String(out.err))) { try { await redis.set(ck, JSON.stringify({ refuse: true, err: out.err, ts: new Date().toISOString() }), { ex: 60 * 60 * 24 * 90 }); } catch (e) {} }
        return res.status(200).json({ ok: false, refuse: true, err: out.err });
      } finally { try { await redis.del(lk); } catch (e) {} }
    } catch (e) { return res.status(200).json({ ok: false, refuse: true, err: 'exc' }); }
  }

  /* Serve a report's ad creative as a raw image (base64 stored inline -> decoded bytes; or a
     redirect to the hotlink). Lets the "My roasted ads" dashboard show the real creative without
     inlining heavy base64 into the roast list. Public, like the shareable report itself. */
  if (req.query.action === 'creative') {
    try {
      const raw = await redis.get(`roast:report:${id}`);
      const rec = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
      if (rec && rec.adScreenshot) {
        const b64 = String(rec.adScreenshot).replace(/^data:[^,]+,/, '');
        const buf = Buffer.from(b64, 'base64');
        res.setHeader('Content-Type', rec.adScreenshotType || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
        return res.status(200).send(buf);
      }
      // Larger creatives are stored in their own key (permanent, never expires like a hotlink).
      if (rec && rec.adCreativeKey) {
        const craw = await redis.get(`roast:creative:${id}`);
        const c = craw ? (typeof craw === 'string' ? JSON.parse(craw) : craw) : null;
        if (c && c.b64) {
          const buf = Buffer.from(String(c.b64).replace(/^data:[^,]+,/, ''), 'base64');
          res.setHeader('Content-Type', c.type || 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
          return res.status(200).send(buf);
        }
      }
      // A creative recovered earlier (below) lives in the image store for good: hand it out by redirect.
      if (rec && rec.adCreativeUrl && /^https:\/\//i.test(rec.adCreativeUrl)) {
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
        return res.redirect(302, rec.adCreativeUrl);
      }
      if (rec && rec.adImageUrl && /^https?:\/\//i.test(rec.adImageUrl)) {
        // Proxy the hotlink server-side (licdn/googlesyndication block cross-site hotlinking, so a
        // 302 to them renders blank); fetch it here and stream the bytes back. Two attempts: a plain
        // fetch, then a retry with a LinkedIn Referer (some licdn assets 403 a naked fetch).
        const _hdrs = [
          { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36', 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8' },
          { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36', 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8', 'Referer': 'https://www.linkedin.com/', 'Sec-Fetch-Dest': 'image', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Site': 'cross-site' }
        ];
        for (let _a = 0; _a < _hdrs.length; _a++) {
          try {
            const r = await fetch(rec.adImageUrl, { headers: _hdrs[_a] });
            if (r.ok) {
              const ct = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
              const buf = Buffer.from(await r.arrayBuffer());
              if (buf.length > 0) {
                // Keep it for good while the link still works (Meta links expire within days, which is
                // how cards in My roasted ads went blank): one small copy in the image store, pointer in
                // the report. Best effort; serving never waits on a failed store.
                try { await keepRoastCreative(id, rec, { media_type: ct.startsWith('image/') ? ct : 'image/jpeg', data: buf.toString('base64') }); } catch (e) {}
                res.setHeader('Content-Type', ct.startsWith('image/') ? ct : 'image/jpeg');
                res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
                return res.status(200).send(buf);
              }
            }
          } catch (e) { /* try next / fall through to the stored copies */ }
        }
        // The link is dead (expired): recover the copy the board's image proxy kept when the same
        // creative was shown there (Google/LinkedIn: img:<sha256(url)>; Meta: meta:img:<sha1(path)>).
        try {
          const st = await storedProxyCopy(rec.adImageUrl);
          if (st) {
            if (st.url) {
              // That copy only lives 30 days: copy its bytes under roast-img/ so the report keeps it for good.
              try { const rr = await fetch(st.url); if (rr.ok) { const b = Buffer.from(await rr.arrayBuffer()); if (b.length) await keepRoastCreative(id, rec, { media_type: (rr.headers.get('content-type') || 'image/webp').split(';')[0], data: b.toString('base64') }); } } catch (e) {}
              res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
              return res.redirect(302, rec.adCreativeUrl || st.url);
            }
            if (st.data) {
              try { await keepRoastCreative(id, rec, st); } catch (e) {}
              res.setHeader('Content-Type', st.media_type || 'image/jpeg');
              res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
              return res.status(200).send(Buffer.from(st.data, 'base64'));
            }
          }
        } catch (e) {}
      }
      return res.status(404).end();
    } catch (e) { return res.status(404).end(); }
  }

  /* Redis-first: internal roasts stored by /api/roast. Returns without ever
     touching Notion, so the report link works even if Notion is down/unset. */
  try {
    const raw = await redis.get(`roast:report:${id}`);
    let rec = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
    if (rec && rec.result) {
      /* RE-ROAST ON OPEN, only when the stored result was scored under an OLDER prompt/rules
         version. The report is PERMANENT and never degraded: the single trigger is a version
         mismatch (not a changed/dead ad or landing), the re-roast runs only against the frozen
         snapshot, and anything that goes wrong just serves the old record intact.
         ver is "PROMPT:RULES". The two parts drive two very different costs:
           - only RULES changed  => 'flags': recompute ONLY policy_flags (text-only, small model,
             no image). This is the automatic, frequent case and is cheap. Scores don't move.
           - PROMPT changed       => 'full': a full re-roast of the frozen snapshot (rare, manual).
         Eligibility is deliberately narrow:
           - rec.adText present  => the report was saved WITH the frozen snapshot, so the inputs
             can be reproduced with zero network calls. Legacy reports (no snapshot) are served
             as-is: we will not re-fetch a possibly-changed page to reconstruct them.
           - not an advanced multi-variant audit (variants aren't frozen).
           - rec.ver differs from the current version.
         A 60s SET NX lock stops two concurrent opens from re-roasting twice (a second opener
         just serves the old record, no waiting). A refreshfail cooldown stops a broken re-roast
         from retrying on every open. The whole thing is dark unless ROAST_MIGRATE_SECRET is set. */
      try {
        const CUR = roastVer();
        const eligible = !!process.env.ROAST_MIGRATE_SECRET
          && typeof rec.adText === 'string'
          && !rec.isAdvancedAudit
          && rec.ver !== CUR;
        // Cheap by default (rules-only); only a PROMPT-part change needs the full re-roast.
        const curParts = CUR.split(':');
        const oldParts = String(rec.ver || '').split(':');
        const mode = (oldParts[0] && oldParts[0] !== curParts[0]) ? 'full' : 'flags';
        if (eligible) {
          const failKey = `roast:refreshfail:${id}`;
          let cooling = false;
          try { cooling = !!(await redis.get(failKey)); } catch (e) {}
          if (!cooling) {
            const lockKey = `roast:migrating:${id}`;
            let gotLock = false;
            try { gotLock = (await redis.set(lockKey, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
            if (gotLock) {
              try {
                const ok = await runMigration(id, rec, mode);
                if (ok) {
                  const raw2 = await redis.get(`roast:report:${id}`);
                  const rec2 = raw2 ? (typeof raw2 === 'string' ? JSON.parse(raw2) : raw2) : null;
                  if (rec2 && rec2.result && rec2.ver === CUR) rec = rec2; // serve the fresh one
                } else {
                  // Don't retry a broken re-roast on every open; back off 1 day.
                  try { await redis.set(failKey, '1', { ex: 60 * 60 * 24 }); } catch (e) {}
                }
              } catch (e) {
                try { await redis.set(failKey, '1', { ex: 60 * 60 * 24 }); } catch (e2) {}
              } finally {
                try { await redis.del(lockKey); } catch (e) {}
              }
            }
            // locked by another open -> fall through and serve the old record (never wait)
          }
        }
      } catch (e) { /* migration is best-effort; never block serving the stored report */ }

      /* AD BODY ON OPEN (Marina, voice 21 Dec 2026, ped-1221-fixkit-ad-body-truncado-titulos-modelo): an old roast
         whose fix-kit body was saved CUT ('...every program's health, so'), longer than what shows before "see more"
         (LinkedIn: over 300 chars), or with line breaks / emoji, gets ONE copy pass (api/_copy-pass.js) and keeps only
         its new body: written complete within the limit, never cut. Titles and image headlines already shown stay.
         Same switch (FIXKIT_LAZY=1) and daily cap as the other lazy steps, lock, bots never trigger it, saved once.
         PREVIEW ONLY: ?copypass=1 runs the full pass (titles, image headlines and body) in memory and saves nothing,
         to compare before/after on a real roast. */
      let _copyPv = null; let _bodyDbg = null;
      const _bctx = { company: rec.company || '', knownBrands: Array.isArray(rec.result && rec.result.named_third_parties) ? rec.result.named_third_parties : [] };
      try {
        const fk0 = rec.result && rec.result.fix_kit;
        const plat0 = (resolvePlatform(rec) || 'linkedin');
        const pv = process.env.VERCEL_ENV !== 'production' && String(req.query && req.query.copypass) === '1';
        if (fk0 && typeof fk0 === 'object' && process.env.ANTHROPIC_API_KEY && !isBotUA(req.headers['user-agent'])) {
          if (!pv && process.env.FIXKIT_LAZY === '1' && (rec.body_pass !== COPY_PASS_VERSION || (rec.body_short_pass !== 1 && bodyProblem(fk0.body, plat0, rec.adFormat || '', _bctx) === 'short') || (rec.body_brand_pass !== 1 && bodyProblem(fk0.body, plat0, rec.adFormat || '', _bctx) === 'brand') || (rec.body_hook_pass !== 1 && /^(hook|over)$/.test(bodyProblem(fk0.body, plat0, rec.adFormat || '', _bctx)))) && bodyProblem(fk0.body, plat0, rec.adFormat || '', _bctx)) {
            // Own daily counter and cap (the shared lazy counter was already at 154/150 on 23 Dec, so the body repair never ran).
            const dk = 'usage:bodypass:' + new Date().toISOString().slice(0, 10);
            const cap = parseInt(process.env.FIXKIT_BODY_CAP || '60', 10) || 60;
            let used = 0; try { used = parseInt((await redis.get(dk)) || '0', 10) || 0; } catch (e) {}
            const lk = 'roast:bodypass:' + id; let got = false;
            try { got = (await redis.set(lk, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
            _bodyDbg = { got, used, cap };
            if (got && used < cap) {
              try {
                const why = bodyProblem(fk0.body, plat0, rec.adFormat || '', _bctx);
                const out = pv ? await copyPass(rec, { apiKey: process.env.ANTHROPIC_API_KEY }) : await bodyOnlyPass({ ...rec, landingText: await fetchHomeText(rec.website || rec.landingUrl || '') }, { apiKey: process.env.ANTHROPIC_API_KEY });
                try { await redis.incr(dk); await redis.expire(dk, 60 * 60 * 48); } catch (e) {}
                rec.body_pass = COPY_PASS_VERSION;
                if (why === 'hook' || why === 'over') rec.body_hook_pass = 1; // over the see-more cut (150): one rewrite, never repeated
                if (why === 'brand') rec.body_brand_pass = 1; // names another company: one rewrite, never repeated
                if (why === 'short') rec.body_short_pass = 1; // roasts passed before the 130 minimum: one more try, never repeated
                if (out.ok && out.out.body) {
                  rec.body_pass_backup = fk0.body;
                  fk0.body = out.out.body; fk0.body_why = out.out.body_why || '';
                  rec.body_pass_ts = new Date().toISOString();
                } else if (why === 'cut') { rec.body_pass_backup = fk0.body; fk0.body = ''; fk0.needs_rewrite = true; }
                try { await redis.set(`roast:report:${id}`, JSON.stringify(rec), { ex: 60 * 60 * 24 * 90 }); } catch (e) {}
                console.log(`[AdRoast] body-pass id=${id} why=${why} ok=${out.ok} model=${out.model} calls=${out.calls} tok_in=${out.usage.in} tok_out=${out.usage.out}`);
              } catch (e) { console.error('[AdRoast] body-pass error', e && e.message); }
              finally { try { await redis.del(lk); } catch (e) {} }
            }
          }
        }
      } catch (e) { /* best-effort; serve the stored report */ }

      /* LAZY FIX-KIT REPAIR ON OPEN (Marina, bandeja card adroast-1217-limites-plataforma-fixkit,
         18 Dec 2026). Old roasts saved before the live limits fix can carry a fix_kit field over
         its platform limit. When a human opens such a roast, regenerate ONLY the over-limit field
         once and save it, so it never regenerates again. No re-roast, scores untouched; the SAME
         validator/limits as the live new-roast fix. Dark unless FIXKIT_LAZY=1 (set it on the
         preview environment only until Marina approves production). A per-id SET NX lock stops two
         concurrent opens from calling twice; a per-day cap bounds the cost; bots never trigger it;
         anything that goes wrong just serves the stored record intact. */
      try {
        const fk = rec.result && rec.result.fix_kit;
        if (process.env.FIXKIT_LAZY === '1'
          && process.env.ANTHROPIC_API_KEY
          && fk && typeof fk === 'object'
          && rec.fixkit_lazy !== RULES_VERSION
          && !isBotUA(req.headers['user-agent'])) {
          const dayKey = 'usage:lazyfix:' + new Date().toISOString().slice(0, 10);
          const cap = parseInt(process.env.FIXKIT_LAZY_CAP || '300', 10) || 300;
          let used = 0;
          try { used = parseInt((await redis.get(dayKey)) || '0', 10) || 0; } catch (e) {}
          if (used < cap) {
            const lockKey = 'roast:lazyfix:' + id;
            let gotLock = false;
            try { gotLock = (await redis.set(lockKey, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
            if (gotLock) {
              try {
                const platform = (resolvePlatform(rec) || 'meta');
                const hasImage = !!(rec.adScreenshot || rec.adImageUrl || rec.adCreativeKey);
                const out = await lazyRepairFixKit(rec.result, {
                  platform, format: rec.adFormat || '', company: rec.company || '',
                  hasImage, isVideo: !!rec.isVideo, apiKey: process.env.ANTHROPIC_API_KEY,
                });
                const s = out.stats || { calls: 0, tokIn: 0, tokOut: 0, byDeterministic: 0, byModel: 0, byTrim: 0 };
                // Flag the record once, whatever the outcome (repaired, already clean, or tried),
                // so a later open never re-checks or re-calls: the saved value is the cache.
                rec.fixkit_lazy = RULES_VERSION;
                if (out.changed) {
                  rec.fixkit_lazy_backup = out.before; // original over-limit values
                  rec.fixkit_lazy_ts = new Date().toISOString();
                }
                try { await redis.set(`roast:report:${id}`, JSON.stringify(rec), { ex: 60 * 60 * 24 * 90 }); } catch (e) {}
                if (out.changed) {
                  console.log(`[AdRoast] fixkit-lazy id=${id} repaired=${out.repaired.length} det=${s.byDeterministic} model=${s.byModel} trim=${s.byTrim} leftover=${out.leftover} calls=${s.calls} tok_in=${s.tokIn} tok_out=${s.tokOut}`);
                }
                if (s.calls > 0) {
                  try { await redis.incrby(dayKey, s.calls); await redis.expire(dayKey, 60 * 60 * 48); } catch (e) {}
                }
              } catch (e) {
                console.error('[AdRoast] fixkit-lazy error', e && e.message);
              } finally {
                try { await redis.del(lockKey); } catch (e) {}
              }
            }
            // locked by another open -> fall through and serve the stored record (never wait)
          }
        }
      } catch (e) { /* lazy repair is best-effort; never block serving the stored report */ }

      /* CREATIVE HEADLINE OPTIONS ON OPEN (Marina, voice 20 Dec 2026 ~14:20 Saigon, yes to the spend):
         a saved roast with no creative_headlines gets 3 options generated ONCE, from its own findings,
         and saved on the record. Paid product API, one small call; own daily cap
         FIXKIT_CREATIVE_CAP (default 150); same FIXKIT_LAZY=1 switch; bots never trigger it. */
      let _cdbg = { flag: process.env.FIXKIT_LAZY === '1', key: !!process.env.ANTHROPIC_API_KEY, done: rec.creative_lazy === 1, owes: null, bot: isBotUA(req.headers['user-agent']), ran: false, ok: null, status: null };
      try { _cdbg.owes = owesCreativeHeadlines(rec); } catch (e) { _cdbg.owes = 'err:' + (e && e.message); }
      try {
        if (process.env.FIXKIT_LAZY === '1' && process.env.ANTHROPIC_API_KEY
          && rec.creative_lazy !== 1 && owesCreativeHeadlines(rec) && !owesCreativePass(rec) && !isBotUA(req.headers['user-agent'])) {
          const dayKey = 'usage:creativelazy:' + new Date().toISOString().slice(0, 10);
          const cap = parseInt(process.env.FIXKIT_CREATIVE_CAP || '150', 10) || 150;
          let used = 0;
          try { used = parseInt((await redis.get(dayKey)) || '0', 10) || 0; } catch (e) {}
          if (used < cap) {
            const lockKey = 'roast:creativelazy:' + id;
            let gotLock = false;
            try { gotLock = (await redis.set(lockKey, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
            if (gotLock) {
              try {
                const out = await generateCreativeHeadlines(rec, { apiKey: process.env.ANTHROPIC_API_KEY });
                _cdbg.ran = true; _cdbg.ok = out.ok; _cdbg.status = out.err || null;
                try { await redis.incr(dayKey); await redis.expire(dayKey, 60 * 60 * 48); } catch (e) {}
                if (out.ok) {
                  const fk = rec.result.fix_kit;
                  fk.creative_headlines = out.creative_headlines;
                  if (!fk.creative_fix || typeof fk.creative_fix !== 'object') fk.creative_fix = { headline_before: '', overlay_after: '', why: out.why };
                  fk.creative_headlines_generated = true;
                  rec.creative_lazy = 1;
                  rec.creative_lazy_ts = new Date().toISOString();
                  try { await redis.set(`roast:report:${id}`, JSON.stringify(rec), { ex: 60 * 60 * 24 * 90 }); } catch (e) {}
                }
                console.log(`[AdRoast] creative-lazy id=${id} ok=${out.ok} tok_in=${out.usage.in} tok_out=${out.usage.out}`);
              } catch (e) { console.error('[AdRoast] creative-lazy error', e && e.message); }
              finally { try { await redis.del(lockKey); } catch (e) {} }
            }
          }
        }
      } catch (e) { /* best-effort; serve the stored report */ }

      /* CREATIVE PASS ON OPEN (Marina 20 Dec 2026 ~20:07 to ~20:18): reads the text printed on the creative image and writes
         the 3 on-image headline options with the Title's bar (angles, limits, facts only, scored). One vision call, saved,
         same switch and daily cap as the other lazy steps; bots never trigger it. */
      let _cp = { ran: false, ok: null, err: null };
      try {
        const _pv = process.env.VERCEL_ENV !== 'production' && String(req.query && req.query.creativepass) === '1';
        if ((process.env.FIXKIT_LAZY === '1' || _pv) && process.env.ANTHROPIC_API_KEY && !isBotUA(req.headers['user-agent'])
          && rec.result && owesCreativePass(rec)) {
          // Own daily counter and cap (the shared lazy counter was exhausted on 23 Dec 2026).
          const dk = 'usage:creativepass:' + new Date().toISOString().slice(0, 10);
          const cp = parseInt(process.env.FIXKIT_CPASS_CAP || '60', 10) || 60;
          let u = 0; try { u = parseInt((await redis.get(dk)) || '0', 10) || 0; } catch (e) {}
          const lk = 'roast:creativepass:' + id; let got = false;
          try { got = (await redis.set(lk, '1', { nx: true, ex: 90 })) === 'OK'; } catch (e) {}
          if ((got || _pv) && u < cp) {
            try {
              let b64 = rec.adScreenshot || ''; let mime = rec.adScreenshotType || '';
              if (!b64 && rec.adCreativeKey) {
                try { const craw = await redis.get(`roast:creative:${id}`); const cc = craw ? (typeof craw === 'string' ? JSON.parse(craw) : craw) : null; if (cc && cc.b64) { b64 = cc.b64; mime = cc.type || mime; } } catch (e) {}
              }
              const out = await creativePass(rec, { apiKey: process.env.ANTHROPIC_API_KEY, b64, mime });
              _cp = { ran: true, ok: out.ok, err: out.err || null };
              if (!_pv) { try { await redis.incr(dk); await redis.expire(dk, 60 * 60 * 48); } catch (e) {} }
              if (out.ok) {
                const fk = rec.result.fix_kit;
                /* The vision pass may return fewer than 3 valid options: keep the 3 the roast was created with (the creation
                   call guarantees 3) in the empty slots instead of dropping to 1 or 2 (Marina 24 Dec 2026). */
                { const merged = [...out.options]; for (const old of (Array.isArray(fk.creative_headlines) ? fk.creative_headlines : [])) { if (merged.length >= 3) break; const ot = (old && typeof old === 'object') ? String(old.text || '') : String(old || ''); if (ot.trim() && !merged.some((m) => similar(m.text, ot))) merged.push(old); } fk.creative_headlines = merged.slice(0, 3); }
                if (!fk.creative_fix || typeof fk.creative_fix !== 'object') fk.creative_fix = { headline_before: '', overlay_after: '', why: '' };
                fk.creative_fix.headline_before = out.headline_before || '';
                fk.creative_headlines_generated = true;
                rec.creative_pass = CREATIVE_PASS_VERSION; rec.creative_pass_ts = new Date().toISOString();
                /* AFTER IMAGE OFF (Marina, voice 24 Dec 2026: "let's delete the image generation feature from the roast ... implement it
                   again once we have tested"). The title locator (Haiku/Sonnet title_rects) only feeds the repainted After image, so it
                   does not run while AFTER_IMAGE_ENABLED is not '1': no API spend. Headlines, creative_headlines and the fix kit are unchanged.
                   To turn it back on: env AFTER_IMAGE_ENABLED=1 on Vercel AND const AFTER_IMAGE_ENABLED = true in index.html, only after the
                   repaint guard passes on 5 real roasts (see reports/2026-12-24-apagar-imagen-after.md in gtm-flywheel). */
                if (process.env.AFTER_IMAGE_ENABLED === '1') try {
                  const loc = await locateTitle(rec, { apiKey: process.env.ANTHROPIC_API_KEY, b64, mime });
                  fk.creative_fix.title_rects = loc.ok ? loc.rects : []; if (loc.alt && loc.alt.length) fk.creative_fix.title_rects_alt = loc.alt;
                  fk.creative_fix.title_rects_usage = { in: (loc.usage && loc.usage.in) || 0, out: (loc.usage && loc.usage.out) || 0, model: loc.model || '', ...(loc.fellback ? { fellback: String(loc.fellback).slice(0, 80) } : {}) };
                  _cp.rects = loc.ok ? loc.rects.length : ('err:' + loc.err);
                } catch (e) { fk.creative_fix.title_rects = []; }
                if (!_pv) { try { await redis.set(`roast:report:${id}`, JSON.stringify(rec), { ex: 60 * 60 * 24 * 90 }); } catch (e) {} }
              }
              console.log(`[AdRoast] creative-pass id=${id} ok=${out.ok} err=${out.err || ''} calls=${out.calls} tok_in=${out.usage && out.usage.in} tok_out=${out.usage && out.usage.out}`);
            } catch (e) { console.error('[AdRoast] creative-pass error', e && e.message); }
            finally { try { await redis.del(lk); } catch (e) {} }
          }
        }
      } catch (e) { /* best-effort */ }

      /* FILL TITLES TO 3 (Marina 24 Dec 2026 via Receptor): an old roast with fewer than 3 title options gets the missing
         ones from one small Haiku call, once, saved (rec.titles_fix=2). Own counter and cap (FIXKIT_FILL_CAP, 60/day),
         same switch as the other lazy steps, bots never trigger it. */
      let _fillDbg = null;
      try {
        if (process.env.FIXKIT_LAZY === '1' && process.env.ANTHROPIC_API_KEY && rec.titles_fix !== TITLES_FIX_VERSION
          && !isBotUA(req.headers['user-agent']) && rec.result && titlesToFix(rec)) {
          const dayKey3 = 'usage:titlefix:' + new Date().toISOString().slice(0, 10);
          const cap3 = parseInt(process.env.FIXKIT_FILL_CAP || '60', 10) || 60;
          let used3 = 0; try { used3 = parseInt((await redis.get(dayKey3)) || '0', 10) || 0; } catch (e) {}
          const lock3 = 'roast:titlefill:' + id; let got3 = false;
          try { got3 = (await redis.set(lock3, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
          if (got3) {
            try {
              if (used3 < cap3) {
                const out = await fixTitles(rec, { apiKey: process.env.ANTHROPIC_API_KEY });
                try { await redis.incr(dayKey3); await redis.expire(dayKey3, 60 * 60 * 48); } catch (e) {}
                _fillDbg = { used: used3, cap: cap3, added: out.added, err: out.err };
                if (out.ok) { rec.titles_fix = TITLES_FIX_VERSION; rec.titles_fix_ts = new Date().toISOString(); try { await redis.set(`roast:report:${id}`, JSON.stringify(rec), { ex: 60 * 60 * 24 * 90 }); } catch (e) {} }
                console.log(`[AdRoast] titles-fill id=${id} added=${out.added} err=${out.err || ''} tok_in=${out.usage.in} tok_out=${out.usage.out}`);
              } else _fillDbg = { used: used3, cap: cap3, capped: true };
            } catch (e) { console.error('[AdRoast] titles-fill error', e && e.message); }
            finally { try { await redis.del(lock3); } catch (e) {} }
          }
        }
      } catch (e) { /* best-effort */ }

      /* MISSING FIELDS ON OLD ROASTS (Marina 24 Dec 2026 via Receptor): titles under the ad with angle (x3), image headlines
         topped up to 3, landing 3 headlines + 3 subheads. ONE Haiku call, once, saved (rec.fields_fill=1), max 2 tries,
         own counter and cap (FIXKIT_FIELDS_CAP, 60/day), same switch, bots never trigger it. */
      let _fieldsDbg = null;
      try {
        /* PER FIELD (Marina 24 Dec 2026: "just roast that part, not the whole page"): only the field that is missing
           (bar | creative | landing) gets its own small Haiku call; each field is tried at most 2 times; the daily counter
           counts FIELD calls (FIXKIT_FIELDS_CAP, default 300) and only limits this lazy path: new roasts fill inline. */
        const need4 = (process.env.FIXKIT_LAZY === '1' && process.env.ANTHROPIC_API_KEY && !isBotUA(req.headers['user-agent']) && rec.result) ? fieldsToFill(rec) : null;
        if (need4) {
          const dayKey4 = 'usage:fieldsfill:' + new Date().toISOString().slice(0, 10);
          const cap4 = parseInt(process.env.FIXKIT_FIELDS_CAP || '300', 10) || 300;
          let used4 = 0; try { used4 = parseInt((await redis.get(dayKey4)) || '0', 10) || 0; } catch (e) {}
          const lock4 = 'roast:fieldsfill:' + id; let got4 = false;
          try { got4 = (await redis.set(lock4, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
          if (got4) {
            try {
              rec.fields_tries = rec.fields_tries && typeof rec.fields_tries === 'object' ? rec.fields_tries : {};
              _fieldsDbg = { used: used4, cap: cap4, fields: {} };
              let touched = false;
              for (const part of Object.keys(need4)) {
                if ((rec.fields_tries[part] || 0) >= 2) { _fieldsDbg.fields[part] = 'tries'; continue; }
                if (used4 >= cap4) { _fieldsDbg.capped = true; break; }
                const out = await fillFields(rec, { apiKey: process.env.ANTHROPIC_API_KEY, only: part });
                used4++; touched = true;
                try { await redis.incr(dayKey4); await redis.expire(dayKey4, 60 * 60 * 48); } catch (e) {}
                rec.fields_tries[part] = (rec.fields_tries[part] || 0) + 1;
                _fieldsDbg.fields[part] = out.ok ? 'ok' : (out.err || 'fail');
                console.log(`[AdRoast] fields-fill id=${id} field=${part} ok=${out.ok} err=${out.err || ''} tok_in=${out.usage.in} tok_out=${out.usage.out}`);
              }
              if (touched) { rec.fields_fill_ts = new Date().toISOString(); try { await redis.set(`roast:report:${id}`, JSON.stringify(rec), { ex: 60 * 60 * 24 * 90 }); } catch (e) {} }
            } catch (e) { console.error('[AdRoast] fields-fill error', e && e.message); }
            finally { try { await redis.del(lock4); } catch (e) {} }
          }
        }
      } catch (e) { /* best-effort */ }

      /* BAR TITLES ON OPEN (Marina 24 Dec 2026 17:40, api/_bar-fix.js): only the titles under the image are rewritten when they
         were written before the current criterion or fail its check (final period, fragment, question, wrong button). One
         Sonnet call with the home page text, own daily counter (FIXKIT_BARFIX_CAP, default 150), 2 tries per roast, bots never. */
      let _barFixDbg = null;
      try {
        const owed5 = (process.env.FIXKIT_LAZY === '1' && process.env.ANTHROPIC_API_KEY && !isBotUA(req.headers['user-agent']) && rec.result && (rec.bar_fix_tries || 0) < 2) ? barTitlesOwed(rec) : '';
        if (owed5) {
          const dayKey5 = 'usage:barfix:' + new Date().toISOString().slice(0, 10);
          const cap5 = parseInt(process.env.FIXKIT_BARFIX_CAP || '150', 10) || 150;
          let used5 = 0; try { used5 = parseInt((await redis.get(dayKey5)) || '0', 10) || 0; } catch (e) {}
          const lock5 = 'roast:barfix:' + id; let got5 = false;
          try { got5 = (await redis.set(lock5, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
          _barFixDbg = { why: owed5, used: used5, cap: cap5, got: got5 };
          if (got5 && used5 < cap5) {
            try {
              const home = await fetchHomeText(rec.website || rec.landingUrl || '');
              const out = await fixBarTitles(rec, { apiKey: process.env.ANTHROPIC_API_KEY, homeText: home });
              try { await redis.incr(dayKey5); await redis.expire(dayKey5, 60 * 60 * 48); } catch (e) {}
              rec.bar_fix_tries = (rec.bar_fix_tries || 0) + 1;
              if (out.ok) rec.bar_fix_ts = new Date().toISOString();
              _barFixDbg = { ..._barFixDbg, ok: out.ok, err: out.err || '', calls: out.calls, home: home.length };
              try { await redis.set(`roast:report:${id}`, JSON.stringify(rec), { ex: 60 * 60 * 24 * 90 }); } catch (e) {}
              console.log(`[AdRoast] bar-fix id=${id} why=${owed5} ok=${out.ok} err=${out.err || ''} home=${home.length} calls=${out.calls} tok_in=${out.usage.in} tok_out=${out.usage.out}`);
            } catch (e) { console.error('[AdRoast] bar-fix error', e && e.message); }
            finally { try { await redis.del(lock5); } catch (e) {} }
          }
        }
      } catch (e) { /* best-effort */ }

      /* CUT TITLES ON OPEN (Admin via Receptor, 20 Dec 2026): titles an older version saved cut mid-phrase are
         repaired once, from fixkit_lazy_backup when it has the original, else one small model call. Same switch,
         same daily cap (FIXKIT_CREATIVE_CAP), bots never trigger it, saved so it never repeats. */
      let _titleDbg = null;
      try {
        if (process.env.FIXKIT_LAZY === '1' && process.env.ANTHROPIC_API_KEY && rec.dangling_lazy !== 5
          && !isBotUA(req.headers['user-agent']) && rec.result && danglingFields(rec).length) {
          /* Own counter and cap (FIXKIT_TITLE_CAP, default 60), not the shared creative one: that one was already
             past its cap on 23 Dec, so the repair ran without a model, saved dangling_lazy=3 and never retried
             (Mailchimp 'See which emails actually'). Marker is now 5; a capped open saves nothing and retries. */
          const dayKey2 = 'usage:titlerepair:' + new Date().toISOString().slice(0, 10);
          const cap2 = parseInt(process.env.FIXKIT_TITLE_CAP || '60', 10) || 60;
          let used2 = 0; try { used2 = parseInt((await redis.get(dayKey2)) || '0', 10) || 0; } catch (e) {}
          const lock2 = 'roast:danglazy:' + id; let got2 = false;
          try { got2 = (await redis.set(lock2, '1', { nx: true, ex: 60 })) === 'OK'; } catch (e) {}
          if (got2) {
            try {
              const capped = used2 >= cap2;
              const out = await repairDangling(rec, { apiKey: capped ? '' : process.env.ANTHROPIC_API_KEY });
              if (out.calls) { try { await redis.incr(dayKey2); await redis.expire(dayKey2, 60 * 60 * 48); } catch (e) {} }
              _titleDbg = { used: used2, cap: cap2, capped, fixed: out.fixed, total: out.total, calls: out.calls, err: out.err, raw: out.raw };
              if (!(capped && out.fixed < out.total)) rec.dangling_lazy = 5;
              if (out.fixed) { rec.dangling_lazy_ts = new Date().toISOString(); }
              try { await redis.set(`roast:report:${id}`, JSON.stringify(rec), { ex: 60 * 60 * 24 * 90 }); } catch (e) {}
              console.log(`[AdRoast] dangling-lazy id=${id} fixed=${out.fixed}/${out.total} calls=${out.calls} tok_in=${out.usage.in} tok_out=${out.usage.out}`);
            } catch (e) { console.error('[AdRoast] dangling-lazy error', e && e.message); }
            finally { try { await redis.del(lock2); } catch (e) {} }
          }
        }
      } catch (e) { /* best-effort */ }

      // PREVIEW ONLY (?copypass=1, never production): the full copy pass in memory, after every lazy step, nothing saved.
      try {
        if (process.env.VERCEL_ENV !== 'production' && String(req.query && req.query.copypass) === '1' && process.env.ANTHROPIC_API_KEY && rec.result && rec.result.fix_kit) {
          const plat1 = (resolvePlatform(rec) || 'linkedin');
          rec = JSON.parse(JSON.stringify(rec));
          const out = await copyPass(rec, { apiKey: process.env.ANTHROPIC_API_KEY });
          const changed = applyCopyPass(rec.result.fix_kit, out, { platform: plat1, format: rec.adFormat || '' });
          _copyPv = { ran: true, ok: out.ok, model: out.model, calls: out.calls, changed, left: (out.violations || []).length, err: out.err || null, positioning: out.out && out.out.positioning };
          console.log(`[AdRoast] copy-pass PREVIEW id=${id} ok=${out.ok} model=${out.model} changed=${changed.join('|')} tok_in=${out.usage.in} tok_out=${out.usage.out}`);
        }
      } catch (e) { _copyPv = { ran: true, ok: false, err: String(e && e.message).slice(0, 80) }; }

      /* FIX CASE AT VIEW TIME (Marina, 20 dic 2026): roasts saved before the landing rule have no
         fix_case. Compute it here from the stored scores (pure code, no model call, no API cost,
         nothing written back) so an old roast opens with the same suggestion a new one has. */
      let viewResult = rec.result;
      try {
        if (viewResult && typeof viewResult === 'object' && !viewResult.fix_case) {
          const fc = fixCaseFrom(viewResult);
          if (fc && fc.case) viewResult = { ...viewResult, fix_case: { ...fc, view_attached: true } };
        }
      } catch (e) { viewResult = rec.result; }
      // The ad's REAL button (Marina 24 Dec 17:40, Snyk 'Learn more' vs fix kit 'Download'): in memory, no model, nothing saved.
      try {
        const fkv = viewResult && viewResult.fix_kit;
        if (rec.adCta && fkv && typeof fkv === 'object' && fkv.button_cta && (String(fkv.button_cta).toLowerCase() !== String(rec.adCta).trim().toLowerCase() || !new RegExp(String(rec.adCta).trim().replace(/[^a-z ]/gi, ''), 'i').test(String(fkv.button_cta_reason || '')) && /\b(Download|Sign Up|Request Demo|Register|Subscribe|Learn More|Apply|Join|Book Now|Contact Us|Get Quote|Get Offer)\b/i.test(String(fkv.button_cta_reason || '')))) {
          viewResult = { ...viewResult, fix_kit: { ...fkv, button_cta: ctaLabel(rec.adCta), button_cta_reason: 'The button the ad already runs: the titles under the image are written for it.' } };
        }
      } catch (e) {}

      // Title under the creative is never the headline inside the image (Marina 23 Dec 2026); in memory, no model, nothing saved.
      try { if (viewResult && viewResult.fix_kit) { viewResult = { ...viewResult, fix_kit: { ...viewResult.fix_kit } }; { const f = viewResult.fix_kit; const ctx = [f.creative_fix && f.creative_fix.headline_before, f.landing_page_headline, f.landing_page_subhead, f.body, rec.adCopy].join(' '); const fx = (x) => (x && typeof x === 'object') ? { ...x, text: fixAcronyms(x.text, ctx) } : fixAcronyms(x, ctx); for (const k of ['bar_headlines', 'headlines', 'creative_headlines']) if (Array.isArray(f[k])) f[k] = f[k].map(fx); if (Array.isArray(f.creative_headlines)) f.creative_headlines = f.creative_headlines.map((x) => (x && typeof x === 'object') ? { ...x, text: String(x.text || '').replace(/\s*[.。]+$/, '') } : String(x || '').replace(/\s*[.。]+$/, '')); } distinctTitleFromImage(viewResult.fix_kit, rec.company || viewResult.company || ''); } } catch (e) {}
      /* CHARACTER BUDGET GATE on the served copy (Marina, 26 Dec 2026): old and new roasts alike, every proposed line the
         buyer sees fits its platform's no-truncation length; zero tokens, the saved record is not changed. */
      try { if (viewResult && viewResult.fix_kit) { viewResult = { ...viewResult, fix_kit: { ...viewResult.fix_kit } }; const f = viewResult.fix_kit; for (const k of ['bar_headlines', 'headlines', 'creative_headlines', 'ctas', 'descriptions']) if (Array.isArray(f[k])) f[k] = f[k].slice(); if (f.creative_fix && typeof f.creative_fix === 'object') f.creative_fix = { ...f.creative_fix }; enforceCharBudget(f, { platform: (resolvePlatform(rec) || viewResult.platform || ''), format: rec.adFormat || '', isVideo: !!rec.isVideo }); } } catch (e) {}
      return res.status(200).json({
        result: viewResult,
        see_more: (() => { try { return seeMore((resolvePlatform(rec) || 'linkedin'), rec.adFormat || ''); } catch (e) { return null; } })(),
        creative_lazy_dbg: _cdbg,
        creative_pass_dbg: _cp,
        body_pass_dbg: _bodyDbg,
        bar_fix_dbg: _barFixDbg,
        title_repair_dbg: _titleDbg,
        title_fill_dbg: _fillDbg,
        fields_fill_dbg: _fieldsDbg,
        ...(_copyPv ? { copy_pass_dbg: _copyPv } : {}),
        icp: rec.icp || '',
        platform: (resolvePlatform(rec) && resolvePlatform(rec) !== canonicalPlatform(rec.platform)) ? resolvePlatform(rec) : (rec.platform || 'meta'),
        company: rec.company || '',
        website: rec.website || '',
        landingUrl: rec.landingUrl || '',
        adUrl: rec.adUrl || '',
        isVideo: typeof rec.isVideo === 'boolean' ? rec.isVideo : null,
        adImageUrl: rec.adImageUrl || '',
        adCopy: rec.adCopy || '',
        adHeadline: rec.adHeadline || '',
        adCta: rec.adCta || '',
        visualDescription: rec.visualDescription || '',
        offerType: rec.offerType || '',
        offerDetail: rec.offerDetail || '',
        adScreenshot: rec.adScreenshot || '',
        adScreenshotType: rec.adScreenshotType || ''
      });
    }
  } catch (e) {
    /* Redis miss/outage — fall through to the Notion lookup below. */
  }

  /* Portal-private reports require a valid portal session. Public roasts still
     flow through as before. The 401 includes `private: true` so the frontend can
     show a "Sign in to view" gate instead of a generic error. */
  if (isPrivateReport(id)) {
    const session = await lookupPortalSession(req);
    if (!session) {
      return res.status(401).json({
        error: 'This audit is private. Sign in to view it.',
        private: true,
        signInUrl: '/#portal'
      });
    }
  }

  const NOTION_API_KEY = process.env.NOTION_API_KEY;
  if (!NOTION_API_KEY) {
    return res.status(404).json({ error: 'Report not found' });
  }

  try {
    // Query Notion database for the report ID
    const queryResponse = await fetch(`https://api.notion.com/v1/databases/${NOTION_DATABASE_ID}/query`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${NOTION_API_KEY}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28'
      },
      body: JSON.stringify({
        filter: {
          property: 'Report ID',
          rich_text: { equals: id }
        }
      })
    });

    if (!queryResponse.ok) {
      const error = await queryResponse.json();
      console.error('[Roast View] Query error:', error);
      return res.status(500).json({ error: 'Database query failed' });
    }

    const queryData = await queryResponse.json();

    if (!queryData.results || queryData.results.length === 0) {
      return res.status(404).json({ error: 'Report not found' });
    }

    const pageId = queryData.results[0].id;

    // Fetch page blocks (content)
    const blocksResponse = await fetch(`https://api.notion.com/v1/blocks/${pageId}/children`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${NOTION_API_KEY}`,
        'Notion-Version': '2022-06-28'
      }
    });

    if (!blocksResponse.ok) {
      console.error('[Roast View] Blocks fetch error');
      return res.status(500).json({ error: 'Failed to fetch report data' });
    }

    const blocksData = await blocksResponse.json();

    // Combine all code blocks to reconstruct the JSON
    let roastJson = '';
    for (const block of blocksData.results) {
      if (block.type === 'code' && block.code?.rich_text) {
        for (const text of block.code.rich_text) {
          roastJson += text.plain_text || '';
        }
      }
    }

    if (!roastJson) {
      return res.status(404).json({ error: 'Roast data not found' });
    }

    const roastData = JSON.parse(roastJson);
    return res.status(200).json(roastData);

  } catch (error) {
    console.error('[Roast View] Error:', error.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

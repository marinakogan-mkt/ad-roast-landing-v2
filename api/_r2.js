/* Cloudflare R2: the image store (Marina, 2 dic 2026, adroast-1202-almacen) and its automatic brake.

   Free tier: 10 GB stored, 1M writes (Class A) and 10M reads (Class B) a month. Marina asked for a brake
   that acts by itself at half of any of the three, never a cap that takes the site down:
   - Every write adds its bytes and one write to a small Redis hash; every redirect to R2 counts as a
     read, sampled 1 in 20 so the counter costs almost no Upstash commands.
   - Objects live under a month prefix (`2026-12/ad-img/<hash>.webp`), so listing the bucket from the
     start walks them oldest first without any index in Redis.
   - r2Clean (admin action `r2-limpiar`, called by the daily job on Marina's Mac) frees space down to
     30%: first objects no board points to any more (their Redis pointer expired or moved), then the
     oldest ones, deleting their pointer too so the next view downloads the image again.
   - Writes at 50% of the month: new images skip R2 until the month ends and are served shrunk straight
     from the function, as before R2 existed. Reads cannot be braked without slowing boards, so they
     only raise the alarm.
   - r2Usage with `contar` lists the whole bucket and resets the stored-bytes counter to the real total
     (the weekly review). */
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const R2_FREE = { bytes: 10 * 1024 ** 3, w: 1_000_000, r: 10_000_000 };
export const R2_ACT_PCT = 50;    // the brake acts at half of any free limit
export const R2_TARGET_PCT = 30; // and frees space down to here
const K_USO = 'r2:uso';          // { bytes, n } stored now (no expiry)
const kOps = (m) => 'r2:ops:' + m; // { w, r } this month, expires after 40 days
const kFreno = (m) => 'r2:freno:' + m; // 'w' once writes passed half the month's free writes
const READ_SAMPLE = 20;

const month = () => new Date().toISOString().slice(0, 7);
const viejoMes = () => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 4); return d.toISOString().slice(0, 7); };
export function r2Ready() {
  const e = process.env;
  return !!(e.CF_ACCOUNT_ID && e.R2_ACCESS_KEY_ID && e.R2_SECRET_ACCESS_KEY && e.R2_BUCKET && e.R2_PUBLIC_URL);
}
const publicBase = () => String(process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
export const r2PublicUrl = (path) => publicBase() + '/' + path;
// The month-prefixed path an image is stored under.
export const r2Path = (path) => month() + '/' + path;

const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// One signed request to the bucket (AWS SigV4, region auto). `path` '' means the bucket itself.
async function r2Req(method, path, { query = {}, body = null, headers = {} } = {}) {
  const e = process.env;
  const host = e.CF_ACCOUNT_ID + '.r2.cloudflarestorage.com';
  const uri = '/' + e.R2_BUCKET + (path ? '/' + path.split('/').map(enc).join('/') : '');
  const qs = Object.keys(query).sort().map(k => enc(k) + '=' + enc(String(query[k]))).join('&');
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const payloadHash = crypto.createHash('sha256').update(body || '').digest('hex');
  const hdrs = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  for (const [k, v] of Object.entries(headers)) hdrs[k.toLowerCase()] = v;
  const names = Object.keys(hdrs).sort();
  const canon = [method, uri, qs, names.map(n => n + ':' + hdrs[n]).join('\n') + '\n', names.join(';'), payloadHash].join('\n');
  const scope = day + '/auto/s3/aws4_request';
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, crypto.createHash('sha256').update(canon).digest('hex')].join('\n');
  const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const kSig = hmac(hmac(hmac(hmac('AWS4' + e.R2_SECRET_ACCESS_KEY, day), 'auto'), 's3'), 'aws4_request');
  const sig = crypto.createHmac('sha256', kSig).update(toSign).digest('hex');
  const send = { ...hdrs }; delete send.host;
  send.Authorization = 'AWS4-HMAC-SHA256 Credential=' + e.R2_ACCESS_KEY_ID + '/' + scope + ', SignedHeaders=' + names.join(';') + ', Signature=' + sig;
  return fetch('https://' + host + uri + (qs ? '?' + qs : ''), { method, body: body || undefined, headers: send });
}

async function hgetNum(redis, key) {
  try { const h = await redis.hgetall(key); return h || {}; } catch (e) { return {}; }
}

// Stores one object; null when R2 is not set up, the month's writes are braked, or the write fails.
export async function r2Put(path, buf, contentType, redis) {
  if (!r2Ready()) return null;
  const m = month();
  // Only Google/LinkedIn copies pause: they can be served shrunk from the function. A Meta copy that skipped
  // R2 would land in Upstash, which is what the store exists to avoid.
  if (redis && path.includes('/ad-img/')) { try { if (await redis.get(kFreno(m))) return null; } catch (e) {} }
  try {
    const cacheCtl = 'public, max-age=2592000, immutable';
    const r = await r2Req('PUT', path, { body: buf, headers: { 'cache-control': cacheCtl, 'content-type': contentType } });
    if (!r.ok) { console.error('[r2] put', r.status); return null; }
  } catch (err) { console.error('[r2] put failed:', String(err && err.message || err).slice(0, 120)); return null; }
  if (redis) {
    try {
      const p = redis.pipeline();
      p.hincrby(K_USO, 'bytes', buf.length); p.hincrby(K_USO, 'n', 1);
      p.hincrby(kOps(m), 'w', 1); p.expire(kOps(m), 40 * 86400);
      const out = await p.exec();
      const w = Number(out && out[2]) || 0;
      if (w >= R2_FREE.w * R2_ACT_PCT / 100) await redis.set(kFreno(m), 'w', { ex: 40 * 86400 });
    } catch (e) {}
  }
  return r2PublicUrl(path);
}

/* Landing screenshots (Marina, 3 dic 2026, adroast-1203-v4): the bytes go to R2 and Redis keeps only the address,
   so shot:v2:<url> and shot:report:<id> stop holding 100-300 KB of base64 each in Upstash. Named by content, so
   the url cache and every report pinned to the same render share one object. */
export async function r2PutShot(buf, ct, redis) {
  if (!buf || !buf.length) return null;
  const type = String(ct || 'image/jpeg');
  const ext = /png/i.test(type) ? 'png' : /webp/i.test(type) ? 'webp' : /svg/i.test(type) ? 'svg' : /icon/i.test(type) ? 'ico' : /gif/i.test(type) ? 'gif' : 'jpg';
  const h = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
  return r2Put(r2Path('shot/' + h + '.' + ext), buf, type, redis);
}

// Called on every redirect to an R2 address; counts 1 in READ_SAMPLE as READ_SAMPLE reads.
export function r2CountRead(redis, url) {
  if (!redis || !url || !publicBase() || !String(url).startsWith(publicBase() + '/')) return;
  if (Math.random() * READ_SAMPLE >= 1) return;
  try { const m = month(); const p = redis.pipeline(); p.hincrby(kOps(m), 'r', READ_SAMPLE); p.expire(kOps(m), 40 * 86400); p.exec().catch(() => {}); } catch (e) {}
}

async function r2List(token, prefix = '') {
  const query = { 'list-type': '2', 'max-keys': '1000' };
  if (token) query['continuation-token'] = token;
  if (prefix) query.prefix = prefix;
  const r = await r2Req('GET', '', { query });
  if (!r.ok) throw new Error('list ' + r.status);
  const x = await r.text();
  const items = [];
  for (const m of x.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const key = (m[1].match(/<Key>([\s\S]*?)<\/Key>/) || [])[1];
    const size = Number((m[1].match(/<Size>(\d+)<\/Size>/) || [])[1] || 0);
    if (key) items.push({ key: key.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"), size });
  }
  const next = /<IsTruncated>true<\/IsTruncated>/.test(x) ? (x.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/) || [])[1] : null;
  return { items, next: next || null };
}

async function r2DeleteMany(keys) {
  if (!keys.length) return 0;
  const xml = '<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>' +
    keys.map(k => '<Object><Key>' + k.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</Key></Object>').join('') + '</Delete>';
  const buf = Buffer.from(xml);
  const md5 = crypto.createHash('md5').update(buf).digest('base64');
  const r = await r2Req('POST', '', { query: { delete: '' }, body: buf, headers: { 'content-md5': md5, 'content-type': 'application/xml' } });
  if (!r.ok) throw new Error('delete ' + r.status);
  const x = await r.text();
  const errs = (x.match(/<Error>/g) || []).length;
  return keys.length - errs;
}

// The Redis pointer that makes a board use this object, from its path.
function pointerOf(key) {
  let m = key.match(/(?:^|\/)ad-img\/([0-9a-f]{32})\.\w+$/);
  if (m) return { rkey: 'img:' + m[1], kind: 'str' };
  m = key.match(/(?:^|\/)meta-img\/(.+)\.\w+$/);
  if (m) return { rkey: 'meta:img:' + m[1], kind: 'json' };
  return null;
}
function pointsHere(val, url) {
  if (!val) return false;
  if (typeof val === 'string') { if (val === url) return true; try { val = JSON.parse(val); } catch (e) { return false; } }
  return !!(val && val.blob === url);
}

// Usage now, as percentages of the free tier. `contar` lists the bucket and fixes the stored total.
export async function r2Usage(redis, { contar = false } = {}) {
  const m = month();
  const out = { ready: r2Ready(), month: m, free: R2_FREE, actPct: R2_ACT_PCT, targetPct: R2_TARGET_PCT };
  if (!redis) return { ...out, error: 'no_redis' };
  if (contar && out.ready) {
    let bytes = 0, n = 0, token = null, pages = 0;
    try {
      do { const pg = await r2List(token); for (const it of pg.items) { bytes += it.size; n++; } token = pg.next; pages++; } while (token && pages < 400);
      await redis.hset(K_USO, { bytes, n });
      try { const p = redis.pipeline(); p.hincrby(kOps(m), 'w', pages); p.expire(kOps(m), 40 * 86400); await p.exec(); } catch (e) {}
      out.contado = { bytes, n, pages, completo: !token };
    } catch (e) { out.contado = { error: String(e.message).slice(0, 80) }; }
  }
  const uso = await hgetNum(redis, K_USO);
  const ops = await hgetNum(redis, kOps(m));
  let freno = null; try { freno = await redis.get(kFreno(m)); } catch (e) {}
  const bytes = Number(uso.bytes) || 0, w = Number(ops.w) || 0, r = Number(ops.r) || 0;
  return { ...out, bytes, n: Number(uso.n) || 0, w, r, frenoEscrituras: !!freno,
    pct: { bytes: Math.round(1000 * bytes / R2_FREE.bytes) / 10, w: Math.round(1000 * w / R2_FREE.w) / 10, r: Math.round(1000 * r / R2_FREE.r) / 10 } };
}

/* Frees space down to R2_TARGET_PCT. modo 'huerfanas' deletes only objects no pointer leads to; 'viejas'
   deletes the oldest ones and their pointers. Works for up to ~40 s and says where it stopped (`token`)
   so the caller can call again. */
export async function r2Clean(redis, { modo = 'huerfanas', token = null, hasta = null } = {}) {
  if (!r2Ready() || !redis) return { ok: false, reason: 'r2_not_ready' };
  const target = Math.round(R2_FREE.bytes * (hasta != null ? Number(hasta) : R2_TARGET_PCT) / 100);
  const t0 = Date.now();
  let bytes = Number((await hgetNum(redis, K_USO)).bytes) || 0;
  let borrados = 0, liberados = 0, pages = 0;
  while (bytes > target && Date.now() - t0 < 40000) {
    const pg = await r2List(token); pages++;
    const ptrs = pg.items.map(it => pointerOf(it.key));
    const vals = [];
    for (let i = 0; i < ptrs.length; i += 100) {
      const chunk = ptrs.slice(i, i + 100);
      const keys = chunk.filter(Boolean).map(p => p.rkey);
      const got = keys.length ? await redis.mget(...keys) : [];
      let j = 0; for (const p of chunk) vals.push(p ? got[j++] : null);
    }
    const borrar = [], punteros = [];
    for (let i = 0; i < pg.items.length && bytes - borrar.reduce((s, x) => s + x.size, 0) > target; i++) {
      const it = pg.items[i], p = ptrs[i];
      // Screenshots (a report's frozen landing, kept 90 days), roast creatives (roast-img/, the ad a saved report
      // roasted, pointer inside the report) and backups have no single pointer: they are only
      // cleared once their month is more than 4 months old.
      if (/(^|\/)(shot|respaldo|roast-img)\//.test(it.key) && !(/^\d{4}-\d{2}\//.test(it.key) && it.key.slice(0, 7) < viejoMes())) continue;
      const usado = p && pointsHere(vals[i], r2PublicUrl(it.key));
      if (modo === 'huerfanas' && usado) continue;
      borrar.push(it);
      if (usado) punteros.push(p.rkey);
    }
    if (borrar.length) {
      const okN = await r2DeleteMany(borrar.map(x => x.key));
      const freed = okN === borrar.length ? borrar.reduce((s, x) => s + x.size, 0) : Math.round(borrar.reduce((s, x) => s + x.size, 0) * okN / borrar.length);
      if (punteros.length) { try { await redis.del(...punteros); } catch (e) {} }
      borrados += okN; liberados += freed; bytes -= freed;
      try { const p = redis.pipeline(); p.hincrby(K_USO, 'bytes', -freed); p.hincrby(K_USO, 'n', -okN); await p.exec(); } catch (e) {}
    }
    token = pg.next;
    if (!token) break;
  }
  try { const p = redis.pipeline(); p.hincrby(kOps(month()), 'w', pages + Math.ceil(borrados / 1000)); await p.exec(); } catch (e) {}
  return { ok: true, modo, borrados, liberados, bytes, pct: Math.round(1000 * bytes / R2_FREE.bytes) / 10, listo: bytes <= target, token: bytes > target ? token : null, fin: !token };
}

/* Nightly backup of the data that cannot be rebuilt (Marina, adroast-1201-6 and adroast-1203-v4): accounts,
   credits, API keys, reports, companies, OAuth clients, newsletter opt-ins, board-alert opt-ins (watch:optin*)
   and booked-call leads. Images,
   screenshots, caches and sessions are left out: they are big and come back by themselves. Written to
   R2 as respaldo/<YYYY-MM-DD>.json.gz, keeping the last 7. Values are read in batches by one Lua script
   per 20 keys, so a night costs a few hundred Upstash commands, not one per key. */
export const RESPALDO_PREFIJOS = ['roast:acct:', 'roast:accounts', 'roast:profile:', 'roast:apikey:', 'roast:apikeyfor:', 'roast:report:',
  'roast:index', 'roast:companies:', 'roast:cos:', 'roast:aliases:', 'roast:granted:', 'roast:welcomed:',
  'oauth:client:', 'news:optin', 'news:choice', 'watch:optin', 'bi:'];
const LEER_LOTE = `local out = {}
for i, k in ipairs(KEYS) do
  local t = redis.call('TYPE', k)['ok']
  local v
  if t == 'string' then v = redis.call('GET', k)
  elseif t == 'hash' then v = redis.call('HGETALL', k)
  elseif t == 'set' then v = redis.call('SMEMBERS', k)
  elseif t == 'list' then v = redis.call('LRANGE', k, 0, -1)
  elseif t == 'zset' then v = redis.call('ZRANGE', k, 0, -1, 'WITHSCORES')
  else v = false end
  out[i] = {t, v, redis.call('PTTL', k)}
end
return out`;

export async function r2Backup(redis, { t0 = Date.now() } = {}) {
  if (!r2Ready() || !redis) return { ok: false, reason: 'r2_not_ready' };
  const data = {}, salteadas = []; let n = 0, comandos = 0, incompleto = false;
  for (const pre of RESPALDO_PREFIJOS) {
    let cursor = '0';
    do {
      if (Date.now() - t0 > 40000) { incompleto = true; break; }
      const [next, keys] = await redis.scan(cursor, { match: pre + '*', count: 1000 }); comandos++;
      cursor = String(next);
      // Upstash answers at most 10 MB per request: 20 keys per batch, and a batch that still goes over is
      // read one key at a time (a single key over the limit is listed in `salteadas`).
      const leer = async (lote) => {
        try { const v = await redis.eval(LEER_LOTE, lote, []); comandos++; return v; }
        catch (e) {
          if (!/max request size/i.test(String(e && e.message))) throw e;
          if (lote.length === 1) { salteadas.push(lote[0]); return [null]; }
          const out = []; for (const k of lote) out.push(...(await leer([k]))); return out;
        }
      };
      for (let i = 0; i < keys.length; i += 20) {
        if (Date.now() - t0 > 40000) { incompleto = true; break; }
        const lote = keys.slice(i, i + 20);
        const vals = await leer(lote);
        lote.forEach((k, j) => { const x = vals && vals[j]; if (x && x[1] !== false && x[1] != null) { data[k] = { t: x[0], v: x[1], ttl: Number(x[2]) }; n++; } });
      }
    } while (cursor !== '0');
    if (incompleto) break;
  }
  const dia = new Date().toISOString().slice(0, 10);
  const body = zlib.gzipSync(Buffer.from(JSON.stringify({ dia, n, incompleto, salteadas, prefijos: RESPALDO_PREFIJOS, data })));
  const path = 'respaldo/' + dia + '.json.gz';
  const r = await r2Req('PUT', path, { body, headers: { 'content-type': 'application/gzip' } });
  if (!r.ok) return { ok: false, reason: 'put ' + r.status, n };
  // Keep the last 7 copies.
  let borradas = 0;
  try {
    const pg = await r2List(null, 'respaldo/');
    const viejas = pg.items.map(x => x.key).sort().slice(0, -7);
    if (viejas.length) borradas = await r2DeleteMany(viejas);
  } catch (e) {}
  try { const p = redis.pipeline(); p.hincrby(kOps(month()), 'w', 2 + borradas); await p.exec(); } catch (e) {}
  return { ok: true, path, n, bytes: body.length, incompleto, comandos, borradas, salteadas: salteadas.length };
}

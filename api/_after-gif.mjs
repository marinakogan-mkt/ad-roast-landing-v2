// AFTER IMAGE + BEFORE/AFTER GIF, built on the server (Marina, voice 25 Dec 2026: rebuild the After image
// properly inside AdRoast, make a GIF of the before and after as a feature of its own, and let people share it
// with a short message).
//
// One implementation for the page, the share GIF and outreach scripts, so what the report shows is exactly what
// gets shared. ZERO model calls: it only uses what the roast already saved (creative_fix.title_rects from the
// title locator, the fix kit headlines, body and CTA). Pixels are done with sharp, text with resvg-wasm and the
// Inter TTFs in api/_assets, the GIF with gifenc (pure JS). Each result is cached in R2 by a hash of its inputs,
// so a roast's After and GIF are built ONCE and later opens are a redirect (no CPU, no Vercel transfer).
//
// THE REPAINT GUARD (everything refused = no After image; the page then shows the original creative unchanged,
// or nothing when the roast criticised the image; never a damaged picture):
//   1. growth guard: the headline block may grow at most 2% of the image past the locator's boxes
//      (24 Dec benchmark of 21 roasts: good Afters grew 1.2% max, damaged ones 2.8%+);
//   2. no leftovers: the 4 px strips above and below the block hold no text;
//   3. smooth background: left/right edges of every row agree (no photo or pattern behind the headline);
//   4. readable original: enough text pixels to replace;
//   5. fit: the new headline fits at 55%+ of the old line size;
//   6. NEW residue guard: after the fill, no old-text pixel is left in the block (0.15% max);
//   7. NEW patch guard: the repainted area matches the untouched pixels around it in mean tone and grain;
//   8. exactness: every pixel outside the block is byte-identical to the original.
// When the roast criticises the image (roast-critica-imagen-no-repetirla), the After never reuses it: a plain
// background from the creative's own edge colours with the new headline (the Monday-style plain After).
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import sharp from 'sharp';
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import { r2Ready, r2Put, r2Path } from './_r2.js';

export const AFTER_GIF_VERSION = 'ag4';

/* ---------- assets: fonts and the resvg wasm, read once per process ---------- */
function assetPath(name) {
  for (const base of [path.join(process.cwd(), 'api', '_assets'), '/var/task/api/_assets']) {
    try { const p = path.join(base, name); if (fs.existsSync(p)) return p; } catch (e) {}
  }
  return path.join(process.cwd(), 'api', '_assets', name);
}
let _fonts = null;
const loadFonts = () => (_fonts || (_fonts = [fs.readFileSync(assetPath('inter-regular.ttf')), fs.readFileSync(assetPath('inter-bold.ttf'))]));
let _wasm = null;
const ensureWasm = () => {
  if (!_wasm) _wasm = initWasm(fs.readFileSync(assetPath('resvg.wasm'))).catch((e) => { if (!/already/i.test(String(e && e.message))) { _wasm = null; throw e; } });
  return _wasm;
};
const svgToPng = async (svg, width) => {
  await ensureWasm();
  return Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { fontBuffers: loadFonts(), defaultFontFamily: 'Inter', loadSystemFonts: false } }).render().asPng());
};
let _gif = null;
const gifLib = async () => {
  if (_gif) return _gif;
  const m = await import('gifenc');
  const g = (m && m.GIFEncoder) ? m : (m && m.default) || m;
  if (!g || !g.GIFEncoder) throw new Error('gifenc missing');
  return (_gif = g);
};

/* ---------- text measuring (Inter advance widths, 1/1000 em, ASCII 32..126; same table as _board-og-image) ---------- */
const IW = [232,325,392,650,655,859,674,209,409,409,565,680,303,469,298,390,688,489,630,659,678,645,660,595,661,660,298,303,680,680,680,563,1031,748,661,752,727,613,585,761,746,281,570,690,567,915,735,782,648,783,656,655,668,729,748,1036,714,724,667,409,390,409,488,477,497,580,635,587,635,598,386,633,624,272,272,582,272,912,622,614,632,632,409,562,389,622,586,850,574,586,572,409,374,409,680];
const textW = (s, size, bold = true) => { const t = String(s == null ? '' : s); let u = 0; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i) - 32; u += (c >= 0 && c < IW.length) ? IW[c] : 600; } return u / 1000 * size * (bold ? 1 : 0.99); };
const wrap = (text, size, maxw, bold = true) => { const out = []; let cur = ''; for (const w of String(text || '').split(/\s+/).filter(Boolean)) { const t = cur ? cur + ' ' + w : w; if (!cur || textW(t, size, bold) <= maxw) cur = t; else { out.push(cur); cur = w; } } if (cur) out.push(cur); return out; };
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n1 = (v) => Math.round(v * 10) / 10;

/* ---------- what the roast says ---------- */
const items = (v) => (Array.isArray(v) ? v : []).map((x) => typeof x === 'string' ? x : (x && x.text) || '').map((s) => String(s).trim()).filter(Boolean);
export function families(fk, platform) {
  const google = /google/i.test(platform || '');
  let text = google ? items(fk && fk.headlines) : items(fk && fk.bar_headlines);
  if (!text.length && !google && fk) { if (typeof fk.bar_headline === 'string' && fk.bar_headline.trim()) text.push(fk.bar_headline.trim()); items(fk.headlines).forEach((h) => { if (!text.includes(h)) text.push(h); }); }
  let creative = items(fk && fk.creative_headlines);
  if (!creative.length && fk && fk.creative_fix && fk.creative_fix.headline_after) creative = [String(fk.creative_fix.headline_after)];
  return { text, creative, google };
}
export function imageCriticised(result) {
  try {
    const r = result || {}; const vc = (r.issues || []).find((i) => /visual/i.test(i.title || '')); const cf = (r.fix_kit || {}).creative_fix || {};
    return !!((vc && +vc.score <= 3) || /wrong asset|off-brand/i.test(r.icp_mismatch || '')
      || /\b(image|asset|visual|photo|graphic)\b[^.]{0,50}\b(unrelated|off.?topic|wrong|mismatch|irrelevant|generic|stock|clutter|confus|does ?n.t|not )/i.test(cf.why || '')
      || /\b(unrelated|off.?topic|wrong|mismatch|irrelevant|generic|stock)\b[^.]{0,50}\b(image|asset|visual|photo|graphic)\b/i.test(cf.why || ''));
  } catch (e) { return false; }
}
const nn = (t) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return /^\(?none\)?$/i.test(t) ? '' : t; };
const dedupeLead = (t) => { const ps = String(t || '').split(/\n{2,}/).map((x) => x.trim()).filter(Boolean); if (ps.length < 2) return String(t || ''); const norm = (x) => x.toLowerCase().replace(/[\u2026.]+\s*$/, '').replace(/\s+/g, ' ').trim(); const a0 = norm(ps[0]), a1 = norm(ps[1]); const k = Math.max(20, Math.min(a0.length, 60)); if (a0.length >= 20 && a1.startsWith(a0.slice(0, k)) && a1.length >= a0.length) return ps.slice(1).join('\n\n'); return ps.join('\n\n'); };
export function beforeAfterText(rec) {
  const r = rec.result || {}; const fk = r.fix_kit || {}; const platform = rec.platform || r.platform || '';
  const raw = String(rec.adCopy || '');
  const m = raw.match(/Primary text:\s*([\s\S]*?)(?:(?:\n|\|)\s*Headline:|(?:\n|\|)\s*CTA:|(?:\n|\|)\s*Image text:|$)/i);
  const mh = raw.match(/(?:\n|\|)\s*Headline:\s*([^|\n]+)/i), mc = raw.match(/(?:\n|\|)\s*CTA:\s*([^|\n]+)/i);
  const fam = families(fk, platform);
  return {
    platform, brand: rec.company || 'Your brand', domain: String(rec.website || rec.landingUrl || '').replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0],
    before: { body: nn(dedupeLead(m ? m[1] : raw.replace(/(?:\n|\|)\s*(?:Headline|CTA|Image text):[\s\S]*$/i, ''))), headline: nn(rec.adHeadline || (mh ? mh[1] : '')), cta: nn(rec.adCta || (mc ? mc[1] : '')) },
    after: { body: nn(fk.body || ''), headline: fam.text[0] || '', cta: nn(fk.button_cta || (Array.isArray(fk.ctas) ? (typeof fk.ctas[0] === 'string' ? fk.ctas[0] : (fk.ctas[0] || {}).text) : '') || ''), imageHeadline: fam.creative[0] || '' },
  };
}

/* ---------- the creative's bytes (same sources as ?action=creative, no self-fetch: previews sit behind SSO) ---------- */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
export async function creativeBytes(id, rec, redis) {
  if (rec.adScreenshot) return Buffer.from(String(rec.adScreenshot).replace(/^data:[^,]+,/, ''), 'base64');
  if (rec.adCreativeKey && redis) { try { const c0 = await redis.get(`roast:creative:${id}`); const c = c0 ? (typeof c0 === 'string' ? JSON.parse(c0) : c0) : null; if (c && c.b64) return Buffer.from(String(c.b64).replace(/^data:[^,]+,/, ''), 'base64'); } catch (e) {} }
  const urls = [rec.adCreativeUrl, rec.adImageUrl].filter((u) => u && /^https?:\/\//i.test(u));
  for (const u of urls) for (const h of [{ 'User-Agent': UA }, { 'User-Agent': UA, Referer: 'https://www.linkedin.com/' }]) {
    try { const c = new AbortController(); const t = setTimeout(() => c.abort(), 8000); const r = await fetch(u, { headers: h, signal: c.signal }); clearTimeout(t); if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); if (b.length) return b; } } catch (e) {}
  }
  return null;
}

/* ---------- the repaint (port of the browser's composeAfter, plus guards 6 and 7) ---------- */
const MAXW = 1080;
async function decode(buf) {
  const { data, info } = await sharp(buf).rotate().resize({ width: MAXW, withoutEnlargement: true }).removeAlpha().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { d: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), W: info.width, H: info.height };
}
const encodeJpeg = (d, W, H) => sharp(Buffer.from(d.buffer, d.byteOffset, d.length), { raw: { width: W, height: H, channels: 4 } }).removeAlpha().jpeg({ quality: 88, mozjpeg: true }).toBuffer();

// draws text lines onto an RGBA buffer: resvg renders a transparent layer, sharp composites it
async function drawText(d, W, H, { lines, size, weight, color, align, x, yMid }) {
  const bold = weight >= 600; const lh = size * 1.12;
  const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
  const base = (i) => yMid + i * lh + 0.364 * size; // canvas textBaseline 'middle' -> alphabetic baseline for Inter
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` + lines.map((l, i) => `<text x="${n1(x)}" y="${n1(base(i))}" font-family="Inter" font-weight="${bold ? 700 : 400}" font-size="${n1(size)}" fill="${color}" text-anchor="${anchor}">${esc(l)}</text>`).join('') + '</svg>';
  const layer = await svgToPng(svg, W);
  const { data } = await sharp(Buffer.from(d.buffer, d.byteOffset, d.length), { raw: { width: W, height: H, channels: 4 } }).composite([{ input: layer, left: 0, top: 0 }]).raw().toBuffer({ resolveWithObject: true });
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
}

export async function repaint(img, rects, text) {
  const { W, H } = img; const d = img.d;
  if (!W || !H || !Array.isArray(rects) || !rects.length || !text) return { ok: false, why: 'input' };
  const cx = new Uint8ClampedArray(d); // working copy
  const px = (x, y) => { const i = (y * W + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  let R = rects.filter((r) => r && r.w > 0 && r.h > 0).map((r) => { const pad = 2; const x0 = Math.max(0, Math.floor(r.x * W) - pad), y0 = Math.max(0, Math.floor(r.y * H) - pad); const x1 = Math.min(W, Math.ceil((r.x + r.w) * W) + pad), y1 = Math.min(H, Math.ceil((r.y + r.h) * H) + pad); return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 }; });
  if (!R.length) return { ok: false, why: 'input' };
  const covered = new Uint8Array(W * H);
  // whole headline block, grown while neighbouring rows/columns still hold text of the same block
  const U = { x0: Math.min(...R.map((r) => r.x0)), y0: Math.min(...R.map((r) => r.y0)), x1: Math.max(...R.map((r) => r.x1)), y1: Math.max(...R.map((r) => r.y1)) };
  const M0 = { ...U };
  const lineH = Math.max(8, Math.round(R.reduce((m, r) => m + r.h, 0) / R.length));
  const avgc = (xa, xb, ya, yb) => { let a = 0, b = 0, c = 0, n = 0; for (let y = Math.max(0, ya); y < Math.min(H, yb); y++) for (let x = Math.max(0, xa); x < Math.min(W, xb); x++) { const i = (y * W + x) * 4; a += d[i]; b += d[i + 1]; c += d[i + 2]; n++; } return n ? [a / n, b / n, c / n] : null; };
  const rowText = (y) => { if (y < 0 || y >= H) return false; const Lc = avgc(U.x0 - 6, U.x0 - 1, y, y + 1) || avgc(U.x1 + 1, U.x1 + 6, y, y + 1); const Rc = avgc(U.x1 + 1, U.x1 + 6, y, y + 1) || Lc; if (!Lc) return false; let n = 0; for (let x = U.x0; x < U.x1; x++) { const t = (x - U.x0) / Math.max(1, U.x1 - U.x0 - 1); const p = px(x, y); if (Math.abs(p[0] - (Lc[0] + (Rc[0] - Lc[0]) * t)) + Math.abs(p[1] - (Lc[1] + (Rc[1] - Lc[1]) * t)) + Math.abs(p[2] - (Lc[2] + (Rc[2] - Lc[2]) * t)) > 150) n++; } return n >= Math.max(3, (U.x1 - U.x0) * 0.004); };
  const gapMax = Math.max(8, Math.round(lineH * 0.2));
  for (let dir = -1; dir <= 1; dir += 2) { let gap = 0, y = dir < 0 ? U.y0 - 1 : U.y1; while (y >= 0 && y < H && gap <= gapMax) { if (rowText(y)) { if (dir < 0) U.y0 = y - 1; else U.y1 = y + 2; gap = 0; } else gap++; y += dir; } }
  U.y0 = Math.max(0, U.y0); U.y1 = Math.min(H, U.y1);
  const colText = (x) => { if (x < 0 || x >= W) return false; const Tc = avgc(x - 1, x + 2, U.y0 - 5, U.y0 - 1) || avgc(x - 1, x + 2, U.y1 + 1, U.y1 + 5); if (!Tc) return false; let n = 0; for (let y = U.y0; y < U.y1; y++) { const p = px(x, y); if (Math.abs(p[0] - Tc[0]) + Math.abs(p[1] - Tc[1]) + Math.abs(p[2] - Tc[2]) > 150) n++; } return n >= 2; };
  const gapX = Math.max(10, Math.round(lineH * 0.5));
  for (let dir = -1; dir <= 1; dir += 2) { let gap = 0, x = dir < 0 ? U.x0 - 1 : U.x1; while (x >= 0 && x < W && gap <= gapX) { if (colText(x)) { if (dir < 0) U.x0 = x - 1; else U.x1 = x + 2; gap = 0; } else gap++; x += dir; } }
  U.x0 = Math.max(0, U.x0); U.x1 = Math.min(W, U.x1);
  const growth = Math.max((M0.x0 - U.x0) / W, (U.x1 - M0.x1) / W, (M0.y0 - U.y0) / H, (U.y1 - M0.y1) / H);
  if (growth > 0.02) return { ok: false, why: 'growth', growth: +growth.toFixed(4) };                       // guard 1
  for (const [ya, yb] of [[U.y0 - 4, U.y0], [U.y1, U.y1 + 4]]) for (let y = Math.max(0, ya); y < Math.min(H, yb); y++) if (rowText(y)) return { ok: false, why: 'leftover' }; // guard 2
  const r = { x0: U.x0, y0: U.y0, x1: U.x1, y1: U.y1, w: U.x1 - U.x0, h: U.y1 - U.y0 };
  if (r.w < 8 || r.h < 6) return { ok: false, why: 'tiny' };
  const strip = (xa, xb, y) => { let a = 0, b = 0, c = 0, n = 0; for (let x = xa; x < xb; x++) { if (x < 0 || x >= W) continue; const p = px(x, y); a += p[0]; b += p[1]; c += p[2]; n++; } return n ? [a / n, b / n, c / n] : null; };
  const bgRow = []; let spread = 0;
  for (let y = r.y0; y < r.y1; y++) { let L = strip(r.x0 - 5, r.x0 - 1, y), Rr = strip(r.x1 + 1, r.x1 + 5, y); if (!L && !Rr) return { ok: false, why: 'edge' }; if (!L) L = Rr; if (!Rr) Rr = L; spread += Math.max(Math.abs(L[0] - Rr[0]), Math.abs(L[1] - Rr[1]), Math.abs(L[2] - Rr[2])); bgRow.push([L, Rr]); }
  if (spread / r.h > 40) return { ok: false, why: 'busy_background', spread: Math.round(spread / r.h) };    // guard 3
  const bgAt = (x, y) => { const [L, Rr] = bgRow[y - r.y0]; const t = (x - r.x0) / Math.max(1, r.w - 1); return [L[0] + (Rr[0] - L[0]) * t, L[1] + (Rr[1] - L[1]) * t, L[2] + (Rr[2] - L[2]) * t]; };
  const far = []; const rowsWithText = [], rowExt = [];
  for (let y = r.y0; y < r.y1; y++) { let has = false, rMin = r.x1, rMax = r.x0; for (let x = r.x0; x < r.x1; x++) { const bg = bgAt(x, y); const p = px(x, y); if (Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]) > 150) { far.push(p); has = true; if (x < rMin) rMin = x; if (x > rMax) rMax = x; } } rowsWithText.push(has); rowExt.push([rMin, rMax]); }
  if (far.length < r.w * r.h * 0.004) return { ok: false, why: 'no_text' };                                   // guard 4
  let bgl = 0; for (const [L0, R0] of bgRow) bgl += (0.299 * (L0[0] + R0[0]) + 0.587 * (L0[1] + R0[1]) + 0.114 * (L0[2] + R0[2])) / 2; bgl /= Math.max(1, bgRow.length);
  const lumP = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
  const strong = far.slice().sort((p, q) => Math.abs(lumP(q) - bgl) - Math.abs(lumP(p) - bgl)).slice(0, Math.max(8, Math.round(far.length * 0.35)));
  let tr = 0, tg = 0, tb = 0; for (const p of strong) { tr += p[0]; tg += p[1]; tb += p[2]; }
  const color = `rgb(${Math.round(tr / strong.length)},${Math.round(tg / strong.length)},${Math.round(tb / strong.length)})`;
  const bandExt = []; let prev = false; rowsWithText.forEach((h, i) => { if (h && !prev) bandExt.push({ l: rowExt[i][0], r: rowExt[i][1] }); else if (h) { const be = bandExt[bandExt.length - 1]; be.l = Math.min(be.l, rowExt[i][0]); be.r = Math.max(be.r, rowExt[i][1]); } prev = h; });
  const bands = Math.max(1, bandExt.length); const dens = far.length / Math.max(1, r.w * r.h);
  // vertical background estimate (column by column above/below), blended with the row estimate
  let topC = null, botC = null;
  if (r.y0 >= 6 && r.y1 <= H - 6) {
    const col = (x, ya, yb) => avgc(x - 1, x + 2, ya, yb);
    topC = []; botC = []; for (let x = r.x0; x < r.x1; x++) { topC.push(col(x, r.y0 - 5, r.y0 - 1)); botC.push(col(x, r.y1 + 1, r.y1 + 5)); }
    const smooth = (arr) => arr.map((_, i) => { let a = 0, b = 0, c = 0, n = 0; for (let k = Math.max(0, i - 16); k <= Math.min(arr.length - 1, i + 16); k++) { if (!arr[k]) continue; a += arr[k][0]; b += arr[k][1]; c += arr[k][2]; n++; } return n ? [a / n, b / n, c / n] : null; });
    topC = smooth(topC); botC = smooth(botC);
    let incons = 0, cnt = 0; const ym = Math.floor((r.y0 + r.y1) / 2);
    for (let x = r.x0; x < r.x1; x += 8) { const tc = topC[x - r.x0], bc = botC[x - r.x0]; if (!tc || !bc) continue; const hm = bgAt(x, ym); incons += Math.abs((tc[0] + bc[0]) / 2 - hm[0]) + Math.abs((tc[1] + bc[1]) / 2 - hm[1]) + Math.abs((tc[2] + bc[2]) / 2 - hm[2]); cnt++; }
    if (cnt && incons / cnt > 45) return { ok: false, why: 'uneven_background' };                                // guard 3b
  }
  // pixel mask: old text and its halo; whole block when the mask would cover most of it
  const m = new Uint8Array(r.w * r.h);
  for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) { const bg = bgAt(x, y); const p = px(x, y); if (Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]) > 16) m[(y - r.y0) * r.w + (x - r.x0)] = 1; }
  const k = new Uint8Array(r.w * r.h);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { if (!m[y * r.w + x]) continue; for (let dy = -6; dy <= 6; dy++) { const yy = y + dy; if (yy < 0 || yy >= r.h) continue; for (let dx = -6; dx <= 6; dx++) { const xx = x + dx; if (xx >= 0 && xx < r.w) k[yy * r.w + xx] = 1; } } }
  let kn = 0; for (let i = 0; i < k.length; i++) kn += k[i];
  const useMask = kn < r.w * r.h * 0.6; const keep = useMask ? k : new Uint8Array(r.w * r.h).fill(1);
  const fill = [new Float32Array(r.w * r.h), new Float32Array(r.w * r.h), new Float32Array(r.w * r.h)];
  for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) {
    covered[y * W + x] = 1; const q = (y - r.y0) * r.w + (x - r.x0); if (!keep[q]) continue;
    const hc = bgAt(x, y); let fc = hc; const u = (y - r.y0) / Math.max(1, r.h - 1);
    if (topC && botC) { const tc = topC[x - r.x0], bc = botC[x - r.x0]; if (tc && bc) fc = [0, 1, 2].map((c) => (hc[c] + tc[c] + (bc[c] - tc[c]) * u) / 2); }
    fill[0][q] = fc[0]; fill[1][q] = fc[1]; fill[2][q] = fc[2];
  }
  if (useMask) { // diffusion: relax the repainted pixels toward their neighbours, original pixels fixed
    const w = r.w, h = r.h;
    const at = (c, xx, yy) => { if (xx >= 0 && yy >= 0 && xx < w && yy < h) { const q = yy * w + xx; if (keep[q]) return fill[c][q]; } const X = r.x0 + xx, Y = r.y0 + yy; if (X < 0 || Y < 0 || X >= W || Y >= H) return null; return d[(Y * W + X) * 4 + c]; };
    for (let it = 0; it < 140; it++) for (let c = 0; c < 3; c++) { const A = fill[c]; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = y * w + x; if (!keep[q]) continue; let s = 0, n = 0, v; v = at(c, x - 1, y); if (v !== null) { s += v; n++; } v = at(c, x + 1, y); if (v !== null) { s += v; n++; } v = at(c, x, y - 1); if (v !== null) { s += v; n++; } v = at(c, x, y + 1); if (v !== null) { s += v; n++; } if (n) A[q] = s / n; } }
  }
  // grain match: same noise as the untouched pixels of the block
  const lmI = (i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  let gs = 0, gn = 0, ringL = 0, ringN = 0;
  for (let y = 1; y < r.h - 1; y++) for (let x = 1; x < r.w - 1; x++) { const q = y * r.w + x; if (keep[q] || keep[q - 1] || keep[q + 1] || keep[q - r.w] || keep[q + r.w]) continue; const i0 = ((r.y0 + y) * W + r.x0 + x) * 4; const e = lmI(i0) - (lmI(i0 - 4) + lmI(i0 + 4) + lmI(i0 - W * 4) + lmI(i0 + W * 4)) / 4; gs += e * e; gn++; ringL += lmI(i0); ringN++; }
  if (!ringN) { for (let y = Math.max(0, r.y0 - 4); y < r.y0; y++) for (let x = r.x0; x < r.x1; x++) { ringL += lmI((y * W + x) * 4); ringN++; } for (let y = r.y1; y < Math.min(H, r.y1 + 4); y++) for (let x = r.x0; x < r.x1; x++) { ringL += lmI((y * W + x) * 4); ringN++; } }
  const sigma = gn > 30 ? Math.min(6, Math.sqrt(gs / gn) * 0.8) : 0; let seed = 1234567; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; const gauss = () => { let a = 0; for (let i = 0; i < 4; i++) a += rnd(); return (a - 2) * 1.7; };
  let fillL = 0, fillN = 0, residue = 0;
  for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) {
    const q = (y - r.y0) * r.w + (x - r.x0); if (!keep[q]) continue; const i = (y * W + x) * 4; const nz = sigma ? gauss() * sigma : 0;
    cx[i] = fill[0][q] + nz; cx[i + 1] = fill[1][q] + nz; cx[i + 2] = fill[2][q] + nz; cx[i + 3] = 255;
    fillL += 0.299 * cx[i] + 0.587 * cx[i + 1] + 0.114 * cx[i + 2]; fillN++;
    const bg = bgAt(x, y); if (Math.abs(cx[i] - bg[0]) + Math.abs(cx[i + 1] - bg[1]) + Math.abs(cx[i + 2] - bg[2]) > 150) residue++;
  }
  if (residue > r.w * r.h * 0.0015) return { ok: false, why: 'residue', residue };                             // guard 6
  const patch = ringN && fillN ? Math.abs(fillL / fillN - ringL / ringN) : 0;
  if (patch > 14) return { ok: false, why: 'patch', patch: Math.round(patch) };                                 // guard 7
  // new headline: same colour, alignment, weight and place as the old one, about the original line size
  const boxW = r.w, boxH = r.h; const origLine = boxH / bands;
  let align = 'left';
  if (bandExt.length >= 2) { const sp = (f) => { const v = bandExt.map(f); return Math.max(...v) - Math.min(...v); }; const sl = sp((b) => b.l), sc = sp((b) => (b.l + b.r) / 2), sr = sp((b) => b.r), tol = W * 0.012; if (sl <= Math.min(sc, sr) + tol) align = 'left'; else if (sc <= sr) align = 'center'; else align = 'right'; }
  else if (bandExt.length === 1) align = Math.abs((bandExt[0].l + bandExt[0].r) / 2 - W / 2) < W * 0.05 ? 'center' : 'left';
  const wgt = dens > 0.15 ? 700 : 400; const bold = wgt >= 600;
  const inner = boxW - 4;
  let size = Math.floor(origLine * 0.95), lines = wrap(text, size, inner, bold);
  while (size > 8 && (lines.length * size * 1.12 > boxH || lines.some((l) => textW(l, size, bold) > inner))) { size -= 1; lines = wrap(text, size, inner, bold); }
  if (size < origLine * 0.55) return { ok: false, why: 'does_not_fit', size, origLine: Math.round(origLine) };  // guard 5
  const alignX = align === 'right' ? r.x1 - 2 : align === 'center' ? r.x0 + boxW / 2 : r.x0 + 2;
  const totalH = lines.length * size * 1.12; const yMid = r.y0 + (boxH - totalH) / 2 + size * 0.56;
  const out = await drawText(cx, W, H, { lines, size, weight: wgt, color, align, x: alignX, yMid });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (covered[y * W + x]) continue; const i = (y * W + x) * 4; if (out[i] !== d[i] || out[i + 1] !== d[i + 1] || out[i + 2] !== d[i + 2]) return { ok: false, why: 'outside_changed' }; } // guard 8
  return { ok: true, d: out, W, H, dbg: { mode: 'repaint', align, size, lines: lines.length, wgt, growth: +growth.toFixed(4), mask: +(kn / (r.w * r.h)).toFixed(2), residue, patch: Math.round(patch), block: [r.x0, r.y0, r.x1, r.y1] } };
}

// plain After for a criticised image: background from the creative's own edges, new headline where the old one was
export async function plainAfter(img, rects, text) {
  const { W, H, d } = img; if (!W || !H || !text) return { ok: false, why: 'input' };
  const med = (xs, ys, ws, hs) => { const R = [], G = [], B = []; for (let y = ys; y < ys + hs; y += 2) for (let x = xs; x < xs + ws; x += 2) { const i = (y * W + x) * 4; R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]); } const mm = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; }; return [mm(R), mm(G), mm(B)]; };
  const eh = Math.max(4, Math.round(H * 0.06));
  const top = med(0, 0, W, eh), bot = med(0, H - eh, W, eh);
  if (Math.abs(top[0] - bot[0]) + Math.abs(top[1] - bot[1]) + Math.abs(top[2] - bot[2]) > 150) { bot[0] = top[0]; bot[1] = top[1]; bot[2] = top[2]; }
  const cx = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) { const t = y / Math.max(1, H - 1); const c = [0, 1, 2].map((k) => top[k] + (bot[k] - top[k]) * t); for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; cx[i] = c[0]; cx[i + 1] = c[1]; cx[i + 2] = c[2]; cx[i + 3] = 255; } }
  let bx0 = W * 0.1, by0 = H * 0.2, bx1 = W * 0.9, by1 = H * 0.8, align = 'center';
  const R = (rects || []).filter((r) => r && r.w > 0);
  if (R.length) { bx0 = Math.min(...R.map((r) => r.x)) * W; by0 = Math.min(...R.map((r) => r.y)) * H; bx1 = Math.max(...R.map((r) => r.x + r.w)) * W; by1 = Math.max(...R.map((r) => r.y + r.h)) * H; align = Math.abs((bx0 + bx1) / 2 - W / 2) < W * 0.06 ? 'center' : 'left'; }
  const bgm = [0, 1, 2].map((k) => (top[k] + bot[k]) / 2); const col = (0.299 * bgm[0] + 0.587 * bgm[1] + 0.114 * bgm[2]) < 140 ? '#ffffff' : '#101828';
  const boxW = Math.max(40, bx1 - bx0), boxH = Math.max(30, by1 - by0);
  let size = Math.floor(Math.min(boxH, H * 0.2)), lines = wrap(text, size, boxW);
  while (size > 10 && (lines.length * size * 1.15 > boxH || lines.some((l) => textW(l, size) > boxW))) { size -= 1; lines = wrap(text, size, boxW); }
  const ax = align === 'center' ? bx0 + boxW / 2 : bx0; const th = lines.length * size * 1.15;
  const out = await drawText(cx, W, H, { lines, size: size, weight: 700, color: col, align, x: ax, yMid: by0 + (boxH - th) / 2 + size * 0.575 });
  return { ok: true, d: out, W, H, dbg: { mode: 'plain', align, size, lines: lines.length } };
}

/* ---------- Ad Library cards (Before and After in the SAME format) ---------- */
const FW = 640, PAD = 20, CW = FW - PAD * 2;
const BG = '#f6f1ea';
const LABEL = { before: { text: 'BEFORE', sub: 'the ad as it runs today', color: '#c62828' }, after: { text: 'AFTER', sub: 'rewritten by AdRoast', color: '#1b7f3b' } };
const monoColor = (s) => { let h = 0; for (const ch of String(s || 'a')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return ['#0a66c2', '#2563eb', '#7c3aed', '#0891b2', '#db2777', '#ea580c', '#059669'][h % 7]; };
function bodyOf(s) { let l = wrap(s.body, 15, CW - 40, false); if (l.length > 4) { l = l.slice(0, 4); l[3] = l[3].replace(/\s+\S*$/, '') + ' ...see more'; } return l; }
function cardLayout(side, t) {
  const google = /google/i.test(t.platform || '') && !t.img;
  const s = t[side]; const bodyLines = bodyOf(s); const bodyN = Math.max(bodyOf(t.before).length, bodyOf(t.after).length);
  if (google) { const hl = wrap(s.headline || s.body, 21, CW - 32, false).slice(0, 2); const dl = wrap(s.headline ? s.body : '', 15, CW - 32, false).slice(0, 4); return { google, hl, dl, h: 52 + 26 + hl.length * 27 + 8 + dl.length * 21 + (s.cta ? 46 : 0) + 18 }; }
  const ih = t.imgH ? Math.round(CW * t.imgH / t.imgW) : 0; const imgH = Math.min(ih, Math.round(CW * 1.25));
  const hl = wrap(s.headline, 15, CW - 32 - (s.cta ? 150 : 0)).slice(0, 2);
  const hlN = Math.max(wrap(t.before.headline, 15, CW - 32 - (t.before.cta ? 150 : 0)).slice(0, 2).length, wrap(t.after.headline, 15, CW - 32 - (t.after.cta ? 150 : 0)).slice(0, 2).length);
  return { google, bodyLines, bodyN, imgH, hl, h: 52 + 64 + bodyN * 21 + 12 + imgH + Math.max(64, 24 + hlN * 20 + 26) + 18 };
}
function cardSvg(side, t, lay, H, imgUri) {
  const s = t[side]; const L = LABEL[side]; const meta = /meta|facebook|instagram/i.test(t.platform || '');
  let o = `<rect width="${FW}" height="${H}" fill="${BG}"/>`;
  const pw = 18 + textW(L.text, 15) + 18; o += `<rect x="${PAD}" y="14" width="${n1(pw)}" height="28" rx="14" fill="${L.color}"/><text x="${PAD + 18}" y="33" font-family="Inter" font-weight="700" font-size="15" fill="#fff" letter-spacing="1">${L.text}</text><text x="${n1(PAD + pw + 10)}" y="33" font-family="Inter" font-size="14" fill="#5b5146">${esc(L.sub)}</text>`;
  const y0 = 52, ch = H - y0 - 18; o += `<rect x="${PAD}" y="${y0}" width="${CW}" height="${ch}" rx="10" fill="#fff" stroke="${side === 'after' ? '#9fd3ad' : '#e9b4b4'}" stroke-width="2"/>`;
  const x = PAD + 16;
  if (lay.google) {
    let y = y0 + 30; o += `<text x="${x}" y="${y}" font-family="Inter" font-weight="700" font-size="14" fill="#202124">Sponsored</text><text x="${n1(x + textW('Sponsored', 14) + 8)}" y="${y}" font-family="Inter" font-size="14" fill="#5f6368">${esc(t.brand)}${t.domain ? '  ' + esc(t.domain) : ''}</text>`;
    y += 8; lay.hl.forEach((l) => { y += 27; o += `<text x="${x}" y="${y}" font-family="Inter" font-size="21" fill="#1a0dab">${esc(l)}</text>`; });
    y += 8; lay.dl.forEach((l) => { y += 21; o += `<text x="${x}" y="${y}" font-family="Inter" font-size="15" fill="#4d5156">${esc(l)}</text>`; });
    if (s.cta) { const bw = Math.min(textW(s.cta, 14) + 30, 220); y += 14; o += `<rect x="${x}" y="${y}" width="${n1(bw)}" height="30" rx="15" fill="#fff" stroke="#dadce0" stroke-width="1.5"/><text x="${n1(x + bw / 2)}" y="${y + 20}" font-family="Inter" font-weight="700" font-size="14" fill="#1a73e8" text-anchor="middle">${esc(s.cta)}</text>`; }
    return o;
  }
  const by = y0 + 14; o += `<circle cx="${x + 20}" cy="${by + 20}" r="20" fill="${monoColor(t.brand)}"/><text x="${x + 20}" y="${by + 27}" font-family="Inter" font-weight="700" font-size="18" fill="#fff" text-anchor="middle">${esc(String(t.brand).charAt(0).toUpperCase())}</text>`;
  o += `<text x="${x + 50}" y="${by + 16}" font-family="Inter" font-weight="700" font-size="15" fill="#111">${esc(String(t.brand).slice(0, 40))}</text><text x="${x + 50}" y="${by + 35}" font-family="Inter" font-size="12" fill="#666">${meta ? 'Sponsored' : 'Promoted'}</text>`;
  let y = y0 + 64; lay.bodyLines.forEach((l, i) => { o += `<text x="${x}" y="${y + 15 + i * 21}" font-family="Inter" font-size="15" fill="#222">${esc(l)}</text>`; }); y += lay.bodyN * 21 + 12;
  if (imgUri && lay.imgH) { o += `<rect x="${PAD + 1}" y="${y}" width="${CW - 2}" height="${lay.imgH}" fill="#ffffff"/><clipPath id="c${side}"><rect x="${PAD + 1}" y="${y}" width="${CW - 2}" height="${lay.imgH}"/></clipPath><image x="${PAD + 1}" y="${y}" width="${CW - 2}" height="${lay.imgH}" preserveAspectRatio="xMidYMid meet" clip-path="url(#c${side})" href="${imgUri}" xlink:href="${imgUri}"/>`; }
  y += lay.imgH; const barH = H - 18 - y - 2;
  o += `<rect x="${PAD + 1}" y="${y}" width="${CW - 2}" height="${barH}" fill="${meta ? '#f0f2f5' : '#f3f6f8'}"/>`;
  const hy = y + Math.max(14, (barH - lay.hl.length * 20 - 18) / 2) + 15; lay.hl.forEach((l, i) => { o += `<text x="${x}" y="${n1(hy + i * 20)}" font-family="Inter" font-weight="700" font-size="15" fill="#111">${esc(l)}</text>`; });
  if (t.domain) o += `<text x="${x}" y="${n1(hy + lay.hl.length * 20 + 2)}" font-family="Inter" font-size="12" fill="#666">${esc(meta ? t.domain.toUpperCase() : t.domain)}</text>`;
  if (s.cta) { const bw = Math.min(textW(s.cta, 14) + 30, 140); const bx = PAD + CW - 16 - bw, cy = y + barH / 2 - 16; o += meta ? `<rect x="${n1(bx)}" y="${n1(cy)}" width="${n1(bw)}" height="32" rx="6" fill="#e4e6eb"/><text x="${n1(bx + bw / 2)}" y="${n1(cy + 21)}" font-family="Inter" font-weight="700" font-size="14" fill="#050505" text-anchor="middle">${esc(s.cta)}</text>` : `<rect x="${n1(bx)}" y="${n1(cy)}" width="${n1(bw)}" height="32" rx="16" fill="#fff" stroke="#0a66c2" stroke-width="1.5"/><text x="${n1(bx + bw / 2)}" y="${n1(cy + 21)}" font-family="Inter" font-weight="700" font-size="14" fill="#0a66c2" text-anchor="middle">${esc(s.cta)}</text>`; }
  return o;
}
const dataUri = (buf, type) => 'data:' + type + ';base64,' + buf.toString('base64');

// the two frames as RGBA, same size
export async function renderCards(t, beforeJpg, afterJpg) {
  const lb = cardLayout('before', t), la = cardLayout('after', t);
  const H = Math.max(lb.h, la.h);
  const wrapSvg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${FW}" height="${H}" viewBox="0 0 ${FW} ${H}">${inner}</svg>`;
  const [pb, pa] = await Promise.all([
    svgToPng(wrapSvg(cardSvg('before', t, lb, H, beforeJpg ? dataUri(beforeJpg, 'image/jpeg') : '')), FW),
    svgToPng(wrapSvg(cardSvg('after', t, la, H, afterJpg ? dataUri(afterJpg, 'image/jpeg') : '')), FW),
  ]);
  const raw = async (p) => (await sharp(p).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));
  const [rb, ra] = await Promise.all([raw(pb), raw(pa)]);
  return { W: rb.info.width, H: rb.info.height, before: rb.data, after: ra.data };
}

export async function encodeGif({ W, H, before, after }) {
  const { GIFEncoder, quantize, applyPalette } = await gifLib();
  const mix = (a, b, t) => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] + (b[i] - a[i]) * t; return o; };
  // one palette for every frame (built from both cards), so colours do not flicker and the file stays small
  const sample = new Uint8Array(before.length); for (let i = 0; i < before.length; i += 8) { sample.set(before.subarray(i, i + 4), i); sample.set(after.subarray(i + 4, i + 8), i + 4); }
  const palette = quantize(sample, 256, { format: 'rgb565' });
  const frames = [[before, 2200], [mix(before, after, 1 / 3), 90], [mix(before, after, 2 / 3), 90], [after, 3000], [mix(before, after, 2 / 3), 90], [mix(before, after, 1 / 3), 90]];
  const gif = GIFEncoder();
  frames.forEach(([px, delay], i) => { const idx = applyPalette(px, palette, 'rgb565'); gif.writeFrame(idx, W, H, i === 0 ? { palette, delay, repeat: 0 } : { delay }); });
  gif.finish();
  return { buf: Buffer.from(gif.bytes()), secs: frames.reduce((s, f) => s + f[1], 0) / 1000, frames: frames.length };
}

/* ---------- the After image for one roast (shared by the page and the GIF) ---------- */
export async function afterFor(id, rec, redis) {
  const r = rec.result || {}; const fk = r.fix_kit || {}; const cf = fk.creative_fix || {}; const platform = rec.platform || r.platform || '';
  const fam = families(fk, platform); const text = fam.creative[0] || '';
  const buf = await creativeBytes(id, rec, redis);
  if (!buf) return { ok: false, why: 'no_creative' };
  const img = await decode(buf);
  const crit = imageCriticised(r);
  const tries = [];
  if (text && crit) { const p = await plainAfter(img, cf.title_rects, text); tries.push(p.dbg || { why: p.why }); if (p.ok) return { ...p, img, crit, tries }; }
  if (text && !crit) for (const set of [cf.title_rects, cf.title_rects_alt]) { if (!Array.isArray(set) || !set.length) continue; const a = await repaint(img, set, text); tries.push(a.ok ? a.dbg : { why: a.why, ...(a.growth != null ? { growth: a.growth } : {}), ...(a.patch != null ? { patch: a.patch } : {}), ...(a.residue != null ? { residue: a.residue } : {}) }); if (a.ok) return { ...a, img, crit, tries }; }
  return { ok: false, why: !text ? 'no_image_headline' : !(cf.title_rects || []).length && !crit ? 'no_title_rects' : 'guard_refused', img, crit, tries };
}

export function inputsHash(rec) {
  const r = rec.result || {}; const fk = r.fix_kit || {}; const cf = fk.creative_fix || {};
  const t = beforeAfterText(rec);
  return crypto.createHash('sha1').update(JSON.stringify([AFTER_GIF_VERSION, cf.title_rects || [], cf.title_rects_alt || [], t, families(fk, t.platform).creative[0] || '', imageCriticised(r), rec.adImageUrl || '', (rec.adScreenshot || '').length])).digest('hex').slice(0, 16);
}

/* ---------- the endpoint: /api/roast-view?action=after|gif&id=<id> ---------- */
// Production stays OFF until Marina says so: these actions answer only on preview deploys, or with env AFTER_IMAGE_ENABLED=1.
export const afterGifEnabled = () => process.env.VERCEL_ENV !== 'production' || process.env.AFTER_IMAGE_ENABLED === '1';

export async function afterGifHandler(req, res, { redis, id }) {
  const kind = req.query.action === 'gif' ? 'gif' : 'after';
  const test = process.env.VERCEL_ENV !== 'production' && req.query.b64 === '1'; // preview-only test output (JSON with base64), never cached
  const t0 = Date.now();
  // ?dl=1: same-origin bytes with a file name (Download and the phone share sheet); the normal link is a redirect to R2
  const dl = req.query.dl === '1';
  const sendFile = (buf) => { res.setHeader('Content-Type', kind === 'gif' ? 'image/gif' : 'image/jpeg'); res.setHeader('Content-Disposition', `attachment; filename="adroast-${String(id).replace(/[^A-Za-z0-9_-]/g, '')}-before-after.${kind === 'gif' ? 'gif' : 'jpg'}"`); res.setHeader('Cache-Control', 'private, max-age=3600'); return res.status(200).send(buf); };
  try {
    const raw = await redis.get(`roast:report:${id}`);
    const rec = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
    if (!rec || !rec.result) return res.status(404).json({ error: 'not_found' });
    const h = inputsHash(rec); const pk = `ba:${AFTER_GIF_VERSION}:${kind}:${id}`;
    if (!test && (process.env.VERCEL_ENV === 'production' || req.query.nocache !== '1')) {
      try { const p0 = await redis.get(pk); const p = p0 ? (typeof p0 === 'string' ? JSON.parse(p0) : p0) : null; if (p && p.h === h) { if (p.refused) return res.status(404).json({ error: 'refused', why: p.why }); if (p.url) {
        if (dl) { const rr = await fetch(p.url); if (rr.ok) return sendFile(Buffer.from(await rr.arrayBuffer())); }
        else { res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400'); return res.redirect(302, p.url); } } } } catch (e) {}
    }
    const a = await afterFor(id, rec, redis);
    const t = beforeAfterText(rec);
    let out = null, type = 'image/jpeg', dbg = { kind, after: a.ok ? a.dbg : { why: a.why }, tries: a.tries, crit: a.crit };
    if (kind === 'after') {
      if (a.ok) out = await encodeJpeg(a.d, a.W, a.H);
    } else {
      const hasImg = !!a.img; const google = /google/i.test(t.platform || '') && !hasImg;
      // a criticised image never comes back in the After: without a rebuilt image there is no GIF
      if (google || a.ok || (hasImg && !a.crit)) {
        const thumb = async (d, W, H) => sharp(Buffer.from(d.buffer, d.byteOffset, d.length), { raw: { width: W, height: H, channels: 4 } }).removeAlpha().resize({ width: CW * 2, withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
        const bj = hasImg ? await thumb(a.img.d, a.img.W, a.img.H) : null;
        const aj = a.ok ? await thumb(a.d, a.W, a.H) : bj;
        const cards = await renderCards({ ...t, img: hasImg, imgW: hasImg ? a.img.W : 0, imgH: hasImg ? a.img.H : 0 }, bj, aj);
        const g = await encodeGif(cards); out = g.buf; type = 'image/gif'; dbg = { ...dbg, secs: g.secs, frames: g.frames, size: [cards.W, cards.H], afterImage: a.ok ? 'rebuilt' : (google ? 'text_ad' : 'original_unchanged') };
      }
    }
    dbg.ms = Date.now() - t0;
    if (test) return res.status(200).json({ ok: !!out, dbg, bytes: out ? out.length : 0, b64: out ? out.toString('base64') : '' });
    if (!out) { try { await redis.set(pk, JSON.stringify({ h, refused: 1, why: (a && a.why) || 'refused' }), { ex: 30 * 86400 }); } catch (e) {} return res.status(404).json({ error: 'refused', why: a.why }); }
    let url = null;
    if (r2Ready()) url = await r2Put(r2Path(`ba/${String(id).replace(/[^A-Za-z0-9_-]/g, '')}-${kind}-${h}.${kind === 'gif' ? 'gif' : 'jpg'}`), out, type, redis);
    if (url) { try { await redis.set(pk, JSON.stringify({ h, url }), { ex: 90 * 86400 }); } catch (e) {} }
    if (dl) return sendFile(out);
    if (url) { res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400'); return res.redirect(302, url); }
    res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
    return res.status(200).send(out);
  } catch (e) {
    console.error('[after-gif]', String(e && e.stack || e).slice(0, 400));
    if (test) return res.status(500).json({ ok: false, error: String(e && e.message || e).slice(0, 300), stack: String(e && e.stack || '').slice(0, 800) });
    return res.status(500).json({ error: 'after_gif_failed' });
  }
}

/* AdRoast After image, NEW METHOD: browser renderer (26 Dec 2026, ped-1226-generador-imagenes-dom-rerender-preview).
   Marina, 26 Dec 15:18: "i think there should be a different way to generate the images since that one was not accurate".
   Port of gtm-flywheel campaigns/2026-12-26-generador-metodo-nuevo/build.py (the prototype that passed on the 4 damaged cases).

   Input: the ad's own creative, the layer capture from /api/roast-view?action=after-capture (one Haiku call, cached per roast),
   the roast's creative headline fix and the per-platform limits of api/_platform-rules.js.
   1 snap the rough boxes to the real ink; line count must match the capture
   2 plate: a smooth surface fitted to the ad's OWN background pixels + Laplace fill of the residual, only under the old letters
   3 font: the ORIGINAL lines rendered with every library font x weight x tracking (woff2, SIL OFL), best IoU with the real ink
   4 DOM layout of the NEW headline at the original first baseline, inside the original column, 80% size at the least;
     real taglines move as a rigid block of their own pixels
   5 guards, any failure = no image: text over photo/texture, font far from the library, low-res source, overflow, char budget,
     new text touching a keep layer, any pixel outside the headline zone changed (checked on the share PNG itself)
   6 LinkedIn or Meta feed frame as DOM; the share PNG is painted from that same DOM (positions, lines, fonts read from it).
   No plain mode, no product fragments, no AI pixels. $0 per render. */
(function () {
  'use strict';
  const CFG = { MIN_SCALE: 0.80, MIN_IOU: 0.55, HINT_IOU: 0.62, FIT_MEAN: 3.5, FIT_P95: 9.0, MIN_SIDE: 300, MIN_LINE_PX: 10,
    OUTSIDE_MAX: 0.002, OUTSIDE_DIFF: 24, FS: 128, TRACKS: [0, -0.01, -0.02, -0.03, -0.04], FONT_BASE: '/fonts/after/' };

  class Refused extends Error {}
  const refuse = (m) => { throw new Refused(m); };
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const ctx2 = (c) => c.getContext('2d', { willReadFrequently: true });

  // ---------- fonts ----------
  let manifest = null; const loaded = new Set();
  async function getManifest() {
    if (!manifest) manifest = await (await fetch(CFG.FONT_BASE + 'manifest.json')).json();
    return manifest;
  }
  async function loadFamilies(fams) {
    const m = await getManifest();
    const todo = m.faces.filter((f) => fams.includes(f.family) && !loaded.has(f.file));
    await Promise.all(todo.map(async (f) => {
      const ff = new FontFace(f.family, 'url(' + CFG.FONT_BASE + f.file + ')', { weight: String(f.weight) });
      await ff.load(); document.fonts.add(ff); loaded.add(f.file);
    }));
  }
  function familiesFor(hint) {
    const all = manifest.families;
    const cls = hint && hint.class;
    const pri = all.filter((f) => f.classes.includes(cls)).map((f) => f.family);
    return { first: pri.length ? pri : all.map((f) => f.family), rest: all.map((f) => f.family).filter((f) => !pri.includes(f)) };
  }

  // ---------- image + masks ----------
  function loadImage(src) {
    return new Promise((ok, ko) => {
      const im = new Image();
      try { if (new URL(src, location.href).origin !== location.origin) im.crossOrigin = 'anonymous'; } catch (e) {}
      im.onload = () => ok(im); im.onerror = () => ko(new Refused('creative image could not be read'));
      im.src = src;
    });
  }
  function readPixels(im) {
    const W = im.naturalWidth, H = im.naturalHeight; const c = canvas(W, H); const x = ctx2(c);
    x.drawImage(im, 0, 0);
    let d; try { d = x.getImageData(0, 0, W, H).data; } catch (e) { refuse('creative image is not readable (cross-origin)'); }
    const a = new Float32Array(W * H * 3);
    for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { a[j] = d[i]; a[j + 1] = d[i + 1]; a[j + 2] = d[i + 2]; }
    return { W, H, a, src: c };
  }
  function boxMask(W, H, boxes, pad = 0) {
    const m = new Uint8Array(W * H);
    for (const b of boxes) {
      const x0 = Math.max(0, Math.round(b[0]) - pad), y0 = Math.max(0, Math.round(b[1]) - pad);
      const x1 = Math.min(W, Math.round(b[2]) + pad), y1 = Math.min(H, Math.round(b[3]) + pad);
      for (let y = y0; y < y1; y++) m.fill(1, y * W + x0, y * W + x1);
    }
    return m;
  }
  function dilate(m, W, H, size) {   // PIL MaxFilter(size): any set pixel within radius (size-1)/2, separable, prefix sums
    const r = (size - 1) >> 1; if (r <= 0) return m.slice();
    const t = new Uint8Array(W * H), o = new Uint8Array(W * H); const c = new Int32Array(Math.max(W, H) + 1);
    for (let y = 0; y < H; y++) { const row = y * W; c[0] = 0; for (let x = 0; x < W; x++) c[x + 1] = c[x] + m[row + x];
      for (let x = 0; x < W; x++) t[row + x] = c[Math.min(W, x + r + 1)] - c[Math.max(0, x - r)] > 0 ? 1 : 0; }
    for (let x = 0; x < W; x++) { c[0] = 0; for (let y = 0; y < H; y++) c[y + 1] = c[y] + t[y * W + x];
      for (let y = 0; y < H; y++) o[y * W + x] = c[Math.min(H, y + r + 1)] - c[Math.max(0, y - r)] > 0 ? 1 : 0; }
    return o;
  }
  const and = (p, q) => { const o = new Uint8Array(p.length); for (let i = 0; i < p.length; i++) o[i] = p[i] & q[i]; return o; };
  const percentile = (arr, q) => { if (!arr.length) return 0; const s = Float32Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * q / 100)))]; };
  const median = (arr) => percentile(arr, 50);

  // ---------- step 2: smooth surface + Laplace ----------
  function fitSurface(a, W, H, mask, region, deg = 5) {
    const [x0, y0, x1, y1] = region; const idx = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (mask[y * W + x]) idx.push(y * W + x);
    if (idx.length < 200) refuse('too few background pixels around the headline to fit a plate');
    let pick = idx;
    if (idx.length > 60000) { pick = []; let s = 12345; for (let i = 0; i < 60000; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; pick.push(idx[s % idx.length]); } }
    const terms = []; for (let i = 0; i <= deg; i++) for (let j = 0; j <= deg - i; j++) terms.push([i, j]);
    const T = terms.length; const M = new Float64Array(T * T); const R = new Float64Array(T * 3); const b = new Float64Array(T);
    for (const p of pick) {
      const x = (p % W) / W * 2 - 1, y = Math.floor(p / W) / H * 2 - 1;
      for (let t = 0; t < T; t++) b[t] = Math.pow(x, terms[t][0]) * Math.pow(y, terms[t][1]);
      for (let r = 0; r < T; r++) { const br = b[r]; for (let c = r; c < T; c++) M[r * T + c] += br * b[c]; R[r * 3] += br * a[p * 3]; R[r * 3 + 1] += br * a[p * 3 + 1]; R[r * 3 + 2] += br * a[p * 3 + 2]; }
    }
    for (let r = 0; r < T; r++) for (let c = 0; c < r; c++) M[r * T + c] = M[c * T + r];
    for (let r = 0; r < T; r++) M[r * T + r] += 1e-9;
    // Gaussian elimination with partial pivoting, 3 right-hand sides
    for (let c = 0; c < T; c++) {
      let piv = c; for (let r = c + 1; r < T; r++) if (Math.abs(M[r * T + c]) > Math.abs(M[piv * T + c])) piv = r;
      if (piv !== c) { for (let k = 0; k < T; k++) { const t = M[c * T + k]; M[c * T + k] = M[piv * T + k]; M[piv * T + k] = t; } for (let k = 0; k < 3; k++) { const t = R[c * 3 + k]; R[c * 3 + k] = R[piv * 3 + k]; R[piv * 3 + k] = t; } }
      const d = M[c * T + c]; if (Math.abs(d) < 1e-14) continue;
      for (let r = c + 1; r < T; r++) { const f = M[r * T + c] / d; if (!f) continue; for (let k = c; k < T; k++) M[r * T + k] -= f * M[c * T + k]; for (let k = 0; k < 3; k++) R[r * 3 + k] -= f * R[c * 3 + k]; }
    }
    const coef = new Float64Array(T * 3);
    for (let r = T - 1; r >= 0; r--) for (let k = 0; k < 3; k++) { let s = R[r * 3 + k]; for (let c = r + 1; c < T; c++) s -= M[r * T + c] * coef[c * 3 + k]; coef[r * 3 + k] = Math.abs(M[r * T + r]) < 1e-14 ? 0 : s / M[r * T + r]; }
    return function predict(box) {   // returns Float32Array (w*h*3)
      const [bx0, by0, bx1, by1] = box.map(Math.round); const w = bx1 - bx0, h = by1 - by0; const out = new Float32Array(w * h * 3);
      const px = []; for (let i = 0; i <= deg; i++) { const v = new Float64Array(w); for (let x = 0; x < w; x++) v[x] = Math.pow((bx0 + x) / W * 2 - 1, i); px.push(v); }
      const s = new Float64Array((deg + 1) * 3);
      for (let y = 0; y < h; y++) {
        const yy = (by0 + y) / H * 2 - 1; s.fill(0);
        for (let t = 0; t < T; t++) { const pj = Math.pow(yy, terms[t][1]); const i = terms[t][0]; for (let k = 0; k < 3; k++) s[i * 3 + k] += coef[t * 3 + k] * pj; }
        for (let x = 0; x < w; x++) { let r = 0, g = 0, bb = 0; for (let i = 0; i <= deg; i++) { const v = px[i][x]; r += s[i * 3] * v; g += s[i * 3 + 1] * v; bb += s[i * 3 + 2] * v; }
          const o = (y * w + x) * 3; out[o] = r; out[o + 1] = g; out[o + 2] = bb; }
      }
      return out;
    };
  }
  function harmonic(res, hole, w, h, f = 4, iters = 1500) {
    const sw = Math.max(2, Math.floor(w / f)), sh = Math.max(2, Math.floor(h / f));
    const u = new Float32Array(sw * sh * 3); const cnt = new Float32Array(sw * sh); let m = new Uint8Array(sw * sh);
    for (let y = 0; y < h; y++) { const sy = Math.min(sh - 1, Math.floor(y * sh / h)); for (let x = 0; x < w; x++) { const sx = Math.min(sw - 1, Math.floor(x * sw / w)); const si = sy * sw + sx, i = y * w + x;
      u[si * 3] += res[i * 3]; u[si * 3 + 1] += res[i * 3 + 1]; u[si * 3 + 2] += res[i * 3 + 2]; cnt[si]++; if (hole[i]) m[si] = 1; } }
    for (let i = 0; i < sw * sh; i++) if (cnt[i]) { u[i * 3] /= cnt[i]; u[i * 3 + 1] /= cnt[i]; u[i * 3 + 2] /= cnt[i]; }
    m = dilate(m, sw, sh, 3);
    for (let x = 0; x < sw; x++) { m[x] = 0; m[(sh - 1) * sw + x] = 0; } for (let y = 0; y < sh; y++) { m[y * sw] = 0; m[y * sw + sw - 1] = 0; }
    const cells = []; for (let i = 0; i < sw * sh; i++) if (m[i]) { cells.push(i); u[i * 3] = u[i * 3 + 1] = u[i * 3 + 2] = 0; }
    for (let it = 0; it < iters; it++) for (const i of cells) for (let k = 0; k < 3; k++) u[i * 3 + k] = (u[(i - 1) * 3 + k] + u[(i + 1) * 3 + k] + u[(i - sw) * 3 + k] + u[(i + sw) * 3 + k]) / 4;
    const up = new Float32Array(w * h * 3);   // bilinear back to full size
    for (let y = 0; y < h; y++) { let fy = (y + 0.5) * sh / h - 0.5; fy = Math.max(0, Math.min(sh - 1, fy)); const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) { let fx = (x + 0.5) * sw / w - 0.5; fx = Math.max(0, Math.min(sw - 1, fx)); const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
        for (let k = 0; k < 3; k++) { const v = (u[(y0 * sw + x0) * 3 + k] * (1 - tx) + u[(y0 * sw + x1) * 3 + k] * tx) * (1 - ty) + (u[(y1 * sw + x0) * 3 + k] * (1 - tx) + u[(y1 * sw + x1) * 3 + k] * tx) * ty; up[(y * w + x) * 3 + k] = v; } } }
    return up;
  }
  function gauss(m, W, H, sigma) {
    const r = Math.ceil(sigma * 3); const k = []; let s = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / (2 * sigma * sigma)); k.push(v); s += v; } for (let i = 0; i < k.length; i++) k[i] /= s;
    const t = new Float32Array(W * H), o = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let i = -r; i <= r; i++) { const xx = Math.min(W - 1, Math.max(0, x + i)); v += m[y * W + xx] * k[i + r]; } t[y * W + x] = v; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let i = -r; i <= r; i++) { const yy = Math.min(H - 1, Math.max(0, y + i)); v += t[yy * W + x] * k[i + r]; } o[y * W + x] = v; }
    return o;
  }

  function lineBoxes(ink, W, box, n) {
    const [x0, y0, x1, y1] = box.map(Math.round); const runs = []; let s = -1;
    for (let y = y0; y <= y1; y++) { let any = false; if (y < y1) for (let x = x0; x < x1; x++) if (ink[y * W + x]) { any = true; break; }
      if (any && s < 0) s = y; if (!any && s >= 0) { runs.push([s, y]); s = -1; } }
    const out = [];
    for (const [a, b] of runs) { if (b - a < 3) continue; let cmin = 1e9, cmax = -1;
      for (let y = a; y < b; y++) for (let x = x0; x < x1; x++) if (ink[y * W + x]) { if (x < cmin) cmin = x; if (x > cmax) cmax = x; }
      out.push([cmin, a, cmax, b - 1]); }
    if (n != null && out.length !== n) refuse('capture says ' + n + ' lines, the ink shows ' + out.length);
    return out;
  }

  function snap(cap, P) {
    const { W, H, a } = P;
    const work = cap.swap.map((s) => s.box).concat(cap.move.map((m) => m.box));
    const region = [Math.max(0, Math.min(...work.map((b) => b[0])) - 60), Math.max(0, Math.min(...work.map((b) => b[1])) - 60),
      Math.min(W, Math.max(...work.map((b) => b[2])) + 60), Math.min(H, Math.max(...work.map((b) => b[3])) + 60)].map(Math.round);
    const [x0, y0, x1, y1] = region;
    const keep0 = boxMask(W, H, cap.keep.map((k) => k.box)); const keepm = boxMask(W, H, cap.keep.map((k) => k.box), 2);
    const Ls = []; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 3; Ls.push((a[i] + a[i + 1] + a[i + 2]) / 3); }
    const med = median(Ls);
    let rough = new Uint8Array(W * H);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; if (Math.abs((a[i * 3] + a[i * 3 + 1] + a[i * 3 + 2]) / 3 - med) > 40) rough[i] = 1; }
    rough = dilate(rough, W, H, 9);
    const samp = new Uint8Array(W * H); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; samp[i] = !rough[i] && !keepm[i] ? 1 : 0; }
    let pred = fitSurface(a, W, H, samp, region);
    const diff = new Float32Array(W * H); const rw = x1 - x0;
    const fillDiff = (pr) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x, j = ((y - y0) * rw + (x - x0)) * 3;
      diff[i] = Math.max(Math.abs(a[i * 3] - pr[j]), Math.abs(a[i * 3 + 1] - pr[j + 1]), Math.abs(a[i * 3 + 2] - pr[j + 2])); } };
    let pr = pred(region); fillDiff(pr);
    let ink = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) ink[i] = diff[i] > 28 ? 1 : 0;
    const inkD = dilate(ink, W, H, 7);
    const samp2 = new Uint8Array(W * H); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; samp2[i] = !inkD[i] && !keepm[i] ? 1 : 0; }
    pred = fitSurface(a, W, H, samp2, region); pr = pred(region); fillDiff(pr);
    ink = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) ink[i] = diff[i] > 28 ? 1 : 0;
    const errs = []; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; if (samp2[i]) errs.push(diff[i]); }
    const fit = { mean: errs.reduce((s, v) => s + v, 0) / Math.max(1, errs.length), p95: percentile(errs, 95) };
    if (fit.mean > CFG.FIT_MEAN || fit.p95 > CFG.FIT_P95) refuse('background behind the text is not a smooth surface (fit mean ' + fit.mean.toFixed(1) + ', p95 ' + fit.p95.toFixed(1) + '): photo or texture');
    const tiers = cap.swap.map((s) => ({ ...s, lines_box: lineBoxes(ink, W, s.box, s.lines.length) }));
    const moves = cap.move.map((m) => { const lb = lineBoxes(ink, W, m.box, null); if (!lb.length) refuse('movable layer "' + m.name + '" has no ink');
      return { ...m, ink_box: [Math.min(...lb.map((l) => l[0])), Math.min(...lb.map((l) => l[1])), Math.max(...lb.map((l) => l[2])) + 1, Math.max(...lb.map((l) => l[3])) + 1] }; });
    return { region, pred, pr, diff, ink, fit, tiers, moves, keepm, keep0 };
  }

  // ---------- step 3: font match (same engine that renders) ----------
  const RC = { c: null, x: null, t: null, tx: null };
  function renderMask(text, fam, w, track) {
    const FS = CFG.FS;
    if (!RC.c) { RC.c = canvas(10, 10); RC.x = ctx2(RC.c); RC.t = canvas(10, 10); RC.tx = ctx2(RC.t); }
    const x = RC.x; x.font = w + ' ' + FS + 'px "' + fam + '"'; if ('letterSpacing' in x) x.letterSpacing = (track * FS) + 'px';
    const tw = Math.ceil(x.measureText(text).width + FS * 2), th = Math.ceil(FS * 2.2);
    if (RC.c.width < tw || RC.c.height < th) { RC.c.width = Math.max(RC.c.width, tw); RC.c.height = Math.max(RC.c.height, th); }
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, RC.c.width, RC.c.height);
    x.font = w + ' ' + FS + 'px "' + fam + '"'; if ('letterSpacing' in x) x.letterSpacing = (track * FS) + 'px';
    x.fillStyle = '#000'; x.textBaseline = 'alphabetic'; const bl = Math.round(FS * 1.5); x.fillText(text, FS * 0.3, bl);
    const d = x.getImageData(0, 0, tw, th).data; let xmin = 1e9, xmax = -1, ymin = 1e9, ymax = -1;
    for (let yy = 0; yy < th; yy++) for (let xx = 0; xx < tw; xx++) if (d[(yy * tw + xx) * 4 + 3] > 128) { if (xx < xmin) xmin = xx; if (xx > xmax) xmax = xx; if (yy < ymin) ymin = yy; if (yy > ymax) ymax = yy; }
    if (xmax < 0) return null;
    return { sx: xmin, sy: ymin, w: xmax - xmin + 1, h: ymax - ymin + 1, top_em: (ymin - bl) / FS };
  }
  function iouLine(meas, text, fam, w, track) {
    const r = renderMask(text, fam, w, track); if (!r) return [0, 0, 0];
    const k = meas.w / r.w; const h = Math.max(1, Math.round(r.h * k));
    const t = RC.t, tx = RC.tx; if (t.width < meas.w || t.height < h) { t.width = Math.max(t.width, meas.w); t.height = Math.max(t.height, h); }
    tx.clearRect(0, 0, t.width, t.height); tx.imageSmoothingEnabled = true; tx.imageSmoothingQuality = 'high';
    tx.drawImage(RC.c, r.sx, r.sy, r.w, r.h, 0, 0, meas.w, h);
    const d = tx.getImageData(0, 0, meas.w, h).data; const HH = Math.max(h, meas.h); let inter = 0, uni = 0;
    for (let y = 0; y < HH; y++) for (let x = 0; x < meas.w; x++) { const A = y < meas.h ? meas.m[y * meas.w + x] : 0; const B = y < h ? (d[(y * meas.w + x) * 4 + 3] > 127 ? 1 : 0) : 0; if (A & B) inter++; if (A | B) uni++; }
    return [inter / Math.max(1, uni), CFG.FS * k, r.top_em];
  }
  function measuredMasks(P, sn, tier) {
    const up = tier.lines_box.some((b) => b[3] - b[1] < 60) ? 4 : 1; const out = [];
    for (const [x0, y0, x1, y1] of tier.lines_box) {
      const bx0 = Math.max(0, x0 - 1), by0 = Math.max(0, y0 - 1), bx1 = Math.min(P.W, x1 + 2), by1 = Math.min(P.H, y1 + 2);
      const w = bx1 - bx0, h = by1 - by0, W2 = w * up, H2 = h * up; const m = new Uint8Array(W2 * H2);
      for (let y = 0; y < H2; y++) { let fy = (y + 0.5) / up - 0.5; fy = Math.max(0, Math.min(h - 1, fy)); const ya = Math.floor(fy), yb = Math.min(h - 1, ya + 1), ty = fy - ya;
        for (let x = 0; x < W2; x++) { let fx = (x + 0.5) / up - 0.5; fx = Math.max(0, Math.min(w - 1, fx)); const xa = Math.floor(fx), xb = Math.min(w - 1, xa + 1), tx = fx - xa;
          const g = (yy, xx) => sn.diff[(by0 + yy) * P.W + bx0 + xx];
          const v = (g(ya, xa) * (1 - tx) + g(ya, xb) * tx) * (1 - ty) + (g(yb, xa) * (1 - tx) + g(yb, xb) * tx) * ty; m[y * W2 + x] = v > 28 ? 1 : 0; } }
      let xmin = 1e9, xmax = -1, ymin = 1e9, ymax = -1; for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) if (m[y * W2 + x]) { if (x < xmin) xmin = x; if (x > xmax) xmax = x; if (y < ymin) ymin = y; if (y > ymax) ymax = y; }
      const cw = xmax - xmin + 1, ch = ymax - ymin + 1; const c = new Uint8Array(cw * ch);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) c[y * cw + x] = m[(ymin + y) * W2 + xmin + x];
      out.push({ m: c, w: cw, h: ch });
    }
    return { masks: out, up };
  }
  function scoreFamilies(fams, masks, texts) {
    const tracks = ('letterSpacing' in CanvasRenderingContext2D.prototype) ? CFG.TRACKS : [0]; const res = [];
    for (const fam of fams) { const f = manifest.families.find((x) => x.family === fam);
      for (const w of f.weights) for (const t of tracks) {
        const sc = masks.map((m, i) => iouLine(m, texts[i], fam, w, t));
        const sizes = sc.map((s) => s[1]).sort((p, q) => p - q);
        res.push({ family: fam, weight: w, track: t, iou: sc.reduce((s, v) => s + v[0], 0) / sc.length, size: sizes.length % 2 ? sizes[(sizes.length - 1) / 2] : (sizes[sizes.length / 2 - 1] + sizes[sizes.length / 2]) / 2, top_em: sc.reduce((s, v) => s + v[2], 0) / sc.length });
      } }
    return res.sort((p, q) => q.iou - p.iou);
  }
  async function matchTier(P, sn, tier, hint, log) {
    const { masks, up } = measuredMasks(P, sn, tier);
    const fs = familiesFor(hint); await loadFamilies(fs.first);
    let cands = scoreFamilies(fs.first, masks, tier.lines);
    if ((!cands.length || cands[0].iou < CFG.HINT_IOU) && fs.rest.length) { await loadFamilies(fs.rest); cands = cands.concat(scoreFamilies(fs.rest, masks, tier.lines)).sort((p, q) => q.iou - p.iou); log.font_fallback_all = true; }
    return { cands, up };
  }
  function finishTier(P, sn, tier, m, fam) {
    const pool = fam ? m.cands.filter((c) => c.family === fam) : m.cands; const b = pool[0]; const size = b.size / m.up;
    const bls = tier.lines_box.map((lb) => lb[1] - b.top_em * size);
    const pitch = bls.length > 1 ? (bls[bls.length - 1] - bls[0]) / (bls.length - 1) : size * 1.1;
    const pts = [[], [], []];
    for (const [x0, y0, x1, y1] of tier.lines_box) { const ds = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = sn.diff[y * P.W + x]; if (v > 28) ds.push(v); }
      const th = percentile(ds, 70); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * P.W + x; if (sn.diff[i] > th && sn.diff[i] > 28) for (let k = 0; k < 3; k++) pts[k].push(P.a[i * 3 + k]); } }
    const col = pts.map((p) => Math.round(median(p))); const hex = '#' + col.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
    return { font: b, runner_up: pool.slice(1, 4).map((c) => c.family.replace('ARF ', '') + ' ' + c.weight + ' ' + c.track + 'em ' + c.iou.toFixed(3)), size, baselines: bls, pitch, color: hex };
  }

  function tierTexts(cap, text) {
    if (cap.swap.length === 1) return [text];
    for (const p of [':', ',']) { const i = text.lastIndexOf(p); if (i > 0 && i < text.length - 1) return [text.slice(0, i + 1).trim(), text.slice(i + 1).trim()]; }
    refuse('two-size headline but the new line has no natural split (":" or ",")');
  }

  // ---------- step 4: DOM layout ----------
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const words = (s) => String(s).split(/\s+/).filter(Boolean).map((w) => '<span class="w">' + esc(w) + '</span>').join(' ');
  function rowsOf(el, origin) {
    const rows = [];
    for (const sp of el.querySelectorAll('span.w')) { const r = sp.getBoundingClientRect(); const o = { top: r.top - origin.top, left: r.left - origin.left, right: r.right - origin.left, bottom: r.bottom - origin.top };
      const row = rows.find((q) => Math.abs(q.top - o.top) < 2); if (row) { row.left = Math.min(row.left, o.left); row.right = Math.max(row.right, o.right); row.bottom = Math.max(row.bottom, o.bottom); row.words.push(sp.textContent); }
      else rows.push({ ...o, words: [sp.textContent] }); }
    return rows;
  }
  function probe(el) { const p = document.createElement('span'); p.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'; el.prepend(p); const r = p.getBoundingClientRect().top - el.getBoundingClientRect().top; p.remove(); return r; }

  function layout(art, blocks, spec) {
    const els = [...art.querySelectorAll('.t')];
    for (let s = 1.0; s >= spec.minScale - 1e-9; s -= 0.005) {
      let prevLast = null; const info = []; let fail = null;
      blocks.forEach((b, i) => { const el = els[i];
        el.style.fontSize = (b.size * s) + 'px'; el.style.lineHeight = (b.pitch * s) + 'px';
        el.style.left = spec.fitX[0] + 'px'; el.style.width = (spec.fitX[1] - spec.fitX[0]) + 'px'; el.style.top = '0px';
        const firstBL = i === 0 ? b.firstBaseline : prevLast + b.gapFromPrev * s;
        el.style.top = (firstBL - probe(el)) + 'px';
        const rows = rowsOf(el, art.getBoundingClientRect());
        const lastBL = firstBL + (rows.length - 1) * b.pitch * s; prevLast = lastBL;
        if (el.scrollWidth > el.clientWidth + 0.5 || rows.some((r) => r.right > spec.fitX[1] + 0.5 || r.left < spec.fitX[0] - 0.5)) fail = 'width';
        info.push({ rows, nLines: rows.length, firstBL, lastBL, size: b.size * s });
      });
      const last = info[info.length - 1]; const bottom = Math.max(...last.rows.map((r) => r.bottom));
      if (!fail && bottom > spec.limitY) fail = 'height';
      spec.trace.push([+s.toFixed(3), fail, info.map((i) => i.nLines).join('+'), Math.round(bottom), Math.round(spec.limitY)]);
      if (!fail) return { scale: s, info };
    }
    return null;
  }

  function matte(P, sn, m) {
    const p = 2; const [bx0, by0, bx1, by1] = m.ink_box; const x0 = bx0 - p, y0 = by0 - p, w = bx1 - bx0 + 2 * p, h = by1 - by0 + 2 * p;
    const bg = sn.pred([x0, y0, x0 + w, y0 + h]); const d = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y0 + y) * P.W + x0 + x) * 3, j = (y * w + x) * 3; d[y * w + x] = Math.max(Math.abs(P.a[i] - bg[j]), Math.abs(P.a[i + 1] - bg[j + 1]), Math.abs(P.a[i + 2] - bg[j + 2])); }
    const th = percentile(d, 97); const pts = [[], [], []]; const bgm = [0, 0, 0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y0 + y) * P.W + x0 + x) * 3, j = (y * w + x) * 3; for (let k = 0; k < 3; k++) bgm[k] += bg[j + k] / (w * h); if (d[y * w + x] > th) for (let k = 0; k < 3; k++) pts[k].push(P.a[i + k]); }
    const inkc = pts.map(median); const rng = Math.max(1, Math.abs(inkc[0] - bgm[0]) + Math.abs(inkc[1] - bgm[1]) + Math.abs(inkc[2] - bgm[2]));
    const c = canvas(w, h); const x = ctx2(c); const id = x.createImageData(w, h);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { const i = ((y0 + yy) * P.W + x0 + xx) * 3, j = (yy * w + xx) * 3, o = (yy * w + xx) * 4;
      const s = Math.abs(P.a[i] - bg[j]) + Math.abs(P.a[i + 1] - bg[j + 1]) + Math.abs(P.a[i + 2] - bg[j + 2]);
      const al = Math.max(0, Math.min(1, (s - 0.06 * rng) / (0.94 * rng)));
      id.data[o] = inkc[0]; id.data[o + 1] = inkc[1]; id.data[o + 2] = inkc[2]; id.data[o + 3] = Math.round(al * 255); }
    x.putImageData(id, 0, 0);
    return { name: m.name, canvas: c, x: x0, y: y0, w, h };
  }

  // ---------- paint a laid-out art DOM to a canvas (the share PNG) ----------
  function paintArt(art, plateCanvas, mats, W, H, S) {
    const c = canvas(W * S, H * S); const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(plateCanvas, 0, 0, W * S, H * S);
    for (const m of mats) x.drawImage(m.canvas, m.x * S, m.y * S, m.w * S, m.h * S);
    paintText(x, art.querySelectorAll('.t'), art.getBoundingClientRect(), S);
    return c;
  }
  function paintText(x, els, origin, S) {
    for (const el of els) {
      const cs = getComputedStyle(el); const fsz = parseFloat(cs.fontSize);
      x.font = cs.fontWeight + ' ' + (fsz * S) + 'px ' + cs.fontFamily; x.fillStyle = cs.color; x.textBaseline = 'alphabetic';
      const ls = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing); if ('letterSpacing' in x) x.letterSpacing = (ls * S) + 'px';
      const asc = x.measureText('Hg').fontBoundingBoxAscent;
      for (const r of rowsOf(el, origin)) x.fillText(r.words.join(' '), r.left * S, r.top * S + asc);
    }
  }

  // ---------- step 6: platform frames ----------
  const SYSF = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
  function frameDom(platform, o) {
    const li = platform === 'linkedin'; const w = li ? 552 : 500; const ih = Math.round(w * o.H / o.W);
    const fr = document.createElement('div');
    fr.setAttribute('data-p', 'box'); fr.className = 'arf-frame';
    fr.style.cssText = 'width:' + w + 'px;background:#fff;border:1px solid ' + (li ? '#dcdcdc' : '#dddfe2') + ';border-radius:8px;overflow:hidden;font-family:' + SYSF + ';box-sizing:border-box;text-align:left';
    const T = (txt, css) => '<div data-p="text" style="' + css + '">' + words(txt) + '</div>';
    const head = '<div style="display:flex;gap:8px;padding:12px ' + (li ? 16 : 12) + 'px 8px"><div data-p="img" class="arf-av" style="width:' + (li ? 48 : 40) + 'px;height:' + (li ? 48 : 40) + 'px;border-radius:' + (li ? '4px' : '50%') + ';overflow:hidden;flex:none;background:#eef0f3"></div><div>'
      + T(o.brand, 'font-weight:600;font-size:' + (li ? 14 : 15) + 'px;line-height:20px;color:' + (li ? 'rgba(0,0,0,.9)' : '#050505'))
      + T(li ? 'Promoted' : 'Sponsored', 'font-size:' + (li ? 12 : 13) + 'px;line-height:16px;color:' + (li ? 'rgba(0,0,0,.6)' : '#65676b')) + '</div></div>';
    const body = T(o.body, 'padding:0 ' + (li ? 16 : 12) + 'px 10px;font-size:' + (li ? 14 : 15) + 'px;line-height:20px;color:' + (li ? 'rgba(0,0,0,.9)' : '#050505'));
    const art = '<div data-p="art" class="arf-art" style="position:relative;width:' + w + 'px;height:' + ih + 'px;overflow:hidden"></div>';
    const bar = li
      ? '<div data-p="box" style="display:flex;align-items:center;gap:12px;padding:10px 16px;background:#eef3f8">' + T(o.bar, 'flex:1;font-weight:600;font-size:14px;line-height:19px;color:rgba(0,0,0,.9)')
        + (o.cta ? '<div data-p="box" style="border:1px solid #0a66c2;border-radius:16px;padding:5px 14px;white-space:nowrap">' + T(o.cta, 'color:#0a66c2;font-weight:600;font-size:14px;line-height:20px') + '</div>' : '') + '</div>'
      : '<div data-p="box" style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:#f0f2f5"><div style="flex:1;min-width:0">' + T(String(o.domain || '').toUpperCase(), 'font-size:12px;line-height:16px;color:#65676b')
        + T(o.bar, 'font-size:16px;font-weight:600;color:#050505;line-height:20px') + '</div>'
        + (o.cta ? '<div data-p="box" style="background:#e4e6eb;border-radius:6px;padding:8px 12px;white-space:nowrap">' + T(o.cta, 'font-weight:600;font-size:15px;line-height:20px;color:#050505') + '</div>' : '') + '</div>';
    const acts = '<div style="display:flex;justify-content:space-around;padding:8px;border-top:1px solid ' + (li ? '#e8e8e8' : '#e4e6eb') + '">' + (li ? ['Like', 'Comment', 'Repost', 'Send'] : ['Like', 'Comment', 'Share']).map((a) => T(a, 'font-size:14px;line-height:20px;font-weight:600;color:' + (li ? 'rgba(0,0,0,.6)' : '#65676b'))).join('') + '</div>';
    fr.innerHTML = head + body + art + bar + acts;
    return { fr, w, ih };
  }
  function paintFrame(fr, artPng, avatar, S = 2) {
    const tr = fr.style.transform; fr.style.transform = 'none';   // the page may shrink the frame to its column; paint at 1:1
    try { return paintFrame1(fr, artPng, avatar, S); } finally { fr.style.transform = tr; }
  }
  function paintFrame1(fr, artPng, avatar, S) {
    const o = fr.getBoundingClientRect(); const c = canvas(o.width * S, o.height * S); const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    const rr = (r) => [(r.left - o.left) * S, (r.top - o.top) * S, r.width * S, r.height * S];
    const els = [fr, ...fr.querySelectorAll('[data-p]')];
    for (const el of els) { const k = el.getAttribute('data-p'); const r = el.getBoundingClientRect(); const [X, Y, Wd, Hd] = rr(r); const cs = getComputedStyle(el);
      if (k === 'box') { const rad = (parseFloat(cs.borderTopLeftRadius) || 0) * S; x.beginPath(); x.roundRect(X, Y, Wd, Hd, rad);
        if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') { x.fillStyle = cs.backgroundColor; x.fill(); }
        if (parseFloat(cs.borderTopWidth) > 0) { x.strokeStyle = cs.borderTopColor; x.lineWidth = S; x.beginPath(); x.roundRect(X + S / 2, Y + S / 2, Wd - S, Hd - S, rad); x.stroke(); } }
      else if (k === 'img' && avatar) { x.save(); x.beginPath(); x.roundRect(X, Y, Wd, Hd, (parseFloat(cs.borderTopLeftRadius) || 0) * S * (cs.borderTopLeftRadius.includes('%') ? Wd / S / 100 : 1)); x.clip(); x.drawImage(avatar, X, Y, Wd, Hd); x.restore(); }
      else if (k === 'art') x.drawImage(artPng, X, Y, Wd, Hd);
      else if (k === 'text') paintText(x, [el], o, S);
    }
    return c;
  }

  // ---------- the whole thing ----------
  async function build(opts) {
    const t0 = now(); const log = { v: 1, steps: {} };
    const step = (k) => { log.steps[k] = Math.round(now() - t0); };
    try {
      const cap = opts.capture; const text = String(opts.headline || '').trim(); const L = opts.limits || {};
      if (!cap || !cap.swap || !cap.swap.length) refuse('no capture');
      if (['photo', 'texture', 'pattern'].includes(cap.background)) refuse('headline sits over a ' + cap.background + ' (no clean plate possible)');
      if (!text) refuse('the roast has no creative headline fix');
      if (L.creative_headline && text.length > L.creative_headline) refuse('new headline ' + text.length + ' chars, over the ' + L.creative_headline + ' image budget');
      const copy = opts.copy || {};
      if (L.body && copy.body && copy.body.length > L.body) refuse('frame body ' + copy.body.length + ' chars, over the ' + L.body + ' budget');
      if (L.headline && copy.bar && copy.bar.length > L.headline) refuse('frame title ' + copy.bar.length + ' chars, over the ' + L.headline + ' budget');
      log.limit = 'creative headline ' + text.length + '/' + (L.creative_headline || '?') + (L.spec ? ' (' + L.spec + ')' : '');
      const im = opts.image instanceof HTMLImageElement ? opts.image : await loadImage(opts.imageUrl);
      const P = readPixels(im); const { W, H } = P; step('read');
      if (Math.min(W, H) < CFG.MIN_SIDE) refuse('source image is ' + W + 'x' + H + ', under ' + CFG.MIN_SIDE + ' px: too low-res for crisp new text');
      // fractions -> pixels
      const B = (b) => [b[0] * W, b[1] * H, b[2] * W, b[3] * H].map(Math.round);
      const capPx = { ...cap, swap: cap.swap.map((s) => ({ ...s, box: B(s.box) })), move: cap.move.map((m) => ({ ...m, box: B(m.box) })), keep: cap.keep.map((k) => ({ ...k, box: B(k.box) })),
        fit_x: [Math.round(cap.fit_x[0] * W), Math.round(cap.fit_x[1] * W)], logo_box: cap.logo_box ? B(cap.logo_box) : null };
      await getManifest();
      const sn = snap(capPx, P); log.plate_fit = { mean: +sn.fit.mean.toFixed(2), p95: +sn.fit.p95.toFixed(2) }; step('snap');
      if (sn.fit.mean > CFG.FIT_MEAN || sn.fit.p95 > CFG.FIT_P95) refuse('background behind the text is not a smooth surface (fit mean ' + sn.fit.mean.toFixed(1) + ', p95 ' + sn.fit.p95.toFixed(1) + '): photo or texture');
      if (sn.tiers.some((t) => t.lines_box.some((b) => b[3] - b[1] < CFG.MIN_LINE_PX))) refuse('headline letters under ' + CFG.MIN_LINE_PX + ' px tall: source too low-res');
      // erase zone: only the old glyphs and their halo, never rectangles; must not touch a keep layer
      const pad = Math.max(2, Math.round(4 * W / 1000));
      const zb = sn.tiers.flatMap((t) => t.lines_box).concat(sn.moves.map((m) => m.ink_box));
      const boxesM = boxMask(W, H, zb.map((b) => [b[0], b[1], b[2] + 1, b[3] + 1]), pad * 3);
      const d9 = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) d9[i] = sn.diff[i] > 9 ? 1 : 0;
      const zone = and(boxesM, dilate(d9, W, H, 2 * pad + 1));
      for (let i = 0; i < W * H; i++) if (zone[i] && sn.keep0[i]) refuse('old text overlaps a keep layer; erasing it would remove real content');
      // plate
      const [x0, y0, x1, y1] = sn.region; const rw = x1 - x0, rh = y1 - y0;
      const hole0 = dilate(zone, W, H, 5); const hole = new Uint8Array(rw * rh); const res = new Float32Array(rw * rh * 3);
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) { const i = (y0 + y) * W + x0 + x, j = y * rw + x; hole[j] = hole0[i] || (sn.ink[i] && !sn.keep0[i]) ? 1 : 0;
        for (let k = 0; k < 3; k++) res[j * 3 + k] = P.a[i * 3 + k] - sn.pr[j * 3 + k]; }
      const hf = harmonic(res, hole, rw, rh); step('laplace');
      const soft = gauss(zone, W, H, 1.2);
      const plate = new Uint8ClampedArray(W * H * 4);
      for (let i = 0; i < W * H; i++) { plate[i * 4] = P.a[i * 3]; plate[i * 4 + 1] = P.a[i * 3 + 1]; plate[i * 4 + 2] = P.a[i * 3 + 2]; plate[i * 4 + 3] = 255; }
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) { const i = (y0 + y) * W + x0 + x, j = y * rw + x; const s = Math.max(Math.min(1, soft[i]), zone[i]); if (!s) continue;
        for (let k = 0; k < 3; k++) plate[i * 4 + k] = P.a[i * 3 + k] * (1 - s) + (sn.pr[j * 3 + k] + hf[j * 3 + k]) * s; }
      const plateC = canvas(W, H); ctx2(plateC).putImageData(new ImageData(plate, W, H), 0, 0); step('plate');
      // fonts
      const mt = []; for (const t of sn.tiers) mt.push(await matchTier(P, sn, t, cap.font, log));
      let fam = null;
      if (mt.length > 1) { const sums = {}; for (const m of mt) { const best = {}; for (const c of m.cands) best[c.family] = Math.max(best[c.family] || 0, c.iou); for (const f in best) sums[f] = (sums[f] || 0) + best[f]; }
        fam = Object.keys(sums).sort((p, q) => sums[q] - sums[p])[0]; }
      const tf = sn.tiers.map((t, i) => finishTier(P, sn, t, mt[i], fam)); step('font');
      for (const t of tf) if (t.font.iou < CFG.MIN_IOU) refuse('no library font matches the brand type (best ' + t.font.family.replace('ARF ', '') + ' IoU ' + t.font.iou.toFixed(2) + ')');
      log.fonts = tf.map((t) => ({ family: t.font.family.replace('ARF ', ''), weight: t.font.weight, track: t.font.track, iou: +t.font.iou.toFixed(4), size: +t.size.toFixed(1), line_height: +(t.pitch / t.size).toFixed(3), color: t.color, runner_up: t.runner_up }));
      // layout
      const texts = tierTexts(capPx, text);
      const lastLb = sn.tiers[sn.tiers.length - 1].lines_box.slice(-1)[0]; const mv = sn.moves[sn.moves.length - 1];
      const belowOld = mv ? mv.ink_box[3] : lastLb[3];
      const keepsBelow = capPx.keep.filter((k) => k.box[1] > belowOld - 2 && k.box[0] < capPx.fit_x[1] && k.box[2] > capPx.fit_x[0]).map((k) => k.box[1]);
      const nextTop = keepsBelow.length ? Math.min(...keepsBelow) : H - 10; const gap = nextTop - belowOld;
      const limitY = mv ? nextTop - gap * 0.6 - (mv.ink_box[3] - mv.ink_box[1] + (mv.ink_box[1] - lastLb[3])) : nextTop - gap * 0.6;
      const host = document.createElement('div'); host.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden'; document.body.appendChild(host);
      const art = document.createElement('div'); art.className = 'arf-creative'; art.style.cssText = 'position:relative;width:' + W + 'px;height:' + H + 'px;overflow:hidden;transform-origin:0 0';
      plateC.style.cssText = 'position:absolute;left:0;top:0;width:' + W + 'px;height:' + H + 'px'; art.appendChild(plateC);
      tf.forEach((t, i) => { const el = document.createElement('div'); el.className = 't';
        el.style.cssText = 'position:absolute;white-space:normal;text-wrap:pretty;font-kerning:normal;-webkit-font-smoothing:antialiased;font-optical-sizing:auto;margin:0;padding:0'
          + ';font-family:"' + t.font.family + '";font-weight:' + t.font.weight + ';color:' + t.color + ';letter-spacing:' + t.font.track + 'em;text-align:' + capPx.swap[i].align;
        el.innerHTML = words(texts[i]); art.appendChild(el); });
      host.appendChild(art);
      const blocks = tf.map((t, i) => ({ size: t.size, pitch: t.pitch, firstBaseline: t.baselines[0], gapFromPrev: i ? t.baselines[0] - tf[i - 1].baselines[tf[i - 1].baselines.length - 1] : 0 }));
      const trace = []; const fit = layout(art, blocks, { fitX: capPx.fit_x, limitY, minScale: CFG.MIN_SCALE, trace }); log.fit_trace = trace.slice(0, 2).concat(trace.slice(-2));
      if (!fit) { host.remove(); refuse('new headline does not fit its column above the next layer even at ' + Math.round(CFG.MIN_SCALE * 100) + '% size'); }
      log.scale = +fit.scale.toFixed(3); log.lines = fit.info.map((i) => i.nLines);
      const delta = fit.info[fit.info.length - 1].lastBL - tf[tf.length - 1].baselines[tf[tf.length - 1].baselines.length - 1];
      const mats = sn.moves.map((m) => { const o = matte(P, sn, m); o.y += delta; return o; });
      for (const m of mats) { m.canvas.style.cssText = 'position:absolute;left:' + m.x + 'px;top:' + m.y + 'px;width:' + m.w + 'px;height:' + m.h + 'px'; art.insertBefore(m.canvas, art.querySelector('.t')); }
      if (mats.length) log.moved = mats.map((m) => m.name + ' moved ' + (delta >= 0 ? '+' : '') + delta.toFixed(1) + ' px (its own pixels, rigid)');
      step('layout');
      // guard: new text and moved blocks never touch a keep layer (checked on the DOM boxes)
      const rects = fit.info.flatMap((i) => i.rows.map((r) => [r.left, r.top, r.right, r.bottom])).concat(mats.map((m) => [m.x, m.y, m.x + m.w, m.y + m.h]));
      log.size = [W, H]; log.text_rects = rects.map((r) => r.map((v) => Math.round(v * 10) / 10)); log.pad = pad;
      for (const k of capPx.keep) for (const r of rects) if (r[0] < k.box[2] && r[2] > k.box[0] && r[1] < k.box[3] - 1 && r[3] > k.box[1] + 1) { host.remove(); refuse('new text touches keep layer "' + k.name + '"'); }
      // share PNG from the same DOM, then the pixel guard runs ON that PNG
      const S = Math.max(1, Math.round(1000 / W));
      const artPng = paintArt(art, plateC, mats, W, H, S);
      const native = S === 1 ? artPng : paintArt(art, plateC, mats, W, H, 1);   // same painter, 1:1, so the check is exact (no resampling)
      const sd = ctx2(native).getImageData(0, 0, W, H).data;
      const allowed = boxMask(W, H, rects.map((r) => [Math.round(r[0]), Math.round(r[1]), Math.round(r[2]) + 1, Math.round(r[3]) + 1]), pad + 1);
      let outside = 0, changed = 0, sum = 0;
      for (let i = 0; i < W * H; i++) { if (zone[i] || allowed[i]) continue; outside++; const dd = Math.max(Math.abs(sd[i * 4] - P.a[i * 3]), Math.abs(sd[i * 4 + 1] - P.a[i * 3 + 1]), Math.abs(sd[i * 4 + 2] - P.a[i * 3 + 2])); sum += dd; if (dd > CFG.OUTSIDE_DIFF) changed++; }
      log.outside_changed_px_over_24 = changed; log.outside_mean_diff = +(sum / Math.max(1, outside)).toFixed(3);
      if (changed / Math.max(1, outside) > CFG.OUTSIDE_MAX) { host.remove(); refuse('pixels changed outside the headline zone (' + changed + ' px)'); }
      step('verify');
      // frame
      const platform = opts.platform === 'meta' ? 'meta' : 'linkedin';
      const { fr, w } = frameDom(platform, { W, H, brand: copy.brand || 'Your brand', body: copy.body || '', bar: copy.bar || '', cta: copy.cta || '', domain: copy.domain || '' });
      let avatar = null;
      if (capPx.logo_box) { const [a0, b0, a1, b1] = capPx.logo_box; const s = Math.max(a1 - a0, b1 - b0); avatar = canvas(96, 96); const ax = avatar.getContext('2d');
        const bgp = P.src.getContext('2d').getImageData(Math.max(0, a0 + 1), Math.max(0, b0 + 1), 1, 1).data; ax.fillStyle = 'rgb(' + bgp[0] + ',' + bgp[1] + ',' + bgp[2] + ')'; ax.fillRect(0, 0, 96, 96);
        ax.drawImage(P.src, a0, b0, a1 - a0, b1 - b0, (96 - (a1 - a0) * 96 / s) / 2, (96 - (b1 - b0) * 96 / s) / 2, (a1 - a0) * 96 / s, (b1 - b0) * 96 / s); }
      const av = fr.querySelector('.arf-av'); if (avatar) { avatar.style.cssText = 'width:100%;height:100%;display:block'; av.appendChild(avatar); }
      const slot = fr.querySelector('.arf-art'); art.style.transform = 'scale(' + (w / W) + ')'; slot.appendChild(art);
      host.appendChild(fr);
      log.frame = platform; log.ms = Math.round(now() - t0); log.status = 'BUILT';
      const result = { ok: true, log, frame: fr, creativePng: artPng,
        png: (which = 'frame') => new Promise((ok) => { const c = which === 'creative' ? artPng : which === 'native' ? native : paintFrame(fr, artPng, avatar, 2); c.toBlob((b) => ok(b), 'image/png'); }),
        mount: (target) => { target.appendChild(fr); host.remove(); return fr; } };
      return result;
    } catch (e) {
      if (e instanceof Refused) { log.status = 'REFUSED'; log.reason = e.message; log.ms = Math.round(now() - t0); return { ok: false, refused: true, reason: e.message, log }; }
      log.status = 'ERROR'; log.reason = String(e && e.message || e); return { ok: false, refused: true, reason: 'renderer error: ' + log.reason, log };
    }
  }

  window.AdRoastAfter = { build, CFG, VERSION: 1 };
})();

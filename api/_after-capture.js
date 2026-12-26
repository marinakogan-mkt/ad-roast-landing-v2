/* AFTER IMAGE, NEW METHOD: STRUCTURED CAPTURE (26 Dec 2026, ped-1226-generador-imagenes-dom-rerender-preview).
   Marina, 26 Dec 15:18: "i think there should be a different way to generate the images since that one was not accurate".
   Method: gtm-flywheel reports/2026-12-26-generador-imagenes-metodo-nuevo.md.

   ONE vision call (Haiku 5.5, forced tool output) lists the LAYERS of the ad image: the text the fix replaces (swap, with tiers),
   real text that may shift as a rigid block (move), the layers that must stay pixel-identical (keep), the background type and
   font hints. Everything else (plate, font match, layout, guards, frames, share PNG) runs in the visitor's browser
   (after-dom.js) at $0. The capture is validated by a STRICT schema here; anything off is a refusal, never a degraded image.
   Cached in Redis per roast (roast:aftercap:v1:<id>), computed lazily on the first human open.

   PREVIEW ONLY: roast-view answers this action only when VERCEL_ENV is not 'production'. The live call also needs
   AFTER_DOM_CAPTURE=1; without it (and always under PRUEBA=1) only the hand-written captures of the 4 known cases are served
   (MOCK_CAPTURES below), so no API is paid. The old repainted After (AFTER_IMAGE_ENABLED) stays off and is not touched. */

export const AFTER_CAPTURE_VERSION = 1;
export const AFTER_CAPTURE_MODEL = 'claude-haiku-5-5';
/* Price used for the estimate: Haiku 5.5 at $0.10 per M input and $0.50 per M output tokens. Source: third-party listings,
   NOT verified against Anthropic's official pricing page (26 Dec 2026). */
export const AFTER_CAPTURE_PRICE = { in: 0.10, out: 0.50, source: 'third-party, unverified vs official page (26 Dec 2026)' };

const BG = ['flat', 'gradient', 'photo', 'texture', 'pattern'];
const TIERS = ['headline', 'title', 'subtitle'];
const INK = ['dark', 'light'];
const ALIGN = ['left', 'center', 'right'];
const FONT_CLASS = ['grotesque', 'geometric', 'humanist', 'rounded', 'serif', 'slab', 'script', 'condensed', 'mono', 'other'];

const boxSchema = { type: 'array', items: { type: 'number', minimum: 0, maximum: 1 }, minItems: 4, maxItems: 4, description: '[x0, y0, x1, y1] as fractions of the image width and height' };
const layer = { type: 'object', additionalProperties: false, required: ['name', 'box'], properties: { name: { type: 'string', maxLength: 40 }, box: boxSchema } };
export const CAPTURE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['background', 'swap', 'fit_x', 'move', 'keep', 'logo_box', 'font'],
  properties: {
    background: { type: 'string', enum: BG, description: 'what is DIRECTLY behind the headline letters' },
    swap: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'object', additionalProperties: false, required: ['tier', 'box', 'lines', 'ink', 'align'],
      properties: { tier: { type: 'string', enum: TIERS }, box: boxSchema, lines: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'string', maxLength: 80 } },
        ink: { type: 'string', enum: INK }, align: { type: 'string', enum: ALIGN } } } },
    fit_x: { type: 'array', items: { type: 'number', minimum: 0, maximum: 1 }, minItems: 2, maxItems: 2 },
    move: { type: 'array', maxItems: 3, items: layer },
    keep: { type: 'array', maxItems: 8, items: layer },
    logo_box: { anyOf: [boxSchema, { type: 'null' }] },
    font: { type: 'object', additionalProperties: false, required: ['class', 'weight', 'italic'],
      properties: { class: { type: 'string', enum: FONT_CLASS }, weight: { type: 'integer', minimum: 100, maximum: 900 }, italic: { type: 'boolean' } } }
  }
};

export const CAPTURE_SYSTEM = [
  'You map the layers of ONE ad image so a program can replace its main headline without touching anything else.',
  'Return the layers with the capture tool. All boxes are [x0, y0, x1, y1] as fractions (0 to 1) of the image width and height; rough is fine, they are snapped to the real pixels later, but each box must contain ALL of its layer.',
  'swap: the MAIN headline only (the big words the ad leads with). One item, tier "headline", or two items when it has two sizes (tier "title" for the bigger top part, "subtitle" for the smaller part right under it). lines = the verbatim text of each printed line, top to bottom, exactly as broken on the image. ink: dark or light letters. align: how the lines are aligned.',
  'fit_x: the horizontal band [x0, x1] the headline may use (its column, inside the margins, never over art beside it).',
  'move: smaller real text directly under the headline that belongs to it (a tagline) and could shift down or up as a block. Usually empty.',
  'keep: EVERY other layer that must stay identical: logo, brand row, sub-headline or body text, tags, CTA button, product screenshot, illustration, photo, divider, decoration. Name each one.',
  'logo_box: the brand logo or mark, or null.',
  'background: what is directly behind the headline letters: flat (one colour), gradient (smooth colour change), photo, texture or pattern.',
  'font: the headline type: class (grotesque like Helvetica/Inter, geometric like Futura/Montserrat/Poppins, humanist, rounded, serif, slab, script, condensed, mono, other), weight 100 to 900, italic.',
  'If the image has no headline text, return swap with one item whose lines is [""] .'
].join('\n');

const isBox = (b) => Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === 'number' && isFinite(v) && v >= 0 && v <= 1)
  && b[2] - b[0] >= 0.01 && b[3] - b[1] >= 0.005;
const onlyKeys = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k));
const overlap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const area = (a) => (a[2] - a[0]) * (a[3] - a[1]);

/* Strict validation. Returns { ok, capture } or { ok:false, err }. A refusal reason (photo background, no headline) is an
   ok:false with refuse:true, so the browser shows nothing instead of a weak image. */
export function validateCapture(c) {
  const bad = (err) => ({ ok: false, err });
  if (!onlyKeys(c, Object.keys(CAPTURE_SCHEMA.properties))) return bad('keys');
  for (const k of CAPTURE_SCHEMA.required) if (!(k in c)) return bad('missing:' + k);
  if (!BG.includes(c.background)) return bad('background');
  if (!Array.isArray(c.swap) || c.swap.length < 1 || c.swap.length > 2) return bad('swap');
  for (const s of c.swap) {
    if (!onlyKeys(s, ['tier', 'box', 'lines', 'ink', 'align'])) return bad('swap.keys');
    if (!TIERS.includes(s.tier) || !INK.includes(s.ink) || !ALIGN.includes(s.align)) return bad('swap.enum');
    if (!isBox(s.box)) return bad('swap.box');
    if (!Array.isArray(s.lines) || s.lines.length < 1 || s.lines.length > 5 || !s.lines.every((l) => typeof l === 'string' && l.length <= 80)) return bad('swap.lines');
  }
  if (c.swap.length === 2) {
    const [t, u] = c.swap;
    if (t.tier !== 'title' || u.tier !== 'subtitle') return bad('swap.tiers');
    if (u.box[1] < t.box[1]) return bad('swap.order');
  } else if (c.swap[0].tier !== 'headline') return bad('swap.tier');
  if (!Array.isArray(c.fit_x) || c.fit_x.length !== 2 || !c.fit_x.every((v) => typeof v === 'number' && v >= 0 && v <= 1) || c.fit_x[1] - c.fit_x[0] < 0.1) return bad('fit_x');
  for (const k of ['move', 'keep']) {
    if (!Array.isArray(c[k]) || c[k].length > (k === 'move' ? 3 : 8)) return bad(k);
    for (const l of c[k]) if (!onlyKeys(l, ['name', 'box']) || typeof l.name !== 'string' || !l.name || l.name.length > 40 || !isBox(l.box)) return bad(k + '.item');
  }
  if (!(c.logo_box === null || isBox(c.logo_box))) return bad('logo_box');
  const f = c.font;
  if (!onlyKeys(f, ['class', 'weight', 'italic']) || !FONT_CLASS.includes(f.class) || !Number.isInteger(f.weight) || f.weight < 100 || f.weight > 900 || typeof f.italic !== 'boolean') return bad('font');
  // coherence: a keep layer may not swallow the headline (the capture would erase real content or nothing at all)
  for (const s of c.swap) for (const k of c.keep) if (overlap(s.box, k.box) > 0.5 * area(s.box)) return bad('keep_covers_headline:' + k.name);
  const text = c.swap.flatMap((s) => s.lines).join(' ').trim();
  if (!text) return { ok: false, err: 'no_headline', refuse: true };
  if (c.background === 'photo' || c.background === 'texture' || c.background === 'pattern') return { ok: false, err: 'text_over_' + c.background, refuse: true };
  if (f.italic || ['serif', 'slab', 'script', 'mono'].includes(f.class)) return { ok: false, err: 'font_far_from_library:' + (f.italic ? 'italic' : f.class), refuse: true };
  return { ok: true, capture: c };
}

export function captureCostUSD(usage) {
  const u = usage || {};
  return ((u.in || 0) * AFTER_CAPTURE_PRICE.in + (u.out || 0) * AFTER_CAPTURE_PRICE.out) / 1e6;
}

/* The one paid call. opts.call(body) can replace the network (tests). Under PRUEBA=1 without opts.call it never fetches. */
export async function captureLayers(rec, { apiKey, b64, mime, call, model } = {}) {
  const img = String(b64 || (rec && rec.adScreenshot) || '').replace(/^data:[^,]+,/, '');
  if (!img) return { ok: false, err: 'noimage', usage: { in: 0, out: 0 } };
  const m = model || AFTER_CAPTURE_MODEL;
  const body = {
    model: m, max_tokens: 900, thinking: { type: 'disabled' },
    system: [{ type: 'text', text: CAPTURE_SYSTEM }],
    tools: [{ name: 'capture', description: 'The layers of the ad image.', input_schema: CAPTURE_SCHEMA }],
    tool_choice: { type: 'tool', name: 'capture' },
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: mime || (rec && rec.adScreenshotType) || 'image/jpeg', data: img } },
      { type: 'text', text: 'Map the layers of this ad image.' }] }]
  };
  let data;
  try {
    if (call) data = await call(body);
    else {
      const env = (typeof process !== 'undefined' && process.env) || {};
      if (env.PRUEBA === '1' && env.PRUEBA_API !== '1') return { ok: false, err: 'prueba_no_api', usage: { in: 0, out: 0 } };
      if (!apiKey) return { ok: false, err: 'nokey', usage: { in: 0, out: 0 } };
      const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 20000);
      try {
        const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body) });
        data = await r.json();
      } finally { clearTimeout(tm); }
    }
  } catch (e) { return { ok: false, err: 'exc:' + String(e && e.message).slice(0, 60), usage: { in: 0, out: 0 } }; }
  const usage = { in: (data && data.usage && data.usage.input_tokens) || 0, out: (data && data.usage && data.usage.output_tokens) || 0 };
  const tu = Array.isArray(data && data.content) ? data.content.find((b) => b && b.type === 'tool_use' && b.name === 'capture') : null;
  if (!tu || !tu.input) return { ok: false, err: (data && data.error && data.error.message) ? String(data.error.message).slice(0, 80) : 'notool', usage, raw: data && data.usage };
  const v = validateCapture(tu.input);
  return { ...v, usage, model: m, cost_usd: captureCostUSD(usage) };
}

/* The new headline the After writes: the roast's own creative fix (creative_fix.headline_after mirrors creative_headlines[0];
   Snyk's live record has only headline_after current). Empty means no After. */
export function afterHeadline(rec) {
  const fk = (rec && rec.result && rec.result.fix_kit) || {};
  const cf = fk.creative_fix && typeof fk.creative_fix === 'object' ? fk.creative_fix : {};
  const ch = Array.isArray(fk.creative_headlines) ? fk.creative_headlines[0] : null;
  const first = ch && typeof ch === 'object' ? String(ch.text || '') : String(ch || '');
  return String(cf.headline_after || first || '').trim();
}

/* Everything the browser needs, built from the record + a capture. limits come from api/_platform-rules.js (fixKitLimits of the
   live ad's platform and format), so the image headline, the frame body and the bar title are checked against the same table. */
export function afterPayload(rec, capture, { fixKitLimits, resolvePlatform }) {
  const platform = resolvePlatform(rec) || 'linkedin';
  const l = fixKitLimits(platform, rec.adFormat || '', { isVideo: !!rec.isVideo });
  const fk = (rec.result && rec.result.fix_kit) || {};
  const bar = Array.isArray(fk.bar_headlines) && fk.bar_headlines[0] ? (typeof fk.bar_headlines[0] === 'object' ? fk.bar_headlines[0].text : fk.bar_headlines[0]) : '';
  let domain = ''; try { domain = new URL(rec.website || rec.landingUrl || '').hostname.replace(/^www\./, ''); } catch (e) {}
  return {
    ok: true, v: AFTER_CAPTURE_VERSION, platform: l.key.startsWith('meta') ? 'meta' : (l.key.startsWith('linkedin') ? 'linkedin' : l.key),
    capture, headline: afterHeadline(rec),
    limits: { creative_headline: l.creative_headline || 76, headline: l.headline || null, body: l.body || null, body_hook: l.body_hook || null, spec: l.spec && l.spec.id },
    copy: { body: String(fk.body || ''), bar: String(bar || ''), cta: String(fk.button_cta || (Array.isArray(fk.ctas) ? fk.ctas[0] : '') || ''), brand: String(rec.company || ''), domain }
  };
}

/* Hand-written captures of the 4 cases the old generator damaged (from gtm-flywheel campaigns/2026-12-26-generador-metodo-nuevo/
   capture.json, converted to fractions). Written by Claude on the Max plan, NOT by Haiku: they stand in for the call in preview and
   tests (PRUEBA=1). They are only served when AFTER_DOM_CAPTURE is not '1'. */
const px = (b, W, H) => b.map((v, i) => Math.round((v / (i % 2 ? H : W)) * 10000) / 10000);
const mk = (W, H, o) => ({
  background: o.background, fit_x: [o.fit_x[0] / W, o.fit_x[1] / W].map((v) => Math.round(v * 10000) / 10000),
  swap: o.swap.map((s) => ({ tier: s.tier, box: px(s.box, W, H), lines: s.lines, ink: s.ink, align: s.align })),
  move: o.move.map((m) => ({ name: m.name, box: px(m.box, W, H) })), keep: o.keep.map((k) => ({ name: k.name, box: px(k.box, W, H) })),
  logo_box: o.logo_box ? px(o.logo_box, W, H) : null, font: o.font
});
export const MOCK_CAPTURES = {
  '0da0296e': mk(1280, 1280, { background: 'gradient', fit_x: [58, 1222], font: { class: 'grotesque', weight: 600, italic: false },
    swap: [{ tier: 'headline', box: [40, 285, 1240, 645], ink: 'dark', align: 'left', lines: ['Hardcoded Secrets.', 'Overprivileged Agents.', 'Suspicious Skills.'] }],
    move: [], keep: [{ name: 'logo', box: [45, 45, 190, 205] }, { name: 'divider', box: [300, 40, 316, 206] }, { name: 'sub-headline', box: [68, 688, 1020, 872] }, { name: 'CTA button', box: [305, 965, 1000, 1155] }],
    logo_box: [40, 38, 200, 212] }),
  '9d0a5825': mk(338, 600, { background: 'flat', fit_x: [38, 300], font: { class: 'geometric', weight: 800, italic: false },
    swap: [{ tier: 'headline', box: [20, 62, 318, 136], ink: 'dark', align: 'center', lines: ['Stay in sync', 'with Jira'] }],
    move: [{ name: 'tagline', box: [26, 145, 312, 172] }],
    keep: [{ name: 'Venn art', box: [55, 208, 278, 425] }, { name: 'Jira logo', box: [122, 438, 214, 480] }], logo_box: [122, 438, 214, 480] }),
  'f5029eb7': mk(338, 600, { background: 'flat', fit_x: [20, 318], font: { class: 'grotesque', weight: 500, italic: false },
    swap: [{ tier: 'headline', box: [10, 118, 330, 242], ink: 'light', align: 'left', lines: ['A node-based', 'canvas', 'for generative AI.'] }],
    move: [], keep: [{ name: 'brand row', box: [18, 72, 152, 100] }, { name: 'node canvas + product image', box: [18, 256, 334, 520] }], logo_box: [18, 73, 42, 97] }),
  'e635ac16': mk(800, 800, { background: 'flat', fit_x: [68, 722], font: { class: 'grotesque', weight: 900, italic: false },
    swap: [{ tier: 'title', box: [60, 200, 700, 362], ink: 'light', align: 'left', lines: ['Stabilize,', 'Optimize, Scale:'] },
      { tier: 'subtitle', box: [60, 366, 640, 496], ink: 'light', align: 'left', lines: ['A Prescriptive Path', 'for AI Security'] }],
    move: [], keep: [{ name: 'snyk logo', box: [560, 55, 725, 140] }, { name: 'WHITE PAPER tag', box: [60, 136, 242, 184] }, { name: 'mono sub-line', box: [62, 518, 492, 616] }, { name: 'dot wave + CTA', box: [40, 628, 800, 800] }],
    logo_box: [548, 30, 740, 160] })
};

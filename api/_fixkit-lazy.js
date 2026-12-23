// Lazy repair of over-limit fix_kit fields on an OLD saved roast, done when the roast is opened
// (served by api/roast-view.js), once, and saved so it never runs again. Marina, 18 Dec 2026
// (bandeja card adroast-1217-limites-plataforma-fixkit), with the "optimize as much as possible"
// addendum.
//
// Why: the live new-roast fix (main) already keeps every NEW roast within each platform's limits.
// Roasts saved BEFORE that fix can still carry a fix_kit field over its limit (trigger case: the
// ClickUp LinkedIn bar headline at 82 chars, LinkedIn max 70). Rule: do NOT re-roast and do NOT
// batch-rewrite everything; when someone OPENS an old roast, fix ONLY the over-limit field, once,
// keeping the meaning, and save it. Scores and every other field stay untouched.
//
// Cheapest-first, to minimise cost:
//   1) DETERMINISTIC shortening, NO model: normalise whitespace, drop filler words, tighten. If
//      that brings the field within its limit, no model call happens at all.
//   2) Only the fields deterministic could not fix go, batched in ONE call, to the model.
//   3) Anything the model still leaves over is word-boundary trimmed (never cuts mid-word), so an
//      over-limit value is never saved.
// Model: Haiku class by default (FIXKIT_LAZY_MODEL overrides) per Marina's "cheapest possible".
// NOTE: AdRoast normally avoids Haiku for headlines (memory haiku-no-para-titulares); here the
// model only SHORTENS an existing headline and the deterministic/trim tiers catch most cases, so
// Haiku is used as asked, but FIXKIT_LAZY_MODEL can be set to a Sonnet id with no code change if a
// repaired headline ever reads off in the preview.
//
// It is a LIVE AdRoast feature, so the model call uses the product's normal Anthropic API, not the
// Max plan (Marina: "anything live in AdRoast is not Max; Max is for internal operations"). Reuses
// the SAME validator and limits table as the live fix (validateFixKit / fixKitLimits / adLen).

import { validateFixKit, fixKitLimits, adLen } from './_platform-rules.js';

export const LAZY_MODEL_DEFAULT = 'claude-sonnet-5-5'; // no Haiku (Marina 20 Dec 2026, card adroast-1211-costo-arreglo)

/* ---- read/write a fix_kit value by (field, index), for the length-checked fields only ---- */
const FAMILIES = new Set(['bar_headlines', 'headlines', 'creative_headlines']);
const STR_ARRAYS = new Set(['descriptions', 'ctas', 'landing_page_headlines', 'landing_page_subheads']);
const STR_SINGLE = new Set(['body', 'rationale', 'landing_page_headline', 'landing_page_subhead']);

function famText(item) { return (item && typeof item === 'object') ? String(item.text || '') : String(item || ''); }

function getVal(fk, field, index) {
  if (STR_SINGLE.has(field)) return String(fk[field] || '');
  if (STR_ARRAYS.has(field)) return (Array.isArray(fk[field]) && fk[field][index] != null) ? String(fk[field][index]) : '';
  if (FAMILIES.has(field)) return (Array.isArray(fk[field]) && fk[field][index] != null) ? famText(fk[field][index]) : '';
  if (field === 'creative_fix.overlay_after') return fk.creative_fix ? String(fk.creative_fix.overlay_after || '') : '';
  if (field === 'creative_fix.headline_after') return fk.creative_fix ? String(fk.creative_fix.headline_after || '') : '';
  return '';
}

function setVal(fk, field, index, text) {
  text = String(text || '').trim();
  if (STR_SINGLE.has(field)) { fk[field] = text; return true; }
  if (STR_ARRAYS.has(field)) { if (!Array.isArray(fk[field]) || fk[field][index] == null) return false; fk[field][index] = text; return true; }
  if (FAMILIES.has(field)) {
    if (!Array.isArray(fk[field]) || fk[field][index] == null) return false;
    if (fk[field][index] && typeof fk[field][index] === 'object') fk[field][index].text = text; else fk[field][index] = text;
    return true;
  }
  if (field === 'creative_fix.overlay_after') { if (!fk.creative_fix || typeof fk.creative_fix !== 'object') return false; fk.creative_fix.overlay_after = text; return true; }
  if (field === 'creative_fix.headline_after') { if (!fk.creative_fix || typeof fk.creative_fix !== 'object') return false; fk.creative_fix.headline_after = text; return true; }
  return false;
}

/* Tier 1: deterministic shortening, no model. Only reductions that keep the meaning, applied in
   order and stopping the instant the field fits. Returns the shortened string, or null if it is
   still over the limit (then the model is tried). */
export function deterministicShorten(text, max, key) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!max) return t;
  if (adLen(t, key) <= max) return t; // whitespace normalisation alone may fit
  const steps = [
    (s) => s.replace(/\bin order to\b/gi, 'to'),
    (s) => s.replace(/\bso as to\b/gi, 'to'),
    (s) => s.replace(/\b(really|very|simply|actually|basically|literally|quite|just|that)\s+/gi, ''),
    (s) => s.replace(/\byou are\b/gi, "you're").replace(/\byou will\b/gi, "you'll").replace(/\bdo not\b/gi, "don't").replace(/\bit is\b/gi, "it's").replace(/\bthat is\b/gi, "that's").replace(/\bwe are\b/gi, "we're"),
    (s) => s.replace(/\band\b/g, '&'),
    (s) => s.replace(/^(the|a|an)\s+/i, ''),
  ];
  for (const step of steps) {
    const next = step(t).replace(/\s+/g, ' ').trim();
    if (next && next !== t) { t = next; if (adLen(t, key) <= max) return t; }
  }
  return adLen(t, key) <= max ? t : null;
}

/* Last resort: drop whole trailing words until it fits the platform metric, never mid-word; a
   single over-long word is hard-cut by characters. Never invents copy. */
const DANGLERS = new Set('a an the and or but nor of to for with at by from as all into than your our their its my his her is are was were be been will can could should would if then also very actually really just only even still so that because while which when where who whereas plus via per yet'.split(' '));
/* A trimmed headline must never end mid-phrase ("Comment, approve, hire: all", "Collaborate on candidate").
   Marina, 20 Dec 2026: a saved title must never be a cut phrase. */
export function isDangling(text) {
  const t = String(text || '').trim();
  if (!t) return true;
  if (/[,:;\-\u2013\u2014(\/&+]$/.test(t)) return true;
  /* A title that ends with a full stop, ! or ? is a finished sentence ('Ours can.', 'Fix that.'): not cut. */
  if (/[.!?]['")\]]*$/.test(t) && t.split(/\s+/).length >= 3) return false;
  const last = (t.replace(/[.!?'")\]]+$/, '').split(/\s+/).pop() || '').toLowerCase().replace(/[^a-z0-9'&]/g, '');
  return DANGLERS.has(last);
}

/* Last resort: cut ONLY at a clause or sentence boundary of the original (before a comma, colon, semicolon,
   dash or full stop), never between ordinary words, because a cut between words reads as a hanging phrase
   ("Collaborate on candidate"). Returns null when no boundary cut fits: the caller then keeps the original
   value (or drops the option) instead of saving a cut phrase. */
export function wordTrimTo(text, max, key) {
  text = String(text || '').trim();
  if (!max) return text;
  if (adLen(text, key) <= max) return text;
  let best = null;
  const re = /[,:;.!?\u2013\u2014]|\s-\s/g;
  let m;
  while ((m = re.exec(text))) {
    const cand = text.slice(0, m.index).replace(/[\s,;:\-\u2013\u2014]+$/, '').trim();
    if (cand && adLen(cand, key) <= max && !isDangling(cand) && cand.split(/\s+/).length >= 2 && cand.length >= 12) best = cand;
  }
  return best;
}

const refOf = (x) => x.field + (x.index != null ? '.' + x.index : '');

/* Tier 2: one tiny model call for the fields deterministic could not fix. Sends ONLY the
   over-limit strings and their max lengths; gets back the shortened versions keyed by the same
   ref. Minimal prompt, no thinking, small max_tokens. Returns { map, usage }; map is {} on any
   failure (the caller then retries once, then word-trims). */
async function callModel(items, { platform, company, apiKey, model }) {
  const sys = 'You shorten ad copy to fit a character limit without changing its meaning, language or voice. Return ONLY a JSON object mapping each given id to the shortened text. Each "max" is the most characters allowed (spaces and punctuation count): stay a few under. Keep the same language and sentence case. Add no new facts, numbers or brand names. No em or en dashes. No markdown, no text outside the JSON.';
  const user = `${company || 'Advertiser'} on ${platform || 'an ad platform'}. Shorten each to its max, keep the meaning:\n${items.map((it) => `- ${it.ref} (max ${it.max}): ${JSON.stringify(it.text)}`).join('\n')}`;
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 300, thinking: { type: 'between_tools' }, system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] }),
      signal: ctrl.signal
    });
    const data = await r.json();
    const usage = data && data.usage ? { in: data.usage.input_tokens || 0, out: data.usage.output_tokens || 0 } : { in: 0, out: 0 };
    if (!data || data.error) return { map: {}, usage };
    const t = Array.isArray(data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/);
    if (!m) return { map: {}, usage };
    let obj; try { obj = JSON.parse(m[0]); } catch (e) { return { map: {}, usage }; }
    return { map: (obj && typeof obj === 'object') ? obj : {}, usage };
  } catch (e) {
    return { map: {}, usage: { in: 0, out: 0 } };
  } finally {
    clearTimeout(tm);
  }
}

/* Repair the over-limit (length) fields of parsed.fix_kit in place. Returns:
   { changed, repaired:[{ref,before,after,max,by}], before:[...backup...], leftover,
     stats:{ fields, byDeterministic, byModel, byTrim, calls, tokIn, tokOut }, reason }
   - Only LENGTH violations are touched (requireAngles:false). Brand/editorial stay with the live
     new-roast path.
   - Cheapest-first: deterministic, then one batched model call (one retry), then word-trim.
   - Never saves an over-limit value. */
export async function lazyRepairFixKit(parsed, { platform = 'meta', format = '', company = '', hasImage = false, isVideo = false, apiKey, model } = {}) {
  model = model || (typeof process !== 'undefined' && process.env && process.env.FIXKIT_LAZY_MODEL) || LAZY_MODEL_DEFAULT;
  const fk = parsed && typeof parsed === 'object' ? parsed.fix_kit : null;
  const empty = { changed: false, repaired: [], before: [], leftover: 0, stats: { fields: 0, byDeterministic: 0, byModel: 0, byTrim: 0, calls: 0, tokIn: 0, tokOut: 0 } };
  if (!fk || typeof fk !== 'object') return { ...empty, reason: 'no-fixkit' };
  const l = fixKitLimits(platform, format);
  const knownBrands = Array.isArray(parsed.named_third_parties)
    ? parsed.named_third_parties.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).slice(0, 40) : [];
  const advice = {
    nextSteps: parsed.next_steps,
    quickWins: parsed.landing_page_roast && parsed.landing_page_roast.quick_wins,
    disconnects: parsed.ad_landing_mismatch && parsed.ad_landing_mismatch.disconnects,
  };
  const check = () => validateFixKit({ platform, format, fixKit: fk, company, knownBrands, experiments: parsed.experiments, hasImage, isVideo, requireAngles: false, pageHeadline: '', ...advice })
    // The ad body is never shortened here: a body cut to fit read as a broken sentence ('...health, so', Marina
    // 21 Dec 2026). The copy pass on open (api/_copy-pass.js, hook in roast-view.js) rewrites it complete instead.
    .filter((x) => x.rule === 'length' && x.field !== 'body');

  let v = check();
  if (!v.length) return { ...empty, reason: 'within-limits' };

  const before = v.map((x) => ({ ref: refOf(x), field: x.field, index: x.index, text: getVal(fk, x.field, x.index), len: x.len, max: x.max }));
  const stats = { fields: before.length, byDeterministic: 0, byModel: 0, byTrim: 0, calls: 0, tokIn: 0, tokOut: 0 };

  // Tier 1: deterministic, no model.
  for (const x of v) {
    const cur = getVal(fk, x.field, x.index);
    const d = deterministicShorten(cur, x.max, l.key);
    if (d != null && d !== cur && adLen(d, l.key) <= x.max) { setVal(fk, x.field, x.index, d); stats.byDeterministic++; }
  }
  v = check();

  // Tier 2: one batched model call for what is left, then one retry.
  const callFor = async (viols) => {
    const items = viols
      .map((x) => ({ ref: refOf(x), field: x.field, index: x.index, text: getVal(fk, x.field, x.index), max: x.max }))
      .filter((it) => it.text && it.max);
    if (!items.length || !apiKey) return;
    const { map, usage } = await callModel(items, { platform, company, apiKey, model });
    stats.calls++; stats.tokIn += usage.in || 0; stats.tokOut += usage.out || 0;
    for (const it of items) {
      const nt = (map && typeof map[it.ref] === 'string') ? map[it.ref].trim() : '';
      if (nt && adLen(nt, l.key) <= it.max) { setVal(fk, it.field, it.index, nt); stats.byModel++; }
    }
  };
  if (v.length) { await callFor(v); v = check(); }
  if (v.length) { await callFor(v); v = check(); } // one retry, no more

  // Tier 3: word-boundary trim anything still over, so an over-limit value is never saved.
  for (const x of v) {
    const trimmed = wordTrimTo(getVal(fk, x.field, x.index), x.max, l.key);
    if (trimmed && adLen(trimmed, l.key) <= x.max) { setVal(fk, x.field, x.index, trimmed); stats.byTrim++; }
  }
  v = check();

  const repaired = before
    .filter((b) => getVal(fk, b.field, b.index) !== b.text)
    .map((b) => ({ ref: b.ref, before: b.len, after: adLen(getVal(fk, b.field, b.index), l.key), max: b.max }));

  return { changed: repaired.length > 0, repaired, before, leftover: v.length, stats, reason: repaired.length ? 'repaired' : 'no-change' };
}

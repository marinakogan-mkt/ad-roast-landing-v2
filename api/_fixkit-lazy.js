// Lazy repair of over-limit fix_kit fields on an OLD saved roast, done when the roast is opened
// (served by api/roast-view.js), once, and saved so it never runs again. Marina, 18 Dec 2026
// (bandeja card adroast-1217-limites-plataforma-fixkit).
//
// Why: the live new-roast fix (main) already keeps every NEW roast within each platform's limits.
// Roasts saved BEFORE that fix can still carry a fix_kit field over its limit (the trigger case:
// the ClickUp LinkedIn bar headline at 82 chars, LinkedIn max 70). Marina's rule: do NOT re-roast
// and do NOT batch-rewrite everything; when someone OPENS an old roast, regenerate ONLY the
// over-limit field, at that moment, once, keeping the meaning, and save it so it never regenerates
// again. Scores and every other field stay untouched.
//
// This reuses the SAME validator and limits table as the live fix (validateFixKit / fixKitLimits /
// adLen from _platform-rules.js), so "what counts as over the limit" is identical to a new roast.
// It is a LIVE AdRoast feature, so it uses the product's normal Anthropic API, not the Max plan
// (Marina: "anything live in AdRoast is not Max; Max is for internal operations").
//
// Model: claude-sonnet-5. Not Haiku: these fields are mostly headlines and Haiku is not good
// enough for them (memory haiku-no-para-titulares-ni-reintentos). The prompt carries ONLY the
// over-limit strings and their max lengths, so a repair is a few hundred tokens: one small Sonnet
// call per repaired roast, a second only to retry any straggler, then a safe word-boundary trim
// so an over-limit value is never saved.

import { validateFixKit, fixKitLimits, adLen } from './_platform-rules.js';

export const LAZY_MODEL = 'claude-sonnet-5';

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

/* Safe fallback when the model still comes back over the limit: drop whole trailing words until it
   fits the platform's length metric (adLen), never cutting mid-word; a single over-long word is
   hard-cut by characters as a last resort. Never invents copy. */
export function wordTrimTo(text, max, key) {
  text = String(text || '').trim();
  if (!max) return text;
  let guard = 0;
  while (adLen(text, key) > max && guard++ < 200) {
    const shorter = text.replace(/\s+\S+$/, '').trim();
    if (!shorter || shorter === text) { text = [...text].slice(0, Math.max(0, max)).join('').trim(); break; }
    text = shorter;
  }
  return text.replace(/[\s,;:.\-_]+$/, '').trim();
}

const refOf = (x) => x.field + (x.index != null ? '.' + x.index : '');

/* One tiny Sonnet call: send ONLY the over-limit strings and their max lengths, get back the
   shortened versions keyed by the same ref. Returns { map, usage } ; map is {} on any failure
   (the caller then retries once, then word-trims). */
async function callModel(items, { platform, company, apiKey, model }) {
  const sys = 'You shorten ad copy that AdRoast already wrote so it fits the ad platform\'s length limit, WITHOUT changing its meaning, language or voice. Return ONLY a JSON object that maps each given id to the shortened text, nothing else. Each "max" is a maximum number of characters, spaces and punctuation included: count carefully and stay a few characters under it. Keep the same language and sentence case. Do not add facts, numbers, or any company, product, customer or competitor name that is not already in the original text. No em dashes or en dashes. No markdown and no text before or after the JSON.';
  const user = `Advertiser: ${company || 'unknown'}. Platform: ${platform || 'unknown'}.\nShorten each of these to at most its max, keeping the meaning:\n${items.map((it) => `- ${it.ref} (max ${it.max}): ${JSON.stringify(it.text)}`).join('\n')}\n\nReturn exactly: {${items.map((it) => `"${it.ref}": "..."`).join(', ')}}`;
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 700, thinking: { type: 'disabled' }, system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] }),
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
   { changed, repaired:[{ref,before,after,max}], before:[{ref,field,index,text,len,max}],
     leftover, usage:{in,out,calls}, reason }
   - before[] is the backup of the original over-limit values (the caller persists it).
   - Only LENGTH violations are touched (requireAngles:false, so angle/count/missing on an old
     roast are left alone); brand/editorial repairs stay with the live new-roast path.
   - Never saves an over-limit value: whatever the model returns is accepted only if it fits; the
     rest is retried once, then word-trimmed. */
export async function lazyRepairFixKit(parsed, { platform = 'meta', format = '', company = '', hasImage = false, isVideo = false, apiKey, model = LAZY_MODEL } = {}) {
  const fk = parsed && typeof parsed === 'object' ? parsed.fix_kit : null;
  if (!fk || typeof fk !== 'object') return { changed: false, repaired: [], before: [], leftover: 0, usage: { in: 0, out: 0, calls: 0 }, reason: 'no-fixkit' };
  const l = fixKitLimits(platform, format);
  const knownBrands = Array.isArray(parsed.named_third_parties)
    ? parsed.named_third_parties.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).slice(0, 40) : [];
  const advice = {
    nextSteps: parsed.next_steps,
    quickWins: parsed.landing_page_roast && parsed.landing_page_roast.quick_wins,
    disconnects: parsed.ad_landing_mismatch && parsed.ad_landing_mismatch.disconnects,
  };
  const check = () => validateFixKit({ platform, format, fixKit: fk, company, knownBrands, experiments: parsed.experiments, hasImage, isVideo, requireAngles: false, pageHeadline: '', ...advice })
    .filter((x) => x.rule === 'length');

  let v = check();
  if (!v.length) return { changed: false, repaired: [], before: [], leftover: 0, usage: { in: 0, out: 0, calls: 0 }, reason: 'within-limits' };

  const before = v.map((x) => ({ ref: refOf(x), field: x.field, index: x.index, text: getVal(fk, x.field, x.index), len: x.len, max: x.max }));
  const usage = { in: 0, out: 0, calls: 0 };

  const applyFromModel = async (viols) => {
    const items = viols
      .map((x) => ({ ref: refOf(x), field: x.field, index: x.index, text: getVal(fk, x.field, x.index), max: x.max }))
      .filter((it) => it.text && it.max);
    if (!items.length || !apiKey) return;
    const { map, usage: u } = await callModel(items, { platform, company, apiKey, model });
    if (u) { usage.in += u.in || 0; usage.out += u.out || 0; usage.calls++; }
    for (const it of items) {
      const nt = (map && typeof map[it.ref] === 'string') ? map[it.ref].trim() : '';
      if (!nt) continue;
      if (adLen(nt, l.key) > it.max) continue; // accept only if it actually fits; stragglers -> retry/trim
      setVal(fk, it.field, it.index, nt);
    }
  };

  await applyFromModel(v);
  v = check();
  if (v.length) await applyFromModel(v); // one retry
  v = check();

  // Last resort: word-boundary trim anything still over, so an over-limit value is never saved.
  for (const x of v) {
    const trimmed = wordTrimTo(getVal(fk, x.field, x.index), x.max, l.key);
    if (trimmed && adLen(trimmed, l.key) <= x.max) setVal(fk, x.field, x.index, trimmed);
  }
  v = check();

  const repaired = before
    .filter((b) => getVal(fk, b.field, b.index) !== b.text)
    .map((b) => ({ ref: b.ref, before: b.len, after: adLen(getVal(fk, b.field, b.index), l.key), max: b.max }));

  return { changed: repaired.length > 0, repaired, before, leftover: v.length, usage, reason: repaired.length ? 'repaired' : 'no-change' };
}

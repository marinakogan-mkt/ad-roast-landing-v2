// Creative (image) headline options for a saved roast that has none. Marina, 20 Dec 2026, voice
// ~14:20 Saigon: "there are no new headlines for the creatives yet in the fix for any roast" and yes to
// generating 3 options for every roast that does not carry them (lazy, one small call, saved, capped).
//
// Runs when a roast is OPENED (api/roast-view.js), once per roast: the result is saved on the record,
// so it never runs again. Live product feature => the paid product API (not Max). Scores and every other
// field stay untouched. Options come from the roast's own findings (ad copy, headline, CTA, the visual
// description and the roast's visual/headline critique), never from outside facts.
import { fixKitLimits, adLen } from './_platform-rules.js';
import { wordTrimTo, isDangling } from './_fixkit-lazy.js';

export const CREATIVE_MODEL_DEFAULT = 'claude-sonnet-5-5';

export function owesCreativeHeadlines(rec) {
  const r = rec && rec.result;
  const fk = r && r.fix_kit;
  if (!fk || typeof fk !== 'object') return false;
  if (Array.isArray(fk.creative_headlines) && fk.creative_headlines.some((x) => x && String(x.text || x).trim())) return false;
  const platform = rec.platform || r.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  if (!l.creative || !l.creative_headline) return false;
  if (rec.isVideo) return false;
  return !!(rec.adScreenshot || rec.adImageUrl || rec.adCreativeKey || rec.visualDescription);
}

export async function generateCreativeHeadlines(rec, { apiKey, model } = {}) {
  model = model || process.env.FIXKIT_CREATIVE_MODEL || CREATIVE_MODEL_DEFAULT;
  const r = rec.result || {};
  const platform = rec.platform || r.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  const max = l.creative_headline;
  const issues = (Array.isArray(r.issues) ? r.issues : []).filter((i) => i && /visual|headline|creative|image/i.test(String(i.title || '')))
    .map((i) => `- ${i.title} (${i.score}/10): ${String(i.explanation || '').slice(0, 260)}`).join('\n');
  const sys = 'You write the text that goes ON an ad image (the creative headline), for a B2B ad. Return ONLY JSON: {"creative_headlines":[{"angle":"1-3 words","text":"..."},{"angle":"...","text":"..."},{"angle":"...","text":"..."}],"why":"<=20 words"}. Three options with three DIFFERENT angles (pain, proof, outcome, offer, objection...). Each text <= the max characters, readable at thumbnail size, sentence case, no emoji, no invented numbers or customer names: use only facts present in the input. Keep the meaning of the offer.';
  const user = `Advertiser: ${rec.company || 'unknown'}\nPlatform: ${platform}\nMax characters per option: ${max}\nAd post text: ${String(rec.adCopy || '').slice(0, 500)}\nAd headline: ${String(rec.adHeadline || '').slice(0, 150)}\nAd button: ${String(rec.adCta || '').slice(0, 40)}\nWhat the creative shows today: ${String(rec.visualDescription || '').slice(0, 500)}\nRoast findings on the creative and headline:\n${issues || '(none)'}`;
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 15000);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 350, thinking: { type: 'between_tools' }, system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] }),
      signal: ctrl.signal,
    });
    const data = await resp.json();
    const usage = data && data.usage ? { in: data.usage.input_tokens || 0, out: data.usage.output_tokens || 0 } : { in: 0, out: 0 };
    if (!data || data.error) return { ok: false, usage, err: (data && data.error && (data.error.type + ':' + String(data.error.message).slice(0, 80))) || 'nodata' };
    const t = Array.isArray(data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/);
    if (!m) return { ok: false, usage, err: 'nojson' };
    let obj; try { obj = JSON.parse(m[0]); } catch (e) { return { ok: false, usage }; }
    const arr = (Array.isArray(obj.creative_headlines) ? obj.creative_headlines : [])
      .map((x) => ({ angle: String((x && x.angle) || '').slice(0, 30), text: String((x && x.text) || '').replace(/\s+/g, ' ').trim() }))
      .filter((x) => x.text)
      .map((x) => ({ ...x, text: adLen(x.text, l.key) > max ? wordTrimTo(x.text, max, l.key) : x.text }))
      .filter((x) => x.text && !isDangling(x.text)).slice(0, 3);
    if (!arr.length) return { ok: false, usage, err: 'empty' };
    return { ok: true, usage, creative_headlines: arr, why: String(obj.why || '').slice(0, 160) };
  } catch (e) {
    return { ok: false, usage: { in: 0, out: 0 }, err: 'exc:' + String(e && e.message).slice(0, 60) };
  } finally { clearTimeout(tm); }
}

/* ---- Titles an older version saved CUT mid-phrase ("Comment, approve, hire: all") are repaired once, when the roast
   is opened (Marina 20 Dec 2026 via Admin): first from fixkit_lazy_backup (the original text, cut only at a clause
   boundary), else ONE small model call that rewrites just those fields within the platform limit. Saved, never
   repeated; same daily cap as the creative options. ---- */
const FAM = ['bar_headlines', 'headlines', 'creative_headlines'];
const txt = (x) => (x && typeof x === 'object') ? String(x.text || '') : String(x || '');

export function danglingFields(rec) {
  const fk = rec && rec.result && rec.result.fix_kit;
  if (!fk || typeof fk !== 'object') return [];
  const out = [];
  for (const f of FAM) {
    if (!Array.isArray(fk[f])) continue;
    fk[f].forEach((x, i) => {
      const t = txt(x).trim();
      const b = (Array.isArray(rec.fixkit_lazy_backup) ? rec.fixkit_lazy_backup : []).find((y) => y.field === f && y.index === i && y.text);
      const cutOfOriginal = !!(b && b.text !== t && String(b.text).startsWith(t) && t.length < String(b.text).length);
      if (t && (isDangling(t) || cutOfOriginal)) out.push({ field: f, index: i, text: t });
    });
  }
  return out;
}

export async function repairDangling(rec, { apiKey, model } = {}) {
  const fk = rec.result.fix_kit;
  const platform = rec.platform || rec.result.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  const items = danglingFields(rec);
  const usage = { in: 0, out: 0 };
  let fixed = 0;
  const setT = (f, i, t) => { if (fk[f][i] && typeof fk[f][i] === 'object') fk[f][i].text = t; else fk[f][i] = t; fixed++; };
  const backup = Array.isArray(rec.fixkit_lazy_backup) ? rec.fixkit_lazy_backup : [];
  const rest = [];
  for (const it of items) {
    const max = it.field === 'creative_headlines' ? l.creative_headline : l.headline;
    const b = backup.find((x) => x.field === it.field && x.index === it.index && x.text);
    const cand = b ? (adLen(b.text, l.key) <= max ? b.text : wordTrimTo(b.text, max, l.key)) : null;
    if (cand && !isDangling(cand)) setT(it.field, it.index, cand); else rest.push({ ...it, max });
  }
  if (rest.length && apiKey) {
    model = model || process.env.FIXKIT_CREATIVE_MODEL || CREATIVE_MODEL_DEFAULT;
    const sys = 'You rewrite ad headlines that were cut off mid-phrase. Return ONLY JSON mapping each id to a complete headline within its max characters, same meaning, same language, sentence case, no emoji, no invented facts or names.';
    const user = `Advertiser: ${rec.company || 'unknown'} on ${platform}. Ad text: ${String(rec.adCopy || '').slice(0, 300)}\nRewrite each (id, max, cut text):\n` + rest.map((r, k) => `- r${k} (max ${r.max}): ${JSON.stringify(r.text)}`).join('\n');
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 15000);
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: 300, thinking: { type: 'between_tools' }, system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] }), signal: ctrl.signal });
      const data = await resp.json();
      if (data && data.usage) { usage.in = data.usage.input_tokens || 0; usage.out = data.usage.output_tokens || 0; }
      const t = Array.isArray(data && data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
      const m = t && t.match(/\{[\s\S]*\}/);
      const obj = m ? JSON.parse(m[0]) : {};
      rest.forEach((r, k) => { const nt = String(obj['r' + k] || '').replace(/\s+/g, ' ').trim(); if (nt && adLen(nt, l.key) <= r.max && !isDangling(nt)) setT(r.field, r.index, nt); });
    } catch (e) { /* keep as is */ } finally { clearTimeout(tm); }
  }
  return { fixed, total: items.length, usage, calls: rest.length && apiKey ? 1 : 0 };
}


/* ---- Bar title (the headline UNDER the image) scored on its own + 3 new options, for a SAVED roast, one small
   call and nothing else (Marina 20 Dec 2026: "you don't need to run the whole roast"). Used only on the preview
   (?bartitle=1 on a non-production deploy), result returned in the response and NOT saved. ---- */
export async function barTitleReview(rec, { apiKey, model } = {}) {
  const r = rec.result || {};
  const platform = rec.platform || r.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  const max = l.headline;
  const fk = r.fix_kit || {};
  const cur = String(rec.adHeadline || '').trim() || (String(rec.adCopy || '').match(/Headline:\s*(.+)/i) || [])[1] || '';
  const lp = r.landing_page_roast || {};
  const sys = 'You judge and rewrite ONE element of an ad: the headline UNDER the image, next to the button. Return ONLY JSON: {"current":"verbatim current headline or empty","score":1-10 (0 if none),"why":"<=25 words","options":[{"angle":"1-3 words","text":"..."} x3]}. Criteria: (1) it finishes the creative sentence so the button is the obvious next step; (2) it adds something the creative does not say and never rewords the creative, post or landing H1; (3) concrete and specific to this product, if it fits a competitor it is weak; (4) matches the offer stage, promises no more than the landing; (5) facts only from the input; (6) 3 options = 3 different angles (pain, what the buyer gets, proof only if the landing has proof). Scale: 9-10 ready, 6-8 adjustable, 5 or less rewrite, 3 or less when it repeats the creative or the post. Every option MUST be a complete phrase of at most ' + Math.floor(max * 0.85) + ' characters (spaces included; count them, the hard cap is ' + max + '), sentence case, no emoji, no other company names.';
  const user = `Advertiser: ${rec.company || ''} on ${platform}.\nPost text and ad copy: ${String(rec.adCopy || '').slice(0, 700)}\nCurrent headline under the image: ${cur || '(unreadable)'}\nButton: ${fk.button_cta || rec.adCta || ''}\nCreative description: ${String(rec.visualDescription || '').slice(0, 400)}\nLanding headline and summary: ${String(lp.headline || lp.h1 || '').slice(0, 200)} ${String(lp.summary || lp.verdict || '').slice(0, 300)}\nRoast critique of the creative: ${JSON.stringify((r.issues || []).filter((x) => /visual|headline|cta/i.test(x.title || '')).map((x) => x.explanation)).slice(0, 600)}`;
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: model || CREATIVE_MODEL_DEFAULT, max_tokens: 500, thinking: { type: 'between_tools' }, system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] }), signal: ctrl.signal });
    const data = await resp.json();
    const t = Array.isArray(data && data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/);
    if (!m) return { err: 'nojson', status: resp.status, usage: data && data.usage };
    const o = JSON.parse(m[0]);
    const opts = (Array.isArray(o.options) ? o.options : []).map((x) => ({ angle: String(x.angle || ''), text: String(x.text || '').replace(/\s+/g, ' ').trim() })).filter((x) => x.text && adLen(x.text, l.key) <= max && !isDangling(x.text)).slice(0, 3);
    return { review: { current: String(o.current || cur || ''), score: Number(o.score) || 0, why: String(o.why || '') }, options: opts, usage: data.usage };
  } catch (e) { return { err: 'exc:' + (e && e.message) }; } finally { clearTimeout(tm); }
}

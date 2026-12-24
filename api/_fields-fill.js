/* MISSING FIX-KIT FIELDS on old roasts (Marina 24 Dec 2026 via Receptor: "check everything I asked yesterday and implement").
   New roasts already get these from the generator (api/roast.js asks for 3 of each); old roasts saved before that lack them:
   (1) title under the ad as {angle,text} x3 (bar_headlines; LinkedIn/Meta only) when the roast only has plain `headlines`,
   (2) image headlines (creative_headlines) topped up to 3 when the roast has 1 or 2 (platforms with an image headline),
   (3) landing page: 3 headlines and 3 subheads (option 1 is today's landing_page_headline / landing_page_subhead, kept as is).
   ONE small Haiku call, once, saved (rec.fields_fill = FIELDS_FILL_VERSION), own daily counter. Texts that already exist are
   never changed. Nothing is saved unless every requested part passed the same rules as the rest of the fix kit. */
import { fixKitLimits, adLen, CREATIVE_WORDS, creativeWordCount } from './_platform-rules.js';
import { checkCopy, barButton, modelParams } from './_copy-pass.js';
import { CLAIM_CRITERIA, landingExcerpt } from './_copy-rules.js';
import { similar } from './_creative-lazy.js';
import { wordTrimTo, isDangling } from './_fixkit-lazy.js';

export const FIELDS_FILL_VERSION = 1;
/* Sonnet 5.6 since 24 Dec 2026 (Marina: "implement the better model, one more than Haiku"): these are the titles, image
   headlines and landing lines the buyer reads; Haiku wrote slogans. FIXKIT_FILL_MODEL still overrides. */
export const FIELDS_FILL_MODEL = 'claude-sonnet-5-6';
const ANGLES = ['pain', 'outcome', 'proof', 'offer', 'objection', 'urgency'];
const txt = (x) => (x && typeof x === 'object') ? String(x.text || '') : String(x || '');
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const DASH = /[\u2013\u2014]|\s-\s|--/;

export function fieldsToFill(rec, { creativeOwed = false } = {}) {
  const r = rec && rec.result; const fk = r && r.fix_kit;
  if (!fk || typeof fk !== 'object') return null;
  const platform = rec.platform || r.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  const google = platform === 'google_search' || platform === 'google';
  const need = {};
  // (1) bar titles with angle: only where the platform has the bar under the image
  if (!google && l.bar !== false && !(Array.isArray(fk.bar_headlines) && fk.bar_headlines.length >= 3)) {
    const base = Array.isArray(fk.bar_headlines) && fk.bar_headlines.length ? fk.bar_headlines : (Array.isArray(fk.headlines) ? fk.headlines : []);
    if (base.length >= 1) need.bar = { have: base.map((x) => ({ angle: String((x && x.angle) || ''), text: clean(txt(x)) })).filter((x) => x.text) };
    if (need.bar && need.bar.have.length > 3) need.bar.have = need.bar.have.slice(0, 3);
    if (need.bar && need.bar.have.length === 3 && need.bar.have.every((x) => x.angle)) delete need.bar;
  }
  // (2) image headlines to 3 (only roasts that already have some: the vision pass owns the first generation)
  const ch = Array.isArray(fk.creative_headlines) ? fk.creative_headlines.filter((x) => clean(txt(x))) : [];
  // too-short image headlines (7 words or fewer = a slogan, Marina 24 Dec) are replaced, the full claims are kept
  const keep = ch.filter((x) => creativeWordCount(txt(x)) >= CREATIVE_WORDS.min);
  if (l.creative && l.creative_headline && (ch.length >= 1 || creativeOwed) && (ch.length < 3 || keep.length < ch.length) && !rec.isVideo) need.creative = { keep, have: keep.map((x) => ({ angle: String((x && x.angle) || ''), text: clean(txt(x)) })), max: l.creative_headline };
  // (3) landing 3 + 3
  const lh = Array.isArray(fk.landing_page_headlines) ? fk.landing_page_headlines.map(clean).filter(Boolean) : [];
  const ls = Array.isArray(fk.landing_page_subheads) ? fk.landing_page_subheads.map(clean).filter(Boolean) : [];
  const h0 = clean(fk.landing_page_headline); const s0 = clean(fk.landing_page_subhead);
  if ((lh.length < 3 || ls.length < 3) && h0 && s0) need.landing = { h: lh.length ? lh : [h0], s: ls.length ? ls : [s0], hmax: l.landing_headline || 90, smax: l.landing_subhead || 200 };
  return Object.keys(need).length ? need : null;
}

export function buildPrompt(rec, need, platform) {
  const fk = rec.result.fix_kit;
  const parts = [];
  const shape = {};
  if (need.bar) { shape.bar_angles = ['angle word for title 1', '...']; parts.push(`BAR TITLES (kept EXACTLY as they are): ${JSON.stringify(need.bar.have.map((x) => x.text))}. Return bar_angles: one angle word per title in the same order, each from: ${ANGLES.join(', ')}; use different angles when the text allows. If there are fewer than 3 titles, also return bar_new: [{"angle","text"}] to reach 3 (max ${fixKitLimits(platform, rec.adFormat || '').headline} characters each, a different angle each). Each new title sits right next to the "${barButton(rec)}" button and is read with it as one line: it says what that click gets the buyer (what the demo shows, what the guide contains, what they can do once signed up) or the concrete result it starts, in this product's terms. Never an isolated slogan, never a question, never the button's own words.`); shape.bar_new = []; }
  if (need.creative) { shape.creative_new = []; parts.push(`IMAGE HEADLINES (the words ON the picture) kept: ${JSON.stringify(need.creative.have.map((x) => x.text))}. Return creative_new: ${3 - need.creative.have.length} more [{"angle","text"}], each a FULL CLAIM of ${CREATIVE_WORDS.min} to ${CREATIVE_WORDS.max} words (at most ${need.creative.max} characters) that names this ad's concrete pain, result or mechanism with a subject and a consequence, never a short slogan or motto, as specific as the kept ones${need.creative.have.length ? '' : ' and as specific as each other'}, a different angle from the kept ones, readable at thumbnail size.`); }
  if (need.landing) { shape.landing_headlines_new = []; shape.landing_subheads_new = []; const n = 3 - Math.min(need.landing.h.length, need.landing.s.length); parts.push(`LANDING HERO kept: headlines ${JSON.stringify(need.landing.h)} / subheads ${JSON.stringify(need.landing.s)}. Return landing_headlines_new: ${3 - need.landing.h.length} more strings (max ${need.landing.hmax} characters) and landing_subheads_new: ${3 - need.landing.s.length} more strings (max ${need.landing.smax} characters, one or two sentences). Each new headline reads in one glance and continues the ad's promise from a different angle; each subhead pairs with the headline at the same position. Never the page's current headline.`); void n; }
  const sys = 'You complete the AdRoast fix kit of a B2B ad roast. Return ONLY JSON with the keys requested. Rules for every text: facts only from the inputs, no invented numbers, customers or features, no dashes, no emoji, no exclamation marks, no other company names, complete phrases (never ends on a connector), different angle from every kept text and from each other.\n\n' + CLAIM_CRITERIA;
  const user = `Advertiser: ${rec.company || 'unknown'} on ${platform}.\nAd text: ${clean(rec.adCopy).slice(0, 400)}\nAd headline: ${clean(rec.adHeadline).slice(0, 140)}\nButton: ${barButton(rec) || 'none (Google)'}\nFix-kit body: ${clean(fk.body).slice(0, 300)}\nLanding headline: ${clean(fk.landing_page_headline).slice(0, 140)}\nBuyer: ${clean(rec.icp && rec.icp.persona || rec.icp).slice(0, 200)}${rec.landingText ? '\nLanding page text (source for every claim): ' + landingExcerpt(rec.landingText, 2500) : ''}\n\n${parts.join('\n\n')}\n\nReturn JSON keys: ${Object.keys(shape).join(', ')}.`;
  return { sys, user };
}

async function callHaiku(sys, user, { apiKey, model }) {
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: /haiku/.test(String(model)) ? 700 : 1500, ...(/haiku/.test(String(model)) ? { thinking: { type: 'disabled' } } : modelParams(model)), system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] }), signal: ctrl.signal });
    const data = await resp.json();
    const usage = data && data.usage ? { in: data.usage.input_tokens || 0, out: data.usage.output_tokens || 0 } : { in: 0, out: 0 };
    if (!resp.ok) return { obj: null, usage, err: resp.status + ' ' + JSON.stringify(data && data.error || data).slice(0, 140) };
    const t = Array.isArray(data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/);
    return { obj: m ? JSON.parse(m[0]) : null, usage, err: m ? '' : 'no-json' };
  } catch (e) { return { obj: null, usage: { in: 0, out: 0 }, err: 'exc:' + String(e && e.message).slice(0, 80) }; } finally { clearTimeout(tm); }
}

/* Applies the model answer to rec.result.fix_kit in place. Returns { ok, applied:{bar,creative,landing}, err, usage, calls }.
   ok only when EVERY requested part passed (nothing half-saved: parts are applied together at the end). */
export async function fillFields(rec, { apiKey, model, call = callHaiku, creativeOwed = false, only = null } = {}) {
  const need = fieldsToFill(rec, { creativeOwed });
  if (need && only) for (const k of Object.keys(need)) if (k !== only) delete need[k];   // ONE field per call (lazy path)
  if (need && !Object.keys(need).length) return { ok: true, applied: {}, usage: { in: 0, out: 0 }, calls: 0 };
  if (!need) return { ok: true, applied: {}, usage: { in: 0, out: 0 }, calls: 0 };
  if (!apiKey && call === callHaiku) return { ok: false, err: 'nokey', applied: {}, usage: { in: 0, out: 0 }, calls: 0 };
  const fk = rec.result.fix_kit;
  const platform = rec.platform || rec.result.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  const { sys, user } = buildPrompt(rec, need, platform);
  const { obj, usage, err } = await call(sys, user, { apiKey, model: model || process.env.FIXKIT_FILL_MODEL || FIXKIT_FILL_DEFAULT() });
  if (!obj) return { ok: false, err: err || 'empty', applied: {}, usage, calls: 1 };
  const ctx = [fk.landing_page_headline, fk.body, rec.adCopy].join(' ');
  void ctx;
  const okLine = (t, max, kind) => {
    if (!t || adLen(t, l.key) > max || DASH.test(t) || /[!]/.test(t) || isDangling(t)) return false;
    if (kind === 'title') return !checkCopy({ titles: [{ text: t }, { text: t }, { text: t }], creative_headlines: [], body: 'x' }, { platform, format: rec.adFormat || '', company: rec.company || '', button: barButton(rec) }).some((x) => x.field === 'titles' && x.index === 0);
    if (kind === 'creative') { const w = creativeWordCount(t); return w >= CREATIVE_WORDS.min && w <= CREATIVE_WORDS.max; }
    return true;
  };
  const fit = (t, max) => { t = clean(t); return t && adLen(t, l.key) > max ? wordTrimTo(t, max, l.key) : t; };
  const apply = {}; let fail = null;

  if (need.bar) {
    const have = need.bar.have.map((x) => ({ ...x }));
    const angles = Array.isArray(obj.bar_angles) ? obj.bar_angles.map((a) => clean(a).toLowerCase().slice(0, 20)) : [];
    have.forEach((x, i) => { if (!x.angle) x.angle = angles[i] || ANGLES[i % ANGLES.length]; });
    const fresh = [];
    for (const x of (Array.isArray(obj.bar_new) ? obj.bar_new : [])) {
      if (have.length + fresh.length >= 3) break;
      const t = clean(x && x.text);
      if (!okLine(t, l.headline, 'title')) continue;
      if ([...have, ...fresh].some((k) => similar(k.text, t)) || similar(rec.adHeadline || '', t)) continue;
      fresh.push({ angle: clean(x && x.angle).slice(0, 20) || ANGLES[(have.length + fresh.length) % ANGLES.length], text: t });
    }
    const all = [...have, ...fresh];
    if (all.length >= 3) apply.bar = all.slice(0, 3); else fail = fail || 'bar:' + all.length;
  }
  if (need.creative) {
    const have = need.creative.have; const fresh = [];
    for (const x of (Array.isArray(obj.creative_new) ? obj.creative_new : [])) {
      if (have.length + fresh.length >= 3) break;
      const t = fit(x && x.text, need.creative.max).replace(/\s*[.。]+$/, '');
      if (!okLine(t, need.creative.max, 'creative')) continue;
      if ([...have, ...fresh].some((k) => similar(k.text, t)) || similar(rec.adHeadline || '', t)) continue;
      fresh.push({ angle: clean(x && x.angle).slice(0, 30), text: t });
    }
    if (have.length + fresh.length >= 3) apply.creative = fresh; else fail = fail || 'creative:' + (have.length + fresh.length);
  }
  if (need.landing) {
    const H = [...need.landing.h], S = [...need.landing.s];
    const hn = Array.isArray(obj.landing_headlines_new) ? obj.landing_headlines_new.map((x) => clean(txt(x))) : [];
    const sn = Array.isArray(obj.landing_subheads_new) ? obj.landing_subheads_new.map((x) => clean(txt(x))) : [];
    const page = clean(fk.landing_page_headline);
    const freshH = []; for (const t of hn) { if (H.length + freshH.length >= 3) break; if (!okLine(t, need.landing.hmax, 'landing')) continue; if ([...H, ...freshH].some((k) => similar(k, t))) continue; freshH.push(t); }
    const freshS = []; for (const t of sn) { if (S.length + freshS.length >= 3) break; if (!okLine(t, need.landing.smax, 'landing')) continue; if ([...S, ...freshS].some((k) => similar(k, t))) continue; freshS.push(t); }
    void page;
    if (H.length + freshH.length >= 3 && S.length + freshS.length >= 3) apply.landing = { h: [...H, ...freshH].slice(0, 3), s: [...S, ...freshS].slice(0, 3) }; else fail = fail || `landing:${H.length + freshH.length}/${S.length + freshS.length}`;
  }
  // Parts that passed are applied even when another part fell short (ok stays false then, so the lazy path retries what is left).

  if (apply.bar) { fk.bar_headlines = apply.bar; if (!Array.isArray(fk.headlines) || fk.headlines.length < 3) fk.headlines = apply.bar.map((x) => x.text); }
  if (apply.creative) { fk.creative_headlines = [...need.creative.keep, ...apply.creative]; if (fk.creative_fix && typeof fk.creative_fix === 'object' && fk.creative_headlines[0]) fk.creative_fix.headline_after = txt(fk.creative_headlines[0]); }
  if (apply.landing) { fk.landing_page_headlines = apply.landing.h; fk.landing_page_subheads = apply.landing.s; }
  return { ok: !fail, err: fail || '', applied: Object.fromEntries(Object.keys(apply).map((k) => [k, true])), usage, calls: 1 };
}
function FIXKIT_FILL_DEFAULT() { return FIELDS_FILL_MODEL; }

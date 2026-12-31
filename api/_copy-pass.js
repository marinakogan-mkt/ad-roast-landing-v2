/* COPY PASS (Marina, voice 21 Dec 2026; ped-1221-fixkit-ad-body-truncado-titulos-modelo and
   ped-1221-ad-body-limite-ver-mas-miercoles). Writes the three pieces of ad copy she found weak, from the
   POSITIONING the roast already worked out, instead of from the ad's words:
     - titles: the line under the image next to the button (LinkedIn, Meta) or the text headlines (Google);
     - creative_headlines: the words ON the image (only when the ad has an image to rewrite);
     - body: the ad's paragraph, written COMPLETE inside the part the buyer sees BEFORE "see more"
       (fixKitLimits(...).body: LinkedIn 150 to 300 target with the hook in the first 150, hard cap 3000, measured
       23 Dec 2026 on 71 real ads, median 243; Meta 125; Google 90 hard). Never cut: a body that does not fit is
       rewritten, and if the rewrite still fails only whole sentences are kept.
   Each option carries one line ("improves") naming the roast dimension it fixes.
   One call, no image, no thinking, short output. It only replaces those fields: scores, issues, landing
   critique, experiments and next steps are never touched. Pure helpers are exported for the offline test. */
import { CLAIM_CRITERIA, TITLE_RULE, CREATIVE_RULE, BODY_RULE, examplesBlock, barButton, titleVsButton, barTitleProblem, landingExcerpt, COPY_RULES_VERSION, bodyMin, bodyWeakEnd, bodyNumbersNotInSource } from './_copy-rules.js';
export { bodyMin, BODY_TARGET_MIN } from './_copy-rules.js';
export { barButton, titleVsButton } from './_copy-rules.js';
import { fixKitLimits, adLen, brandsIn, copySimilarity, familyItems, normalizeFixKitFamilies, CREATIVE_WORDS, creativeWordCount } from './_platform-rules.js';

export const COPY_PASS_VERSION = 1;
/* Sonnet 5.5 by default (Marina, 25 Dec 2026, card adroast-1223-miercoles option 2). Before: Opus 5.5, because on the
   23 Dec test Sonnet 5 invented counts ("five tools"). Sonnet 5.5 was tested on 5 real roasts (monday, Databricks,
   Mailchimp, Upwork, Cato) with the same prompt and the no-invention guard (bodyNumbersNotInSource + RULES).
   Sonnet 5 stays the fallback on an API error. */
export const COPY_MODEL_DEFAULT = 'claude-sonnet-5-5';
export const COPY_MODEL_FALLBACK = 'claude-sonnet-5';
/* Opus 5.5 rejects thinking:disabled (400): thinking is omitted and effort set low. Sonnet 5 takes disabled. */
export function modelParams(model) {
  return /opus-5-[56]|sonnet-5-[56]|fable/.test(String(model)) ? { output_config: { effort: 'low' } } : { thinking: { type: 'disabled' } };
}

const DASH = /[\u2013\u2014]/;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;
const CONNECTOR_END = /\b(a|an|the|and|or|but|of|to|for|with|at|by|from|as|into|than|your|our|their|its|so|that|because|while|which|when|where|who|plus|via|per|yet|is|are|will|can)$/i;

const txt = (x) => (x && typeof x === 'object') ? String(x.text || '') : String(x || '');

/* A body is complete when it ends a sentence (. ! ?, optionally followed by a closing quote or bracket)
   and its last word is not a connector. Catches every cut seen in saved roasts ('health, so',
   "Skills feature", 'with triggers', 'so every'). */
export function bodyComplete(t) {
  t = String(t || '').trim();
  if (!t) return false;
  if (!/[.!?]["'\u201d\u2019)\]]*$/.test(t)) return false;
  const core = t.replace(/[.!?"'\u201d\u2019)\]]+$/, '').trim();
  return !CONNECTOR_END.test(core);
}

/* What a saved body owes: 'cut' (ends mid-sentence), 'over' (longer than what shows before "see more"),
   'format' (line breaks or emoji eat the visible lines), 'short' (under the platform's minimum, LinkedIn 130), or '' when it is fine. */
/* Largest body that still shows whole before the feed's "see more" (LinkedIn 150, Meta 125, Google 90). */
/* 24 Dec 17:50 (Marina via coordinator): LinkedIn bodies use the room up to 180; the hook rule is that the FIRST sentence
   ends inside the first 150 characters, so the message is read before "see more". */
export function bodyMax(l) { return l.body || l.body_hook || Infinity; }
export function firstSentenceLen(t, key) { const m = String(t || '').trim().match(/^.*?[.!?](?=\s|$)/); return m ? adLen(m[0], key) : adLen(String(t || ''), key); }

export function bodyProblem(body, platform, format, ctx) {
  const t = String(body || '').trim();
  if (!t) return '';
  const l = fixKitLimits(platform, format);
  if (!bodyComplete(t)) return 'cut';
  if (l.body && adLen(t, l.key) > l.body) return 'over';
  if (l.body_hook && firstSentenceLen(t, l.key) > l.body_hook) return 'hook'; // 24 Dec: between the see-more cut (LinkedIn 150) and the 180 cap the message is cut by "see more" (roast a4864c28, 163 chars)
  if (/\n/.test(t) || EMOJI.test(t)) return 'format';
  if (ctx && brandsIn(t, { company: ctx.company || '', knownBrands: ctx.knownBrands || [] }).length) return 'brand'; // 24 Dec: a saved body that names another company/product/list (Dropbox 2597ba0b: ChatGPT, Claude, Gemini) is rewritten once
  if (bodyMin(l) && adLen(t, l.key) < bodyMin(l)) return 'short'; // LinkedIn 130-180 (Marina 23 Dec): a shorter saved body is rewritten once on open
  return '';
}

/* Keep whole sentences while they fit; '' when not even the first one does. Never cuts inside a sentence. */
export function fitWholeSentences(t, max, key) {
  const parts = String(t || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  let acc = '';
  for (const s of parts) {
    const next = acc ? acc + ' ' + s : s;
    if (adLen(next, key) > max) break;
    acc = next;
  }
  return bodyComplete(acc) ? acc : '';
}

/* The roast's own findings, compact: what the copy must start from. */
export function roastBrief(rec) {
  const r = rec.result || {};
  const fk = r.fix_kit || {};
  const btn = barButton(rec);
  const lp = r.landing_page_roast || {};
  const mm = r.ad_landing_mismatch || {};
  const dims = (Array.isArray(r.issues) ? r.issues : []).map((i) => `- ${i.title || i.category} ${i.score}/10: ${String(i.explanation || '').slice(0, 220)}`).join('\n');
  const job = r.ad_job && r.ad_job.label ? `${r.ad_job.label}${r.ad_job.dims ? ' (' + Object.entries(r.ad_job.dims).map(([k, v]) => k + ' ' + v).join(', ') + ')' : ''}` : '';
  const oldTitles = familyItems(/google/i.test(rec.platform || '') ? fk.headlines : (fk.bar_headlines || fk.headlines)).map((x) => x.text);
  const disc = (Array.isArray(mm.disconnects) ? mm.disconnects : []).map((d) => `- ${d.problem}: ${d.fix}`).join('\n');
  return [
    `Advertiser: ${rec.company || 'unknown'}`,
    `Buyer (ICP): ${String(rec.icp || '').slice(0, 500)}`,
    r.icp_mismatch ? `Buyer fit read: ${r.icp_mismatch}` : '',
    job ? `Ad job: ${job}` : '',
    `Ad text today: ${String(rec.adCopy || '').slice(0, 700)}`,
    rec.adHeadline ? `Title today (under the image): ${rec.adHeadline}` : '',
    btn ? `BUTTON next to the title: "${btn}"${rec.adCta ? ' (the button the ad really runs)' : ''}` : '',
    fk.button_cta_reason ? `Why that button: ${String(fk.button_cta_reason).slice(0, 200)}` : '',
    fk.creative_fix && fk.creative_fix.headline_before ? `Headline on the image today: ${fk.creative_fix.headline_before}` : '',
    `Overall ad score: ${r.overall_score}/10`,
    `Dimensions the roast scored:\n${dims}`,
    `Landing page ${lp.overall_score}/10. Headline: ${String(lp.headline_feedback || '').slice(0, 220)} CTA: ${String(lp.cta_feedback || '').slice(0, 200)} Trust: ${String(lp.trust_feedback || '').slice(0, 200)}`,
    `Ad to landing match ${mm.alignment_score}/10: ${String(mm.verdict || '').slice(0, 260)}`,
    disc ? `Disconnects:\n${disc}` : '',
    rec.landingText ? `LANDING PAGE TEXT (the source for every claim; quote its nouns):\n${landingExcerpt(rec.landingText)}` : 'LANDING PAGE TEXT: not available; use only the ad, the landing critique above and the roast findings.',
    oldTitles.length ? `Titles already proposed (do not repeat their key words): ${oldTitles.join(' | ')}` : '',
    fk.landing_page_headline ? `Landing headline already proposed (do not repeat): ${fk.landing_page_headline}` : '',
  ].filter(Boolean).join('\n');
}

const SYSTEM = `You write the ad copy of an AdRoast fix kit: the title, the headline on the image and the ad body. You start from POSITIONING and the landing page text, never by rewording the ad's own lines.

STEP 1, POSITIONING (internal, but return it): two lines covering buyer (the role), pain (concrete, in the buyer's words, what goes wrong for them), promise (what the product makes true for them), proof gap (what the ad claims without proof and which real proof the inputs contain, if any) and mismatch (what the landing page does differently from the ad).

${CLAIM_CRITERIA}

${examplesBlock()}

STEP 2, COPY that follows from the positioning and the SHARED CRITERION, and fixes the lowest dimensions the roast scored:
- ${TITLE_RULE}
- ${CREATIVE_RULE}
- ${BODY_RULE}
- every option carries "improves": one line (max 14 words) that starts with the name of the dimension it lifts and its score today, e.g. "Benefit specificity 5/10: names the three things the view shows."

RULES: use only facts in the inputs (never invent numbers, counts like "five tools", customers, quotes, awards or features). A "proof" angle needs real proof from the inputs (a number, a named exec, the page's own stat); with none, the product itself is the proof (what the buyer will see in the demo or the view), never "built for X" or "trusted by teams". Every option is specific to THIS buyer and THIS product: a line that would fit another vendor fails. Never name another company, product, customer, partner, competitor, analyst firm or ranking list; the advertiser's own name and products are fine. Write in the ad's language. Sentence case. No em dashes or en dashes. No cliches: unlock, supercharge, seamless, game-changer, revolutionize, next level, playbook, "from X to Y", "stop X, start Y". If a line could belong to any vendor in the category, rewrite it sharper. Count the characters of every string before you answer.

If the landing page text is missing, garbled or looks like script code, ignore it and still answer: use only the ad text and the roast findings, and invent nothing to fill the gap. Never ask a question and never write anything outside the JSON.

Return ONLY JSON: {"positioning": "two lines", "titles": [{"angle": "", "text": "", "gives": "LinkedIn/Meta: what the click on the button gives, max 8 words", "source": "the landing or ad phrase the claim rests on", "improves": ""}, x3], "creative_headlines": [{"angle": "", "text": "", "improves": ""}, x3] or null when told there is no image, "body": {"text": "", "improves": ""}}`;

function limitsLine(l, withCreative) {
  const google = l.key.startsWith('google');
  return [
    `titles: max ${l.headline} characters each (aim for ${Math.floor(l.headline * 0.9)} or fewer)${google ? ' (Google headline)' : ' (the line under the image)'}`,
    withCreative ? `creative_headlines: max ${l.creative_headline} characters each` : 'creative_headlines: null (no image to rewrite)',
    l.body_min
      ? `body: ${bodyMin(l)} to ${bodyMax(l)} characters INCLUDING spaces (use the room: aim for ${bodyMax(l) - 15} to ${bodyMax(l) - 3}), complete sentences, never cut; the FIRST sentence ends inside the first ${l.body_hook || 150} characters (${l.key === 'linkedin' ? 'LinkedIn cuts there with "see more"' : 'the feed cuts there'}); not shorter than the ad it replaces unless that one rambles`
      : `body: max ${l.body} characters INCLUDING spaces (aim for ${Math.floor(l.body * 0.85)} to ${l.body - 5}); ${l.key === 'meta' ? 'Meta shows about this much in the feed before "see more"' : 'one Google description, no "see more"'}`,
  ].join('\n');
}

/* Violations of the copy rules, deterministic. */
export function checkCopy(out, { platform, format, company = '', knownBrands = [], withCreative = false, avoid = [], button = '', source = '' } = {}) {
  const l = fixKitLimits(platform, format);
  const v = [];
  const titles = familyItems(out && out.titles);
  const creative = withCreative ? familyItems(out && out.creative_headlines) : [];
  const body = String(out && out.body && (out.body.text || out.body) || '').trim();
  const bad = (field, i, why) => v.push({ field, index: i, why });
  if (titles.length < 3) bad('titles', -1, `needs 3 options, got ${titles.length}`);
  if (withCreative && creative.length < 3) bad('creative_headlines', -1, `needs 3 options, got ${creative.length}`);
  const lineRules = (field, arr, max) => arr.forEach((x, i) => {
    const t = x.text;
    if (adLen(t, l.key) > max) bad(field, i, `${adLen(t, l.key)} chars, max ${max}`);
    if (DASH.test(t) || EMOJI.test(t)) bad(field, i, 'has a dash or emoji');
    if (brandsIn(t, { company, knownBrands }).length) bad(field, i, 'names another company');
    if (CONNECTOR_END.test(t.replace(/[.!?]+$/, '').trim())) bad(field, i, 'ends mid-phrase');
  });
  lineRules('titles', titles, l.headline);
  if (!l.key.startsWith('google')) titles.forEach((x, i) => { const w = barTitleProblem(x.text, { platform, format, button }); if (w && !/ chars, max /.test(w)) bad('titles', i, w); });
  lineRules('creative_headlines', creative, l.creative_headline || 76);
  creative.forEach((x, i) => { const w = creativeWordCount(x.text); if (w < CREATIVE_WORDS.min) bad('creative_headlines', i, `${w} words, a slogan: write a full claim of ${CREATIVE_WORDS.min} to ${CREATIVE_WORDS.max} words naming the concrete pain or result`); else if (w > CREATIVE_WORDS.max) bad('creative_headlines', i, `${w} words, max ${CREATIVE_WORDS.max}`); });
  if (!body) bad('body', -1, 'missing');
  else {
    if (adLen(body, l.key) > bodyMax(l)) bad('body', -1, `${adLen(body, l.key)} chars, max ${bodyMax(l)}`);
    if (l.body_hook && firstSentenceLen(body, l.key) > l.body_hook) bad('body', -1, `first sentence ends at ${firstSentenceLen(body, l.key)} chars: it must end inside the first ${l.body_hook} (see more)`);
    if (bodyMin(l) && adLen(body, l.key) < bodyMin(l)) bad('body', -1, `${adLen(body, l.key)} chars, min ${bodyMin(l)} (too short: use the room up to ${bodyMax(l)}, the first sentence inside ${l.body_hook || 150})`);
    if (!bodyComplete(body)) bad('body', -1, 'does not end a complete sentence');
    if (/\n/.test(body) || EMOJI.test(body) || DASH.test(body) || /#\w/.test(body) || /!/.test(body)) bad('body', -1, 'line break, emoji, dash, hashtag or exclamation');
    if (brandsIn(body, { company, knownBrands }).length) bad('body', -1, 'names another company');
    { const w = bodyWeakEnd(body); if (w) bad('body', -1, w); }
    { const w = bodyNumbersNotInSource(body, source); if (w) bad('body', -1, w); }
  }
  // Sameness: titles vs titles, titles vs image headlines (new and today), and vs the lines to avoid.
  const pool = [...titles.map((x, i) => ({ f: 'titles', i, t: x.text })), ...creative.map((x, i) => ({ f: 'creative_headlines', i, t: x.text }))];
  for (let a = 0; a < pool.length; a++) {
    for (let b = a + 1; b < pool.length; b++) {
      if (copySimilarity(pool[a].t, pool[b].t, company)) { bad(pool[b].f, pool[b].i, `repeats "${pool[a].t}"`); break; }
    }
    for (const t of avoid) if (t && copySimilarity(pool[a].t, t, company) === 'same') bad(pool[a].f, pool[a].i, `is the same as an existing line "${t}"`);
  }
  return v;
}

async function callModel(system, user, { apiKey, model, maxTokens = 3000, timeoutMs = 25000 }) {
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, ...modelParams(model), system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: user }] }),
      signal: ctrl.signal,
    });
    const data = await r.json();
    const usage = data && data.usage ? { in: data.usage.input_tokens || 0, out: data.usage.output_tokens || 0 } : { in: 0, out: 0 };
    if (!data || data.error || data.stop_reason === 'refusal') return { obj: null, usage, err: data && data.error ? String(data.error.type || 'error') : (data && data.stop_reason) || 'empty' };
    const t = Array.isArray(data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/);
    return { obj: m ? JSON.parse(m[0]) : null, usage, err: m ? '' : 'no-json' };
  } catch (e) {
    return { obj: null, usage: { in: 0, out: 0 }, err: 'exc:' + String(e && e.message).slice(0, 60) };
  } finally { clearTimeout(tm); }
}

/* Full pass: titles + creative headlines (when owed) + body. Returns { ok, out, violations, usage, calls }.
   out is already cleaned: options that still break a rule after the one retry are dropped, and the body is
   either complete and within the budget or '' (the caller then keeps what it had, never a cut text). */
const BODY_SYSTEM = `You rewrite ONLY the ad body (primary text) of an AdRoast fix kit.

${CLAIM_CRITERIA}

${BODY_RULE}

ONE paragraph, no line breaks, no blank lines, no list or one-sentence-per-line stacking. The fact first, then the mechanism and its result, complete sentences ending with a period, the whole message inside the character budget given (it is what shows before the platform's "see more"). Use only facts from the inputs, never invent numbers, customers or features. No dashes, emoji, hashtags, exclamation marks or other company names. Return ONLY JSON: {"body": {"text": "", "improves": ""}}`;

/* Body only (lazy re-roast of old roasts, Marina 23 Dec 2026): one small call, cheapest model that passes. */
export async function bodyOnlyPass(rec, { apiKey, model, call = callModel } = {}) {
  const platform = rec.platform || 'linkedin';
  const format = rec.adFormat || '';
  const l = fixKitLimits(platform, format);
  model = model || (typeof process !== 'undefined' && process.env && process.env.FIXKIT_BODY_MODEL) || 'claude-sonnet-5-6';
  const knownBrands = Array.isArray(rec.result && rec.result.named_third_parties) ? rec.result.named_third_parties : [];
  const dims = (Array.isArray(rec.result && rec.result.issues) ? rec.result.issues : []).map((i) => `- ${i.title} ${i.score}/10`).join('\n');
  const user = `Platform: ${platform}\nBudget: ${bodyMin(l) ? bodyMin(l) + ' to ' : 'max '}${bodyMax(l)} characters including spaces (use the room); the first sentence ends inside the first ${l.body_hook || l.body}.\nAdvertiser: ${rec.company || ''}\nBuyer: ${String(rec.icp || '').slice(0, 300)}\nAd text today: ${String(rec.adCopy || '').slice(0, 600)}\nTitle today: ${rec.adHeadline || ''}\nScores:\n${dims}\nButton: ${barButton(rec) || 'none'}\nCurrent fix-kit body (too long, too short or badly formatted): ${String((rec.result && rec.result.fix_kit && rec.result.fix_kit.body) || '').slice(0, 600)}${rec.landingText ? '\n\nLANDING PAGE TEXT (the source for every claim; quote its nouns):\n' + landingExcerpt(rec.landingText) : ''}`;
  const usage = { in: 0, out: 0 }; let calls = 0; let body = '';
  let last = ''; let lastWhy = '';
  for (let k = 0; k < 3 && !body; k++) {
    const again = k ? `\n\nYOUR LAST BODY: ${last}\nIT FAILED: ${lastWhy || 'empty or not JSON'}. Write it again, ${bodyMin(l)} to ${bodyMax(l)} characters counted with spaces, one paragraph${l.body_hook ? ', first sentence inside ' + l.body_hook + ' characters' : ''}${bodyMin(l) && last && adLen(last, l.key) < bodyMin(l) ? `; it is ${bodyMin(l) - adLen(last, l.key)} or more characters short: add one concrete sentence, from the landing, on what the button gives` : ''}.` : '';
    const res = await call(BODY_SYSTEM, user + again, { apiKey, model, maxTokens: 1200 });
    calls++; usage.in += res.usage.in; usage.out += res.usage.out;
    const t = String(res.obj && res.obj.body && (res.obj.body.text || res.obj.body) || '').replace(/\s*\n+\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) { lastWhy = res.err || 'empty'; continue; }
    const v = checkCopy({ titles: [], body: t }, { platform, format, company: rec.company, knownBrands, source: rec.landingText ? rec.landingText + ' ' + (rec.adCopy || '') : '' }).filter((x) => x.field === 'body');
    if (!v.length) { body = t; } else { last = t; lastWhy = v.map((x) => x.why).join('; '); }
  }
  return { ok: !!body, out: { body, body_why: '' }, usage, calls, model };
}

export async function copyPass(rec, { apiKey, model, withCreative = null, call = callModel } = {}) {
  const platform = rec.platform || 'linkedin';
  const format = rec.adFormat || '';
  const l = fixKitLimits(platform, format);
  const fk = (rec.result && rec.result.fix_kit) || {};
  model = model || (typeof process !== 'undefined' && process.env && process.env.FIXKIT_COPY_MODEL) || COPY_MODEL_DEFAULT;
  if (withCreative == null) withCreative = !!l.creative && (Array.isArray(fk.creative_headlines) && fk.creative_headlines.length > 0 || !!(fk.creative_fix && fk.creative_fix.headline_before));
  const knownBrands = Array.isArray(rec.result && rec.result.named_third_parties) ? rec.result.named_third_parties : [];
  const avoid = [fk.creative_fix && fk.creative_fix.headline_before, rec.adHeadline, fk.landing_page_headline].filter(Boolean);
  const user = `Platform: ${platform}\nLIMITS:\n${limitsLine(l, withCreative)}\n\nROAST:\n${roastBrief(rec)}`;
  const usage = { in: 0, out: 0 };
  let calls = 0;
  let res = await call(SYSTEM, user, { apiKey, model });
  if (res.obj && res.obj.body) { const bt = String(res.obj.body.text || res.obj.body || ''); if (res.obj.body.text !== undefined) res.obj.body.text = bt.replace(/\s*\n+\s*/g, ' '); else res.obj.body = bt.replace(/\s*\n+\s*/g, ' '); }
  calls++; usage.in += res.usage.in; usage.out += res.usage.out;
  if (!res.obj && model !== COPY_MODEL_FALLBACK) { // API error or refusal: one try on the fallback model
    model = COPY_MODEL_FALLBACK;
    res = await call(SYSTEM, user, { apiKey, model });
    calls++; usage.in += res.usage.in; usage.out += res.usage.out;
  }
  let out = res.obj;
  if (!out) return { ok: false, err: res.err, usage, calls };
  let v = checkCopy(out, { platform, format, company: rec.company, knownBrands, withCreative, avoid, button: barButton(rec), source: rec.landingText ? rec.landingText + ' ' + (rec.adCopy || '') : '' });
  if (v.length) {
    const fixList = v.map((x) => `- ${x.field}${x.index >= 0 ? '[' + x.index + ']' : ''}: ${x.why}`).join('\n');
    const retry = await call(SYSTEM, `${user}\n\nYOUR LAST ANSWER:\n${JSON.stringify(out)}\n\nIT BREAKS THESE RULES, rewrite only those items and return the whole JSON again:\n${fixList}`, { apiKey, model });
    calls++; usage.in += retry.usage.in; usage.out += retry.usage.out;
    if (retry.obj) { out = retry.obj; v = checkCopy(out, { platform, format, company: rec.company, knownBrands, withCreative, avoid, button: barButton(rec), source: rec.landingText ? rec.landingText + ' ' + (rec.adCopy || '') : '' }); }
  }
  // Clean: drop options still broken, body whole-sentences or ''.
  const badIdx = (f) => new Set(v.filter((x) => x.field === f).map((x) => x.index));
  const keep = (f, arr) => { const b = badIdx(f); return b.has(-1) && arr.length < 1 ? [] : arr.filter((_, i) => !b.has(i)); };
  const clean = (arr) => (Array.isArray(arr) ? arr : []).map((x) => ({ angle: String(x && x.angle || '').trim(), text: txt(x).replace(/\s+/g, ' ').trim(), why: String(x && (x.improves || x.why) || '').trim() })).filter((x) => x.text);
  const titles = keep('titles', clean(out.titles));
  const creative = withCreative ? keep('creative_headlines', clean(out.creative_headlines)) : [];
  let body = String(out.body && (out.body.text || out.body) || '').replace(/\s+/g, ' ').trim();
  if (badIdx('body').size) body = fitWholeSentences(body, bodyMax(l), l.key);
  return {
    ok: titles.length > 0 || creative.length > 0 || !!body,
    out: { positioning: String(out.positioning || '').trim(), titles, creative_headlines: creative, body, body_why: body ? String(out.body && out.body.improves || '').trim() : '' },
    violations: v, usage, calls, model,
  };
}

/* Acronyms keep their capitals (Marina 23 Dec 2026: the After image said "Your ai vulnerabilities"). A word written in
   lower case or Title case that is a known acronym, or that appears in capitals (2 to 5 letters) in the roast's own
   text (ad copy, landing, earlier headline), is written the way the source writes it. */
const KNOWN_ACR = { ai: 'AI', api: 'API', apis: 'APIs', saas: 'SaaS', ciso: 'CISO', cisos: 'CISOs', cve: 'CVE', cves: 'CVEs', sdk: 'SDK', sdks: 'SDKs', roi: 'ROI', pdf: 'PDF', pdfs: 'PDFs', sso: 'SSO', mfa: 'MFA', iam: 'IAM', crm: 'CRM', b2b: 'B2B', b2c: 'B2C', llm: 'LLM', llms: 'LLMs', siem: 'SIEM', edr: 'EDR', xdr: 'XDR', sast: 'SAST', dast: 'DAST', sbom: 'SBOM', devsecops: 'DevSecOps', appsec: 'AppSec', mitre: 'MITRE', gdpr: 'GDPR', soc2: 'SOC 2' };
/* Everyday words that are also acronyms: an ad that mentions IT must not turn "put it in Jira" into "put IT in Jira" (30 Dec 2026). */
const COMMON_WORDS = new Set(['it', 'us', 'or', 'in', 'on', 'as', 'so', 'am', 'pm', 'an', 'at', 'be', 'by', 'do', 'go', 'if', 'is', 'me', 'my', 'no', 'of', 'to', 'up', 'we', 'all', 'and', 'are', 'for', 'get', 'new', 'not', 'now', 'the', 'who', 'you', 'your', 'free', 'more', 'with']);
export function fixAcronyms(text, ctx = '') {
  const t = String(text || ''); if (!t) return t;
  const fromCtx = {};
  for (const m of String(ctx || '').matchAll(/\b[A-Z][A-Za-z]?[A-Z]{1,4}s?\b|\b[A-Z]{2,5}s?\b/g)) fromCtx[m[0].toLowerCase()] = m[0];
  return t.replace(/\b[A-Za-z][A-Za-z0-9]{1,8}\b/g, (w) => {
    const k = w.toLowerCase(); if (COMMON_WORDS.has(k)) return w; const want = fromCtx[k] || KNOWN_ACR[k];
    return want && w !== want && (w === k || w === k.charAt(0).toUpperCase() + k.slice(1)) ? want : w;
  });
}

/* RULE (Marina, 23 Dec 2026): the title under the creative must never be the headline written INSIDE the image
   (or a near copy of it). Applied with no model call on every fix kit we serve or save: titles that repeat the
   image's own headline (today's, or any new image headline) are moved behind the ones that do not, so the first
   title, the one shown under the creative, is always different. If every title repeats it, nothing is changed.
   Returns true when the order changed. */
export function distinctTitleFromImage(fk, company = '') {
  if (!fk || typeof fk !== 'object') return false;
  const imgLines = [fk.creative_fix && fk.creative_fix.headline_before, fk.creative_fix && fk.creative_fix.headline_after,
    ...(Array.isArray(fk.creative_headlines) ? fk.creative_headlines.map(txt) : [])].map((x) => String(x || '').trim()).filter(Boolean);
  if (!imgLines.length) return false;
  const clash = (t) => imgLines.some((h) => copySimilarity(txt(t), h, company));
  let changed = false;
  for (const key of ['bar_headlines', 'headlines']) {
    const arr = fk[key];
    if (!Array.isArray(arr) || arr.length < 2 || !clash(arr[0])) continue;
    const ok = arr.filter((x) => !clash(x)); const bad = arr.filter((x) => clash(x));
    if (!ok.length) continue;
    const next = [...ok, ...bad];
    const idxOf = (x) => arr.indexOf(x);
    fk[key] = next;
    for (const side of ['headline_angles', 'headline_whys']) {
      if (key === 'headlines' && Array.isArray(fk[side]) && fk[side].length === arr.length) fk[side] = next.map((x) => fk[side][idxOf(x)]);
    }
    changed = true;
  }
  return changed;
}

/* Puts a copy pass result into the fix kit. Only the copy fields change; a field the pass could not write
   keeps its previous value (unless that value is itself a cut body, which is then emptied rather than
   shown cut). Returns the list of fields replaced. */
export function applyCopyPass(fk, res, { platform, format } = {}) {
  const changed = [];
  if (!fk || !res || !res.ok) return changed;
  const o = res.out;
  const google = /google|youtube/i.test(String(platform || ''));
  if (o.titles.length >= 2) {
    if (google) { fk.headlines = o.titles.map((x) => x.text); fk.headline_angles = o.titles.map((x) => x.angle); fk.headline_whys = o.titles.map((x) => x.why); }
    else { fk.bar_headlines = o.titles.map((x) => ({ angle: x.angle, text: x.text, why: x.why })); fk.bar_rules = COPY_RULES_VERSION; }
    changed.push('titles');
  }
  if (o.creative_headlines.length >= 2) {
    fk.creative_headlines = o.creative_headlines.map((x) => ({ angle: x.angle, text: x.text, why: x.why }));
    if (!fk.creative_fix || typeof fk.creative_fix !== 'object') fk.creative_fix = { headline_before: '', overlay_after: '', why: '' };
    fk.creative_fix.headline_after = o.creative_headlines[0].text;
    changed.push('creative_headlines');
  }
  if (o.body) { fk.body = o.body; fk.body_why = o.body_why || ''; changed.push('body'); }
  else if (fk.body && !bodyComplete(fk.body)) { fk.body = ''; fk.needs_rewrite = true; }
  if (o.positioning) fk.positioning = o.positioning;
  fk.copy_pass = COPY_PASS_VERSION;
  try { distinctTitleFromImage(fk); } catch (e) {}
  try { const ctx = [fk.creative_fix && fk.creative_fix.headline_before, fk.landing_page_headline, fk.landing_page_subhead, fk.body].join(' '); const fx = (x) => (x && typeof x === 'object') ? { ...x, text: fixAcronyms(x.text, ctx) } : fixAcronyms(x, ctx); for (const k of ['bar_headlines', 'headlines', 'creative_headlines']) if (Array.isArray(fk[k])) fk[k] = fk[k].map(fx); if (fk.body) fk.body = fixAcronyms(fk.body, ctx); } catch (e) {}
  try { normalizeFixKitFamilies(fk, { platform, format }); } catch (e) {}
  // normalize keeps {angle,text}; put the per-option line back.
  if (!google && Array.isArray(fk.bar_headlines) && changed.includes('titles')) fk.bar_headlines = fk.bar_headlines.map((x, i) => ({ ...x, why: (o.titles[i] || {}).why || '' }));
  if (Array.isArray(fk.creative_headlines) && changed.includes('creative_headlines')) fk.creative_headlines = fk.creative_headlines.map((x, i) => ({ ...x, why: (o.creative_headlines[i] || {}).why || '' }));
  return changed;
}

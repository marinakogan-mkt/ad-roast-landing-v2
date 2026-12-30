// Creative (image) headline options for a saved roast that has none. Marina, 20 Dec 2026, voice
// ~14:20 Saigon: "there are no new headlines for the creatives yet in the fix for any roast" and yes to
// generating 3 options for every roast that does not carry them (lazy, one small call, saved, capped).
//
// Runs when a roast is OPENED (api/roast-view.js), once per roast: the result is saved on the record,
// so it never runs again. Live product feature => the paid product API (not Max). Scores and every other
// field stay untouched. Options come from the roast's own findings (ad copy, headline, CTA, the visual
// description and the roast's visual/headline critique), never from outside facts.
import { fixKitLimits, adLen, brandsIn, CREATIVE_WORDS, creativeWordCount } from './_platform-rules.js';
import { wordTrimTo, isDangling } from './_fixkit-lazy.js';
import { bodyComplete, fitWholeSentences, fixAcronyms, checkCopy } from './_copy-pass.js';
import { barButton, CLAIM_CRITERIA, IMAGE_HEADLINE_STYLE, landingExcerpt } from './_copy-rules.js';

export const CREATIVE_MODEL_DEFAULT = 'claude-sonnet-5';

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
  const sys = 'You write the text that goes ON an ad image (the creative headline), for a B2B ad. Return ONLY JSON: {"creative_headlines":[{"angle":"1-3 words","text":"..."},{"angle":"...","text":"..."},{"angle":"...","text":"..."}],"why":"<=20 words"}. Three options with three DIFFERENT angles (pain, proof, outcome, offer, objection...). Each text <= the max characters AND a full claim of 6 to 12 words that names the concrete pain, result or mechanism (a subject and a consequence), never a short slogan: option 2 and 3 as specific as option 1; readable at thumbnail size, sentence case, no emoji, no invented numbers or customer names: use only facts present in the input. Keep the meaning of the offer.';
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
      .filter((x) => x.text && !isDangling(x.text) && creativeWordCount(x.text) >= CREATIVE_WORDS.min && creativeWordCount(x.text) <= CREATIVE_WORDS.max).slice(0, 3);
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
const FAM = ['bar_headlines', 'headlines'];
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
  // The AD BODY (a plain string) is repaired too (Marina 21 Dec: the body 'One live view of every program health so' was cut).
  // A body that does not end a sentence counts as cut too ("ClickUp's Skills feature"); the copy pass on open
  // normally fixes it first, this stays as the fallback.
  if (typeof fk.body === 'string' && fk.body.trim() && (isDangling(fk.body.trim()) || !bodyComplete(fk.body))) out.push({ field: 'body', index: -1, text: fk.body.trim() });
  return out;
}

export async function repairDangling(rec, { apiKey, model } = {}) {
  const fk = rec.result.fix_kit;
  const platform = rec.platform || rec.result.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  const items = danglingFields(rec);
  const usage = { in: 0, out: 0 };
  let fixed = 0; let err = null; let raw = null;
  const setT = (f, i, t) => { if (f === 'body') { fk.body = t; fixed++; return; } if (fk[f][i] && typeof fk[f][i] === 'object') fk[f][i].text = t; else fk[f][i] = t; fixed++; };
  const backup = Array.isArray(rec.fixkit_lazy_backup) ? rec.fixkit_lazy_backup : [];
  const rest = [];
  for (const it of items) {
    const max = it.field === 'body' ? l.body : (it.field === 'creative_headlines' ? l.creative_headline : l.headline);
    const b = backup.find((x) => x.field === it.field && x.index === it.index && x.text);
    const cand = b ? (adLen(b.text, l.key) <= max ? b.text : (it.field === 'body' ? fitWholeSentences(b.text, max, l.key) : wordTrimTo(b.text, max, l.key))) : null;
    if (cand && !isDangling(cand) && (it.field !== 'body' || bodyComplete(cand))) setT(it.field, it.index, cand); else rest.push({ ...it, max });
  }
  if (rest.length && apiKey) {
    model = model || process.env.FIXKIT_CREATIVE_MODEL || CREATIVE_MODEL_DEFAULT;
    const sys = 'You rewrite ad headlines and ad body copy that were cut off mid-phrase (an id marked body is the main ad text: write it as ONE complete sentence or two, never ending on a connector). Return ONLY JSON mapping each id to a complete headline within its max characters, same meaning, same language, sentence case, no emoji, no invented facts or names.';
    const user = `Advertiser: ${rec.company || 'unknown'} on ${platform}. Ad text: ${String(rec.adCopy || '').slice(0, 300)}\nRewrite each (id, max, cut text):\n` + rest.map((r, k) => `- r${k} (max ${r.max}): ${JSON.stringify(r.text)}`).join('\n');
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 15000);
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: 300, ...(/opus-5-5|sonnet-5-5|fable/.test(String(model)) ? { output_config: { effort: 'low' } } : { thinking: { type: 'disabled' } }), system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] }), signal: ctrl.signal });
      const data = await resp.json();
      if (!resp.ok) err = resp.status + ' ' + JSON.stringify(data && data.error || data).slice(0, 160);
      if (data && data.usage) { usage.in = data.usage.input_tokens || 0; usage.out = data.usage.output_tokens || 0; }
      const t = Array.isArray(data && data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
      const m = t && t.match(/\{[\s\S]*\}/);
      const obj = m ? JSON.parse(m[0]) : {}; raw = t.slice(0, 160);
      rest.forEach((r, k) => { const nt = String(obj['r' + k] || '').replace(/\s+/g, ' ').trim(); if (nt && adLen(nt, l.key) <= r.max && !isDangling(nt) && (r.field !== 'body' || bodyComplete(nt))) setT(r.field, r.index, nt); });
    } catch (e) { err = err || String(e && e.message).slice(0, 100); } finally { clearTimeout(tm); }
  }
  return { fixed, total: items.length, err, raw, usage, calls: rest.length && apiKey ? 1 : 0 };
}


/* ---- TITLES FIX (Marina 24 Dec 2026 via Receptor): an older roast can carry fewer than 3 title options, titles over the
   platform limit, titles that name another company or that repeat each other. On open, ONE small model call (Haiku)
   rewrites only the failing slots and fills the missing ones: other angle, inside the limit, not a copy of the kept
   titles, no dash/emoji, not cut. Same rule check as everywhere (checkCopy). Saved once (rec.titles_fix = TITLES_FIX_VERSION),
   own daily counter. ---- */
export const TITLES_FIX_VERSION = 2;
export function titlesToFix(rec) {
  const fk = rec && rec.result && rec.result.fix_kit;
  if (!fk || typeof fk !== 'object') return null;
  const platform = rec.platform || rec.result.platform || 'meta';
  const google = platform === 'google_search' || platform === 'google';
  const f = Array.isArray(fk[google ? 'headlines' : 'bar_headlines']) ? (google ? 'headlines' : 'bar_headlines') : (Array.isArray(fk.headlines) ? 'headlines' : null);
  if (!f || !fk[f].length) return null;
  const titles = fk[f].map((x) => ({ text: txt(x) }));
  const v = checkCopy({ titles, creative_headlines: [], body: 'x' }, { platform, format: rec.adFormat || '', company: rec.company || '' }).filter((x) => x.field === 'titles');
  const bad = new Set(v.filter((x) => x.index >= 0).map((x) => x.index));
  const missing = Math.max(0, 3 - titles.length);
  if (!bad.size && !missing) return null;
  return { field: f, bad: [...bad], missing, why: v.map((x) => x.why).slice(0, 6) };
}

export async function fixTitles(rec, { apiKey, model } = {}) {
  const sh = titlesToFix(rec); if (!sh) return { ok: true, added: 0, calls: 0, usage: { in: 0, out: 0 } };
  if (!apiKey) return { ok: false, err: 'nokey', added: 0, calls: 0, usage: { in: 0, out: 0 } };
  const fk = rec.result.fix_kit;
  const platform = rec.platform || rec.result.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  model = model || process.env.FIXKIT_FILL_MODEL || 'claude-sonnet-5-6'; // Sonnet since 24 Dec 2026 (Marina: one model above Haiku for titles)
  const arr = fk[sh.field];
  const keep = arr.map((x, i) => (sh.bad.includes(i) ? '' : txt(x).trim())).filter(Boolean);
  const need = sh.bad.length + sh.missing;
  const used = new Set(arr.filter((x, i) => !sh.bad.includes(i)).map((x) => String((x && x.angle) || '').toLowerCase()));
  const free = ['pain', 'outcome', 'proof', 'objection', 'offer', 'urgency'].filter((a) => !used.has(a));
  const sys = 'You write ad title options (the line under the image next to the button on LinkedIn/Meta, or a Google headline). Return ONLY JSON {"titles":[{"angle":"","text":""}]}. Each title: a different angle from the kept ones, a complete phrase (never ends on a connector), only facts present in the ad, no dashes, no emoji, no exclamation marks, never the name of any company other than the advertiser, not a copy of any kept title or of the ad headline. Respect the character limit strictly.';
  const _btn = barButton(rec);
  const sysR = sys + (_btn ? ` Each title sits next to the "${_btn}" button and is read with it as one line: it says what that click gets the buyer, never an isolated slogan, never a question.` : '') + '\n\n' + CLAIM_CRITERIA;
  const user = `Advertiser: ${rec.company || 'unknown'} on ${platform}. Ad text: ${String(rec.adCopy || '').slice(0, 400)}\nAd headline: ${String(rec.adHeadline || '').slice(0, 120)}\nLanding headline: ${String(fk.landing_page_headline || '').slice(0, 140)}\nKept titles: ${JSON.stringify(keep)}\nProblems with the old ones: ${sh.why.join('; ')}\nWrite ${need} new titles, max ${l.headline} characters each, angles from: ${free.join(', ')}.`;
  const usage = { in: 0, out: 0 }; let err = null; const fresh = [];
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: /haiku/.test(String(model)) ? 400 : 1200, ...(/opus-5-[56]|sonnet-5-[56]|fable/.test(String(model)) ? { output_config: { effort: 'low' } } : { thinking: { type: 'disabled' } }), system: [{ type: 'text', text: sysR }], messages: [{ role: 'user', content: user }] }), signal: ctrl.signal });
    const data = await resp.json();
    if (!resp.ok) err = resp.status + ' ' + JSON.stringify(data && data.error || data).slice(0, 160);
    if (data && data.usage) { usage.in = data.usage.input_tokens || 0; usage.out = data.usage.output_tokens || 0; }
    const t = Array.isArray(data && data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/); const obj = m ? JSON.parse(m[0]) : {};
    const ctx = [fk.landing_page_headline, fk.landing_page_subhead, fk.body, rec.adCopy].join(' ');
    const chk = (nt) => !checkCopy({ titles: [{ text: nt }, { text: nt }, { text: nt }], creative_headlines: [], body: 'x' }, { platform, format: rec.adFormat || '', company: rec.company || '', button: _btn }).some((x) => x.field === 'titles' && x.index === 0);
    for (const x of (Array.isArray(obj.titles) ? obj.titles : [])) {
      if (fresh.length >= need) break;
      const nt = fixAcronyms(String((x && x.text) || '').replace(/\s+/g, ' ').trim(), ctx);
      if (!nt || !chk(nt)) continue;
      if ([...keep, ...fresh.map((f) => f.text), rec.adHeadline || ''].some((k) => similar(k, nt))) continue;
      fresh.push({ angle: String((x && x.angle) || '').slice(0, 20), text: nt });
    }
    if (fresh.length >= need) {
      // put replacements in the slots that failed, append the rest
      const obj0 = typeof arr[0] === 'object';
      const put = (f) => (obj0 ? { ...f } : f.text);
      let k = 0;
      sh.bad.forEach((i) => { arr[i] = put(fresh[k++]); });
      while (k < fresh.length) arr.push(put(fresh[k++]));
      if (sh.field === 'bar_headlines' && Array.isArray(fk.headlines)) fk.headlines = arr.map((x) => txt(x));
    }
  } catch (e) { err = err || String(e && e.message).slice(0, 100); } finally { clearTimeout(tm); }
  return { ok: fresh.length >= need, added: fresh.length, need, err, usage, calls: 1 };
}

/* ---- CREATIVE PASS (Marina 20 Dec 2026 ~20:07 to ~20:18, via Receptor): one vision call that (a) READS the text that is
   printed on the ad image (so "Today" is real), and (b) writes the 3 on-image headline options with the same bar as the
   Title: 3 different named angles, within the platform limit, facts only from the ad, different from today's image
   headline, from the Title options and from each other, each scored 1-10 with one line of why (5-criteria rubric).
   Opened once per roast, saved, same cap as the other lazy steps. ---- */
export const CREATIVE_PASS_VERSION = 8; // 8: ticket style, reads the landing and the whole roast (Marina 30 Dec 2026)
/* Opus, like the ticket headlines (Marina, voice 30 Dec 2026 16:40: "make sure this is made with the new model ... the same way that
   you've been doing them on the tickets"). The tickets ran on Opus 5.5; this is the current Opus at the same price ($4/$20 per MTok). */
export const IMAGE_HEADLINE_MODEL = 'claude-opus-5-6';
const ANGLES = ['Pain', 'Outcome', 'Proof', 'Offer', 'Objection', 'Urgency'];
const STOP = new Set('a an the and or but of to for with at by from as in on is are was be your you our we it its this that these those not no do does into than then how what why who when where which more most can will'.split(' '));
const words = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
export function similar(a, b) {
  const A = new Set(words(a)); const B = new Set(words(b));
  if (!A.size || !B.size) return false;
  let i = 0; A.forEach((w) => { if (B.has(w)) i++; });
  return i / Math.min(A.size, B.size) >= 0.6;
}

export function owesCreativePass(rec) {
  const r = rec && rec.result; const fk = r && r.fix_kit;
  if (!fk || typeof fk !== 'object' || rec.creative_pass === CREATIVE_PASS_VERSION) return false;
  const platform = rec.platform || r.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  if (!l.creative || !l.creative_headline || rec.isVideo) return false;
  return !!(rec.adScreenshot || rec.adCreativeKey);
}

/* THE WHOLE ROAST as text for the image headline (Marina 30 Dec 2026: "you should have into consideration the whole roast").
   Every score, finding, fix, the ad job, the ad-versus-landing gap and the next steps. Left out: the old image headlines
   (they would only be reworded) and internal data (rects, usage, debug). */
export function wholeRoast(rec) {
  const r = rec.result || {}; const fk = r.fix_kit || {}; const lp = r.landing_page_roast || {}; const am = r.ad_landing_mismatch || {};
  const fc = r.fix_case || {}; const job = r.ad_job || {};
  const arr = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
  const s = (v, n = 500) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  const line = (label, v) => (s(v) ? `${label}: ${s(v)}` : '');
  const list = (label, a, f) => { const x = arr(a).map(f).filter(Boolean); return x.length ? `${label}:\n${x.map((t) => '- ' + t).join('\n')}` : ''; };
  const sc = (v) => (v == null || v === '' ? '' : ` (${v}/10)`);
  return [
    `SCORES: ad ${r.overall_score ?? '?'}/10, landing ${lp.overall_score ?? '?'}/10, ad-landing match ${am.alignment_score ?? '?'}/10`,
    line('Who it reaches', r.icp_mismatch),
    job.label ? `Job of this ad: ${s(job.label)}, ${s(job.stage)} stage. ${s(job.evidence)}` : '',
    list('AD FINDINGS, weakest first', arr(r.issues).slice().sort((x, y) => (x.score ?? 10) - (y.score ?? 10)), (i) => `${s(i.title)}${sc(i.score)}: ${s(i.explanation)}`),
    list('Policy flags', r.policy_flags, (f) => s(f.detail)),
    'LANDING PAGE ROAST:',
    ...[['Headline', 'headline'], ['Value prop', 'value_prop'], ['CTA', 'cta'], ['Trust', 'trust']].map(([n, k]) => (lp[k + '_feedback'] ? `- ${n}${sc(lp[k + '_score'])}: ${s(lp[k + '_feedback'])}` : '')),
    list('Landing top issues', lp.top_issues, (t) => s(t)), list('Landing quick wins', lp.quick_wins, (t) => s(t)),
    line('AD VERSUS LANDING', am.verdict), line('Message match', am.message_match_issues),
    list('Disconnects', am.disconnects, (d) => (typeof d === 'string' ? s(d) : `${s(d.problem)}. Fix: ${s(d.fix)}`)),
    line('RECOMMENDED PATH', fc.note), line('Why the fix works', fk.rationale), line('Proposed post text (it will run above this image: never repeat it)', fk.body),
    line('Proposed landing headline', fk.landing_page_headline), line('Proposed landing subhead', fk.landing_page_subhead),
    list('NEXT STEPS', r.next_steps, (n) => `${s(n.step || n)}: ${s(n.detail)}`), list('EXPERIMENTS', r.experiments, (n) => `${s(n.title || n)}: ${s(n.description)}`),
  ].filter(Boolean).join('\n').slice(0, 12000);
}

export async function creativePass(rec, { apiKey, model, b64, mime, effort, timeoutMs = 36000, totalMs = 38000 } = {}) {
  const t0 = Date.now(); effort = effort || process.env.FIXKIT_IMAGE_HEADLINE_EFFORT || 'high'; // same thinking level as the ticket runs
  model = model || process.env.FIXKIT_IMAGE_HEADLINE_MODEL || IMAGE_HEADLINE_MODEL;
  const r = rec.result || {}; const fk = r.fix_kit || {};
  const platform = rec.platform || r.platform || 'meta';
  const l = fixKitLimits(platform, rec.adFormat || '');
  const img = String(b64 || rec.adScreenshot || '').replace(/^data:[^,]+,/, '');
  if (!img) return { ok: false, err: 'noimage', usage: { in: 0, out: 0 } };
  const titles = (Array.isArray(fk.bar_headlines) ? fk.bar_headlines : []).map((x) => txt(x)).filter(Boolean);
  const roast = wholeRoast(rec);
  const landing = landingExcerpt(rec.landingText, 5000);
  const sys = `You are a senior B2B copywriter rewriting the words printed ON an ad image. You see the ad exactly as it runs, its roast and the page it leads to. ${IMAGE_HEADLINE_STYLE(ANGLES)}

Work in this order: (1) read today's headline off the image; (2) read the WHOLE roast (scores, every finding, the landing roast, the ad-landing gap, the recommended path, next steps) and say in one line what the image headline must repair for THIS buyer: weigh the lowest scores that words on the image can fix, keep what the roast says already works, and lead with what the landing page can back up so the click is not a surprise; (3) find in the landing text, the ad or the roast the concrete pain, the mechanism and the outcome; (4) write the 3 headlines, best first; (5) read each one alone, as someone scrolling who has never heard of the company: if they could not say who it helps and with what, or if it sounds like a sentence from a report, rewrite it.
The roast tells you WHAT to fix, never what is true: its suggested numbers, timeframes and proof are ideas, so a fact or number comes only from the landing page or the ad. Never write the critique itself on the image. The 3 options repair different findings.

Return ONLY JSON: {"headline_before":"the main headline printed on the image, verbatim, or empty when there is none","critique":"<=20 words","options":[{"angle":"one of ${ANGLES.join('|')}","text":"...","source":"the exact phrase of the landing, the ad or the roast it rests on, copied","fixes":"the roast finding it repairs, named with its score","score":1-10,"why":"<=16 words: what it fixes versus today's headline"}]} with 3 options, 3 different angles. "score" is how well it would stop and inform this buyer: be strict, only return lines you would score 7 or more.`;
  const user = `Advertiser: ${rec.company || ''} on ${platform}.
Buyer (ICP): ${String(rec.icp || '').slice(0, 700)}
Post text above the image: ${String(rec.adCopy || '').slice(0, 700)}
Title lines under the image (do not repeat them): ${titles.join(' | ') || '(none)'}
Button: ${fk.button_cta || rec.adCta || ''}

THE WHOLE ROAST:
${roast || '(none)'}

LANDING PAGE TEXT (the source of claims):
${landing || '(not readable: use only the ad and the roast, invent nothing)'}`;
  const call = async (extra) => {
    const left = totalMs - (Date.now() - t0); if (left < 6000) return { err: 'notime' }; // the page has 60 s in all
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), Math.min(timeoutMs, left));
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: 8000, ...(/-5-[56]|fable/.test(String(model)) ? { output_config: { effort } } : { thinking: { type: 'disabled' } }), system: [{ type: 'text', text: sys }],
          messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime || rec.adScreenshotType || 'image/jpeg', data: img } }, { type: 'text', text: user + (extra || '') }] }] }), signal: ctrl.signal });
      const data = await resp.json();
      const t = Array.isArray(data && data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
      const m = t && t.match(/\{[\s\S]*\}/);
      return { data, obj: m ? JSON.parse(m[0]) : null };
    } catch (e) { return { err: 'exc:' + String(e && e.message).slice(0, 60) }; } finally { clearTimeout(tm); }
  };
  const usage = { in: 0, out: 0 }; let calls = 0;
  const ctx0 = [rec.adCopy, titles.join(' '), landing].join(' ');
  // a claim must rest on words that really are in the inputs (the quote may join two phrases, so 60% of its words)
  const srcWords = new Set(words([ctx0, rec.icp, roast].join(' ')));
  const grounded = (q, before) => { const w = words(q); if (!w.length) return false; const b = new Set(words(before)); return w.filter((x) => srcWords.has(x) || b.has(x)).length / w.length >= 0.6; };
  const third = Array.isArray(r.named_third_parties) ? r.named_third_parties : [];
  const company = String(rec.company || '');
  const clean = (obj) => {
    const before = String((obj && obj.headline_before) || '').replace(/\s+/g, ' ').trim();
    const ctx = ctx0 + ' ' + before; const ctxCaps = [rec.adCopy, titles.join(' '), before].join(' '); // acronyms from the ad only: pages print labels in capitals ("GUIDE")
    const seen = [];
    const opts = [];
    for (const x of (Array.isArray(obj && obj.options) ? obj.options : [])) {
      let text = String((x && x.text) || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      text = text.charAt(0).toUpperCase() + text.slice(1);
      text = text.replace(/\s*[.。]+$/, '');
      text = fixAcronyms(text, ctxCaps);
      { const w = creativeWordCount(text); if (w > CREATIVE_WORDS.max || w < CREATIVE_WORDS.min || adLen(text, 'linkedin') > 76) continue; }
      if (/playbook|straight from the source|the ultimate|everything you need|unlock|supercharge|seamless|game.?changer|revolutioni[sz]e|next level|secret to|learn how|discover how|get the (full |free )?(guide|report|ebook)|here'?s (how|the|what)/i.test(text)) continue;
      const nums = (text.match(/\d[\d.,]*%?/g) || []).filter((n) => n.length > 1);
      if (nums.some((n) => { const k = n.replace(/[.,]$/, '').replace(/[.]/g, '\\.'); return !new RegExp('(?<![\\d.,])' + k + '(?!\\d)').test(ctx); })) continue; // whole number: 18 is not in 2018
      if (!text || isDangling(text)) continue;
      const angle = ANGLES.find((a) => a.toLowerCase() === String(x.angle || '').toLowerCase()) || '';
      if (!angle || opts.some((o) => o.angle === angle)) continue;
      if ((before && similar(text, before)) || titles.some((t) => similar(text, t)) || opts.some((o) => similar(text, o.text))) continue;
      const score = Math.max(1, Math.min(10, Math.round(Number(x.score) || 0)));
      if (!Number(x.score) || score <= 5) continue;
      if (/\?["'\u201d\u2019]?$/.test(text)) continue; // only a question: it withholds the point (a question plus its answer is fine)
      if (!grounded(x.source, before)) continue;
      { const w = words(text); const b = new Set(words(fk.body)); if (w.length && w.filter((x) => b.has(x)).length / w.length >= 0.7) continue; } // the roast's own new post text runs above the image
      if (/[\u2013\u2014]/.test(text) || brandsIn(text, { company, knownBrands: third }).length) continue;
      opts.push({ angle, text, score, fixes: String(x.fixes || '').replace(/\s+/g, ' ').trim().slice(0, 140), why: String(x.why || '').replace(/\s+/g, ' ').trim().slice(0, 110) });
    }
    return { before, opts };
  };
  let res = await call(''); calls++;
  if (res.data && res.data.usage) { usage.in += res.data.usage.input_tokens || 0; usage.out += res.data.usage.output_tokens || 0; }
  if (!res.obj) return { ok: false, err: res.err || (res.data && res.data.error && res.data.error.message) || 'nojson', usage, calls };
  let c = clean(res.obj);
  if (c.opts.length < 3) {
    const retry = await call(`\nYour first answer had only ${c.opts.length} valid options. Some were too close to today's image headline ("${c.before}"), the Title lines, the proposed post text or each other, or too short or too long (6 to 12 words, at most 76 characters), or they were only a question, or their source was not in the inputs. Return all 3 again, each clearly different.`); calls++;
    if (retry.data && retry.data.usage) { usage.in += retry.data.usage.input_tokens || 0; usage.out += retry.data.usage.output_tokens || 0; }
    if (retry.obj) { const c2 = clean(retry.obj); const all = c.opts.slice(); // keep the good ones of the first answer and add the new angles
      for (const o of c2.opts) if (all.length < 3 && !all.some((k) => k.angle === o.angle || similar(k.text, o.text))) all.push(o);
      c = { before: c.before || c2.before, opts: all }; }
  }
  if (c.opts.length < 1) {
    const retry2 = await call(`\nStill only ${c.opts.length} valid options. Give 3 options with 3 different angles from ${ANGLES.join(', ')}, each different from "${c.before}" and from each other, each scored 6 or more, 6 to 12 words.`); calls++;
    if (retry2.data && retry2.data.usage) { usage.in += retry2.data.usage.input_tokens || 0; usage.out += retry2.data.usage.output_tokens || 0; }
    if (retry2.obj) { const c3 = clean(retry2.obj); if (c3.opts.length >= c.opts.length) c = { before: c3.before || c.before, opts: c3.opts }; }
  }
  if (c.opts.length < 1) return { ok: false, err: 'fewvalid', usage, calls, before: c.before };
  return { ok: true, headline_before: c.before, options: c.opts, usage, calls };
}


/* WHERE the headline sits on the image (Marina 20 dic ~22:40: the "after" must be the SAME creative, identical, only the
   headline replaced). The model returns a LIST of rectangles (fractions of the image), one per separate text block,
   and the browser covers them and writes the new headline: no image is generated, so the API cost is one small call.
   Sonnet 5.6 by default since 23 Dec 2026 (Marina: the Haiku After looked bad; $2/$10 per MTok, about $0.004 per roast), with Haiku 5.5 as the fallback if the call fails (override FIXKIT_RECT_MODEL). */
export const RECT_MODEL_DEFAULT = 'claude-sonnet-5-6';
export const RECT_MODEL_FALLBACK = 'claude-haiku-5-5';
export async function locateTitle(rec, opts = {}) {
  const first = opts.model || process.env.FIXKIT_RECT_MODEL || RECT_MODEL_DEFAULT;
  /* backup rectangles (Haiku, ~$0.0002) in parallel: the browser guards can refuse the main set (23 Dec, e3eda681); it then tries these */
  const wantAlt = first !== RECT_MODEL_FALLBACK;
  const [r0, ralt] = await Promise.all([locateTitleWith(rec, { ...opts, model: first }), wantAlt ? locateTitleWith(rec, { ...opts, model: RECT_MODEL_FALLBACK }) : Promise.resolve(null)]);
  let r = r0;
  if (ralt) { r.alt = ralt.ok ? ralt.rects : []; r.usage = { in: ((r.usage && r.usage.in) || 0) + ((ralt.usage && ralt.usage.in) || 0), out: ((r.usage && r.usage.out) || 0) + ((ralt.usage && ralt.usage.out) || 0) }; }
  if (!r.ok && r.err !== 'noimage' && first !== RECT_MODEL_FALLBACK) { const r2 = await locateTitleWith(rec, { ...opts, model: RECT_MODEL_FALLBACK }); r2.usage = { in: ((r.usage && r.usage.in) || 0) + ((r2.usage && r2.usage.in) || 0), out: ((r.usage && r.usage.out) || 0) + ((r2.usage && r2.usage.out) || 0) }; r2.fellback = first + ':' + r.err; r2.alt = []; return r2; }
  return r;
}
async function locateTitleWith(rec, { apiKey, model, b64, mime } = {}) {
  const img = String(b64 || rec.adScreenshot || '').replace(/^data:[^,]+,/, '');
  if (!img || !apiKey) return { ok: false, err: 'noimage', usage: { in: 0, out: 0 } };
  const sys = 'You locate text on an ad image. Return ONLY JSON: {"rects":[{"x":0-1,"y":0-1,"w":0-1,"h":0-1,"text":"verbatim text in this rectangle"}]}. List EVERY rectangle that tightly covers one separate block of the MAIN HEADLINE printed on the image (if the headline is split in several lines or blocks, one rectangle per block, covering all of its lines). x,y,w,h are fractions of the image width and height, x,y the top-left corner. Do NOT include logos, small print, product screenshots, buttons or CTA text, only the big headline. If the image has no headline text, return {"rects":[]}.';
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: /haiku/.test(String(model)) ? 400 : 1600, ...(/haiku/.test(String(model)) ? { thinking: { type: 'disabled' } } : { output_config: { effort: 'low' } }), system: [{ type: 'text', text: sys }],
        messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime || rec.adScreenshotType || 'image/jpeg', data: img } }, { type: 'text', text: 'Locate the main headline rectangles.' }] }] }), signal: ctrl.signal });
    const data = await resp.json();
    const usage = { in: (data.usage && data.usage.input_tokens) || 0, out: (data.usage && data.usage.output_tokens) || 0 };
    const t = Array.isArray(data && data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/);
    if (!m) return { ok: false, err: (data && data.error && data.error.message) || 'nojson', usage };
    const obj = JSON.parse(m[0]);
    const rects = (Array.isArray(obj.rects) ? obj.rects : []).map((r) => ({ x: +r.x, y: +r.y, w: +r.w, h: +r.h, text: String(r.text || '').slice(0, 160) }))
      .filter((r) => [r.x, r.y, r.w, r.h].every((v) => isFinite(v)) && r.w > 0.05 && r.h > 0.015 && r.x >= 0 && r.y >= 0 && r.x + r.w <= 1.02 && r.y + r.h <= 1.02 && r.w * r.h <= 0.6).slice(0, 4);
    return { ok: true, rects, usage, model };
  } catch (e) { return { ok: false, err: 'exc:' + String(e && e.message).slice(0, 60), usage: { in: 0, out: 0 } }; } finally { clearTimeout(tm); }
}

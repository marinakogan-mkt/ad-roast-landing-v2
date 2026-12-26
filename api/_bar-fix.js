/* BAR TITLES ON OPEN (Marina, voice 24 Dec 2026 17:40 via coordinator: "Just do it"). Saved roasts keep the old titles under
   the image: isolated lines, a final period (Kanopy 0da0296e), fragments (Jira 9d0a5825 'Add marketing, design, IT'), or
   written for a button the ad does not run (Snyk e635ac16: fix kit 'Download', the ad 'Learn more'). When a roast's bar
   titles were not written under the current criterion (fk.bar_rules !== COPY_RULES_VERSION) or any of them fails
   barTitleProblem, ONLY bar_headlines are rewritten (3 options), with the shared criterion of api/_copy-rules.js, the ad's
   real button and the advertiser's home page text. One Sonnet call, own daily counter (roast-view: usage:barfix:<day>,
   FIXKIT_BARFIX_CAP), at most 2 tries per roast, nothing else in the roast changes. LinkedIn and Meta only. */
import { fixKitLimits, adLen, copySimilarity , resolvePlatform } from './_platform-rules.js';
import { CLAIM_CRITERIA, TITLE_RULE, examplesBlock, barButton, barTitleProblem, ctaLabel, landingExcerpt, COPY_RULES_VERSION } from './_copy-rules.js';
import { checkCopy, modelParams, fixAcronyms } from './_copy-pass.js';

export const BAR_FIX_MODEL = 'claude-sonnet-5-6';
const txt = (x) => (x && typeof x === 'object') ? String(x.text || '') : String(x || '');
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/* Why this roast owes new bar titles ('' when it does not). */
export function barTitlesOwed(rec) {
  const r = rec && rec.result; const fk = r && r.fix_kit;
  if (!fk || typeof fk !== 'object') return '';
  const platform = (resolvePlatform(rec) || 'linkedin');
  const l = fixKitLimits(platform, rec.adFormat || '');
  if (l.key.startsWith('google') || l.bar === false) return '';
  const arr = (Array.isArray(fk.bar_headlines) ? fk.bar_headlines : []).map(txt).map(clean).filter(Boolean);
  if (!arr.length && !(Array.isArray(fk.headlines) && fk.headlines.length)) return '';
  const button = barButton(rec);
  if (fk.bar_rules !== COPY_RULES_VERSION) return 'rules';
  if (arr.length < 3) return 'count';
  for (const t of arr) { const p = barTitleProblem(t, { platform, format: rec.adFormat || '', button }); if (p) return 'check'; }
  return '';
}

async function callApi(system, user, { apiKey, model }) {
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 25000);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 1500, ...modelParams(model), system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: user }] }), signal: ctrl.signal });
    const data = await resp.json();
    const usage = data && data.usage ? { in: data.usage.input_tokens || 0, out: data.usage.output_tokens || 0 } : { in: 0, out: 0 };
    if (!resp.ok) return { obj: null, usage, err: resp.status + ' ' + JSON.stringify(data && data.error || data).slice(0, 140) };
    const t = Array.isArray(data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/);
    return { obj: m ? JSON.parse(m[0]) : null, usage, err: m ? '' : 'no-json' };
  } catch (e) { return { obj: null, usage: { in: 0, out: 0 }, err: 'exc:' + String(e && e.message).slice(0, 80) }; } finally { clearTimeout(tm); }
}

export function barFixPrompt(rec, homeText) {
  const r = rec.result || {}; const fk = r.fix_kit || {};
  const platform = (resolvePlatform(rec) || 'linkedin');
  const l = fixKitLimits(platform, rec.adFormat || '');
  const button = barButton(rec);
  const img = [fk.creative_fix && fk.creative_fix.headline_before, ...(Array.isArray(fk.creative_headlines) ? fk.creative_headlines.map(txt) : [])].map(clean).filter(Boolean);
  const dims = (Array.isArray(r.issues) ? r.issues : []).map((i) => `- ${i.title || i.category} ${i.score}/10`).join('\n');
  const system = `You write the 3 titles under the image of an ad (LinkedIn or Meta), the line right next to the button. Return ONLY JSON {"titles":[{"angle":"","text":"","gives":"what the click gives, max 8 words","source":"the home or ad phrase it rests on"}]} with 5 options (the best 3 are kept), each starting with a DIFFERENT first word.\n\n${CLAIM_CRITERIA}\n\n${examplesBlock()}\n\n- ${TITLE_RULE}\n\nRULES: max ${l.headline} characters each (count them, spaces included). No final period, no question, no dashes, no emoji, no exclamation marks. Never name another company, product, customer or ranking list. Sentence case. Write in the ad's language.`;
  const user = [
    `Platform: ${platform}. Advertiser: ${rec.company || 'unknown'}.`,
    `BUTTON next to the title: "${button}"${rec.adCta ? ' (the button the ad really runs)' : ''}`,
    `Buyer (ICP): ${clean(rec.icp && rec.icp.persona || rec.icp).slice(0, 400)}`,
    `Ad text: ${clean(rec.adCopy).slice(0, 600)}`,
    rec.adHeadline ? `Title today: ${clean(rec.adHeadline).slice(0, 160)}` : '',
    img.length ? `Headlines on the image (never repeat their key words): ${img.join(' | ')}` : '',
    fk.body ? `Fix-kit body: ${clean(fk.body).slice(0, 300)}` : '',
    fk.landing_page_headline ? `Landing headline proposed (do not repeat): ${clean(fk.landing_page_headline)}` : '',
    dims ? `Roast scores:\n${dims}` : '',
    homeText ? `HOME PAGE TEXT (the source for every claim; quote its nouns):\n${landingExcerpt(homeText, 3500)}` : 'HOME PAGE TEXT: not available; use only the ad and the fix kit.',
  ].filter(Boolean).join('\n');
  return { system, user, button, l, img, platform };
}

/* Rewrites fk.bar_headlines in place when it passes. Returns { ok, why, titles, usage, calls, err }. */
export async function fixBarTitles(rec, { apiKey, model, call = callApi, homeText = '' } = {}) {
  const why = barTitlesOwed(rec);
  if (!why) return { ok: true, why: '', titles: [], usage: { in: 0, out: 0 }, calls: 0 };
  if (!apiKey && call === callApi) return { ok: false, why, err: 'nokey', titles: [], usage: { in: 0, out: 0 }, calls: 0 };
  const fk = rec.result.fix_kit;
  const { system, user, button, l, img, platform } = barFixPrompt(rec, homeText);
  model = model || (typeof process !== 'undefined' && process.env && process.env.FIXKIT_BARFIX_MODEL) || BAR_FIX_MODEL;
  const usage = { in: 0, out: 0 }; let calls = 0; let picked = []; let err = '';
  const ctx = [fk.landing_page_headline, fk.body, rec.adCopy].join(' '); // not the home text: its nav labels in capitals made 'guide' GUIDE
  for (let k = 0; k < 2 && picked.length < 3; k++) {
    const res = await call(system, k ? user + `\n\nYour last options broke these rules: ${err}. Write 5 new ones.` : user, { apiKey, model });
    calls++; usage.in += res.usage.in; usage.out += res.usage.out;
    if (!res.obj) { err = res.err || 'empty'; continue; }
    const bad = [];
    for (const x of (Array.isArray(res.obj.titles) ? res.obj.titles : [])) {
      if (picked.length >= 3) break;
      const t = fixAcronyms(clean(txt(x)).replace(/\.\s*$/, ''), ctx);
      const p = barTitleProblem(t, { platform, format: rec.adFormat || '', button });
      const v = checkCopy({ titles: [{ text: t }, { text: t }, { text: t }], body: 'x' }, { platform, format: rec.adFormat || '', company: rec.company || '' }).filter((y) => y.field === 'titles' && y.index === 0);
      const clash = [...img, rec.adHeadline || '', ...picked.map((y) => y.text)].some((h) => h && copySimilarity(t, h, rec.company || ''));
      const first = (t.split(/\s+/)[0] || '').toLowerCase();
      const sameStart = picked.some((y) => (y.text.split(/\s+/)[0] || '').toLowerCase() === first);
      if (p || v.length || clash || sameStart) { bad.push(`"${t}": ${p || (v[0] && v[0].why) || (sameStart ? 'starts with the same word as another option' : 'repeats another line')}`); continue; }
      picked.push({ angle: clean(x && x.angle).toLowerCase().slice(0, 20) || 'outcome', text: t, why: clean(x && x.gives) });
    }
    err = bad.slice(0, 4).join('; ');
  }
  if (picked.length < 3) return { ok: false, why, err: err || 'fewer than 3', titles: picked, usage, calls, model };
  rec.bar_fix_backup = Array.isArray(fk.bar_headlines) ? fk.bar_headlines : null;
  fk.bar_headlines = picked;
  if (!Array.isArray(fk.headlines) || fk.headlines.length < 3 || /linkedin|meta/i.test(platform)) fk.headlines = picked.map((x) => x.text);
  if (rec.adCta && String(fk.button_cta || '').toLowerCase() !== ctaLabel(rec.adCta).toLowerCase()) { fk.button_cta = ctaLabel(rec.adCta); fk.button_cta_reason = 'The button the ad already runs: the titles under the image are written for it.'; }
  fk.bar_rules = COPY_RULES_VERSION;
  return { ok: true, why, titles: picked, usage, calls, model };
}

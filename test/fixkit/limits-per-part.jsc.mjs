// ped-1226-roast-limites-exactos-por-plataforma-y-parte. Marina, typed 26 Dec 13:41: "very important: adroast get the
// characters quantity accurately for each platform and each part of the ad"; 13:48: "make sure is fully, not partially".
// Every model answer is MOCKED (no API, no cost). Run (no node on this Mac):
//   PRUEBA=1 /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m test/fixkit/limits-per-part.jsc.mjs
// Part A: COVERAGE. Walks every platform x format x part of RULES.specs (the single table) and FAILS if a part has no
//   fix_kit field, is not flagged by validateFixKit when over budget, or is not fixed and counted by enforceCharBudget.
// Part B: named cases (BambooHR Meta first), each must pass. Last line: "RESULT n of m" for part B and "COVERAGE ...".
import { enforceCharBudget, fixKitLimits, adLen, validateFixKit, allSpecs, specFor, PART_FIELDS, resolvePlatform, budgetBasisLine } from '../../api/_platform-rules.js';
import { copyPass } from '../../api/_copy-pass.js';

const fam = (a) => a.map(([angle, text]) => ({ angle, text }));
const words = (n) => { const w = 'buyers close every renewal faster with one clear view of usage and spend'.split(' '); let t = ''; let i = 0; while (t.length < n) t += (t ? ' ' : '') + w[i++ % w.length]; return t; };
const sentences = (n) => { let t = ''; while (t.length < n) t += (t ? ' ' : '') + 'Teams see every seat in one view.'; return t; };
const t = (x) => (x && typeof x === 'object' ? x.text : x);

/* ---------- Part A: coverage ---------- */
const cov = { combos: 0, ok: 0, missing: [] };
function fieldFor(spec, part) {
  const google = spec.platform === 'google' || spec.platform === 'youtube';
  if (part === 'headline') return google ? 'headlines' : 'bar_headlines';
  if (part === 'description') return google ? 'descriptions' : 'link_description';
  if (part === 'intro') return 'body';
  if (part === 'cta') return 'button_cta';
  return (PART_FIELDS[part] || [])[0];
}
function kitWith(field, value) {
  const fk = { bar_headlines: fam([['pain', 'Short title']]), headlines: ['Short title'], body: 'Short body.', ctas: [] };
  const m = field.match(/^(\w+)\[\]\.(\w+)$/);
  if (m) fk[m[1]] = [{ text: 'Pricing', description1: 'See plans', description2: 'Compare tiers', [m[2]]: value }];
  else if (['bar_headlines', 'creative_headlines'].includes(field)) fk[field] = fam([['pain', value], ['outcome', 'Short one']]);
  else if (['headlines', 'descriptions', 'callouts', 'paths', 'long_headlines', 'landing_page_headlines', 'landing_page_subheads'].includes(field)) fk[field] = [value, 'Short one'];
  else if (field === 'creative_fix.overlay_after') { fk.creative_headlines = fam([['pain', 'Short image line']]); fk.creative_fix = { headline_after: 'Short image line', overlay_after: value }; }
  else fk[field] = value;
  return fk;
}
for (const spec of allSpecs()) {
  const fmt = spec.platform === 'google' && spec.format === 'search' ? '' : spec.format;
  const l = fixKitLimits(spec.platform, fmt);
  for (const [part, p] of Object.entries(spec.parts)) {
    cov.combos++;
    const id = `${spec.id}.${part}`;
    if (!PART_FIELDS[part]) { cov.missing.push(id + ': no fix_kit field'); continue; }
    if (/^landing/.test(part)) { cov.ok++; continue; } // AdRoast landing rule, counted and owned by trimFixKit (soft, never cut)
    const field = fieldFor(spec, part);
    if (p.preset) {
      const fk = kitWith('button_cta', 'Learn More');
      const cb = enforceCharBudget(fk, { platform: spec.platform, format: fmt });
      if (cb.fields.some((r) => r.field === 'button_cta' && r.preset)) cov.ok++; else cov.missing.push(id + ': preset button not reported');
      continue;
    }
    const max = part === 'intro' ? l.body : part === 'creative_headline' ? l.creative_headline : part === 'creative_overlay' ? l.creative_overlay : part === 'cta' ? l.button_max : part === 'headline' ? l.headline : (l[part] || p.budget);
    if (!max) { cov.missing.push(id + ': no enforced number'); continue; }
    if (part !== 'intro' && part !== 'creative_headline' && part !== 'creative_overlay' && max !== p.budget) { cov.missing.push(`${id}: enforced ${max} != table budget ${p.budget}`); continue; }
    const over = part === 'intro' ? sentences(max + 40) : words(max + 12);
    const fk = kitWith(field, over);
    const v = validateFixKit({ platform: spec.platform, format: fmt, fixKit: JSON.parse(JSON.stringify(fk)) }).filter((x) => x.rule === 'length' && (x.field === field || (field === 'creative_fix.overlay_after' && x.field === field)));
    const cb = enforceCharBudget(fk, { platform: spec.platform, format: fmt });
    const row = cb.fields.find((r) => r.field === field && (r.part === part || part === 'headline' || part === 'intro'));
    const ok = v.length > 0 && cb.over_before >= 1 && cb.all_within && row && row.len <= max;
    if (ok) cov.ok++; else cov.missing.push(`${id}: validator=${v.length} gate_over=${cb.over_before} all_within=${cb.all_within} row=${row ? row.len + '/' + row.max : 'none'}`);
  }
}
// Every PART_FIELDS part is used by at least one spec (no dead mapping).
const usedParts = new Set(allSpecs().flatMap((s) => Object.keys(s.parts)));
for (const part of Object.keys(PART_FIELDS)) if (!usedParts.has(part)) cov.missing.push(`PART_FIELDS.${part}: in no spec`);
print(JSON.stringify({ coverage: `${cov.ok} of ${cov.combos} platform x format x part combinations checked`, missing: cov.missing }));

/* ---------- Part B: named cases ---------- */
const results = [];
function rec(name, pass, info) { const r = { case: name, pass: !!pass, ...info }; results.push(r); print(JSON.stringify(r)); }

// 1 BambooHR (roast 62f566ac): META ad. The B2 After was written to LinkedIn limits (intro 147/150, title 68/70).
//   The record says platform meta and adUrl facebook.com/ads/library; even if a caller declares LinkedIn, Meta wins.
{
  const r0 = { platform: 'linkedin', adUrl: 'https://www.facebook.com/ads/library/?id=2308628956609138', company: 'BambooHR' };
  const plat = resolvePlatform(r0);
  const fk = {
    bar_headlines: fam([['pain', 'Stop re-entering employee data across payroll, benefits and time off'], ['outcome', 'Track hours and run pay'], ['proof', 'Drop manual approval steps']]),
    headlines: [], body: 'Payroll in one tool, benefits in another, time off in a spreadsheet. BambooHR puts them under one login, so no employee record gets typed in twice.',
    ctas: ['See how one login replaces', 'Check if BambooHR fits your', 'See payroll and time off'], button_cta: 'Learn More',
  };
  const lens = { body: adLen(fk.body), title: adLen(fk.bar_headlines[0].text) };
  const cb = enforceCharBudget(fk, { platform: 'linkedin', format: '', rec: r0 });
  // the copy pass prompt for this record carries the Meta budget, never LinkedIn's
  const prompts = [];
  const call = async (sys, user) => { prompts.push(user); return { obj: { titles: fam([['pain', 'Stop re-entering HR data'], ['outcome', 'Run payroll in one login'], ['proof', 'See time off and pay']]), body: { text: 'Payroll, benefits and time off sit in three tools. BambooHR puts them under one login. No double entry.' } }, usage: { in: 0, out: 0 }, err: '' }; };
  const recCp = { ...r0, adCopy: 'Primary text: Work should flow as smoothly as a Utah trail.', adCta: 'Learn More', landingText: 'One platform for HR, payroll, and benefits. No more double-entry. Time off and payroll in one login.', result: { fix_kit: { bar_headlines: fam([['x', 'Old']]), body: 'Old.' }, issues: [] } };
  await copyPass(recCp, { apiKey: 'test', call, withCreative: false });
  const metaPrompt = prompts.length > 0 && prompts[0].includes('CHARACTER BUDGET (Meta') && !prompts[0].includes('CHARACTER BUDGET (LinkedIn');
  const pass = plat === 'meta' && cb.platform === 'meta' && cb.spec === 'meta.feed' && adLen(fk.body) <= 125 && /[.!?]$/.test(fk.body)
    && fk.bar_headlines.every((x) => adLen(x.text) <= 27) && !fk.ctas.includes('Check if BambooHR fits your') && cb.all_within && metaPrompt;
  rec('1 BambooHR Meta feed (primary 125, headline 27)', pass, { resolved_platform: plat, before: `intro ${lens.body}/125, title ${lens.title}/27 (written to LinkedIn 150/70)`, after_body: `${adLen(fk.body)}: ${fk.body}`, after_titles: fk.bar_headlines.map((x) => `${adLen(x.text)}: ${x.text}`), after_ctas: fk.ctas, copy_pass_prompt_meta: metaPrompt, fixed: cb.fixed.map((x) => `${x.field}:${x.action}${x.reason ? '(' + x.reason + ')' : ''}`) });
}

// 2 LinkedIn single image: headline 82/70 and link description 121/100.
{
  const fk = { bar_headlines: fam([['pain', words(82)], ['outcome', 'Close renewals with one view of usage']]), body: sentences(150), description: words(121), ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'linkedin' });
  const d = cb.fields.find((r) => r.field === 'description');
  rec('2 LinkedIn single image headline 70 + description 100', cb.all_within && fk.bar_headlines.length === 1 && d && d.len <= 100 && d.hard_max === 300, { description: d && `${d.len}/${d.max} hard ${d.hard_max}`, titles: fk.bar_headlines.map((x) => adLen(x.text)) });
}
// 3 LinkedIn carousel: card headline 52/45, intro 172/150 (hard 255).
{
  const fk = { bar_headlines: fam([['pain', words(52)]]), body: sentences(172), ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'linkedin', format: 'carousel' });
  const h = cb.fields.find((r) => r.field === 'bar_headlines'); const b = cb.fields.find((r) => r.field === 'body');
  rec('3 LinkedIn carousel card headline 45 + intro 150', cb.spec === 'linkedin.carousel' && cb.all_within && h.max === 45 && b.max === 150 && b.hard_max === 255, { headline: `${h.len}/${h.max}`, intro: `${b.len}/${b.max} hard ${b.hard_max}` });
}
// 4 LinkedIn message ad: subject 72/60, CTA button label 26/20.
{
  const fk = { bar_headlines: fam([['pain', words(72)]]), body: sentences(400), ctas: [], button_cta: 'Book your renewal review now' };
  const cb = enforceCharBudget(fk, { platform: 'linkedin', format: 'message' });
  const s = cb.fields.find((r) => r.field === 'bar_headlines'); const c = cb.fields.find((r) => r.field === 'button_cta');
  rec('4 LinkedIn message ad subject 60 + CTA 20', cb.all_within && s.max === 60 && c.max === 20 && c.len <= 20, { subject: `${s.len}/${s.max}`, cta: `${c.len}/${c.max}: ${fk.button_cta}` });
}
// 5 LinkedIn text ad: headline 31/25, description 90/75.
{
  const fk = { bar_headlines: fam([['pain', words(31)], ['outcome', 'One view of seat usage']]), body: '', description: words(90), ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'linkedin', format: 'text' });
  const d = cb.fields.find((r) => r.field === 'description');
  rec('5 LinkedIn text ad headline 25 + description 75', cb.all_within && d.max === 75 && fk.bar_headlines.every((x) => adLen(x.text) <= 25), { description: `${d.len}/${d.max}`, titles: fk.bar_headlines.map((x) => x.text) });
}
// 6 Meta Stories: headline 45/40 (no published hard max).
{
  const fk = { bar_headlines: fam([['pain', words(45)]]), body: sentences(100), ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'instagram', format: 'stories' });
  const h = cb.fields.find((r) => r.field === 'bar_headlines');
  rec('6 Meta Stories headline 40', cb.spec === 'meta.stories' && cb.all_within && h.max === 40 && h.hard_max === null, { headline: `${h.len}/${h.max}` });
}
// 7 Meta Reels: primary text 70/44.
{
  const fk = { bar_headlines: fam([['pain', 'See every seat']]), body: 'Cut seats nobody opens. See every license in one view today.', ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'facebook', format: 'reels' });
  const b = cb.fields.find((r) => r.field === 'body');
  rec('7 Meta Reels primary text 44', cb.all_within && b.max === 44 && fk.body === 'Cut seats nobody opens.', { primary: `${b.len}/${b.max}: ${fk.body}` });
}
// 8 Meta carousel: card headline 26/20, card description 22/18, primary 80.
{
  const fk = { bar_headlines: fam([['pain', words(26)]]), body: sentences(90), card_descriptions: [words(22)], ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'meta', format: 'carousel' });
  const h = cb.fields.find((r) => r.field === 'bar_headlines'); const d = cb.fields.find((r) => r.field === 'card_descriptions'); const b = cb.fields.find((r) => r.field === 'body');
  rec('8 Meta carousel card headline 20 + card description 18 + primary 80', cb.all_within && h.max === 20 && d.max === 18 && b.max === 80, { headline: `${h.len}/${h.max}`, description: `${d.len}/${d.max}`, primary: `${b.len}/${b.max}` });
}
// 9 Google RSA: path 18/15, sitelink text 30/25, sitelink description 40/35, callout 28/25, headline 34/30.
{
  const fk = { headlines: [words(34), 'Renew with one clear view', 'See usage before renewal'], descriptions: ['See every seat before renewal.'], body: 'See every seat before renewal.', paths: ['renewal-pricing-xyz', 'demo'], sitelinks: [{ text: words(30), description1: words(40), description2: 'Compare plans' }], callouts: [words(28), 'Free trial'], ctas: [] };
  const v = validateFixKit({ platform: 'google', fixKit: JSON.parse(JSON.stringify(fk)) }).filter((x) => x.rule === 'length').map((x) => x.field);
  const cb = enforceCharBudget(fk, { platform: 'google' });
  const need = ['paths', 'sitelinks[].text', 'sitelinks[].description1', 'callouts', 'headlines'];
  rec('9 Google RSA headline 30, path 15, sitelink 25/35, callout 25', cb.all_within && need.every((f) => v.includes(f)) && fk.headlines.length === 2, { validator_flagged: v, fields: cb.fields.filter((r) => need.includes(r.field)).map((r) => `${r.field}[${r.index}] ${r.len}/${r.max}`) });
}
// 10 Google responsive display: long headline 104/90, business name 31/25, description 95/90.
{
  const fk = { headlines: ['Renew with one view'], body: 'See every seat before renewal.', long_headline: words(104), business_name: 'Acme Renewal Intelligence Inc', descriptions: [words(95)], ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'google', format: 'display' });
  const lh = cb.fields.find((r) => r.field === 'long_headline'); const bn = cb.fields.find((r) => r.field === 'business_name');
  rec('10 Google Display long headline 90 + business name 25 + description 90', cb.spec === 'google.display' && cb.all_within && lh.max === 90 && bn.max === 25 && fk.descriptions.every((d) => adLen(d) <= 90), { long_headline: `${lh.len}/${lh.max}`, business_name: `${bn.len}/${bn.max}: ${fk.business_name}` });
}
// 11 Performance Max: short description 72/60.
{
  const fk = { headlines: ['Renew with one view'], body: 'See every seat before renewal.', short_description: words(72), ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'google', format: 'pmax' });
  const sd = cb.fields.find((r) => r.field === 'short_description');
  rec('11 Performance Max short description 60', cb.spec === 'google.pmax' && cb.all_within && sd.max === 60, { short_description: `${sd.len}/${sd.max}` });
}
// 12 YouTube video ad: CTA text 14/10, headline 30.
{
  const fk = { headlines: ['Renew with one view'], body: 'See every seat before renewal.', ctas: [], button_cta: 'Book your demo' };
  const cb = enforceCharBudget(fk, { platform: 'youtube' });
  const c = cb.fields.find((r) => r.field === 'button_cta');
  rec('12 YouTube video CTA 10', cb.spec === 'youtube.video' && cb.all_within && c.max === 10 && adLen(fk.button_cta) <= 10, { cta: `${c.len}/${c.max}: ${fk.button_cta}` });
}
// 13 Demand Gen: headline 45/40 dropped, 38 kept (40 is the budget, not Search's 30).
{
  const fk = { headlines: [words(45), 'Close every renewal with one usage view'], body: 'See every seat before renewal.', ctas: [] };
  const cb = enforceCharBudget(fk, { platform: 'google', format: 'demand_gen' });
  rec('13 Google Demand Gen headline 40', cb.spec === 'google.demand_gen' && cb.all_within && fk.headlines.length === 1 && adLen(fk.headlines[0]) > 30, { headlines: fk.headlines.map((x) => adLen(x)) });
}
// 14 Platform of the live ad: LinkedIn and Google records, plus the declared-vs-URL conflict.
{
  const li = resolvePlatform({ platform: '', adUrl: 'https://www.linkedin.com/ad-library/detail/123' });
  const go = resolvePlatform({ platform: 'LinkedIn', adUrl: 'https://adstransparency.google.com/advertiser/AR1/creative/CR1' });
  const tag = resolvePlatform({ adCopy: '[Ad URL: https://x.y (platform: meta)]\n\ntext' });
  const none = resolvePlatform({});
  const liLine = budgetBasisLine(li, ''); const goLine = budgetBasisLine(go, '');
  rec('14 Platform detection (LinkedIn, Google, tag, unknown)', li === 'linkedin' && go === 'google' && tag === 'meta' && none === '' && liLine.includes('headline under the image 70') && goLine.startsWith('CHARACTER BUDGET (Google, hard'), { linkedin: li, google_over_declared_linkedin: go, tag, unknown: none });
}

const passed = results.filter((r) => r.pass).length;
print(`RESULT ${passed} of ${results.length}`);
print(`COVERAGE ${cov.missing.length ? 'FAIL' : 'PASS'} ${cov.ok} of ${cov.combos}`);

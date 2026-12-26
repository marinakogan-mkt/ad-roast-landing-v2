// ped-1226-roast-titulos-dentro-del-limite (Marina, voice 26 Dec 2026 11:52): "make sure that the product itself,
// like our roast, proposes titles within the character budget".
// 5 cases, 5 platforms/profiles, every model answer MOCKED (no API, no cost). Each case starts from an over-length
// proposal and checks it is caught (copy pass re-ask, or the final zero-token gate enforceCharBudget) and that the
// fix kit that comes out has every ad line inside its platform's no-truncation budget.
// Run (no node on this Mac):  PRUEBA=1 jsc -m test/fixkit/char-budget.jsc.mjs
// Prints one JSON line per case and a last line "RESULT n of 5".
import { enforceCharBudget, fixKitLimits, adLen, validateFixKit, budgetBasisLine, fixKitLimitsPrompt } from '../../api/_platform-rules.js';
import { copyPass, applyCopyPass } from '../../api/_copy-pass.js';

const fam = (a) => a.map(([angle, text]) => ({ angle, text }));
const usage = { in: 0, out: 0 };
const results = [];

/* Every ad line of the final fix kit within budget, measured independently of the gate's own report. */
function allWithin(fk, platform, format = '') {
  const l = fixKitLimits(platform, format);
  const over = validateFixKit({ platform, format, fixKit: fk }).filter((v) => v.rule === 'length' && !/^landing/.test(v.field));
  const t = (x) => (x && typeof x === 'object' ? x.text : x);
  const extra = [];
  for (const [f, max] of [['bar_headlines', l.headline], ['headlines', l.headline], ['creative_headlines', l.creative_headline], ['ctas', l.cta], ['descriptions', l.description]]) {
    (Array.isArray(fk[f]) ? fk[f] : []).forEach((x, i) => { if (max && adLen(t(x), l.key) > max) extra.push(`${f}[${i}] ${adLen(t(x), l.key)}>${max}`); });
  }
  if (fk.body && l.body && adLen(fk.body, l.key) > l.body) extra.push(`body ${adLen(fk.body, l.key)}>${l.body}`);
  return { ok: !over.length && !extra.length, over: over.map((v) => `${v.field}[${v.index}] ${v.len}>${v.max}`).concat(extra) };
}
function record(name, platform, proposal, caughtBy, fk, extra = {}) {
  const w = allWithin(fk, platform, extra.format || '');
  const r = { case: name, platform, proposal, caught_by: caughtBy, final_within_budget: w.ok, over_left: w.over, char_budget_all_within: !!(fk.char_budget && fk.char_budget.all_within), ...extra.info };
  r.pass = !!(w.ok && r.char_budget_all_within && extra.caught);
  results.push(r);
  print(JSON.stringify(r));
}

const LANDING = 'Cin7 connects inventory, orders and every sales channel in one system. No stockouts, no spreadsheets. Sync stock across Amazon listings, your store and wholesale in real time. Forecast demand and reorder before you run out.';

// CASE 1 - LinkedIn: the copy pass answers with an 82-char title under the image (budget 70, hard 200). The re-ask fixes it.
{
  const platform = 'linkedin';
  const prompts = [];
  const over = 'Connect inventory, orders and every sales channel so stock stays right everywhere today';
  const good = [['outcome', 'Keep stock right on every channel without a single spreadsheet'], ['mechanism', 'See inventory, orders and sales channels update in one system'], ['proof', 'Forecast demand and reorder before your bestsellers run out']];
  const body = 'Stockouts start when inventory lives in spreadsheets. Cin7 connects inventory, orders and every sales channel in one system, so stock stays in sync in real time and you reorder before you run out.';
  let n = 0;
  const call = async (sys, user) => {
    prompts.push(user); n++;
    const titles = n === 1 ? [['outcome', over], good[1], good[2]] : good;
    return { obj: { positioning: 'one system for stock', titles: titles.map(([angle, text]) => ({ angle, text, improves: 'headline' })), body: { text: body, improves: 'copy' } }, usage, err: '' };
  };
  const rec = { platform, company: 'Cin7', adCopy: 'Inventory software', adCta: 'Learn More', landingText: LANDING, result: { fix_kit: { bar_headlines: fam([['x', 'Old title for the ad under image']]), body: 'Old body.', ctas: ['See how it works'] }, issues: [] } };
  const cp = await copyPass(rec, { apiKey: 'test', call, withCreative: false });
  const fk = rec.result.fix_kit;
  applyCopyPass(fk, cp, { platform });
  enforceCharBudget(fk, { platform });
  const promptHasBudget = prompts[0].includes('CHARACTER BUDGET (LinkedIn') && prompts[0].includes('headline under the image 70 (hard max 200)');
  const reasked = prompts.length === 2 && /titles\[0\]: 8\d chars, max 70/.test(prompts[1]);
  record('1 LinkedIn title under the image', platform, `title ${adLen(over)} chars, budget 70 (hard 200)`, reasked ? 'copy pass re-ask (one retry)' : 'NOT re-asked', fk,
    { caught: reasked && promptHasBudget, info: { prompt_has_budget_line: promptHasBudget, final_titles: fk.bar_headlines.map((x) => `${adLen(x.text)}: ${x.text}`) } });
}

// CASE 2 - Meta: the re-ask still returns one 36-char title (budget 27, no hard max) and a written CTA of 33 sits in the kit. Title dropped by the copy pass, CTA dropped by the gate.
{
  const platform = 'meta';
  const prompts = [];
  const overT = 'Stop paying for tools nobody opens';
  const titles = [['pain', overT + ' now'], ['outcome', 'Cut unused seats this month'], ['proof', 'See every seat in one view']];
  const body = 'Unused licenses drain budget every month. See every seat in one view and cut the ones nobody opens before renewal.';
  const call = async (sys, user) => { prompts.push(user); return { obj: { titles: titles.map(([angle, text]) => ({ angle, text })), body: { text: body } }, usage, err: '' }; };
  const rec = { platform, company: 'Zylo', adCopy: 'SaaS spend', adCta: 'Learn More', landingText: 'See every license and seat in one view. Cut unused seats before renewal. Unused licenses drain budget every month.', result: { fix_kit: { bar_headlines: fam([['x', 'Old one']]), body: 'Old.', ctas: ['Find the seats nobody is using now', 'Cut unused seats'] }, issues: [] } };
  const cp = await copyPass(rec, { apiKey: 'test', call, withCreative: false });
  const fk = rec.result.fix_kit;
  applyCopyPass(fk, cp, { platform });
  const cb = enforceCharBudget(fk, { platform });
  const ctaCaught = cb.fixed.some((x) => x.field === 'ctas' && x.action === 'dropped' && x.len > 27);
  const titleCaught = !fk.bar_headlines.some((x) => x.text === titles[0][1]) && prompts.length === 2 && /titles\[0\]: 38 chars, max 27/.test(prompts[1]);
  record('2 Meta headline + written CTA', platform, `title 38 chars and CTA 34 chars, budget 27 (Meta publishes no hard max)`, 'copy pass re-ask, then drop; CTA by final gate', fk,
    { caught: ctaCaught && titleCaught, info: { prompt_has_budget_line: prompts[0].includes('CHARACTER BUDGET (Meta'), final_titles: fk.bar_headlines.map((x) => `${adLen(x.text)}: ${x.text}`), final_ctas: fk.ctas } });
}

// CASE 3 - Google Search: after the passes the kit holds a 38-char headline, a 104-char description and a 121-char body (hard 30 / 90 / 90). Gate only (zero tokens).
{
  const platform = 'google';
  const fk = {
    headlines: ['Find vulnerable code before attackers do', 'Fix risky code in minutes', 'Scan every pull request'],
    headline_angles: ['pain', 'speed', 'coverage'],
    descriptions: ['Scan every pull request for vulnerable dependencies and get a fix you can merge in the same review cycle today.', 'One scan per pull request, with a fix you can merge.'],
    body: 'Scan every pull request for vulnerable code. Get a fix you can merge before release, without slowing your developers down.',
    ctas: ['Start a free scan'], button_cta: null,
  };
  const before = { h: adLen(fk.headlines[0], 'google_search'), d: adLen(fk.descriptions[0], 'google_search'), b: adLen(fk.body, 'google_search') };
  const cb = enforceCharBudget(fk, { platform });
  const caught = cb.over_before === 3 && cb.fixed.length === 3;
  record('3 Google Search RSA headline, description, body', platform, `headline ${before.h}/30, description ${before.d}/90, body ${before.b}/90 (all hard)`, 'final gate (zero tokens)', fk,
    { caught, info: { prompt_has_budget_line: fixKitLimitsPrompt(platform, '').startsWith('CHARACTER BUDGET (Google, hard'), final_headlines: fk.headlines, headline_angles: fk.headline_angles, final_body: `${adLen(fk.body, 'google_search')}: ${fk.body}` } });
}

// CASE 4 - Google Display: all three image headlines over 76 and an overlay of 52 (AdRoast legibility rule 76 / 40). No option fits, so each is cut at a word with no dangling word.
{
  const platform = 'google'; const format = 'display';
  const long = (s) => s;
  const fk = {
    headlines: ['Close the books in days', 'Reconcile every account fast', 'Audit-ready numbers monthly'],
    creative_headlines: fam([
      ['pain', long('Finance teams lose a whole week every month closing the books by hand across spreadsheets and email')],
      ['outcome', long('Close the books in days instead of weeks with every account reconciled automatically for your auditors')],
      ['proof', long('Every journal entry matched to its source document so your auditors stop asking for the same evidence')],
    ]),
    creative_fix: { headline_before: 'Modern accounting', overlay_after: 'Reconciled automatically for every single account', why: '' },
    body: 'Close the books in days with every account reconciled.',
    ctas: ['Book a demo'], button_cta: 'Learn More',
  };
  const lens = fk.creative_headlines.map((x) => adLen(x.text, 'google_display'));
  const ov = adLen(fk.creative_fix.overlay_after, 'google_display');
  const cb = enforceCharBudget(fk, { platform, format });
  const dangling = fk.creative_headlines.some((x) => /\b(a|an|the|and|or|of|to|for|with|by|in|on|your|so|that)$/i.test(x.text));
  const caught = cb.fixed.filter((x) => x.field === 'creative_headlines' && x.action === 'cut_at_word').length === 3 && cb.fixed.some((x) => x.field === 'creative_fix.overlay_after') && !dangling;
  record('4 Google Display image headlines + overlay', platform, `image headlines ${lens.join('/')} over 76, overlay ${ov} over 40`, 'final gate, cut at a word', fk,
    { format, caught, info: { final_creative: fk.creative_headlines.map((x) => `${adLen(x.text)}: ${x.text}`), overlay: fk.creative_fix.overlay_after, headline_after_mirror_ok: fk.creative_fix.headline_after === fk.creative_headlines[0].text } });
}

// CASE 5 - Meta primary text: a 214-char body (budget 125 before "see more") and a 31-char title under the image already saved on an old roast. Served through the gate: whole sentences only, title dropped.
{
  const platform = 'facebook';
  const fk = {
    bar_headlines: [{ angle: 'pain', text: 'Your reps lose deals to slow quotes', why: 'x' }, { angle: 'outcome', text: 'Send a quote in five minutes', why: 'y' }, { angle: 'proof', text: 'Quotes your buyers can sign', why: 'z' }],
    headlines: [], body: 'Slow quotes lose deals. Build an accurate quote in five minutes from the deal record and send it for signature right away. Your reps stop chasing approvals in email and your buyers sign the same day they ask for a price.',
    ctas: ['Get a quote demo'], button_cta: 'Learn More',
  };
  const b0 = adLen(fk.body); const t0 = adLen(fk.bar_headlines[0].text);
  const cb = enforceCharBudget(fk, { platform });
  const wholeSentence = /[.!?]$/.test(fk.body);
  const caught = cb.fixed.some((x) => x.field === 'body' && x.action === 'whole_sentences') && cb.fixed.some((x) => x.field === 'bar_headlines' && x.action === 'dropped') && wholeSentence && fk.headlines[0] === fk.bar_headlines[0].text;
  record('5 Meta primary text + title (old roast, served)', platform, `body ${b0}/125, title ${t0}/27`, 'final gate at serve time', fk,
    { caught, info: { final_body: `${adLen(fk.body)}: ${fk.body}`, final_titles: fk.bar_headlines.map((x) => `${adLen(x.text)}: ${x.text}`), whys_kept: fk.bar_headlines.every((x) => x.why) } });
}

// Sanity: Marina's example (Cin7, image line) is inside LinkedIn's budget.
{
  const t = 'No stockouts, no spreadsheets, every channel is in sync';
  print(JSON.stringify({ sanity: 'Cin7 image line', chars: adLen(t), linkedin_title_budget: fixKitLimits('linkedin').headline, image_line_budget: fixKitLimits('linkedin').creative_headline }));
}
const passed = results.filter((r) => r.pass).length;
print(`RESULT ${passed} of ${results.length}`);

// Image headlines in the ticket style (Marina 30 Dec 2026). Offline: the API answer is a stub, nothing paid.
// PRUEBA=1 node --test test/fields/image-headline.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { creativePass, wholeRoast, IMAGE_HEADLINE_MODEL, CREATIVE_PASS_VERSION, owesCreativePass } from '../../api/_creative-lazy.js';
import { fixAcronyms } from '../../api/_copy-pass.js';
import { landingPlain, fetchLandingText } from '../../api/_copy-rules.js';

const rec = () => ({ platform: 'linkedin', company: 'Klaviyo', adScreenshot: 'aGk=', adCopy: 'A more a-peeling CRM has arrived', icp: 'Marketing leaders at B2C brands sending batch-and-blast campaigns', landingText: '18% Savings in tech costs switching to Klaviyo. GUIDE. Email, SMS and support on one customer profile.', result: { issues: [], fix_kit: { bar_headlines: [], creative_headlines: [] } } });
const opt = (angle, text, source, score = 8) => ({ angle, text, source, score, why: 'x' });
async function run(options, r = rec()) {
  const real = globalThis.fetch; let body;
  globalThis.fetch = async (u, o) => { body = JSON.parse(o.body); return { json: async () => ({ usage: {}, content: [{ type: 'text', text: JSON.stringify({ headline_before: 'Is your CRM ripe for an upgrade', options }) }] }) }; };
  try { return { out: await creativePass(r, { apiKey: 'stub' }), body }; } finally { globalThis.fetch = real; }
}
test('sends the landing text and the ticket examples, on the chosen model', async () => {
  const { out, body } = await run([opt('Pain', 'Toss the CRM that sends every shopper the same message', 'batch-and-blast campaigns'), opt('Proof', 'One brand cut tech costs 18% by switching to Klaviyo', '18% Savings in tech costs switching to Klaviyo'), opt('Outcome', 'Put email, texts and support on one customer guide', 'Email, SMS and support on one customer profile')]);
  assert.equal(out.options.length, 3);
  assert.equal(body.model, IMAGE_HEADLINE_MODEL);
  assert.ok(body.messages[0].content[1].text.includes('18% Savings in tech costs'));
  assert.ok(body.system[0].text.includes('Keep account opening moving'));
  assert.ok(out.options[2].text.includes('guide'), 'a capitalised page label never changes the case of a word');
});
test('drops invented numbers, unsourced claims and slogans', async () => {
  const { out } = await run([opt('Proof', 'One brand cut tech costs 43% by switching to Klaviyo', '18% Savings in tech costs'), opt('Pain', 'Your warehouse robots stall whenever the forklift battery dies', 'forklift battery robots warehouse'), opt('Outcome', 'Marketing, but better', 'support on one customer profile')]);
  assert.equal(out.ok, false);
});
test('saved roasts from the previous style owe a new pass once', () => {
  assert.equal(owesCreativePass({ ...rec(), creative_pass: 7 }), true);
  assert.equal(owesCreativePass({ ...rec(), creative_pass: CREATIVE_PASS_VERSION }), false);
});
test('landing text leaves menus out and refuses private hosts', async () => {
  const t = landingPlain('<head><title>T</title><meta name="description" content="D"></head><nav>Menu item</nav><h1>Hero &amp; more</h1><footer>Legal</footer>');
  assert.match(t, /T\. D\..*Hero & more/); assert.doesNotMatch(t, /Menu item|Legal/);
  assert.equal(await fetchLandingText('http://169.254.169.254/x', ''), '');
  assert.equal(await fetchLandingText('http://localhost/x', ''), '');
});
test('an ad that mentions IT does not capitalise the word it', () => {
  assert.equal(fixAcronyms("Can't see other teams' work? Put it in Jira", 'Silos across marketing and IT'), "Can't see other teams' work? Put it in Jira");
  assert.equal(fixAcronyms('Your ai agents', ''), 'Your AI agents');
});
test('a number must be in the inputs as a whole number', async () => {
  const r = rec(); r.landingText = 'Founded in 2018. Email, SMS and support on one customer profile.';
  const { out } = await run([opt('Proof', 'One brand cut tech costs by 18 points after switching', 'Email, SMS and support on one customer profile')], r);
  assert.equal(out.ok, false);
});
test('the whole roast reaches the writer, not the old image headlines', () => {
  const t = wholeRoast({ result: { overall_score: 6, issues: [{ title: 'Visual', score: 7, explanation: 'good pun' }, { title: 'Benefit', score: 3, explanation: 'zero specifics' }], landing_page_roast: { overall_score: 5, cta_score: 6, cta_feedback: 'no switching offer', trust_score: 4, trust_feedback: 'no logos', top_issues: ['No switch narrative'], quick_wins: ['Add hero'] }, ad_landing_mismatch: { alignment_score: 5, verdict: 'loses the hook', disconnects: [{ problem: 'CRM vs AI', fix: 'switch page' }] }, fix_case: { note: 'Solid ad' }, next_steps: [{ step: 'Add proof', detail: 'one stat' }], experiments: [{ title: 'Pain hook', description: 'test it' }], fix_kit: { rationale: 'leads with pain', creative_headlines: [{ text: 'OLD LINE' }] } } });
  for (const x of ['ad 6/10, landing 5/10, ad-landing match 5/10', 'zero specifics', 'no switching offer', 'no logos', 'No switch narrative', 'Add hero', 'CRM vs AI. Fix: switch page', 'Solid ad', 'one stat', 'test it', 'leads with pain']) assert.ok(t.includes(x), x);
  assert.ok(t.indexOf('zero specifics') < t.indexOf('good pun')); assert.ok(!t.includes('OLD LINE'));
  assert.ok(wholeRoast({}).length < 200);
});
test('a headline that copies the proposed post text is dropped', async () => {
  const r = rec(); r.result.fix_kit.body = 'An agent built only to summarize may also send email with your enterprise data.';
  const { out } = await run([opt('Pain', 'An agent built to summarize may also send email with your data', 'Email, SMS and support on one customer profile')], r);
  assert.equal(out.ok, false);
});
test('a bare question is dropped, a question with its answer stays', async () => {
  const { out } = await run([opt('Pain', 'Still slipping on scattered customer data?', 'batch-and-blast campaigns'), opt('Outcome', 'Email here, helpdesk there? Switch to one CRM', 'Email, SMS and support on one customer profile')]);
  assert.deepEqual(out.options.map((o) => o.angle), ['Outcome']);
});

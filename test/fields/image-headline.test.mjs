// Image headlines in the ticket style (Marina 30 Dec 2026). Offline: the API answer is a stub, nothing paid.
// PRUEBA=1 node --test test/fields/image-headline.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { creativePass, IMAGE_HEADLINE_MODEL, CREATIVE_PASS_VERSION, owesCreativePass } from '../../api/_creative-lazy.js';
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

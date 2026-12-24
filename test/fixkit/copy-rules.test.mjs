// Shared copy criterion (api/_copy-rules.js, Marina 24 Dec 2026): title under the image goes with its button, image headlines
// are full claims of 8 to 14 words with no final period, body inside the platform budget. Offline, no model call.
// Fixture: copy written by the new copy pass (PRUEBA=1, Max plan) for 5 real roasts: a4864c28 9d0a5825 e635ac16 445928fa 0da0296e.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { copyLineProblems, titleVsButton, barButton, CLAIM_CRITERIA, MAX_TITLE_EXAMPLES } from '../../api/_copy-rules.js';
import { checkCopy } from '../../api/_copy-pass.js';

const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/copy-rules-5-roasts.json', import.meta.url), 'utf8'));

test('the 5 real roasts pass every deterministic copy rule', () => {
  for (const [id, r] of Object.entries(fx)) {
    const p = copyLineProblems(r.fix_kit, { platform: r.platform, button: r.button, company: r.company });
    assert.deepEqual(p, [], `${id} ${r.company}: ${JSON.stringify(p)}`);
  }
});

test('a bar title that is a question or repeats the button is flagged', () => {
  assert.match(titleVsButton('Why does the same machine need two visits?', 'Request Demo'), /isolated/);
  assert.match(titleVsButton('Request a demo of the platform today', 'Request Demo'), /repeats the button/);
  assert.equal(titleVsButton("Turn your senior techs' closed cases into step-by-step guidance", 'Request Demo'), '');
  const v = checkCopy({ titles: [{ text: 'Is your data clean?' }, { text: 'See every merge checked by policy' }, { text: 'Get the six steps for AI code' }], body: 'x' }, { platform: 'linkedin', button: 'Download' });
  assert.ok(v.some((x) => x.field === 'titles' && x.index === 0 && /isolated/.test(x.why)));
});

test('button: fix kit first, then the ad, none on Google', () => {
  assert.equal(barButton({ platform: 'linkedin', adCta: 'Learn more', result: { fix_kit: { button_cta: 'Download' } } }), 'Download');
  assert.equal(barButton({ platform: 'meta', adCta: 'Sign up', result: { fix_kit: {} } }), 'Sign up');
  assert.equal(barButton({ platform: 'google_search', result: { fix_kit: { button_cta: 'Learn More' } } }), '');
});

test('slogan image headline, final period and over-budget body are flagged', () => {
  const p = copyLineProblems({ bar_headlines: ['a b c d e', 'f g h i j', 'k l m n o'], creative_headlines: ['Data you can trust.'], body: 'x'.repeat(200) + '.' }, { platform: 'linkedin', button: 'Learn More' });
  assert.ok(p.some((x) => x.field === 'creative_headlines' && /words/.test(x.why)));
  assert.ok(p.some((x) => x.field === 'creative_headlines' && /period/.test(x.why)));
  assert.ok(p.some((x) => x.field === 'body' && /max 150/.test(x.why)));
});

test('the criterion carries the Max example Marina chose', () => {
  assert.ok(MAX_TITLE_EXAMPLES.some((x) => /senior techs' closed cases/.test(x.text)));
  assert.match(CLAIM_CRITERIA, /LANDING PAGE TEXT/);
});

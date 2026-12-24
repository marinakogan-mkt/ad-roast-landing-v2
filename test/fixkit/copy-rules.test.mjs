// Shared copy criterion (api/_copy-rules.js, Marina 24 Dec 2026): title under the image goes with its button, image headlines
// are full claims of 8 to 14 words with no final period, body inside the platform budget. Offline, no model call.
// Fixture: 5 real roasts (a4864c28 9d0a5825 e635ac16 445928fa 0da0296e), bar titles and body from the lazy bar fix and body pass
// with the home page text (PRUEBA=1, Max plan, 24 Dec 2026), image headlines from the copy pass.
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

test('button: the ad first, then the fix kit, none on Google', () => {
  assert.equal(barButton({ platform: 'linkedin', adCta: '', result: { fix_kit: { button_cta: 'Download' } } }), 'Download');
  assert.equal(barButton({ platform: 'meta', adCta: 'Sign up', result: { fix_kit: { button_cta: 'Book Now' } } }), 'Sign Up');
  assert.equal(barButton({ platform: 'google_search', result: { fix_kit: { button_cta: 'Learn More' } } }), '');
});

test('slogan image headline, final period and over-budget body are flagged', () => {
  const p = copyLineProblems({ bar_headlines: ['a b c d e', 'f g h i j', 'k l m n o'], creative_headlines: ['Data you can trust.'], body: 'x'.repeat(200) + '.' }, { platform: 'linkedin', button: 'Learn More' });
  assert.ok(p.some((x) => x.field === 'creative_headlines' && /words/.test(x.why)));
  assert.ok(p.some((x) => x.field === 'creative_headlines' && /period/.test(x.why)));
  assert.ok(p.some((x) => x.field === 'body' && /max 180/.test(x.why)));
});

test('the criterion carries the Max example Marina chose', () => {
  assert.ok(MAX_TITLE_EXAMPLES.some((x) => /senior techs' closed cases/.test(x.text)));
  assert.match(CLAIM_CRITERIA, /LANDING PAGE TEXT/);
});

import { barTitleProblem, ctaLabel } from '../../api/_copy-rules.js';
import { barTitlesOwed } from '../../api/_bar-fix.js';

test('bar title: final period, fragment and comma list are flagged (Kanopy, Jira)', () => {
  assert.match(barTitleProblem('Get a free 90-day Shadow AI assessment from Kanopy Security.', { platform: 'linkedin', button: 'Request Demo' }), /period/);
  assert.match(barTitleProblem('Add marketing, design, IT', { platform: 'meta', button: 'Sign Up' }), /fragment/);
  assert.match(barTitleProblem('One customer profile', { platform: 'meta', button: 'Learn More' }), /fragment/);
  assert.equal(barTitleProblem("See every team's plan live", { platform: 'meta', button: 'Sign Up' }), '');
  assert.equal(barTitleProblem("Turn your senior techs' closed cases into step-by-step guidance", { platform: 'linkedin', button: 'Request Demo' }), '');
});

test('CTA: the ad real button wins over the fix kit button (Snyk Learn more vs Download)', () => {
  const rec = { platform: 'linkedin', adCta: 'Learn more', result: { fix_kit: { button_cta: 'Download' } } };
  assert.equal(barButton(rec), 'Learn More');
  assert.equal(ctaLabel('sign up'), 'Sign Up');
});

test('saved roasts owe new bar titles when written before the criterion or failing it', () => {
  const t = (a) => a.map((text) => ({ angle: 'x', text }));
  assert.equal(barTitlesOwed({ platform: 'linkedin', result: { fix_kit: { bar_headlines: t(['a b c d e f g', 'h i j k l m n', 'o p q r s t u']) } } }), 'rules');
  assert.equal(barTitlesOwed({ platform: 'meta', result: { fix_kit: { bar_rules: 2, bar_headlines: t(['Add marketing, design, IT', "See every team's plan live", 'Start a shared plan in minutes']) } } }), 'check');
  assert.equal(barTitlesOwed({ platform: 'meta', result: { fix_kit: { bar_rules: 2, bar_headlines: t(["See every team's plan live", 'Start a shared plan today', 'Get one board per team']) } } }), '');
  assert.equal(barTitlesOwed({ platform: 'google_search', result: { fix_kit: { headlines: ['x'] } } }), '');
});

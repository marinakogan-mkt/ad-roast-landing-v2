// Regression for the lazy fix-kit repair (api/_fixkit-lazy.js): opening an OLD roast whose
// fix_kit has an over-limit field fixes ONLY that field, never the whole roast, leaves the scores
// and the in-limit siblings untouched, and NEVER saves an over-limit value. Trigger case: the
// ClickUp LinkedIn roast 445928fa shipped a bar headline of 82 chars (LinkedIn max 70).
//
// Cheapest-first: deterministic shortening (no model), then one batched model call, then a
// word-boundary trim. Run (no network): node --test test/fixkit/lazy-repair.test.mjs
// Called WITHOUT an apiKey, so the model step is skipped: this proves detection, the deterministic
// tier and the "never over the limit" guarantee offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lazyRepairFixKit, deterministicShorten, wordTrimTo } from '../../api/_fixkit-lazy.js';
import { validateFixKit, fixKitLimits, adLen } from '../../api/_platform-rules.js';

const fam = (texts) => texts.map((t, i) => ({ angle: ['pain', 'outcome', 'speed'][i] || ('a' + i), text: t }));
const pad = (n, label = '') => (label + 'o'.repeat(Math.max(0, n - label.length))).slice(0, n);
const lenV = (fk, opts) => validateFixKit({ fixKit: fk, requireAngles: false, ...opts }).filter((x) => x.rule === 'length');
const K = fixKitLimits('linkedin').key;

test('deterministic shortening (no model) tightens a filler-rich string under the limit', () => {
  const d = deterministicShorten('The really big and bold idea that wins', 20, K);
  assert.ok(d !== null && adLen(d, K) <= 20, 'brought under 20 without a model');
  assert.notEqual(d, 'The really big and bold idea that wins');
  assert.equal(deterministicShorten('Supercalifragilisticexpialidocious', 10, K), null, 'a no-filler long word returns null (model/trim handles it)');
  assert.equal(deterministicShorten('Short line', 70, K), 'Short line', 'a fitting string is returned unchanged');
});

test('ClickUp case: an 82-char LinkedIn bar headline is brought within 70, offline (trim), scores untouched', async () => {
  const parsed = {
    fix_kit: {
      bar_headlines: fam([pad(82, 'Stop the chaos of scattered '), 'See every task in one place', 'One home for all team work']),
      creative_headlines: fam([pad(77, 'All work '), 'One place', 'Move faster']),
      body: 'Short body.', ctas: ['Try it free'], button_cta: 'Learn More', rationale: 'Fits.',
    },
    scores: { overall: 6 }, named_third_parties: [],
  };
  const before = JSON.stringify(parsed.scores);
  const out = await lazyRepairFixKit(parsed, { platform: 'linkedin', company: 'ClickUp', hasImage: true }); // no apiKey
  assert.equal(out.changed, true);
  assert.ok(adLen(parsed.fix_kit.bar_headlines[0].text, K) <= 70, 'headline within 70');
  assert.deepEqual(lenV(parsed.fix_kit, { platform: 'linkedin', company: 'ClickUp', hasImage: true }), [], 'no length violations remain');
  assert.equal(JSON.stringify(parsed.scores), before, 'scores untouched');
  assert.equal(parsed.fix_kit.bar_headlines[1].text, 'See every task in one place', 'in-limit sibling untouched');
  assert.equal(out.stats.calls, 0, 'no model call without an apiKey');
  assert.ok(out.stats.byTrim >= 1, 'headline fixed by the trim fallback');
  assert.ok(out.before.some((b) => b.ref === 'bar_headlines.0' && b.len === 82), 'original value is backed up');
});

test('a fix_kit already within every limit is a no-op with no model call', async () => {
  const parsed = { fix_kit: {
    bar_headlines: fam(['Cut triage time in half', 'See every task in one place', 'One home for all work']),
    creative_headlines: fam(['All your work', 'One place to look', 'Teams move faster']),
    body: 'Keep work in one place.', ctas: ['Try it free'], button_cta: 'Learn More', rationale: 'Fits.',
  } };
  const out = await lazyRepairFixKit(parsed, { platform: 'linkedin', company: 'ClickUp', hasImage: true });
  assert.equal(out.changed, false);
  assert.equal(out.reason, 'within-limits');
  assert.equal(out.stats.calls, 0);
});

test('word-boundary trim never exceeds the limit and leaves short text alone', () => {
  assert.ok(adLen(wordTrimTo(pad(90, 'hello world '), 70, K), K) <= 70);
  assert.equal(wordTrimTo('short text', 70, K), 'short text');
});

// Regression for the lazy fix-kit repair (api/_fixkit-lazy.js): opening an OLD roast whose
// fix_kit has an over-limit field regenerates ONLY that field, never the whole roast, leaves the
// scores and the in-limit siblings untouched, and NEVER saves an over-limit value. Trigger case:
// the ClickUp LinkedIn roast 445928fa shipped a bar headline of 82 chars (LinkedIn max 70).
//
// Run (no network): node --test test/fixkit/lazy-repair.test.mjs
// The repair is called WITHOUT an apiKey, so the model step is skipped and the safe word-boundary
// trim does the shortening: this proves detection + the "never over the limit" guarantee offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lazyRepairFixKit, wordTrimTo } from '../../api/_fixkit-lazy.js';
import { validateFixKit, fixKitLimits, adLen } from '../../api/_platform-rules.js';

const fam = (texts) => texts.map((t, i) => ({ angle: ['pain', 'outcome', 'speed'][i] || ('a' + i), text: t }));
const pad = (n, label = '') => (label + 'o'.repeat(Math.max(0, n - label.length))).slice(0, n);
const lenV = (fk, opts) => validateFixKit({ fixKit: fk, requireAngles: false, ...opts }).filter((x) => x.rule === 'length');

test('ClickUp case: an 82-char LinkedIn bar headline is detected and repaired to within 70, offline via trim', async () => {
  const parsed = {
    fix_kit: {
      bar_headlines: fam([pad(82, 'Stop the chaos of scattered '), 'See every task in one place', 'One home for all team work']),
      creative_headlines: fam([pad(41, 'All work '), 'One place', 'Move faster']),
      body: 'Bring tasks and docs together so teams stop app switching.',
      ctas: ['Try it free'], button_cta: 'Learn More', rationale: 'Fits.',
    },
    scores: { overall: 6 }, named_third_parties: [],
  };
  const before = JSON.stringify(parsed.scores);
  const key = fixKitLimits('linkedin').key;

  const v0 = lenV(parsed.fix_kit, { platform: 'linkedin', company: 'ClickUp', hasImage: true });
  assert.ok(v0.some((x) => x.field === 'bar_headlines' && x.len === 82 && x.max === 70), 'the 82-char headline is a length violation at 70');

  const out = await lazyRepairFixKit(parsed, { platform: 'linkedin', company: 'ClickUp', hasImage: true }); // no apiKey
  assert.equal(out.changed, true);
  assert.ok(adLen(parsed.fix_kit.bar_headlines[0].text, key) <= 70, 'bar headline is now within 70');
  assert.deepEqual(lenV(parsed.fix_kit, { platform: 'linkedin', company: 'ClickUp', hasImage: true }), [], 'no length violations remain');
  assert.equal(JSON.stringify(parsed.scores), before, 'scores untouched');
  assert.equal(parsed.fix_kit.bar_headlines[1].text, 'See every task in one place', 'in-limit sibling untouched');
  assert.ok(out.before.some((b) => b.ref === 'bar_headlines.0' && b.len === 82), 'original value is backed up');
});

test('a fix_kit already within every limit is a no-op with no model call', async () => {
  const parsed = { fix_kit: {
    bar_headlines: fam(['Cut triage time in half', 'See every task in one place', 'One home for all work']),
    creative_headlines: fam(['All your work', 'One place to look', 'Teams move faster']),
    body: 'Bring tasks and docs together so teams stop switching apps.', ctas: ['Try it free'], button_cta: 'Learn More', rationale: 'Fits.',
  } };
  const out = await lazyRepairFixKit(parsed, { platform: 'linkedin', company: 'ClickUp', hasImage: true });
  assert.equal(out.changed, false);
  assert.equal(out.reason, 'within-limits');
  assert.equal(out.usage.calls, 0);
});

test('word-boundary trim never exceeds the limit and leaves short text alone', () => {
  assert.ok(adLen(wordTrimTo(pad(90, 'hello world '), 70, 'linkedin'), 'linkedin') <= 70);
  assert.equal(wordTrimTo('short text', 70, 'linkedin'), 'short text');
});

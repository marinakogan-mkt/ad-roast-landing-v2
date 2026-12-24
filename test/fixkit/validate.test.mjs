// Regression: AdRoast's generated fix_kit must never exceed a platform's length limits,
// for every platform and field, so enforceFixKit regenerates the overlong copy instead of
// shipping it. Trigger case: the ClickUp LinkedIn roast 445928fa shipped bar headlines of
// 55 / 57 / 82 chars (LinkedIn bar-title limit 70) and creative headlines over 40. The 82 and
// the 41 must be flagged by validateFixKit so the repair loop rewrites them.
//
// Lives at test/fixkit/validate.test.mjs on branch fixkit-reglas. Run:
//   node --test test/fixkit/validate.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFixKit, fixKitLimits } from '../../api/_platform-rules.js';

const fam = (texts) => texts.map((t, i) => ({ angle: ['pain', 'outcome', 'speed'][i] || ('a' + i), text: t }));
const pad = (n, label = '') => (label + 'o'.repeat(Math.max(0, n - label.length))).slice(0, n);
const lengthViolations = (v) => v.filter((x) => x.rule === 'length');

test('ClickUp case: a LinkedIn bar headline over 70 and a creative headline over 76 are flagged', () => {
  const fixKit = {
    bar_headlines: fam([pad(82, 'Stop the chaos '), 'See every task in one place', 'One home for all team work']),
    creative_headlines: fam([pad(77, 'All work '), 'One place', 'Move faster']),
    body: 'Bring tasks and docs together so teams stop app switching.',
    ctas: ['Try it free'], button_cta: 'Learn More', rationale: 'Fits the platform and pushes the click.',
  };
  const v = validateFixKit({ platform: 'linkedin', fixKit, hasImage: true, requireAngles: true, company: 'ClickUp' });
  const bar = lengthViolations(v).find((x) => x.field === 'bar_headlines');
  assert.ok(bar, 'the 82-char LinkedIn bar headline must be a length violation');
  assert.equal(bar.len, 82);
  assert.equal(bar.max, 70);
  assert.ok(
    lengthViolations(v).some((x) => x.field === 'creative_headlines' && x.index === 0),
    'the 77-char creative headline must be a length violation (max 76)',
  );
});

test('a fix_kit within every LinkedIn limit has no length violations', () => {
  const fixKit = {
    bar_headlines: fam(['Cut triage time in half', 'See every task in one place', 'One home for all work']),
    creative_headlines: fam(['All your work', 'One place to look', 'Teams move faster']),
    body: 'Bring tasks and docs together so teams stop switching apps.',
    ctas: ['Try it free'], button_cta: 'Learn More', rationale: 'Fits the platform.',
  };
  const v = validateFixKit({ platform: 'linkedin', fixKit, hasImage: true, requireAngles: true, company: 'ClickUp' });
  assert.deepEqual(lengthViolations(v), [], 'no field should exceed a LinkedIn limit');
});

test('the length rule holds on every platform (Google hard at 30, Meta at 27)', () => {
  const g = validateFixKit({ platform: 'google', format: 'search', fixKit: {
    headlines: fam([pad(31, 'Save hours '), 'Cut busywork today', 'One tool for teams']),
    body: 'Bring tasks and docs together now.',
    descriptions: ['Bring tasks and docs together so teams stop switching apps today.'],
    ctas: ['Start free'], rationale: 'Fits RSA.',
  }, requireAngles: true, company: 'Acme' });
  const gl = lengthViolations(g).find((x) => x.field === 'headlines');
  assert.ok(gl && gl.max === 30 && gl.severity === 'hard', 'a 31-char Google headline is a hard length violation at 30');

  const m = validateFixKit({ platform: 'meta', fixKit: {
    bar_headlines: fam([pad(28, 'Save time '), 'Cut busywork', 'One team home']),
    creative_headlines: fam(['All your work', 'One place', 'Move faster']),
    body: 'Bring tasks and docs together.', ctas: ['Shop now'], button_cta: 'Learn More', rationale: 'Fits Meta.',
  }, hasImage: true, requireAngles: true, company: 'Acme' });
  const ml = lengthViolations(m).find((x) => x.field === 'bar_headlines');
  assert.ok(ml && ml.max === 27, 'a 28-char Meta headline is a length violation at 27');
  assert.equal(fixKitLimits('meta').headline, 27);
});

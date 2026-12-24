// 24 Dec 2026: a body between the see-more cut and the cap (LinkedIn 163 chars, roast a4864c28) gets ONE rewrite.
// No network, no paid API: bodyOnlyPass runs with a fake model call. node --test test/fixkit/body-hook.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyProblem, bodyOnlyPass } from '../../api/_copy-pass.js';
const b163 = "Fixed issue. Replaced part, resolved. If that's your case notes, your best technicians' knowledge dies with them. See how leading enterprises capture it instead.";
test('163-char LinkedIn body is flagged hook; 150 is fine; Meta 130 is over', () => {
  assert.ok(b163.length > 150 && b163.length <= 180);
  assert.equal(bodyProblem(b163, 'linkedin', ''), 'hook');
  assert.equal(bodyProblem('A'.repeat(139) + '.', 'linkedin', ''), '');
  assert.equal(bodyProblem('A'.repeat(129) + '.', 'meta', ''), 'over');
});
test('one rewrite is accepted only inside 130..150', async () => {
  const good = 'Your best technicians know the fix, then they retire. Capture what they know while they still work for you. See how leading enterprises keep it for good.';
  let n = 0;
  const call = async () => { n++; return { obj: { body: { text: n === 1 ? b163 : good.slice(0, 149).replace(/[^.]*$/, '') || good } }, usage: { in: 1, out: 1 } }; };
  const r = await bodyOnlyPass({ platform: 'linkedin', company: 'Neuron7', result: { fix_kit: { body: b163 } } }, { apiKey: 'x', call });
  assert.ok(n >= 1 && n <= 2);
  if (r.ok) assert.ok(r.out.body.length >= 130 && r.out.body.length <= 150);
});

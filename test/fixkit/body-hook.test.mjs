// LinkedIn body (Marina 24 Dec 2026, 17:50 rule): 130 to 180 characters, and the FIRST sentence ends inside the first 150 so the
// message is read before "see more". No network, no paid API: bodyOnlyPass runs with a fake model call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyProblem, bodyOnlyPass } from '../../api/_copy-pass.js';
const b163 = "Fixed issue. Replaced part, resolved. If that's your case notes, your best technicians' knowledge dies with them. See how leading enterprises capture it instead.";
const longFirst = 'Your best technicians know every fix by heart and then they retire, change teams or leave the company and the knowledge that kept your fleet running leaves too. Capture it.';
test('LinkedIn: up to 180 is fine when the first sentence ends inside 150; a longer first sentence is hook; Meta 130 is over', () => {
  assert.ok(b163.length > 150 && b163.length <= 180);
  assert.equal(bodyProblem(b163, 'linkedin', ''), '');
  assert.ok(longFirst.length <= 180);
  assert.equal(bodyProblem(longFirst, 'linkedin', ''), 'hook');
  assert.equal(bodyProblem('A'.repeat(129) + '.', 'meta', ''), 'over');
});
test('a rewrite is accepted only inside 130..180 with the first sentence inside 150', async () => {
  const good = "If your case notes say 'Fixed issue,' the next technician learns nothing. Neuron7 guides techs step by step and captures what worked and why. Request a demo to see it.";
  let n = 0;
  const call = async () => { n++; return { obj: { body: { text: n === 1 ? longFirst : good } }, usage: { in: 1, out: 1 } }; };
  const r = await bodyOnlyPass({ platform: 'linkedin', company: 'Neuron7', result: { fix_kit: { body: longFirst } } }, { apiKey: 'x', call });
  assert.equal(n, 2);
  assert.ok(r.ok);
  assert.equal(r.out.body, good);
});
test('LinkedIn body under 155 is short (Neuron7 146 after the refill), 160 is fine', () => {
  const b146 = "If your case notes say 'Fixed issue,' the next technician learns nothing. Capture the real fix so your whole field team can use it on the next call.";
  assert.ok(b146.length < 155);
  assert.equal(bodyProblem(b146, 'linkedin', ''), 'short');
  assert.equal(bodyProblem(b146 + ' Request a demo.', 'linkedin', ''), '');
});

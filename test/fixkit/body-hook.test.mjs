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
  const good = 'When your senior techs retire, the fixes they never wrote down leave with them. Neuron7 learns from the cases they closed, so every technician gets their answer next call.';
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

import { bodyWeakEnd, bodyNumbersNotInSource, BODY_RULE, MAX_BODY_EXAMPLE } from '../../api/_copy-rules.js';
import { checkCopy } from '../../api/_copy-pass.js';
test('body positioning B (Marina 24 Dec): fact first, mechanism + result last; numbers only from the page; no generic closer', () => {
  assert.match(BODY_RULE, /OPEN ON A CONCRETE FACT/);
  assert.match(MAX_BODY_EXAMPLE.text, /so their fixes stay/);
  assert.match(bodyWeakEnd('Notes lose the fix. Neuron7 captures it. Request a demo to see it work.'), /closer/);
  assert.match(bodyWeakEnd('A. And it feeds that intelligence back into the system.'), /closer/);
  assert.equal(bodyWeakEnd('When senior techs retire, their fixes leave. Neuron7 learns from the cases they closed, so their fixes stay.'), '');
  const home = 'Captured expert knowledge 46% faster resolutions';
  assert.match(bodyNumbersNotInSource('70% of service organizations face knowledge loss.', home), /70%/);
  assert.equal(bodyNumbersNotInSource('46% faster resolutions came from captured expert knowledge.', home), '');
  const v = checkCopy({ titles: [], body: '70% of service organizations face significant knowledge loss from retiring technicians. Neuron7 learns from the cases your senior techs closed, so their fixes stay when they leave.' }, { platform: 'linkedin', source: home }).filter((x) => x.field === 'body');
  assert.ok(v.some((x) => /numbers not on the landing/.test(x.why)));
});

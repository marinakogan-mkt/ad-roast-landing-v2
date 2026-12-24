// Admin refill of ONE roast's body + bar titles (api/_refill-copy.js). No network, no paid API: fake redis and fake model calls.
// PRUEBA=1 node --test test/fixkit/refill-copy.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { refillCopy } from '../../api/_refill-copy.js';

function memRedis(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v, o = {}) => { if (o.nx && m.has(k)) return null; m.set(k, v); return 'OK'; }, del: async (k) => m.delete(k), incr: async (k) => { const n = (parseInt(m.get(k) || '0', 10) || 0) + 1; m.set(k, String(n)); return n; } };
}
const OLD_BODY = "Fixed issue. Replaced part, resolved. If that's your case notes, your best technicians' knowledge dies with them. See how leading enterprises capture it instead.";
const NEW_BODY = "\"Fixed issue.\" \"Replaced part, resolved.\" Your best techs don't write great notes. They don't have to. Neuron7 analyzes the parts they replaced and the fixes that worked.";
const HOME = 'Neuron7 service resolution intelligence. Analyzes case notes, parts replaced and the fixes that worked. Coaching inside your CRM each time a technician closes a case.';
const TITLES = ["Turn your senior techs' closed cases into step by step guidance", 'See how Neuron7 scores each case note and flags what is missing', 'Coaching inside your CRM each time a technician closes a case', 'Watch a closed case become guidance for the next technician', 'See which fixes worked across every closed service case'];
const rec0 = () => ({ id: 'a4864c28', platform: 'linkedin', company: 'Neuron7', adCta: 'Request Demo', website: 'neuron7.ai', adCopy: 'Fixed issue. Replaced part, resolved.', result: { overall_score: 5, issues: [], fix_kit: { body: OLD_BODY, button_cta: 'Request Demo', bar_rules: 1, bar_headlines: [{ text: "Case notes like 'fixed it' teach no one anything" }], creative_headlines: [{ text: 'Your best technicians retire and their fixes leave with them for good' }] } } });

test('refills body and bar titles of one roast, passes the home text to both, saves once, outside the lazy caps', async () => {
  const redis = memRedis({ 'roast:report:a4864c28': JSON.stringify(rec0()), 'usage:bodypass:2026-12-24': '60', 'usage:barfix:2026-12-24': '150' });
  const seen = { body: '', titles: '' };
  const callBody = async (sys, user) => { seen.body = user; return { obj: { body: { text: NEW_BODY, improves: 'x' } }, usage: { in: 1, out: 1 } }; };
  const callTitles = async (sys, user) => { seen.titles = user; return { obj: { titles: TITLES.map((text) => ({ angle: 'mechanism', text, gives: 'the demo' })) }, usage: { in: 1, out: 1 } }; };
  const r = await refillCopy('a4864c28', { redis, apiKey: 'k', callBody, callTitles, fetchHome: async () => HOME });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.changed, ['body', 'bar_headlines']);
  assert.ok(seen.body.includes('parts replaced'), 'body pass got the landing text');
  assert.ok(seen.titles.includes('parts replaced'), 'title pass got the landing text');
  assert.equal(r.body.body, NEW_BODY);
  assert.ok(NEW_BODY.length >= 130 && NEW_BODY.length <= 180);
  assert.equal(r.body.bar_headlines.length, 3);
  assert.equal(r.body.button, 'Request Demo');
  const saved = JSON.parse(redis.m.get('roast:report:a4864c28'));
  assert.equal(saved.result.fix_kit.body, NEW_BODY);
  assert.equal(saved.refill_copy_backup.body, OLD_BODY);
  assert.equal(saved.body_hook_pass, 1);
  assert.equal(redis.m.get('usage:bodypass:2026-12-24'), '60', 'lazy body cap untouched');
  assert.equal(redis.m.get('usage:barfix:2026-12-24'), '150', 'lazy bar cap untouched');
  assert.equal(redis.m.has('roast:refillcopy:a4864c28'), false, 'lock released');
  // Second call without again=1 does not spend again.
  let n = 0; const r2 = await refillCopy('a4864c28', { redis, apiKey: 'k', callBody: async () => { n++; return { obj: null, usage: { in: 0, out: 0 } }; }, callTitles: async () => { n++; return { obj: null, usage: { in: 0, out: 0 } }; }, fetchHome: async () => HOME });
  assert.equal(r2.status, 409); assert.equal(n, 0);
});

test('refuses bad ids, missing roasts and a running lock; a failed pass keeps the stored copy', async () => {
  const redis = memRedis({ 'roast:report:a4864c28': JSON.stringify(rec0()) });
  assert.equal((await refillCopy('../x', { redis, apiKey: 'k' })).status, 400);
  assert.equal((await refillCopy('zzzzzzzz', { redis, apiKey: 'k' })).status, 404);
  assert.equal((await refillCopy('a4864c28', { redis, apiKey: '' })).status, 503);
  redis.m.set('roast:refillcopy:a4864c28', '1');
  assert.equal((await refillCopy('a4864c28', { redis, apiKey: 'k', fetchHome: async () => HOME })).status, 423);
  redis.m.delete('roast:refillcopy:a4864c28');
  const bad = async () => ({ obj: null, usage: { in: 0, out: 0 }, err: 'x' });
  const r = await refillCopy('a4864c28', { redis, apiKey: 'k', callBody: bad, callTitles: bad, fetchHome: async () => HOME });
  assert.equal(r.status, 502);
  const saved = JSON.parse(redis.m.get('roast:report:a4864c28'));
  assert.equal(saved.result.fix_kit.body, OLD_BODY);
  assert.equal(saved.refill_copy_v, undefined);
});

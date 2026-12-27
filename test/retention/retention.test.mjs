// Report retention (api/_retention.js): 365 days only for Marina's own roasts, 90 for anyone else (Marina, Guardar
// 27 Dec 2026). No network, no paid API. Run: PRUEBA=1 node --test test/retention/retention.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { reportTtl, isOwnerEmail, followReportTtl, REPORT_TTL_OWNER_S, REPORT_TTL_DEFAULT_S } from '../../api/_retention.js';
import { refillCopy } from '../../api/_refill-copy.js';

const D = 86400;

test('helper: 365 d only for the owner account, 90 d for everyone else', () => {
  assert.equal(REPORT_TTL_OWNER_S, 365 * D);
  assert.equal(REPORT_TTL_DEFAULT_S, 90 * D);
  assert.equal(reportTtl({ email: 'marina.kogan@adroast.in' }), 365 * D);
  assert.equal(reportTtl(' Marina.Kogan@AdRoast.in '), 365 * D, 'case and spaces do not matter');
  assert.equal(reportTtl({ email: 'marina.kogan@brandswithpurpose.us' }), 90 * D, 'Apify service account = other people');
  assert.equal(reportTtl({ email: 'someone@example.com' }), 90 * D);
  assert.equal(reportTtl({ email: '' }), 90 * D, 'anonymous');
  assert.equal(reportTtl({}), 90 * D);
  assert.equal(reportTtl(null), 90 * D);
  assert.equal(reportTtl(undefined), 90 * D);
  assert.equal(reportTtl({ email: 'marina.kogan@adroast.in.evil.com' }), 90 * D, 'exact match only');
  assert.equal(isOwnerEmail('x-marina.kogan@adroast.in'), false);
});

test('followReportTtl: a lazy pin follows its report, floor 90 d, cap 365 d', () => {
  assert.equal(followReportTtl(-2), 90 * D, 'report missing');
  assert.equal(followReportTtl(-1), 90 * D, 'no expiry');
  assert.equal(followReportTtl(10 * D), 90 * D);
  assert.equal(followReportTtl(300 * D), 300 * D);
  assert.equal(followReportTtl(400 * D), 365 * D);
  assert.equal(followReportTtl('x'), 90 * D);
});

// Five real roasts from the live roast:index (owner as stored in record.email). The outside person's address is
// replaced by a placeholder: only "not Marina" matters to the rule.
const REAL = [
  { id: '088c28ee', company: 'monday.com', email: 'marina.kogan@adroast.in', days: 365 },
  { id: '7e79714a', company: 'Waratek', email: 'marina.kogan@adroast.in', days: 365 },
  { id: '7addb9ec', company: 'Anvilogic', email: 'marina.kogan@adroast.in', days: 365 },
  { id: '8d565bb5', company: 'Semgrep', email: 'marina.kogan@brandswithpurpose.us', days: 90 },
  { id: '7388f875', company: 'Ness Digital Engineering', email: 'client@outside-company.example', days: 90 },
];
for (const r of REAL) {
  test(`real roast ${r.id} (${r.company}) gets ${r.days} days`, () => {
    assert.equal(reportTtl({ email: r.email }) / D, r.days);
  });
}

// A re-save (admin copy refill) keeps the owner's TTL: never shortens Marina's 365, never lengthens someone else's 90.
function memRedis(init = {}) {
  const m = new Map(Object.entries(init)); const ex = new Map();
  return { m, ex, get: async (k) => m.get(k) ?? null, set: async (k, v, o = {}) => { if (o.nx && m.has(k)) return null; m.set(k, v); if (o.ex) ex.set(k, o.ex); return 'OK'; }, del: async (k) => m.delete(k), incr: async () => 1 };
}
const TITLES = ['See every closed case become guidance for the next tech', 'Watch Neuron7 score each case note and flag gaps', 'Coaching inside your CRM each time a case closes', 'Turn closed cases into step by step guidance', 'See which fixes worked across every service case'];
const BODY = '"Fixed issue." "Replaced part, resolved." Your best techs do not write great notes. They do not have to. Neuron7 analyzes the parts they replaced and the fixes.';
const rec = (email) => ({ id: 'a4864c28', email, platform: 'linkedin', company: 'Neuron7', adCta: 'Request Demo', website: 'neuron7.ai', result: { fix_kit: { body: 'Old body.', button_cta: 'Request Demo', bar_rules: 1, bar_headlines: [{ text: 'Old' }], creative_headlines: [{ text: 'Old image line' }] } } });
for (const [email, days] of [['marina.kogan@adroast.in', 365], ['someone@example.com', 90], ['', 90]]) {
  test(`re-save keeps ${days} d for ${email || 'anonymous'}`, async () => {
    const redis = memRedis({ 'roast:report:a4864c28': JSON.stringify(rec(email)) });
    const r = await refillCopy('a4864c28', { redis, apiKey: 'k', fetchHome: async () => 'Neuron7 home',
      callBody: async () => ({ obj: { body: { text: BODY, improves: 'x' } }, usage: { in: 1, out: 1 } }),
      callTitles: async () => ({ obj: { titles: TITLES.map((text) => ({ angle: 'mechanism', text, gives: 'demo' })) }, usage: { in: 1, out: 1 } }) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(redis.ex.get('roast:report:a4864c28'), days * D);
  });
}

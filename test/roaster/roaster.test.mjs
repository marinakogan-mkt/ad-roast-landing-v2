// Who is roasting (ped-1229-roast-pide-nombre-empresa-linkedin). No network, no API: every fetch is stubbed.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STORE, ctl } from './redis-mem.mjs';

process.env.ANTHROPIC_API_KEY = 'test'; process.env.UPSTASH_REDIS_REST_URL = 'x'; process.env.UPSTASH_REDIS_REST_TOKEN = 'x';
const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  if (!String(url).startsWith('https://api.anthropic.com/')) throw new Error('no network in tests: ' + url);
  return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify(MODEL) }] }) };
};
const MODEL = {
  icp_mismatch: 'ok', overall_score: 6, issues: [], policy_flags: [], named_third_parties: [],
  landing_page_roast: { overall_score: 5, top_issues: ['a'], quick_wins: ['b'] },
  ad_landing_mismatch: { alignment_score: 5, verdict: 'v', disconnects: [] },
  fix_kit: { bar_headlines: [], headlines: ['h'], body: 'b', ctas: ['Learn More'] }, experiments: [], next_steps: []
};
const roast = (await import('../../api/roast.js')).default;
const auth = (await import('../../api/auth.js')).default;
const { cleanRoasterField, moveRoaster } = await import('../../api/_roaster.js');
const { Redis } = await import('./redis-mem.mjs');
const cookieName = (await import('../../api/auth/_allowlist.js')).buildSessionCookie('T').split('=')[0];

const EMAIL = 'jane@corp.com';
const FULL = { company: 'Acme', name: 'Jane Doe', linkedin: 'https://www.linkedin.com/in/janedoe' };
const PAYLOAD = { platform: 'linkedin', offerType: 'demo', icpDescription: 'Security leaders at mid-market SaaS companies', adCopy: 'Stop chasing alerts. See the three that matter.', landingCopy: 'Landing copy that is long enough to be read by the scorer.', company: 'Sweet', website: 'sweet.security' };
async function call(fn, { body, headers = {}, query = {}, method = 'POST' } = {}) {
  const res = { code: 200, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = structuredClone(b); return this; }, send(b) { this.body = b; return this; } };
  await fn({ method, body, headers, query, socket: {} }, res);
  return res;
}
const asUser = { cookie: `${cookieName}=tok` };
const save = (body, headers = asUser) => call(auth, { body, headers, query: { action: 'roaster-profile' } });

beforeEach(() => { STORE.clear(); calls.length = 0; ctl.down = false; STORE.set('auth:session:tok', { email: EMAIL, mode: 'roast' }); STORE.set('roast:apikey:ak_live_1', EMAIL); });

test('first website roast stops and asks, before any fetch or token spend', async () => {
  const r = await call(roast, { body: PAYLOAD, headers: asUser });
  assert.deepEqual(r.body, { needsProfile: true, profile: { company: '', name: '', linkedin: '' } });
  assert.equal(calls.length, 0);
  assert.equal(STORE.get('roast:index'), undefined);
});

test('each screen saves its own answer; half-answered accounts are asked only for the rest', async () => {
  assert.deepEqual((await save({ company: 'Acme' })).body, { success: true, complete: false });
  const r = await call(roast, { body: PAYLOAD, headers: asUser });
  assert.deepEqual(r.body.profile, { company: 'Acme', name: '', linkedin: '' });
  await save({ name: 'Jane Doe' });
  assert.equal((await save({ linkedin: 'linkedin.com/in/janedoe/?utm=1' })).body.complete, true);
});

test('with the answers saved the roast runs; the browser gets them, stored reports and caches never do', async () => {
  await save(FULL);
  const r = await call(roast, { body: PAYLOAD, headers: asUser });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.ok(r.body._reportId, JSON.stringify(r.body).slice(0, 300));
  assert.deepEqual(r.body._entitlement.profile, FULL);
  for (const [k, v] of STORE) if (k !== 'roast:profile:' + EMAIL) assert.doesNotMatch(JSON.stringify(v instanceof Set ? [...v] : v), /janedoe|Jane Doe/, k);
  const again = await call(roast, { body: PAYLOAD, headers: asUser }); // out of tokens now: locked, and not asked again
  assert.equal(again.body.needsProfile, undefined);
});

test('API key, MCP, admin audit, unlimited accounts and anonymous callers are never asked', async () => {
  for (const headers of [{ 'x-api-key': 'ak_live_1' }, { authorization: 'Bearer ak_live_1' }]) {
    const r = await call(roast, { body: { ...PAYLOAD, landingCopy: '' }, headers });
    assert.equal(r.body.needsLanding, true); // went past the profile step to the next one
  }
  assert.equal((await call(roast, { body: { ...PAYLOAD, landingCopy: '', isAdvancedAudit: true }, headers: asUser })).body.needsLanding, true);
  STORE.set('auth:session:tok', { email: 'marina.kogan@adroast.in', mode: 'roast' });
  assert.equal((await call(roast, { body: { ...PAYLOAD, landingCopy: '' }, headers: asUser })).body.needsLanding, true);
  assert.equal((await call(roast, { body: PAYLOAD })).body._gated, true);
  assert.equal(calls.length, 0);
});

test('saving needs a signed-in roast account and valid answers', async () => {
  assert.equal((await save(FULL, {})).code, 401);
  STORE.set('auth:session:tok', { email: EMAIL, mode: 'partner' });
  assert.equal((await save(FULL)).code, 401);
  STORE.set('auth:session:tok', { email: EMAIL, mode: 'roast' });
  for (const bad of [{ company: ' ' }, { name: '12' }, { linkedin: 'https://linkedin.com/company/acme' }, { linkedin: 'https://evil.com/linkedin.com/in/x' }, {}]) assert.equal((await save(bad)).code, 400, JSON.stringify(bad));
  assert.equal(STORE.get('roast:profile:' + EMAIL), undefined);
  assert.equal(cleanRoasterField('linkedin', 'http://de.linkedin.com/in/josé-pérez?x=1').value, 'https://www.linkedin.com/in/josé-pérez');
  assert.equal(cleanRoasterField('name', 'A\n<b>B').value, 'A b B');
});

test('an email change takes the answers along', async () => {
  await save(FULL);
  await moveRoaster(new Redis(), EMAIL, 'new@corp.com');
  assert.match(JSON.stringify(STORE.get('roast:profile:new@corp.com')), /janedoe/);
  assert.equal(STORE.has('roast:profile:' + EMAIL), false);
});

test('the alert email carries who, every input and the scores, from the payload sent', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const a = html.indexOf('const roastAlertEmail ='), b = html.indexOf('/* Who is roasting, one question per screen');
  const build = new Function("const OFFER_OPTIONS = [{ id: 'demo', label: 'Book a Demo' }];" + html.slice(a, b) + 'return roastAlertEmail;')();
  const data = { ...MODEL, _entitlement: { email: EMAIL, plan: 'free', remaining: 0, profile: FULL } };
  const m = build(data, { ...PAYLOAD, landingUrl: 'https://sweet.security/demo', adUrl: 'https://www.linkedin.com/ad-library/detail/1', adImageUrl: 'https://img/x.jpg' }, 'https://www.adroast.in/report/abc');
  assert.equal(m.subject, '🔥 New roast by Jane Doe, Acme | jane@corp.com | Ad: 6 of 10 | LP: 5 of 10 | linkedin');
  for (const x of [EMAIL, 'Name: Jane Doe', 'Company: Acme', 'LinkedIn: ' + FULL.linkedin, 'COMPANY ROASTED: Sweet', 'WEBSITE: sweet.security', 'PLATFORM: linkedin', 'OFFER: Book a Demo', 'LANDING URL: https://sweet.security/demo', 'ad-library/detail/1', 'https://img/x.jpg', PAYLOAD.icpDescription, PAYLOAD.adCopy, PAYLOAD.landingCopy, '/report/abc']) assert.ok(m.message.includes(x), x);
  const board = build(data, { source: 'ad-library', offerType: 'other', platform: 'linkedin' }, '');
  assert.match(board.message, /OFFER: not asked on a board roast/);
  assert.match(build({ overall_score: 5 }, {}, '').message, /ROASTED BY: -\n/); // never throws on a bare result
});

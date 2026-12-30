// Who is roasting (ped-1229-roast-pide-nombre-empresa-linkedin). No network, no API: every fetch is stubbed.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import dns from 'node:dns';
import { STORE, ctl } from './redis-mem.mjs';

process.env.ANTHROPIC_API_KEY = 'test'; process.env.UPSTASH_REDIS_REST_URL = 'x'; process.env.UPSTASH_REDIS_REST_TOKEN = 'x';
// DNS is faked too: only these names exist; 'timeout' makes every lookup fail without an answer.
const DNS = { names: new Set(['acme.com', 'corp.com']), timeout: false };
const answer = async (d) => { if (DNS.timeout) throw Object.assign(new Error('x'), { code: 'ESERVFAIL' }); if (DNS.names.has(d)) return ['1.2.3.4']; throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); };
dns.promises.resolve4 = answer; dns.promises.resolve6 = answer;
const calls = [];
const EXA = { reply: null };
globalThis.fetch = async (url, opts) => {
  calls.push(String(url));
  if (String(url) === 'https://api.exa.ai/search') return EXA.reply(JSON.parse(opts.body));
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
const { cleanRoasterField, moveRoaster, rememberGoogleName, readRoaster } = await import('../../api/_roaster.js');
const { probes, checkLinkedIn, checkSite, isPublicIp, CAPS } = await import('../../api/_verify.js');
const { SEARCH_CAPS } = await import('../../api/_people.js');
const { Redis } = await import('./redis-mem.mjs');
const cookieName = (await import('../../api/auth/_allowlist.js')).buildSessionCookie('T').split('=')[0];

const EMAIL = 'maya@corp.com';
const FULL = { company: 'Acme', name: 'Maya Lindgren', linkedin: 'https://www.linkedin.com/in/mayalindgren' };
const PAYLOAD = { platform: 'linkedin', offerType: 'demo', icpDescription: 'Security leaders at mid-market SaaS companies', adCopy: 'Stop chasing alerts. See the three that matter.', landingCopy: 'Landing copy that is long enough to be read by the scorer.', company: 'Sweet', website: 'sweet.security' };
async function call(fn, { body, headers = {}, query = {}, method = 'POST' } = {}) {
  const res = { code: 200, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = structuredClone(b); return this; }, send(b) { this.body = b; return this; } };
  await fn({ method, body, headers, query, socket: {} }, res);
  return res;
}
const asUser = { cookie: `${cookieName}=tok` };
const save = (body, headers = asUser) => call(auth, { body, headers, query: { action: 'roaster-profile' } });

beforeEach(() => { probes.linkedin = async () => ({ ok: null }); probes.site = async () => ({ ok: null }); STORE.clear(); calls.length = 0; ctl.down = false; DNS.timeout = false; STORE.set('auth:session:tok', { email: EMAIL, mode: 'roast' }); STORE.set('roast:apikey:ak_live_1', EMAIL); });

test('first website roast stops and asks, before any fetch or token spend', async () => {
  const r = await call(roast, { body: PAYLOAD, headers: asUser });
  assert.deepEqual(r.body, { needsProfile: true, profile: { company: '', name: '', linkedin: '', checks: {} } });
  assert.equal(calls.length, 0);
  assert.equal(STORE.get('roast:index'), undefined);
});

test('each screen saves its own answer; half-answered accounts are asked only for the rest', async () => {
  assert.deepEqual((await save({ company: 'Acme' })).body, { success: true, complete: false });
  const r = await call(roast, { body: PAYLOAD, headers: asUser });
  assert.equal(r.body.profile.company, 'Acme'); assert.equal(r.body.profile.name, '');
  await save({ name: 'Maya Lindgren' });
  assert.equal((await save({ linkedin: 'linkedin.com/in/mayalindgren/?utm=1' })).body.complete, true);
});

test('with the answers saved the roast runs; the browser gets them, stored reports and caches never do', async () => {
  await save(FULL);
  const r = await call(roast, { body: PAYLOAD, headers: asUser });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.ok(r.body._reportId, JSON.stringify(r.body).slice(0, 300));
  for (const k of Object.keys(FULL)) assert.equal(r.body._entitlement.profile[k], FULL[k]);
  for (const [k, v] of STORE) if (k !== 'roast:profile:' + EMAIL) assert.doesNotMatch(JSON.stringify(v instanceof Set ? [...v] : v), /mayalindgren|Maya Lindgren/, k);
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

test('fake entries are refused, real unusual ones are not', () => {
  const no = { company: ['ABC', 'abc', 'test', 'asdf', 'aaaa', 'Company', '1234', 'abcabcabc'], name: ['abc abc', 'Test User', 'asdf qwer', 'aaa bbb', 'John Doe', 'first last', 'Maya 123', 'maya@corp.com', 'test'], linkedin: ['linkedin.com/in/yourname', 'linkedin.com/in/abc', 'linkedin.com/in/me', 'linkedin.com/in/ab', 'linkedin.com/in/test', 'linkedin.com/in/aaaa', 'linkedin.com/in/asdfgh'] };
  const yes = { company: ['abc.com', 'HP', '3M', 'IBM', 'Abcam', 'Testim', '株式会社', "O'Reilly Media"], name: ['Bar Refaeli', 'Na Li', 'Bo Xu', 'Lee Aaron', 'José Pérez', "Siobhan O'Neil", 'Ng Wei', '李娜', 'Ana van der Berg', 'Åsa Öberg'], linkedin: ['linkedin.com/in/mayalindgren', 'https://uk.linkedin.com/in/maya-l-82b1a4/', 'linkedin.com/in/bo-xu', 'linkedin.com/in/%E6%9D%8E%E5%A8%9C-1a2b'] };
  for (const f in no) for (const v of no[f]) assert.equal(cleanRoasterField(f, v).ok, false, f + ' ' + v);
  for (const f in yes) for (const v of yes[f]) { const r = cleanRoasterField(f, v); assert.ok(r.ok && !r.soft, f + ' ' + v + ' ' + (r.error || r.soft)); }
});

test('what cannot be confirmed is asked once and then accepted; a failed lookup never stops anyone', async () => {
  let r = await save({ company: 'Zorblatt Labs' });
  assert.equal(r.code, 400); assert.equal(r.body.soft, true);
  assert.equal(STORE.get('roast:profile:' + EMAIL), undefined);
  assert.equal((await save({ company: 'Zorblatt Labs', confirm: true })).code, 200);
  assert.equal((await save({ company: 'nope-nope.io' })).body.soft, true);
  assert.equal((await save({ company: 'ABC', confirm: true })).code, 400); // a placeholder cannot be confirmed through
  r = await save({ name: 'Madonna' });
  assert.equal(r.body.soft, true);
  assert.equal((await save({ name: 'Madonna', confirm: true })).code, 200);
  DNS.timeout = true;
  assert.equal((await save({ company: 'Qwibble' })).code, 200);
});

test('the marks: matches says what it matched, everything else is unconfirmed', async () => {
  const marks = async (email, a, google) => { STORE.clear(); STORE.set('auth:session:tok', { email, mode: 'roast' }); if (google) await rememberGoogleName(new Redis(), email, google); const r = await save({ ...a, confirm: true }); assert.equal(r.code, 200, JSON.stringify(r.body)); return (await readRoaster(new Redis(), email)).checks; };
  let c = await marks('maya.lindgren@acme.com', FULL);
  assert.equal(c.company, 'matches the email domain acme.com'); assert.equal(c.name, 'matches the email address'); assert.match(c.linkedin, /^matches the name/);
  c = await marks('ml99@gmail.com', { ...FULL, linkedin: 'linkedin.com/in/someone-else' }, 'Maya Lindgren');
  assert.match(c.company, /^unconfirmed \(personal email; a site exists at acme.com/); assert.match(c.name, /Google account/); assert.match(c.linkedin, /^unconfirmed/);
  c = await marks('bob@corp.com', FULL, 'Bob Stone');
  assert.match(c.company, /^unconfirmed \(the email is at corp.com/); assert.equal(c.name, 'unconfirmed (their Google account says Bob Stone)');
  assert.equal((await marks('x@mail.acme.co.uk', FULL)).company, 'matches the email domain mail.acme.co.uk');
  assert.match((await marks('x@gmail.com', { ...FULL, company: 'gmail.com' })).company, /^unconfirmed/);
});

test('the Google name is offered as a prefill, not saved as an answer', async () => {
  await rememberGoogleName(new Redis(), EMAIL, 'Maya Lindgren');
  const r = await call(roast, { body: PAYLOAD, headers: asUser });
  assert.equal(r.body.needsProfile, true); assert.equal(r.body.profile.name, ''); assert.deepEqual(r.body.profile.suggest, { name: 'Maya Lindgren' });
});

test('an email change takes the answers along', async () => {
  await save(FULL);
  await moveRoaster(new Redis(), EMAIL, 'new@corp.com');
  assert.match(JSON.stringify(STORE.get('roast:profile:new@corp.com')), /mayalindgren/);
  assert.equal(STORE.has('roast:profile:' + EMAIL), false);
});

test('the alert email carries who, every input and the scores, from the payload sent', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const a = html.indexOf('const roastAlertEmail ='), b = html.indexOf('/* Who is roasting, one question per screen');
  const build = new Function("const OFFER_OPTIONS = [{ id: 'demo', label: 'Book a Demo' }];" + html.slice(a, b) + 'return roastAlertEmail;')();
  const data = { ...MODEL, _entitlement: { email: EMAIL, plan: 'free', remaining: 0, profile: { ...FULL, checks: { linkedin: 'matches the name they gave (profile not opened)' } } } };
  const m = build(data, { ...PAYLOAD, landingUrl: 'https://sweet.security/demo', adUrl: 'https://www.linkedin.com/ad-library/detail/1', adImageUrl: 'https://img/x.jpg' }, 'https://www.adroast.in/report/abc');
  assert.equal(m.subject, '🔥 New roast by Maya Lindgren, Acme | maya@corp.com | Ad: 6 of 10 | LP: 5 of 10 | linkedin');
  for (const x of [EMAIL, 'Name: Maya Lindgren', 'Company: Acme', 'LinkedIn: ' + FULL.linkedin + ' [matches the name they gave (profile not opened)]', 'maya@corp.com [confirmed by sign-in]', '[unconfirmed]', 'COMPANY ROASTED: Sweet', 'WEBSITE: sweet.security', 'PLATFORM: linkedin', 'OFFER: Book a Demo', 'LANDING URL: https://sweet.security/demo', 'ad-library/detail/1', 'https://img/x.jpg', PAYLOAD.icpDescription, PAYLOAD.adCopy, PAYLOAD.landingCopy, '/report/abc']) assert.ok(m.message.includes(x), x);
  const board = build(data, { source: 'ad-library', offerType: 'other', platform: 'linkedin' }, '');
  assert.match(board.message, /OFFER: not asked on a board roast/);
  assert.match(build({ overall_score: 5 }, {}, '').message, /ROASTED BY: -\n/); // never throws on a bare result
});

test('verified: a real profile and website are stored and reach the alert; fakes are refused or marked', async () => {
  let opened = 0;
  probes.linkedin = async (u) => { opened++; return u.endsWith('/nobody-here') ? { ok: false } : { ok: true, name: 'Maya R. Lindgren' }; };
  probes.site = async (d) => ({ ok: d === 'acme.com' });
  await save({ company: 'acme.com' }); await save({ name: 'Maya Lindgren' });
  assert.equal((await save({ linkedin: 'linkedin.com/in/nobody-here', confirm: true })).code, 400); // cannot be confirmed through
  assert.equal((await save({ linkedin: FULL.linkedin })).code, 200);
  let p = await readRoaster(new Redis(), EMAIL);
  assert.deepEqual(p.verified, { linkedin: true, website: 'acme.com' });
  assert.match(p.checks.linkedin, /^verified: the profile exists and the name on it is Maya R\. Lindgren/);
  await save({ name: 'Bob Stone' });
  let r = await save({ linkedin: FULL.linkedin });
  assert.equal(r.body.soft, true); assert.match(r.body.error, /belongs to Maya R\. Lindgren/);
  assert.equal((await save({ linkedin: FULL.linkedin, confirm: true })).code, 200);
  assert.equal(opened, 2); // an already verified link is not opened again
  p = await readRoaster(new Redis(), EMAIL);
  assert.equal(p.verified.linkedin, false); assert.match(p.checks.linkedin, /not the name they gave/);
  await save({ company: 'Acme' }); // a guessed site is never "verified"
  assert.equal((await readRoaster(new Redis(), EMAIL)).verified.website, '');
});

test('daily caps: over the limit nothing is opened and nobody is blocked', async () => {
  let opened = 0; probes.linkedin = async () => { opened++; return { ok: true, name: 'Maya Lindgren' }; };
  for (let i = 0; i < CAPS.user + 3; i++) assert.equal((await save({ linkedin: 'linkedin.com/in/maya-lindgren-' + i })).code, 200);
  assert.equal(opened, CAPS.user);
  assert.equal((await readRoaster(new Redis(), EMAIL)).verified.linkedin, false);
});

test('reading the pages: 999 is unknown, 404 is no, redirects stay on LinkedIn, private addresses are refused', async () => {
  const page = '<meta property="og:title" content="Maya Lindgren - CMO at Acme | LinkedIn"><link rel="canonical" href="https://www.linkedin.com/in/mayalindgren">';
  const g = (status, body = '', location = '') => async () => ({ status, body, location });
  assert.deepEqual(await checkLinkedIn(FULL.linkedin, g(200, page)), { ok: true, name: 'Maya Lindgren' });
  assert.equal((await checkLinkedIn(FULL.linkedin, g(999))).ok, null);
  assert.equal((await checkLinkedIn(FULL.linkedin, g(200, 'Sign in'))).ok, null);
  assert.equal((await checkLinkedIn(FULL.linkedin, g(404))).ok, false);
  for (const to of ['https://www.linkedin.com/authwall', 'https://evil.com/in/x']) assert.equal((await checkLinkedIn(FULL.linkedin, g(302, '', to))).ok, null);
  assert.equal((await checkSite('acme.com', g(403))).ok, true);
  assert.equal((await checkSite('acme.com', g(500))).ok, null);
  assert.equal((await checkSite('acme.com', g(200, 'This domain is for sale'))).ok, null);
  assert.equal((await checkSite('acme.com', g(302, '', 'https://169.254.169.254/'))).ok, null);
  assert.equal((await checkSite('gone.com', async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); })).ok, false);
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '::1', '::ffff:10.0.0.1', 'fd00::1', '2002:7f00:1::']) assert.equal(isPublicIp(ip), false, ip);
  for (const ip of ['8.8.8.8', '2606:4700::1111']) assert.equal(isPublicIp(ip), true, ip);
});

test('the alert says what is verified, and no LinkedIn account or Unipile is used', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes("VERIFIED: Email ${ent.email ? 'yes' : 'no'} | LinkedIn profile ${seen.linkedin ? 'yes' : 'no'} | Website"));
  assert.doesNotMatch(readFileSync(new URL('../../api/_verify.js', import.meta.url), 'utf8'), /unipile|process\.env/i);
});

const search = (body, headers = asUser) => call(auth, { body, headers, query: { action: 'roaster-search' } });
const exaOk = { ok: true, status: 200, json: async () => ({ results: [
  { title: 'Maya Lindgren - CMO at Acme | LinkedIn', url: 'https://se.linkedin.com/in/maya-lindgren-1', image: 'https://media.licdn.com/a.jpg' },
  { title: 'Bob Stone - CEO | LinkedIn', url: 'https://www.linkedin.com/in/bobstone' },
  { title: 'Maya Lindgren', url: 'https://www.linkedin.com/posts/maya-lindgren' }] }) };

test('name list: off without a key, then real people; picking one fills a verified link', async () => {
  delete process.env.EXA_API_KEY; EXA.reply = () => exaOk;
  assert.deepEqual((await search({ q: 'Maya Lindgren' })).body, { available: false, results: [] });
  assert.equal(calls.length, 0);
  process.env.EXA_API_KEY = 'secret-key';
  assert.equal((await search({ q: 'Maya Lindgren' }, {})).code, 401);
  assert.deepEqual((await search({ q: 'Ma' })).body.results, []);
  assert.equal(calls.length, 0);
  const r = await search({ q: 'Maya Lindgren' });
  assert.deepEqual(r.body.results, [{ name: 'Maya Lindgren', headline: 'CMO at Acme', photo: 'https://media.licdn.com/a.jpg', url: 'https://www.linkedin.com/in/maya-lindgren-1' }]);
  assert.doesNotMatch(JSON.stringify(r.body), /secret-key/);
  await search({ q: 'maya  lindgren' });
  assert.equal(calls.length, 1); // cached
  assert.equal((await save({ company: 'Acme' })).code, 200);
  assert.equal((await save({ name: 'Maya Lindgren', linkedin: r.body.results[0].url })).body.complete, true);
  assert.equal((await readRoaster(new Redis(), EMAIL)).verified.linkedin, true);
  assert.equal((await search({ q: 'Someone Else' })).body.available, false); // answers done: no more searching
});

test('company list: a picked page is kept only when our own search returned it', async () => {
  process.env.EXA_API_KEY = 'k';
  EXA.reply = (b) => { assert.deepEqual(b.includeDomains, ['linkedin.com/company']); return { ok: true, status: 200, json: async () => ({ results: [{ title: 'Acme | LinkedIn', url: 'https://www.linkedin.com/company/acme' }] }) }; };
  await save({ company: 'Acme', companyPage: 'https://www.linkedin.com/company/acme' });
  assert.equal((await readRoaster(new Redis(), EMAIL)).companyPage, undefined);
  const p = (await search({ kind: 'company', q: 'Acme' })).body.results[0];
  await save({ company: p.name, companyPage: p.url });
  assert.equal((await readRoaster(new Redis(), EMAIL)).companyPage, 'https://www.linkedin.com/company/acme');
});

test('name list limits: per user, everyone, and a pause when the provider refuses', async () => {
  process.env.EXA_API_KEY = 'k'; EXA.reply = () => exaOk;
  for (let i = 0; i < SEARCH_CAPS.user; i++) assert.equal((await search({ q: 'Maya ' + 'abcdefghijklm'[i] })).body.available, true);
  assert.equal((await search({ q: 'Maya z' })).body.available, false);
  assert.equal(calls.length, SEARCH_CAPS.user);
  STORE.clear(); STORE.set('auth:session:tok', { email: EMAIL, mode: 'roast' });
  STORE.set('people:all:' + new Date().toISOString().slice(0, 10), SEARCH_CAPS.all);
  assert.equal((await search({ q: 'Maya' })).body.available, false);
  assert.equal(calls.length, SEARCH_CAPS.user);
  STORE.clear(); STORE.set('auth:session:tok', { email: EMAIL, mode: 'roast' });
  EXA.reply = () => ({ ok: false, status: 402 });
  await search({ q: 'Maya' }); await search({ q: 'Mayb' });
  assert.equal(calls.length, SEARCH_CAPS.user + 1);
  assert.doesNotMatch(readFileSync(new URL('../../api/_people.js', import.meta.url), 'utf8'), /unipile|voyager/i);
});

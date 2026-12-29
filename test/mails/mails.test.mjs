// Welcome + roast-result emails (ped-1229-mail-bienvenida-link-y-mail-con-su-roast). No network: every fetch is stubbed.
// node --import ./test/roaster/register.mjs --test test/mails/
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { STORE } from '../roaster/redis-mem.mjs';
process.env.ANTHROPIC_API_KEY = 'test'; process.env.UPSTASH_REDIS_REST_URL = 'x'; process.env.UPSTASH_REDIS_REST_TOKEN = 'x';
delete process.env.LOOPS_API_KEY;
const MODEL = {
  icp_mismatch: 'ok', overall_score: 6, issues: [], policy_flags: [], named_third_parties: [],
  landing_page_roast: { overall_score: 5, top_issues: ['a'], quick_wins: ['b'] },
  ad_landing_mismatch: { alignment_score: 4, verdict: 'v', disconnects: [] },
  fix_kit: { bar_headlines: [], headlines: ['h'], body: 'b', ctas: ['Learn More'] }, experiments: [],
  next_steps: [{ step: 'Name the buyer', detail: 'Say who it is for \u2014 <b>first</b>.' }, { step: 'Move proof up', detail: 'x' }, { step: 'Cut the form', detail: 'y' }, { step: 'FOURTH', detail: 'z' }]
};
const mails = []; let mailOk = true;
globalThis.fetch = async (url, o) => {
  if (String(url).includes('emailjs.com')) { mails.push(JSON.parse(o.body)); return { ok: mailOk, status: mailOk ? 200 : 500, text: async () => '' }; }
  if (String(url).startsWith('https://api.anthropic.com/')) return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify(MODEL) }] }) };
  throw new Error('no network in tests: ' + url);
};
const { Redis } = await import('../roaster/redis-mem.mjs');
const redis = Object.assign(Object.create(null), {});
const mem = new Redis();
for (const k of ['get', 'set', 'del', 'hset', 'hgetall', 'sadd', 'srem', 'smembers', 'incr', 'expire', 'lpush', 'ltrim']) redis[k] = (...a) => mem[k](...a);
redis.hdel = async (k, f) => { const h = STORE.get(k) || {}; const had = f in h; delete h[f]; return had ? 1 : 0; };
const W = await import('../../api/_welcome.js');
const M = await import('../../api/_mail.js');
const lead = (await import('../../api/lead.js')).default;
const auth = (await import('../../api/auth.js')).default;
const roast = (await import('../../api/roast.js')).default;
const cookieName = (await import('../../api/auth/_allowlist.js')).buildSessionCookie('T').split('=')[0];
const EMAIL = 'maya@corp.com', Q = 'roast:welcome_pending';
const PAYLOAD = { platform: 'linkedin', offerType: 'demo', icpDescription: 'Security leaders at mid-market SaaS companies', adCopy: 'Stop chasing alerts. See the three that matter.', landingCopy: 'Landing copy that is long enough to be read by the scorer.', company: 'Acme', website: 'acme.com' };
async function run(headers) {
  const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = structuredClone(b); return this; } };
  await roast({ method: 'POST', body: PAYLOAD, headers, query: {}, socket: {} }, res); return res;
}
const age = (h) => { STORE.get(Q)[EMAIL] = Date.now() - h * 3600e3; };
beforeEach(() => {
  STORE.clear(); mails.length = 0; mailOk = true; process.env.VERCEL_ENV = 'production'; process.env.ROAST_RESULT_EMAIL = 'on'; delete process.env.EMAILJS_HTML_TEMPLATE_ID;
  STORE.set('auth:session:tok', { email: EMAIL, mode: 'roast' }); STORE.set('roast:apikey:ak_live_1', EMAIL);
  STORE.set('roast:profile:' + EMAIL, { company: 'Acme', name: 'Maya Lindgren', linkedin: 'https://www.linkedin.com/in/mayalindgren' });
});

test('sign-up sends nothing; the sweep welcomes once, after an hour', async () => {
  assert.equal(await W.onNewSignup(redis, EMAIL), true);
  await W.sweepWelcomes(redis); assert.equal(mails.length, 0);
  age(2); assert.equal((await W.sweepWelcomes(redis)).sent, 1); await W.sweepWelcomes(redis);
  assert.equal(mails.length, 1); assert.equal(mails[0].template_id, 'template_gtqow85'); assert.equal(mails[0].template_params.message_html, undefined);
  assert.match(mails[0].template_params.message, /Run your first roast: https:/);
  assert.equal(await W.onNewSignup(redis, EMAIL), undefined);
});

test('a real roast through api/roast.js: result email once, and no welcome afterwards', async () => {
  await W.onNewSignup(redis, EMAIL);
  const r = await run({ cookie: `${cookieName}=tok` });
  assert.ok(r.body._reportId, JSON.stringify(r.body).slice(0, 300));
  assert.equal(mails.length, 1);
  const m = mails[0].template_params;
  assert.equal(m.to_email, EMAIL); assert.equal(m.subject, `Your Acme roast is ready: ad ${r.body.overall_score} of 10, landing page 5 of 10`);
  assert.ok(m.message.includes('/report/' + r.body._reportId + '?')); assert.match(m.message, /1\. Name the buyer\. Say who it is for, /);
  assert.doesNotMatch(m.message, /FOURTH|\u2014|<[0-9a-f]{18}/);
  await W.sendRoastResultEmail(redis, EMAIL, MODEL, { reportId: r.body._reportId }); assert.equal(mails.length, 1);
  age(2); assert.deepEqual(await W.sweepWelcomes(redis), { sent: 0, roasted: 1, failed: 0 }); assert.equal(mails.length, 1);
});

test('API key roasts and previews never email', async () => {
  const api = await run({ 'x-api-key': 'ak_live_1' }); assert.ok(api.body._reportId); assert.equal(mails.length, 0);
  STORE.delete('roast:acct:' + EMAIL); process.env.VERCEL_ENV = 'preview';
  await W.sendRoastResultEmail(redis, EMAIL, MODEL, { reportId: 'r1' });
  await W.onNewSignup(redis, 'b@corp.com'); STORE.get(Q)['b@corp.com'] = 1; await W.sweepWelcomes(redis);
  assert.equal(mails.length, 0); assert.ok(STORE.get(Q)['b@corp.com']);
});

test('a failed send can be retried', async () => {
  mailOk = false; assert.equal(await W.sendRoastResultEmail(redis, EMAIL, MODEL, { reportId: 'r2' }), false);
  await W.onNewSignup(redis, EMAIL); age(2); assert.equal((await W.sweepWelcomes(redis)).failed, 1);
  mailOk = true; assert.equal(await W.sendRoastResultEmail(redis, EMAIL, MODEL, { reportId: 'r2' }), true);
  assert.equal((await W.sweepWelcomes(redis)).sent, 1);
});

test('HTML version: the link is on the words, model text is escaped, unscored parts are left out', async () => {
  process.env.EMAILJS_HTML_TEMPLATE_ID = 'template_html';
  await W.sendRoastResultEmail(redis, EMAIL, { ...MODEL, landing_page_roast: { overall_score: 0 }, ad_landing_mismatch: { alignment_score: 0 } }, { reportId: 'r3', company: 'A/B & Co' });
  const m = mails[0], h = m.template_params.message_html;
  assert.equal(m.template_id, 'template_html'); assert.match(h, /<a href="https:\/\/www\.adroast\.in\/report\/r3\?utm_source=mail&amp;utm_campaign=roast"[^>]*>See the full roast and the rewrites<\/a>/);
  assert.match(h, /&lt;b&gt;first/); assert.doesNotMatch(h, /Landing page:|match:/); assert.equal(m.template_params.subject, 'Your A B Co roast is ready: ad 6 of 10');
  assert.match(M.toHtml(W.WELCOME_MESSAGE), /bienvenida"[^>]*>Run your first roast<\/a>/);
});

test('the roast-result email stays off until Marina oks its text', async () => {
  delete process.env.ROAST_RESULT_EMAIL;
  const r = await run({ cookie: `${cookieName}=tok` }); assert.ok(r.body._reportId); assert.equal(mails.length, 0);
});

const post = async (fn, action, body) => { const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await fn({ method: 'POST', body: { action, ...body }, query: { action }, headers: { host: 'www.adroast.in' }, socket: {} }, res); return res; };
const visible = (h) => h.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '');

test('every email to a person: no visible address in the HTML version, Marina links to her LinkedIn', async () => {
  process.env.EMAILJS_HTML_TEMPLATE_ID = 'template_html';
  assert.equal((await post(lead, 'report-mail', { email: 'maya@corp.com', reportId: 'abc123', adScore: 7, lpScore: 5, matchScore: 'N/A' })).body.ok, true);
  await W.sendCreditsRenewedEmail(redis, EMAIL, 'pro', 20);
  await W.sendRoastResultEmail(redis, EMAIL, MODEL, { reportId: 'r9' });
  await W.onNewSignup(redis, EMAIL); age(2); await W.sweepWelcomes(redis);
  await post(auth, 'roast-link', { email: 'marina.kogan@adroast.in' });
  STORE.set('bi:pending', new Set(['z@corp.com'])); STORE.set('bi:z@corp.com', { ts: 1 }); await post(lead, 'followup-sweep', {});
  const { watchConfirmMail } = await import('../../api/_watch.js');
  await M.sendMail('w@corp.com', 's', watchConfirmMail('Acme', 'https://www.adroast.in/a', 'https://www.adroast.in/b').message);
  assert.equal(mails.length, 8);
  for (const { template_id, template_params: p } of mails.filter((m) => !m.template_params.subject.startsWith('⏰'))) {
    assert.equal(template_id, 'template_html'); assert.doesNotMatch(visible(p.message_html), /https?:|www\./, p.subject); assert.match(p.message_html, /<a href="https:/, p.subject);
    if (/\nMarina(\n|$)/.test(p.message)) assert.match(p.message_html, /<a href="https:\/\/www\.linkedin\.com\/in\/koganmarinamkt\/"[^>]*>Marina<\/a>/, p.subject);
  }
  assert.equal(mails.filter((m) => /\nMarina(\n|$)/.test(m.template_params.message)).length, 4);
});

test('visitor text can never become a disguised link, and a refused HTML send falls back to plain once', async () => {
  assert.equal(M.alertHtml('site: https://evil.com/x?a=1&b=2.').match(/>([^<]+)<\/a>/)[1], 'Open the page on evil.com');
  assert.doesNotMatch(M.toHtml('<abc|x|https%3A%2F%2Fevil.com|x> https://evil.com'), /<a /);
  process.env.EMAILJS_HTML_TEMPLATE_ID = 'template_html'; mailOk = false;
  assert.equal(await M.sendMail(EMAIL, 's', 'x'), false); assert.deepEqual(mails.map((m) => m.template_id), ['template_html', 'template_gtqow85']);
});

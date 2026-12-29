// The newsletter box at account creation (ped-1229-casilla-newsletter-al-crear-cuenta). No network: every email is captured.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { STORE } from './redis-mem.mjs';

process.env.GOOGLE_OAUTH_CLIENT_ID = 'cid'; process.env.GOOGLE_OAUTH_CLIENT_SECRET = 's';
dns.promises.resolveMx = async () => [{ exchange: 'mx.corp.com', priority: 1 }];
const EMAIL = 'maya@corp.com';
const jwt = 'h.' + Buffer.from(JSON.stringify({ email: EMAIL, aud: 'cid', email_verified: true, name: 'Maya Lindgren' })).toString('base64url') + '.s';
globalThis.fetch = async (url) => ({ ok: true, status: 200, text: async () => 'OK', json: async () => (String(url).includes('oauth2.googleapis.com') ? { id_token: jwt } : {}) });
const auth = (await import('../../api/auth.js')).default;
const callback = (await import('../../api/auth/google/callback.js')).default;
const lead = (await import('../../api/lead.js')).default;
async function call(fn, { body, headers = {}, query = {}, method = 'GET' } = {}) {
  const res = { code: 200, to: '', cookie: '', setHeader(k, v) { if (k === 'Set-Cookie') this.cookie = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, redirect(c, u) { this.code = c; this.to = u; return this; }, end() { return this; } };
  await fn({ method, body, headers: { host: 'x', ...headers }, query, socket: {} }, res);
  return res;
}
const key = (p) => [...STORE.keys()].find((k) => k.startsWith(p));
async function byLink(news) {
  const r = await call(auth, { method: 'POST', query: { action: 'roast-link' }, body: { email: EMAIL, ...(news === undefined ? {} : { news }) } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(STORE.get('news:choice:' + EMAIL), undefined); // nothing is stored until the email is confirmed
  assert.equal(pending().length, 0);
  return call(auth, { query: { action: 'verify', token: key('auth:magic:').slice('auth:magic:'.length) } });
}
async function byGoogle(news, next) {
  await call(auth, { query: { action: 'google-start', mode: 'roast', ...(news === undefined ? {} : { news }), ...(next ? { next } : {}) } });
  return call(callback, { query: { code: 'c', state: key('auth:oauth_state:').slice('auth:oauth_state:'.length) } });
}
const pending = () => [...(STORE.get('news:optin:pending') || [])];
const asked = async (r) => (await call(lead, { method: 'POST', headers: { cookie: r.cookie.split(';')[0] }, body: { action: 'newsletter-ask' } })).body.ask;
beforeEach(() => STORE.clear());

for (const [name, go, yes, no] of [['emailed link', byLink, true, false], ['Google', byGoogle, '1', '0']]) {
  test(name + ': left ticked, stored with date and queued, no card afterwards', async () => {
    const r = await go(yes);
    const c = STORE.get('news:choice:' + EMAIL);
    assert.equal(c.subscribed, true); assert.ok(c.ts > 1e12); assert.equal(c.pre_ticked, true);
    assert.deepEqual(pending(), [EMAIL]);
    assert.match(STORE.get('news:optin:' + EMAIL).consent, /already ticked/);
    assert.equal(await asked(r), false);
  });
  test(name + ': unticked is stored as a no, never queued, no card afterwards', async () => {
    const r = await go(no);
    const c = STORE.get('news:choice:' + EMAIL);
    assert.equal(c.subscribed, false); assert.ok(c.ts > 1e12);
    assert.deepEqual(pending(), []); assert.equal(STORE.get('news:optin:' + EMAIL), undefined);
    assert.equal(await asked(r), false);
  });
  test(name + ': a returning account is not subscribed by the ticked box', async () => {
    STORE.set('roast:acct:' + EMAIL, { plan: 'free', tokens: 0 });
    await go(yes);
    assert.deepEqual(pending(), []);
  });
  test(name + ': where the box was not shown, the one-time card still asks', async () => {
    assert.equal(await asked(await go(undefined)), true);
    assert.deepEqual(pending(), []);
  });
}
test('unticking takes the email off the queue if another form had put it there', async () => {
  STORE.set('news:optin:pending', new Set([EMAIL]));
  await byGoogle('0');
  assert.deepEqual(pending(), []);
});
test('Google keeps the way back to the board together with the answer', async () => {
  const r = await byGoogle('0', '/b/acme.com?from=entry');
  assert.match(r.body, /\/b\/acme\.com\?from=entry/);
  assert.equal(STORE.get('news:choice:' + EMAIL).subscribed, false);
});

// Tests de las actions de avisos en api/lead.js, con Redis en memoria y sin red.
//   node --import ./test/watch/register.mjs --test test/watch/watch.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.UPSTASH_REDIS_REST_URL = 'http://redis.invalid';
process.env.UPSTASH_REDIS_REST_TOKEN = 'token-de-prueba';
const { STORE } = await import('./redis-mem.mjs');
const { default: handler } = await import('../../api/lead.js');
const { watchUnsubToken, watchFrase, WATCH_KEY, WATCH_INDEX } = await import('../../api/_watch.js');

// fetch nunca deberia llamarse en estas actions.
globalThis.fetch = async () => { throw new Error('red no permitida en el test'); };

function call({ method = 'POST', body, query = {}, headers = {} }) {
  return new Promise((resolve) => {
    const out = { status: 200, headers: {}, body: undefined };
    const res = {
      setHeader(k, v) { out.headers[k.toLowerCase()] = v; return res; },
      status(c) { out.status = c; return res; },
      json(o) { out.body = o; resolve(out); return res; },
      send(s) { out.body = s; resolve(out); return res; },
      end() { resolve(out); return res; }
    };
    handler({ method, body, query, headers }, res);
  });
}

const ADMIN_KEY = 'ak_pruebaAdmin1';
STORE.set('roast:apikey:' + ADMIN_KEY, 'marina.kogan@adroast.in');
STORE.set('roast:apikey:ak_otro', 'alguien@otra.com');

test('alta valida guarda registro e indice', async () => {
  const frase = watchFrase('Avoma');
  const r = await call({ body: { action: 'watch-optin', email: '  Jordan.Lee@Northwind-SaaS.io ', slug: 'avoma', company: 'Avoma', frase } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, already: false });
  const rec = STORE.get(WATCH_KEY + 'jordan.lee@northwind-saas.io|avoma.com');
  assert.equal(rec.email, 'jordan.lee@northwind-saas.io');
  assert.equal(rec.slug, 'avoma.com');
  assert.equal(rec.company, 'Avoma');
  assert.equal(rec.frase, "Catch Avoma's new ads while they're fresh | Email me when they change their ads | One email a week, only if something changed. Unsubscribe anytime.");
  assert.ok(!('frase_cliente' in rec));
  assert.match(rec.ts, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(STORE.get(WATCH_INDEX).has('jordan.lee@northwind-saas.io|avoma.com'));
});

test('mail invalido: 400 con mensaje y sin guardar', async () => {
  const antes = STORE.size;
  for (const email of ['notanemail', 'test@acme.com', 'x@mailinator.com', '']) {
    const r = await call({ body: { action: 'watch-optin', email, slug: 'avoma.com', company: 'Avoma' } });
    assert.equal(r.status, 400, email);
    assert.equal(r.body.field, 'email');
    assert.ok(r.body.message);
  }
  assert.equal(STORE.size, antes);
});

test('board invalido: 400', async () => {
  const r = await call({ body: { action: 'watch-optin', email: 'ana@acme.io', slug: '../../etc', company: 'X' } });
  assert.equal(r.status, 400);
});

test('duplicado: idempotente, no pisa la fecha original', async () => {
  const k = WATCH_KEY + 'jordan.lee@northwind-saas.io|avoma.com';
  const ts0 = STORE.get(k).ts;
  await new Promise(r => setTimeout(r, 5));
  const r = await call({ body: { action: 'watch-optin', email: 'jordan.lee@northwind-saas.io', slug: 'avoma.com', company: 'Avoma' } });
  assert.deepEqual(r.body, { ok: true, already: true });
  assert.equal(STORE.get(k).ts, ts0);
  assert.equal(STORE.get(WATCH_INDEX).size, 1);
});

test('mismo mail a otro board es otra alta; frase distinta se guarda aparte', async () => {
  const r = await call({ body: { action: 'watch-optin', email: 'jordan.lee@northwind-saas.io', slug: 'gong.io', company: 'Gong', frase: 'otro texto' } });
  assert.deepEqual(r.body, { ok: true, already: false });
  const rec = STORE.get(WATCH_KEY + 'jordan.lee@northwind-saas.io|gong.io');
  assert.equal(rec.frase_cliente, 'otro texto');
  assert.equal(STORE.get(WATCH_INDEX).size, 2);
});

test('campo trampa: ok sin guardar', async () => {
  const r = await call({ body: { action: 'watch-optin', email: 'bot@acme.io', slug: 'avoma.com', company: 'Avoma', hp: 'http://spam' } });
  assert.deepEqual(r.body, { ok: true });
  assert.ok(!STORE.has(WATCH_KEY + 'bot@acme.io|avoma.com'));
});

test('alta por GET: 405', async () => {
  const r = await call({ method: 'GET', query: { action: 'watch-optin', email: 'ana@acme.io' } });
  assert.equal(r.status, 405);
});

test('lectura sin clave, con clave ajena y en la URL: 401', async () => {
  for (const headers of [{}, { authorization: 'Bearer ak_otro' }, { authorization: 'Bearer ak_noexiste' }]) {
    const r = await call({ method: 'GET', query: { action: 'watch-optins' }, headers });
    assert.equal(r.status, 401);
  }
  const r = await call({ method: 'GET', query: { action: 'watch-optins', key: ADMIN_KEY } });
  assert.equal(r.status, 401);
});

test('lectura con clave admin lista todo', async () => {
  const r = await call({ method: 'GET', query: { action: 'watch-optins' }, headers: { authorization: 'Bearer ' + ADMIN_KEY } });
  assert.equal(r.status, 200);
  assert.equal(r.body.count, 2);
  assert.deepEqual(r.body.optins.map(x => x.slug).sort(), ['avoma.com', 'gong.io']);
  const r2 = await call({ method: 'GET', query: { action: 'watch-optins' }, headers: { 'x-api-key': ADMIN_KEY } });
  assert.equal(r2.body.count, 2);
});

test('baja: token malo 400, token bueno borra y es idempotente', async () => {
  const bad = await call({ method: 'GET', query: { action: 'watch-unsub', u: 'abc.def' } });
  assert.equal(bad.status, 400);
  const tok = watchUnsubToken('jordan.lee@northwind-saas.io', 'avoma.com');
  const [payload, sig] = tok.split('.');
  const forged = Buffer.from('otra@acme.io|avoma.com').toString('base64url') + '.' + sig;
  assert.equal((await call({ method: 'GET', query: { action: 'watch-unsub', u: forged } })).status, 400);
  assert.ok(payload);
  const ok = await call({ method: 'GET', query: { action: 'watch-unsub', u: tok } });
  assert.equal(ok.status, 200);
  assert.match(ok.body, /You're unsubscribed\./);
  assert.equal(ok.headers['content-type'], 'text/html; charset=utf-8');
  assert.ok(!STORE.has(WATCH_KEY + 'jordan.lee@northwind-saas.io|avoma.com'));
  assert.ok(!STORE.get(WATCH_INDEX).has('jordan.lee@northwind-saas.io|avoma.com'));
  assert.ok(STORE.has(WATCH_KEY + 'jordan.lee@northwind-saas.io|gong.io'));
  const again = await call({ method: 'GET', query: { action: 'watch-unsub', u: tok, format: 'json' } });
  assert.deepEqual(again.body, { ok: true, message: "You're unsubscribed." });
  // Un click desde el cliente de mail (POST con la action en la URL).
  const tok2 = watchUnsubToken('jordan.lee@northwind-saas.io', 'gong.io');
  const one = await call({ method: 'POST', body: {}, query: { action: 'watch-unsub', u: tok2 }, headers: { accept: 'application/json' } });
  assert.equal(one.status, 200);
  assert.equal(STORE.get(WATCH_INDEX).size, 0);
  const list = await call({ method: 'GET', query: { action: 'watch-optins' }, headers: { authorization: 'Bearer ' + ADMIN_KEY } });
  assert.equal(list.body.count, 0);
});

test('newsletter-optins sigue igual (no se rompio el resto)', async () => {
  const r = await call({ method: 'GET', query: { action: 'newsletter-optins' } });
  assert.equal(r.status, 401);
});

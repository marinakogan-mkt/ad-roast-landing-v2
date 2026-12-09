// Tests de las actions de avisos en api/lead.js, con Redis en memoria y sin red.
//   node --import ./test/watch/register.mjs --test test/watch/watch.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.UPSTASH_REDIS_REST_URL = 'http://redis.invalid';
process.env.UPSTASH_REDIS_REST_TOKEN = 'token-de-prueba';
const { STORE } = await import('./redis-mem.mjs');
const { default: handler } = await import('../../api/lead.js');
const { watchUnsubToken, watchConfirmToken, watchFrase, WATCH_KEY, WATCH_INDEX } = await import('../../api/_watch.js');

// La unica red permitida es EmailJS (el mail de verificacion); se captura y no sale a ningun lado.
const MAILS = [];
let EMAILJS_OK = true;
globalThis.fetch = async (url, init) => {
  if (String(url) !== 'https://api.emailjs.com/api/v1.0/email/send') throw new Error('red no permitida en el test: ' + url);
  const body = JSON.parse(init.body);
  MAILS.push(body.template_params);
  return { ok: EMAILJS_OK, status: EMAILJS_OK ? 200 : 500, text: async () => '' };
};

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
  const r = await call({ body: { action: 'watch-optin', consent: true, email: '  Jordan.Lee@Northwind-SaaS.io ', slug: 'avoma', company: 'Avoma', frase } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, already: false, confirm: 'sent' });
  const rec = STORE.get(WATCH_KEY + 'jordan.lee@northwind-saas.io|avoma.com');
  assert.equal(rec.confirmed, false);
  assert.equal(rec.email, 'jordan.lee@northwind-saas.io');
  assert.equal(rec.slug, 'avoma.com');
  assert.equal(rec.company, 'Avoma');
  assert.equal(rec.frase, "Email me when Avoma launches a new ad | Email me their next roast | We'll email you when they launch a new ad.");
  assert.ok(!('frase_cliente' in rec));
  assert.match(rec.ts, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(STORE.get(WATCH_INDEX).has('jordan.lee@northwind-saas.io|avoma.com'));
});

test('mail invalido: 400 con mensaje y sin guardar', async () => {
  const antes = STORE.size;
  for (const email of ['notanemail', 'test@acme.com', 'x@mailinator.com', '']) {
    const r = await call({ body: { action: 'watch-optin', consent: true, email, slug: 'avoma.com', company: 'Avoma' } });
    assert.equal(r.status, 400, email);
    assert.equal(r.body.field, 'email');
    assert.ok(r.body.message);
  }
  assert.equal(STORE.size, antes);
});

test('sin casilla marcada: 400 y no guarda ni manda mail', async () => {
  const antes = STORE.size, mails = MAILS.length;
  for (const consent of [undefined, false, 'true']) {
    const r = await call({ body: { action: 'watch-optin', consent, email: 'ana@acme.io', slug: 'avoma.com', company: 'Avoma' } });
    assert.equal(r.status, 400);
    assert.equal(r.body.field, 'consent');
  }
  assert.equal(STORE.size, antes);
  assert.equal(MAILS.length, mails);
});

test('board invalido: 400', async () => {
  const r = await call({ body: { action: 'watch-optin', consent: true, email: 'ana@acme.io', slug: '../../etc', company: 'X' } });
  assert.equal(r.status, 400);
});

test('duplicado: idempotente, no pisa la fecha original', async () => {
  const k = WATCH_KEY + 'jordan.lee@northwind-saas.io|avoma.com';
  const ts0 = STORE.get(k).ts;
  await new Promise(r => setTimeout(r, 5));
  const r = await call({ body: { action: 'watch-optin', consent: true, email: 'jordan.lee@northwind-saas.io', slug: 'avoma.com', company: 'Avoma' } });
  assert.deepEqual(r.body, { ok: true, already: true, confirm: 'recent' });
  assert.equal(MAILS.length, 1); // no se reenvia dentro de los 10 minutos
  assert.equal(STORE.get(k).ts, ts0);
  assert.equal(STORE.get(WATCH_INDEX).size, 1);
});

test('mismo mail a otro board es otra alta; frase distinta se guarda aparte', async () => {
  const r = await call({ body: { action: 'watch-optin', consent: true, email: 'jordan.lee@northwind-saas.io', slug: 'gong.io', company: 'Gong', frase: 'otro texto' } });
  assert.deepEqual(r.body, { ok: true, already: false, confirm: 'sent' });
  const rec = STORE.get(WATCH_KEY + 'jordan.lee@northwind-saas.io|gong.io');
  assert.equal(rec.frase_cliente, 'otro texto');
  assert.equal(STORE.get(WATCH_INDEX).size, 2);
});

test('campo trampa: ok sin guardar', async () => {
  const r = await call({ body: { action: 'watch-optin', consent: true, email: 'bot@acme.io', slug: 'avoma.com', company: 'Avoma', hp: 'http://spam' } });
  assert.deepEqual(r.body, { ok: true });
  assert.ok(!STORE.has(WATCH_KEY + 'bot@acme.io|avoma.com'));
});

test('alta por GET: 405', async () => {
  const r = await call({ method: 'GET', query: { action: 'watch-optin', consent: true, email: 'ana@acme.io' } });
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

test('verificacion: el mail sale una vez, con link de confirmar, y no promete nada hasta confirmar', async () => {
  assert.equal(MAILS.length, 2); // avoma y gong
  const m = MAILS[0];
  assert.equal(m.to_email, 'jordan.lee@northwind-saas.io');
  assert.match(m.subject, /Confirm your email/);
  assert.match(m.message, /action=watch-confirm&c=/);
  assert.match(m.message, /Until you confirm, we won't send you anything/);
  assert.doesNotMatch(m.message, /weekly|every/i);
});

test('sin confirmar: figura como pendiente y no cuenta como activo', async () => {
  const r = await call({ method: 'GET', query: { action: 'watch-optins' }, headers: { authorization: 'Bearer ' + ADMIN_KEY } });
  assert.equal(r.body.count, 2);
  assert.equal(r.body.confirmed, 0);
  assert.ok(r.body.optins.every(x => x.confirmed === false));
});

test('confirmar: token malo 400, el de baja no sirve, el bueno activa y es idempotente', async () => {
  assert.equal((await call({ method: 'GET', query: { action: 'watch-confirm', c: 'abc.def' } })).status, 400);
  const unsub = watchUnsubToken('jordan.lee@northwind-saas.io', 'avoma.com');
  assert.equal((await call({ method: 'GET', query: { action: 'watch-confirm', c: unsub } })).status, 400);
  const tok = watchConfirmToken('jordan.lee@northwind-saas.io', 'avoma.com');
  const ok = await call({ method: 'GET', query: { action: 'watch-confirm', c: tok } });
  assert.equal(ok.status, 200);
  assert.match(ok.body, /Confirmed\. When Avoma launches a new ad/);
  const rec = STORE.get(WATCH_KEY + 'jordan.lee@northwind-saas.io|avoma.com');
  assert.equal(rec.confirmed, true);
  assert.match(rec.confirmed_ts, /^\d{4}-/);
  const ts = rec.confirmed_ts;
  await call({ method: 'GET', query: { action: 'watch-confirm', c: tok } });
  assert.equal(STORE.get(WATCH_KEY + 'jordan.lee@northwind-saas.io|avoma.com').confirmed_ts, ts);
  const list = await call({ method: 'GET', query: { action: 'watch-optins' }, headers: { authorization: 'Bearer ' + ADMIN_KEY } });
  assert.equal(list.body.confirmed, 1);
  // La otra (gong) sigue sin confirmar.
  assert.equal(STORE.get(WATCH_KEY + 'jordan.lee@northwind-saas.io|gong.io').confirmed, false);
});

test('ya confirmado: volver a apretar no manda otro mail', async () => {
  const antes = MAILS.length;
  const r = await call({ body: { action: 'watch-optin', consent: true, email: 'jordan.lee@northwind-saas.io', slug: 'avoma.com', company: 'Avoma' } });
  assert.deepEqual(r.body, { ok: true, already: true, confirmed: true });
  assert.equal(MAILS.length, antes);
});

test('si EmailJS falla: 502 y se puede reintentar enseguida', async () => {
  EMAILJS_OK = false;
  const r = await call({ body: { action: 'watch-optin', consent: true, email: 'sam@acme.io', slug: 'hubspot.com', company: 'HubSpot' } });
  assert.equal(r.status, 502);
  assert.match(r.body.message, /couldn't send/);
  EMAILJS_OK = true;
  const r2 = await call({ body: { action: 'watch-optin', consent: true, email: 'sam@acme.io', slug: 'hubspot.com', company: 'HubSpot' } });
  assert.equal(r2.body.confirm, 'sent');
  // limpieza para que el test de baja siga contando 2
  STORE.delete(WATCH_KEY + 'sam@acme.io|hubspot.com');
  STORE.get(WATCH_INDEX).delete('sam@acme.io|hubspot.com');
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

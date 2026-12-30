// Run from the repo root: /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc test/rb2b-gate.test.js
const assert = (v, m) => { if (!v) throw new Error(m || 'assert failed'); };
assert.equal = (a, b, m) => assert(a === b, (m || '') + ' expected ' + b + ' got ' + a);
const src = readFile('rb2b-gate.js');
const CHROME = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

function run({ ua = CHROME, id = 'ABCDEF123456', tz = 'America/Chicago', webdriver = false, cookie = '', interact = true, store = {}, search = '', host = 'www.adroast.in', choose = null, gpc = false, referrer = '', opened = '' } = {}) {
  const loaded = [], timers = [], listeners = [], buttons = [];
  let box = null;
  const el = (tag) => ({ tag, style: {}, setAttribute() {}, appendChild(c) { if (c.tag === 'button') buttons.push(c); }, remove() {} });
  const win = {
    location: { hostname: host, search },
    navigator: { userAgent: ua, webdriver, globalPrivacyControl: gpc },
    localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } },
    document: { referrer, cookie, visibilityState: 'visible', createElement: el, head: { appendChild: (s) => loaded.push(s.src) }, body: { appendChild: (b) => { box = b; } } },
    addEventListener: (n, f) => listeners.push(f),
    setTimeout: (f, ms) => timers.push({ f, ms }) && timers.length,
    clearTimeout: (i) => { if (timers[i - 1]) timers[i - 1].f = () => {}; },
    Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: tz }) }) },
  };
  win.performance = { getEntriesByType: () => [{ name: opened }] };
  win.window = win;
  const names = ['window', 'location', 'navigator', 'document', 'localStorage', 'setTimeout', 'clearTimeout', 'Intl'];
  new Function(...names, src.replace("'__RB2B_ID__'", `'${id}'`))(win, win.location, win.navigator, win.document, win.localStorage, win.setTimeout, win.clearTimeout, win.Intl);
  if (interact) listeners.forEach((f) => f({ isTrusted: true }));
  for (let i = 0; i < timers.length && i < 40; i++) {
    if (choose && box) { buttons.find((b) => b.textContent === choose).onclick(); choose = null; }
    timers[i].f();
  }
  if (choose && box) buttons.find((b) => b.textContent === choose).onclick();
  return { loaded: loaded.length, notice: !!box, store };
}

for (const ua of ['Googlebot/2.1', 'AhrefsBot', 'ExaSearchBot', 'Mozilla/5.0 HeadlessChrome/140.0', 'Mozilla/5.0 Claude/1.0 Electron/30',
  'gtm-flywheel/1', 'curl/8.1', 'python-requests/2.31', 'facebookexternalhit/1.1', 'Chrome-Lighthouse', '']) {
  const r = run({ ua });
  assert.equal(r.loaded, 0, 'bot loaded: ' + ua); assert.equal(r.notice, false);
}
assert.equal(run({ webdriver: true }).loaded, 0);
assert.equal(run({ interact: false }).loaded, 0);
assert.equal(run({ cookie: 'ar_notrack=1' }).loaded, 0);
assert.equal(run({ tz: 'Asia/Ho_Chi_Minh' }).loaded, 0);
assert.equal(run({ search: '?norb2b=1' }).loaded, 0);
assert.equal(run({ gpc: true }).loaded, 0);
assert.equal(run({ host: 'x.vercel.app' }).loaded, 0);
assert.equal(run({ id: '' }).loaded, 0);
assert.equal(run({ id: '__RB2B_ID__' }).loaded, 0);
assert.equal(run({ tz: 'Europe/Paris' }).loaded, 0);           // waits for consent
assert.equal(run({ tz: 'Europe/Paris', choose: 'Accept' }).loaded, 1);
assert.equal(run({ choose: 'Opt out' }).loaded, 0);
assert.equal(run({ search: '?verifyge=true&ec_b2b=x', tz: 'Asia/Ho_Chi_Minh', interact: false }).loaded, 1); // RB2B verifier
assert.equal(run({ search: '?verifyge=true', ua: 'Googlebot', interact: false }).loaded, 0);
assert.equal(run({ opened: 'https://www.adroast.in/?verifyge=true&ec_b2b=x', tz: 'Asia/Ho_Chi_Minh', interact: false }).loaded, 1);
assert.equal(run({ search: '?verifyge=true', cookie: 'ar_notrack=1', store: { ar_rb2b: 'self' }, interact: false }).loaded, 1); // her own browser can verify
const human = run();
assert.equal(human.loaded, 1);
assert.equal(run({ store: human.store }).loaded, 0);           // once per browser
const icp = readFile('api/icp.js').match(/const NOT_HUMAN_UA = \/(.*)\/i;/)[1];
assert(src.includes(icp), 'bot list drifted from api/icp.js');
print('rb2b gate ok');

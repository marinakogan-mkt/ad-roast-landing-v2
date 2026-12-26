// ped-1226-generador-imagenes-dom-rerender-preview: the capture step (api/_after-capture.js), no network, no paid API.
// Run (no node on this Mac): PRUEBA=1 jsc -m test/after/capture.jsc.mjs   (from the repo root)
// Prints one JSON line per check, then "PAYLOADS <json>" (what the browser test feeds after-dom.js) and "RESULT n of m".
import { validateCapture, captureLayers, afterPayload, afterHeadline, captureCostUSD, MOCK_CAPTURES, CAPTURE_SCHEMA, AFTER_CAPTURE_MODEL, AFTER_CAPTURE_PRICE } from '../../api/_after-capture.js';
import { fixKitLimits, resolvePlatform } from '../../api/_platform-rules.js';

const out = []; let pass = 0;
const check = (name, ok, extra = {}) => { out.push({ name, ok: !!ok, ...extra }); if (ok) pass++; print(JSON.stringify({ name, ok: !!ok, ...extra })); };
const clone = (o) => JSON.parse(JSON.stringify(o));
const IDS = ['0da0296e', '9d0a5825', 'f5029eb7', 'e635ac16'];
const recs = Object.fromEntries(IDS.map((id) => [id, JSON.parse(read('test/after/fixtures/records/' + id + '.json'))]));

// 1. the 4 mocked captures pass the strict schema
for (const id of IDS) { const v = validateCapture(MOCK_CAPTURES[id]); check('mock valid ' + id, v.ok, v.ok ? {} : { err: v.err }); }

// 2. strict schema: anything off is refused
const base = MOCK_CAPTURES['0da0296e'];
const bad = [
  ['extra key', (c) => { c.notes = 'x'; }, 'keys'],
  ['box out of range', (c) => { c.swap[0].box = [0.1, 0.2, 1.3, 0.5]; }, 'swap.box'],
  ['box inverted', (c) => { c.keep[0].box = [0.5, 0.5, 0.4, 0.6]; }, 'keep.item'],
  ['unknown tier', (c) => { c.swap[0].tier = 'body'; }, 'swap.enum'],
  ['two tiers wrong order', (c) => { c.swap = [{ ...c.swap[0], tier: 'subtitle' }, { ...c.swap[0], tier: 'title' }]; }, 'swap.tiers'],
  ['font weight not integer', (c) => { c.font.weight = 650.5; }, 'font'],
  ['missing keep', (c) => { delete c.keep; }, 'missing:keep'],
  ['keep swallows headline', (c) => { c.keep.push({ name: 'big art', box: [0, 0, 1, 1] }); }, 'keep_covers_headline:big art'],
  ['photo background is a refusal', (c) => { c.background = 'photo'; }, 'text_over_photo'],
  ['serif font is a refusal', (c) => { c.font.class = 'serif'; }, 'font_far_from_library:serif'],
  ['no headline is a refusal', (c) => { c.swap[0].lines = ['']; }, 'no_headline']
];
for (const [name, f, want] of bad) { const c = clone(base); f(c); const v = validateCapture(c); check('rejects ' + name, !v.ok && v.err === want, { err: v.err }); }

// 3. the call: PRUEBA=1 never fetches; a mocked Haiku answer goes through the same validator
globalThis.process = { env: { PRUEBA: '1' } };
let fetched = 0; globalThis.fetch = async () => { fetched++; throw new Error('network in a test'); };
const r0 = await captureLayers(recs['0da0296e'], { apiKey: 'sk-test', b64: 'AAAA', mime: 'image/png' });
check('PRUEBA=1: no network call', fetched === 0 && r0.err === 'prueba_no_api', { err: r0.err });
let body = null;
const haiku = (input, usage = { input_tokens: 1650, output_tokens: 420 }) => async (b) => { body = b; return { content: [{ type: 'tool_use', name: 'capture', input }], usage }; };
const r1 = await captureLayers(recs['9d0a5825'], { b64: 'AAAA', mime: 'image/png', call: haiku(clone(MOCK_CAPTURES['9d0a5825'])) });
check('mocked Haiku capture accepted', r1.ok && r1.model === AFTER_CAPTURE_MODEL, { err: r1.err, usage: r1.usage });
check('request forces the capture tool with the strict schema', body && body.tool_choice.name === 'capture' && body.tools[0].input_schema === CAPTURE_SCHEMA && body.model === 'claude-haiku-5-5' && body.messages[0].content[0].type === 'image');
const r2 = await captureLayers(recs['9d0a5825'], { b64: 'AAAA', call: async () => ({ content: [{ type: 'text', text: '{"rects":[]}' }], usage: { input_tokens: 10, output_tokens: 5 } }) });
check('answer without the tool is refused', !r2.ok && r2.err === 'notool');
const r3 = await captureLayers(recs['9d0a5825'], { b64: 'AAAA', call: haiku({ ...clone(MOCK_CAPTURES['9d0a5825']), background: 'texture' }) });
check('mocked Haiku says texture: refusal', !r3.ok && r3.refuse && r3.err === 'text_over_texture');
const r4 = await captureLayers({}, { call: haiku(clone(base)) });
check('no image: no call', !r4.ok && r4.err === 'noimage');

// 4. cost estimate (Haiku 5.5 at $0.10/M in, $0.50/M out; third-party price, unverified)
const est = captureCostUSD({ in: 1650, out: 420 });
check('cost estimate per capture', Math.abs(est - 0.000375) < 1e-9 && AFTER_CAPTURE_PRICE.in === 0.10 && AFTER_CAPTURE_PRICE.out === 0.50, { usd: est });

// 5. headline = the roast's creative fix; limits from _platform-rules.js (the live ad's platform)
const want = { '0da0296e': ['AI agents can quietly reach systems no one reviewed or approved', 'linkedin'], '9d0a5825': ['Turn plans into tasks your agents can run', 'meta'],
  'f5029eb7': ['Built for one creator, not a shared team workflow', 'meta'], 'e635ac16': ['From visibility to automated governance, mapped in 6 steps', 'linkedin'] };
const payloads = {};
for (const id of IDS) {
  const p = afterPayload(recs[id], MOCK_CAPTURES[id], { fixKitLimits, resolvePlatform });
  payloads[id] = p;
  check('payload ' + id, p.headline === want[id][0] && p.platform === want[id][1] && p.limits.creative_headline >= p.headline.length && p.limits.headline && p.copy.bar.length <= p.limits.headline,
    { headline: p.headline, platform: p.platform, limits: p.limits });
}
check('Snyk uses creative_fix.headline_after', afterHeadline(recs['e635ac16']) === recs['e635ac16'].result.fix_kit.creative_fix.headline_after);

print('PAYLOADS ' + JSON.stringify(payloads));
print('RESULT ' + pass + ' of ' + out.length);

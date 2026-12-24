// Offline test (PRUEBA=1, no API): fillFields on 5 real saved roasts with a fake model answer.
import fs from 'node:fs';
import { fieldsToFill, fillFields } from '../../api/_fields-fill.js';
const dir = process.argv[2];
const ids = process.argv.slice(3);
const fake = (need) => async () => ({ usage: { in: 1, out: 1 }, obj: {
  bar_angles: ['pain', 'proof', 'offer'],
  bar_new: [{ angle: 'pain', text: 'Stop losing deals to a slow review queue' }, { angle: 'offer', text: 'See the checklist that cuts review time' }],
  creative_new: [{ angle: 'Outcome', text: 'Ship faster because every review request gets a clear answer' }, { angle: 'Offer', text: 'Get the free framework your reviewers can apply this week' }, { angle: 'Proof', text: 'Teams that follow the steps clear their backlog in weeks' }],
  landing_headlines_new: ['Cut your review backlog in half', 'The faster path from request to approval'],
  landing_subheads_new: ['A practical approach built for busy teams who need results without extra headcount.', 'See how teams move from slow approvals to a clear, repeatable process in weeks.'] } });
let bad = 0;
for (const id of ids) {
  const d = JSON.parse(fs.readFileSync(`${dir}/${id}.json`, 'utf8'));
  const rec = { ...d, result: JSON.parse(JSON.stringify(d.result)) };
  const owed = !!process.env.OWED; const need = fieldsToFill(rec, { creativeOwed: owed });
  // lazy path: ONE call per missing field (only: part), nothing else touched
  let calls = 0; const out = { ok: true };
  for (const part of Object.keys(need || {})) {
    const o = await fillFields(rec, { call: fake(need), creativeOwed: owed, only: part });
    calls += o.calls; if (!o.ok) { out.ok = false; out.err = part + ':' + o.err; }
    if (Object.keys(o.applied).some((k) => k !== part)) { out.ok = false; out.err = 'touched other field'; }
  }
  console.log('  calls', calls, 'for', Object.keys(need || {}).join('+') || 'nothing');
  const fk = rec.result.fix_kit;
  const n = (k) => (Array.isArray(fk[k]) ? fk[k].length : 0);
  const row = { id, co: rec.company, plat: rec.platform, need: need ? Object.keys(need) : [], ok: out.ok, err: out.err || '', bar: n('bar_headlines'), creative: n('creative_headlines'), lh: n('landing_page_headlines'), ls: n('landing_page_subheads'), keptH1: fk.landing_page_headline === (d.result.fix_kit.landing_page_headline) };
  console.log(JSON.stringify(row));
  if (!out.ok) bad++;
  const again = fieldsToFill(rec); if (again) { console.log('  STILL OWES', Object.keys(again)); bad++; }
}
console.log('failures', bad);

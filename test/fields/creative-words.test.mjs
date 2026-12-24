// Offline (PRUEBA=1, no API): before/after word counts of the 3 image headlines on real saved roasts.
// "after" uses a stand-in model answer (full claims); it proves the pipeline (slogans flagged, claims kept, 3 slots), not the model's wording.
import fs from 'node:fs';
import { fieldsToFill, fillFields } from '../../api/_fields-fill.js';
import { creativeWordCount } from '../../api/_platform-rules.js';
const dir = process.argv[2]; const ids = process.argv.slice(3);
const t = (x) => (x && typeof x === 'object' ? x.text : x);
const claims = [
  { angle: 'Pain', text: 'Each retirement takes the fix with it and the fleet repeats the failure' },
  { angle: 'Outcome', text: 'Resolve repeat calls in minutes with fixes your best people already found' },
  { angle: 'Objection', text: 'No new dashboard to learn, the answer sits in the ticket you open' },
];
let bad = 0;
console.log('| id | company | words BEFORE | slogans (<8 words) | words AFTER | chars max AFTER |');
console.log('|---|---|---|---|---|---|');
for (const id of ids) {
  const d = JSON.parse(fs.readFileSync(`${dir}/${id}.json`, 'utf8'));
  const rec = { ...d, result: JSON.parse(JSON.stringify(d.result)) };
  const fk = rec.result.fix_kit; const before = (fk.creative_headlines || []).map((x) => creativeWordCount(t(x)));
  const need = fieldsToFill(rec); const slog = before.filter((w) => w < 8).length;
  let ok = true;
  if (need && need.creative) { const o = await fillFields(rec, { only: 'creative', call: async () => ({ usage: { in: 1, out: 1 }, obj: { creative_new: claims } }) }); ok = o.ok; if (!ok) console.log('  err', o.err); }
  const after = (fk.creative_headlines || []).map((x) => creativeWordCount(t(x)));
  const chars = Math.max(...(fk.creative_headlines || []).map((x) => t(x).length));
  console.log(`| ${id} | ${rec.company} | ${before.join('/')} | ${slog} | ${after.join('/')} | ${chars} |`);
  if (!ok || after.length < 3 || after.some((w) => w < 8 || w > 14) || chars > 76) { bad++; console.log('  FAIL', id, ok); }
}
console.log('failures', bad);

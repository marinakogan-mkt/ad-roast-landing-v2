/* ADMIN REFILL OF ONE ROAST'S AD COPY (Marina, voice 24 Dec 2026 ~18:10: "please put it in the queue for tomorrow and
   regenerate the copy", roast a4864c28 Neuron7). The lazy passes on open only fire when their automatic checks find a
   problem, so a roast whose copy passes the checks but reads weak never gets the current criterion. This rewrites ONLY
   fix_kit.body and fix_kit.bar_headlines of ONE roast id, on demand, with the rules of api/_copy-rules.js and the
   landing (home page) text passed to BOTH passes. Admin only (checked by the caller: cookie session or admin key), never
   counted against the lazy daily caps (usage:bodypass, usage:barfix), its own counter usage:refillcopy:<day>. One lock
   per id; the result is saved once and marked so the lazy passes on open never rewrite it again. Scores, issues, image
   headlines and everything else stay as they were. Underscore prefix: not its own Vercel function. */
import { bodyOnlyPass, COPY_PASS_VERSION } from './_copy-pass.js';
import { fixBarTitles } from './_bar-fix.js';
import { fetchHomeText, barButton } from './_copy-rules.js';
import { reportTtl } from './_retention.js';

export const REFILL_COPY_VERSION = 1;
export const REFILL_ID = /^[a-z0-9]{6,40}$/i;

/* deps: { redis, apiKey, callBody?, callTitles?, fetchHome? } (the last three for the offline test). */
export async function refillCopy(id, { redis, apiKey, callBody, callTitles, fetchHome = fetchHomeText, again = false } = {}) {
  if (!REFILL_ID.test(String(id || ''))) return { status: 400, body: { ok: false, error: 'bad id' } };
  if (!apiKey) return { status: 503, body: { ok: false, error: 'no model key on this deployment' } };
  const key = `roast:report:${id}`;
  let rec = null;
  try { const raw = await redis.get(key); rec = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) {}
  const fk = rec && rec.result && rec.result.fix_kit;
  if (!fk || typeof fk !== 'object') return { status: 404, body: { ok: false, error: 'roast or fix kit not found' } };
  if (rec.refill_copy_v === REFILL_COPY_VERSION && !again) {
    return { status: 409, body: { ok: false, error: 'already refilled', at: rec.refill_copy_ts, body: fk.body, bar_headlines: fk.bar_headlines } };
  }
  const lk = `roast:refillcopy:${id}`;
  let got = false;
  try { got = (await redis.set(lk, '1', { nx: true, ex: 120 })) === 'OK'; } catch (e) {}
  if (!got) return { status: 423, body: { ok: false, error: 'a refill of this roast is already running' } };
  try {
    const home = String(rec.landingText || '') || await fetchHome(rec.website || rec.landingUrl || '');
    const before = { body: fk.body, bar_headlines: fk.bar_headlines, headlines: fk.headlines, button_cta: fk.button_cta, bar_rules: fk.bar_rules };
    // Body: the landing text goes in, like copyPass.
    const b = await bodyOnlyPass({ ...rec, landingText: home }, { apiKey, ...(callBody ? { call: callBody } : {}) });
    // Titles: forced (the lazy check said nothing was owed), same criterion and the same home text.
    delete fk.bar_rules;
    const t = await fixBarTitles(rec, { apiKey, homeText: home, ...(callTitles ? { call: callTitles } : {}) });
    if (!t.ok && before.bar_rules !== undefined) fk.bar_rules = before.bar_rules;
    const changed = [];
    if (b.ok && b.out.body) { fk.body = b.out.body; fk.body_why = b.out.body_why || ''; changed.push('body'); }
    if (t.ok && t.titles.length >= 3) changed.push('bar_headlines');
    try { await redis.incr('usage:refillcopy:' + new Date().toISOString().slice(0, 10)); } catch (e) {}
    if (!changed.length) {
      Object.assign(fk, { bar_headlines: before.bar_headlines, headlines: before.headlines, button_cta: before.button_cta });
      return { status: 502, body: { ok: false, error: 'neither pass produced copy that passes the rules', body_calls: b.calls, title_err: t.err || '' } };
    }
    rec.refill_copy_backup = before;
    rec.refill_copy_v = REFILL_COPY_VERSION;
    rec.refill_copy_ts = new Date().toISOString();
    // Mark the lazy passes as done so an open never rewrites what was just written.
    rec.body_pass = COPY_PASS_VERSION; rec.body_hook_pass = 1; rec.body_brand_pass = 1; rec.body_short_pass = 1;
    await redis.set(key, JSON.stringify(rec), { ex: reportTtl(rec) });
    return { status: 200, body: { ok: true, id, changed, button: barButton(rec), body: fk.body, body_len: String(fk.body || '').length, bar_headlines: fk.bar_headlines, home_len: home.length, usage: { body: b.usage, titles: t.usage } } };
  } finally { try { await redis.del(lk); } catch (e) {} }
}

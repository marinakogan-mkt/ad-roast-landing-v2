/* FIX CASE (Marina, 11 dic 2026; REPLACED same day: now ONLY a visible suggestion, it never filters or rewrites the fix kit, the generation is as before; the FIX_CASE_RULE / fixCasePrompt / keptFields exports stay unused for now): the fix kit depends on the case the roast's own scores describe.
   A piece that already works is KEPT as it runs today (before = after on that piece) and only the
   other piece is written, FOR the kept one. Both pieces are rewritten from scratch only when both
   score low. The case is decided HERE, in code, from the three scores the roast returns (never by
   the model), so the same scores always give the same case.

   Cuts (from 221 saved roasts, campaigns/2026-12-11-fixkit-reglas/fix-case-revision.md: ad and
   landing have median 6, p25 5, p90 7, so "good" has to start at 5 or almost nothing qualifies):
     good  = score >= 5        bad = score <= 4
     low match = alignment_score <= 5 (the median) and not above the weaker piece
   A score of 0 or 1 is the roast's filler for a piece that is not there (landing not read, ad not
   given): that roast has no case and gets the normal fix.

   Cases:
     a  ad good + landing bad      -> keep the ad, write ONE new landing for that ad
     b  landing good + ad bad      -> keep the landing, write ONE new ad for that landing
     c  both good + low match      -> two paths (new ad for your landing / new landing for your ad);
                                      recommended: keep the higher score, tie keeps the ad (it already
                                      runs and has history) and writes a new landing
     d  both bad                   -> both from scratch, written to match each other
     none  both good, match not low, or a score missing -> the normal per-piece fix

   Pure module, no imports: api/roast.js, api/_mcp.js and the jsc checks all load it. Not a Vercel
   function (underscore prefix). */

export const FIX_CASE_VERSION = 'fc1';
export const FIX_CASE_CUTS = { good: 5, bad: 4, lowMatch: 5, usable: 2, strong: 6 };
/* Marina, 11 dic 2026: a piece scoring 7 or more is KEPT and only the other one is made, for it.
   The scale is compressed (p90 = 7), so a strong piece also counts the other as "low" when it is 5
   or less (2+ points below); 5/6 against 7 stays a normal pair. */

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && isFinite(+v) ? +v : null));

const NOTES = {
  a: 'Solid ad, weak landing page. Before redoing everything: test a new landing page with the ad you already run (the landing options below are written for it). The ad stays as it is.',
  b: 'Solid landing page, weak ad. Before redoing everything: test a new ad with the landing page you already have (the ad options below are written for it). The landing page stays as it is.',
  c_ad: 'Your ad and your landing page each work on their own, but they do not tell the same story: the problem is the match, not either piece. Before redoing everything, first test a new landing page with the ad you already run (it scores higher). The other way also works: a new ad for your current landing page.',
  c_tie: 'Your ad and your landing page each work on their own, but they do not tell the same story: the problem is the match, not either piece. Before redoing everything, first test a new landing page with the ad you already run (same score, and the ad already has history). The other way also works: a new ad for your current landing page.',
  c_landing: 'Your ad and your landing page each work on their own, but they do not tell the same story: the problem is the match, not either piece. Before redoing everything, first test a new ad with the landing page you already have (it scores higher). The other way also works: a new landing page for your current ad.',
  d: 'Both the ad and the landing page score low: rewrite both, written to match each other.',
  none: 'Ad and landing page both work and match: the fix kit tightens each piece.',
  missing: 'Not every piece was scored (no landing page read, or no ad), so the fix kit fixes what was read.',
};

/* scores -> { case, keep, recommended_path, note, paths, scores, cuts }.
   recommended_path: 'new_landing_for_ad' | 'new_ad_for_landing' | 'both_new_matched' | 'fix_each'. */
export function classifyFixCase(adScore, landingScore, alignmentScore) {
  const C = FIX_CASE_CUTS;
  const ad = num(adScore), landing = num(landingScore), match = num(alignmentScore);
  const scores = { ad, landing, alignment: match };
  const base = { version: FIX_CASE_VERSION, scores, cuts: { good: C.good, bad: C.bad, low_match: C.lowMatch } };
  if (ad == null || landing == null || match == null || ad < C.usable || landing < C.usable || match < C.usable) {
    return { ...base, case: 'none', keep: 'none', recommended_path: 'fix_each', paths: null, note: NOTES.missing, reason: 'missing_score' };
  }
  /* CUT 6 (Marina, 18 dic 2026: her requests are approved; card option "Ok, alcance liviano + corte 6", was cut 7 on 11 dic):
     the suggestion appears only when a piece scores 6 or more. Both pieces <= 4 is still d. */
  const adStrong = ad >= C.strong, lpStrong = landing >= C.strong;
  if (ad <= C.bad && landing <= C.bad) return { ...base, case: 'd', keep: 'none', recommended_path: 'both_new_matched', paths: null, note: NOTES.d };
  if (adStrong && !lpStrong && landing <= C.good) return { ...base, case: 'a', keep: 'ad', recommended_path: 'new_landing_for_ad', paths: null, note: NOTES.a };
  if (lpStrong && !adStrong && ad <= C.good) return { ...base, case: 'b', keep: 'landing', recommended_path: 'new_ad_for_landing', paths: null, note: NOTES.b };
  // A strong piece and the match is the problem: two ways, try the higher one first (tie keeps the ad).
  const lowMatch = match <= C.lowMatch && match <= Math.min(ad, landing);
  if ((adStrong || lpStrong) && lowMatch) {
    const keepAd = ad >= landing;
    const paths = [
      { path: 'new_landing_for_ad', keep: 'ad', recommended: keepAd },
      { path: 'new_ad_for_landing', keep: 'landing', recommended: !keepAd },
    ];
    if (!keepAd) paths.reverse();
    return { ...base, case: 'c', keep: keepAd ? 'ad' : 'landing', recommended_path: keepAd ? 'new_landing_for_ad' : 'new_ad_for_landing', paths, tie: ad === landing, note: keepAd ? (ad === landing ? NOTES.c_tie : NOTES.c_ad) : NOTES.c_landing };
  }
  return { ...base, case: 'none', keep: 'none', recommended_path: 'fix_each', paths: null, note: NOTES.none };
}

/* From a roast result (the parsed model output, or a saved record.result). */
export function fixCaseFrom(result) {
  const r = result && typeof result === 'object' ? result : {};
  return classifyFixCase(r.overall_score, r.landing_page_roast && r.landing_page_roast.overall_score, r.ad_landing_mismatch && r.ad_landing_mismatch.alignment_score);
}

/* The fix kit fields that belong to each piece: a kept piece is not validated or repaired
   (it is the advertiser's current copy, before = after), and a new piece may echo it (in case b
   the new ad repeats the landing's words on purpose, so similar-to-the-landing is not a defect). */
export const AD_FIELDS = ['headlines', 'bar_headlines', 'bar_headline', 'creative_headlines', 'creative_fix', 'creative_fix.headline_after', 'creative_fix.overlay_after', 'creative_fix.why', 'body', 'descriptions', 'ctas', 'button_cta', 'button_cta_reason'];
export const LANDING_FIELDS = ['landing_page_headline', 'landing_page_subhead', 'landing_page_headlines', 'landing_page_subheads'];
export function keptFields(fc) {
  if (!fc || (fc.case !== 'a' && fc.case !== 'b')) return [];
  return fc.keep === 'ad' ? AD_FIELDS : fc.keep === 'landing' ? LANDING_FIELDS : [];
}

/* Static rule for the system prompt (cacheable): the model writes the kit for the case its own
   scores fall in and says which one in fix_kit.case_written; code recomputes the case and repairs
   the kit when the two differ. */
export const FIX_CASE_RULE = `FIX CASE (decide it from YOUR OWN three scores before you write fix_kit; AdRoast recomputes it in code from the scores you return and rewrites the kit when it does not match). Ad = overall_score, landing = landing_page_roast.overall_score, match = ad_landing_mismatch.alignment_score. Good = ${FIX_CASE_CUTS.good} or more, bad = ${FIX_CASE_CUTS.bad} or less, low match = ${FIX_CASE_CUTS.lowMatch} or less. A piece scoring ${FIX_CASE_CUTS.strong} or more is always kept; if the other piece scores ${FIX_CASE_CUTS.good} or less, only the other one is written (a or b).
- a (ad good, landing bad): KEEP THE AD exactly as it runs today. Ad fields of fix_kit (headlines / bar_headlines, creative_headlines, body, ctas, button_cta) repeat today's ad copy verbatim (one option per family is enough; before = after). Write ONLY the landing (landing_page_headline(s) / subhead(s)), FOR that ad: it continues the ad's promise, angle and offer.
- b (landing good, ad bad): KEEP THE LANDING exactly as it is. landing_page_headline / subhead repeat the page's current hero verbatim (before = after). Write ONLY a new ad, FOR that landing: it promises what the page delivers, in the page's words.
- c (both good, low match): TWO PATHS. Write the ad fields as a new ad FOR THE CURRENT landing page, and the landing fields as a new landing FOR THE CURRENT ad (each one matches the piece that stays, NOT the other rewrite). Rationale says which path to take: keep the piece with the higher score (tie: keep the ad) and why.
- d (both bad): both from scratch, the new ad and the new landing written to match each other.
- none (both good and match not low, or a score is 0): the normal fix of each piece.
Set fix_kit.case_written to the letter you wrote the kit for ("a", "b", "c", "d" or "none"). Never mention case letters, scores or cuts in any copy or advice.`;

/* Per-request line (the repair call, and any call made after the scores exist). */
export function fixCasePrompt(fc, { adText = '', pageHeadline = '' } = {}) {
  if (!fc || !fc.case) return '';
  const s = fc.scores || {};
  const head = `FIX CASE: ${fc.case} (ad ${s.ad ?? '-'}, landing ${s.landing ?? '-'}, match ${s.alignment ?? '-'}; decided in code, final).`;
  const today = [adText ? `Today's ad copy: ${String(adText).replace(/\s+/g, ' ').slice(0, 600)}` : '', pageHeadline ? `Landing page current headline: ${pageHeadline}` : ''].filter(Boolean).join('\n');
  const what = {
    a: 'Keep the ad as it runs today: do not change its copy. Rewrite ONLY the landing fields, written FOR today\'s ad (same promise, angle and offer).',
    b: 'Keep the landing page as it is: do not change it. Rewrite ONLY the ad fields, written FOR today\'s landing page (promise what the page delivers, in its words).',
    c: `Two paths: the ad fields are a new ad FOR today's landing page; the landing fields are a new landing FOR today's ad. Each matches the piece that stays, not the other rewrite. Rationale recommends ${fc.keep === 'ad' ? 'keeping the ad and using the new landing' : 'keeping the landing and using the new ad'}${fc.tie ? ' (same score: the ad already runs and has history)' : ' (it scores higher)'}.`,
    d: 'Both from scratch: the new ad and the new landing written to match each other.',
    none: 'Normal fix of each piece.',
  }[fc.case] || '';
  return [head, what, today].filter(Boolean).join('\n');
}

/* Attach the case to a parsed roast. caseWritten is what the model says it wrote the kit for. */
export function attachFixCase(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const fc = fixCaseFrom(parsed);
  const fk = parsed.fix_kit && typeof parsed.fix_kit === 'object' ? parsed.fix_kit : null;
  const written = fk && typeof fk.case_written === 'string' ? fk.case_written.trim().toLowerCase() : '';
  fc.kit_written_for = /^(a|b|c|d|none)$/.test(written) ? written : null;
  fc.kit_matches = fc.kit_written_for === fc.case;
  parsed.fix_case = fc;
  return fc;
}

/* Short label for lists (the all-roasts list, the bandeja, logs). */
export function fixCaseLabel(fc) {
  if (!fc || !fc.case || fc.case === 'none') return '';
  return { a: 'Keep ad, new landing', b: 'Keep landing, new ad', c: fc.keep === 'ad' ? 'Two paths: keep ad' : 'Two paths: keep landing', d: 'Both new' }[fc.case] || '';
}

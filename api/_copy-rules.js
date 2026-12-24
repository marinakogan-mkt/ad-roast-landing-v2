/* ONE CRITERION FOR THE AD COPY (Marina, voice 24 Dec 2026, 16:05 to 16:40 Saigon). Every place that writes the title under the
   image (bar_headlines / Google headlines), the headline ON the image (creative_headlines) or the ad body (the copy above the
   creative) reads its rules from here: the creation of the roast (api/roast.js -> copyPass, fillFields) and the lazy fill of
   saved roasts (api/roast-view.js -> fillFields). Her words:
     - "the title of the ad, which is below the creative, should accompany the CTA, and right now it's like an isolated title";
     - "the titles below the creative that you build with Max in these tickets are actually much better than the ones that AdRoast
       itself gave ... build the upcoming ones ... with the same type of criteria";
     - "I actually like 'Turn your senior techs' closed cases into step-by-step guidance' ... they are longer and the criteria is
       much better"; "the copy that goes above the creative ... doesn't feel really good either".
   What the Max titles did that the product did not (reports/2026-12-24-titulos-max-vs-producto.md): they stayed on the ad's own
   topic, every claim came from a phrase on the landing page (the product never sent the landing text to the copy pass), they
   named the product's mechanism in the buyer's nouns, never stretched one case-study number into a promise, and the title read
   as the promise of the button next to it. Limits per platform stay in _platform-rules.js (fixKitLimits). */

import { fixKitLimits, adLen, copySimilarity, CREATIVE_WORDS, creativeWordCount } from './_platform-rules.js';

export const COPY_RULES_VERSION = 2; // 2: real ad button first, bar title checks (final period, fragment, comma list), lazy bar fix (24 Dec 17:40)

/* Good titles under the image, written with Max in the tickets and chosen by Marina (24 Dec). Shape only: never copied. */
export const MAX_TITLE_EXAMPLES = [
  { text: "Turn your senior techs' closed cases into step-by-step guidance", button: 'Request Demo', why: 'the product mechanism, in the buyer nouns, taken from the landing; it is what the demo shows' },
  { text: 'Neuron7 scores each case note and tells techs what\'s missing', button: 'Request Demo', why: 'stays on the ad topic (case notes) and quotes what the landing says the product does' },
  { text: 'Coaching inside your CRM each time a technician closes a case', button: 'Request Demo', why: 'where and when the product works, from the landing, concrete' },
];
export const BAD_TITLE_EXAMPLES = [
  { text: "Case notes like 'fixed it' teach no one anything", why: 'an isolated line: nothing for the button to deliver' },
  { text: 'Teams cut resolution time from 3 hours to 3 seconds', why: 'one case study stretched into a general promise' },
  { text: 'Watch Neuron7 catch equipment failures before they happen', why: 'leaves the ad topic (case notes) for another benefit of the site' },
];

/* The shared criterion, for titles, image headlines and body alike. */
export const CLAIM_CRITERIA = `SHARED CRITERION for every title, image headline and body (the way the strongest hand-written fixes were built):
1. Stay on THIS ad's topic: the pain or situation the ad's own text and image talk about. Never switch to another benefit the site also sells.
2. Every claim rests on a phrase from the LANDING PAGE TEXT or the ad given in the inputs. If the inputs do not say it, you do not say it. A number appears only if it is printed in the inputs, said exactly as printed, and never as a general promise when it comes from one customer story.
3. Name the product's mechanism concretely, in the buyer's own nouns: who does what with what (subject, action, object). A slogan, a motto, a category claim or "AI that helps teams" fails. "Turn X into Y" is fine when X and Y are concrete things from the landing.
4. Specific to THIS buyer and THIS product: a line that would fit another vendor fails.`;

export const TITLE_RULE = `titles: 3 options. On LinkedIn and Meta this is the line under the image that sits right next to the BUTTON given in the inputs: the buyer reads the title and then the button as ONE line, so every title is the promise that button delivers, never an isolated slogan. Each title says what the click gets the buyer (what they will see in the demo, what the guide or report contains, what they can do once signed up) or the concrete mechanism that click shows, in this product's own terms from the landing. Test each one by reading "<title>" then "<button>": if the two do not sound like one offer, or the title would work just as well with no button, rewrite it. Match the button's stage: Learn More / Download / Register promise content or an event, Request Demo promises what the demo shows for this buyer, Sign Up / Start Now promise what they can do right away. Use the room the limit gives (on LinkedIn a full line of 7 to 11 words, like the good examples; on Meta a COMPLETE short phrase with a verb inside 27 characters, 4 words or more, like "See every team's plan live", never a fragment, a label or a comma list). No final period. No questions, no pain-only statements, never the button's own words. Each option takes a different angle (mechanism, what you get, proof, objection, offer). On Google it is a text headline: lead with the buyer's specific pain or a concrete outcome. A title never repeats the headline on the image (today's or the new ones), the titles already proposed or the landing headline: no two shared content words.`;

export const CREATIVE_RULE = `creative_headlines: 3 options for the words ON the image, readable at thumbnail size: the ad's pain in the buyer's words, the mechanism or the proof, built with the SHARED CRITERION. Different from every title and from today's image headline. EACH one is a full claim of 8 to 14 words that names this ad's concrete pain, result or mechanism (a subject and a consequence), never a short slogan or motto: option 2 and option 3 are exactly as specific as option 1. No final period. No invented numbers.`;

/* The body Marina chose (24 Dec 2026 ~18:20, version A written with Max for Neuron7 a4864c28): "for tomorrow or for now, make
   sure that's applied in the product feature". Shape only, never copied. */
export const MAX_BODY_EXAMPLE = { text: '"Fixed issue." "Replaced part, resolved." Your best techs don\'t write great notes. They don\'t have to. Neuron7 analyzes the parts they replaced and the fixes that worked.', why: 'opens on the ad\'s own quote (the pain the buyer recognizes), a short turn, then what the product does in the landing\'s nouns; every word earns its place, no closer about the button' };
export const BAD_BODY_EXAMPLE = { text: "Fixed issue. Replaced part, resolved. If that's your case notes, your best technicians' knowledge dies with them. See how leading enterprises capture it instead.", why: 'a vague closer ("see how leading enterprises"), a claim the landing does not make, and the message runs past the see-more cut' };

export const BODY_RULE = `body: ONE paragraph that shows COMPLETE before the platform's "see more" cut. The character budget is a hard maximum, spaces and punctuation included. Built with the SHARED CRITERION, in this order: (1) open on this ad's own pain in the buyer's words, the ad's own quote in quotation marks when it has one; (2) a short turn, one sentence of 3 to 7 words that flips the pain (what the buyer no longer has to do); (3) what the product does about it, concretely, in the landing text's own nouns (subject, action, object). Only if room is left, a last sentence that says concretely what the button gives (what the demo shows, what the guide contains). Use the room: on LinkedIn aim for 160 to 180 characters, with the first sentence ending well inside the first 150. Never end on a vague line ("feeds it back", "see how", "learn more", "capture it instead"). Never "leading enterprises", "trusted by", "teams like yours" or any number or customer that is not printed in the landing text. Complete sentences that end with a period. No line breaks, no emoji, no hashtags, no exclamation marks, no question that the next line does not answer. A body that would need more room is a body that says less, never a longer one.
GOOD body (shape to aim for, never copy it): "${MAX_BODY_EXAMPLE.text}" (${MAX_BODY_EXAMPLE.text.length} chars): ${MAX_BODY_EXAMPLE.why}.
BAD body: "${BAD_BODY_EXAMPLE.text}": ${BAD_BODY_EXAMPLE.why}.`;

export function examplesBlock() {
  return `GOOD titles under the image (shape to aim for, never copy them):\n${MAX_TITLE_EXAMPLES.map((x) => `- "${x.text}" + [${x.button}]: ${x.why}`).join('\n')}\nBAD titles (what to avoid):\n${BAD_TITLE_EXAMPLES.map((x) => `- "${x.text}": ${x.why}`).join('\n')}`;
}

/* The button the title under the image runs with: the ad's REAL button first (Marina 24 Dec 17:40: Snyk runs 'Learn more',
   the fix kit said 'Download'), else the fix kit's button, else "Learn More" (the platform default). '' on Google (no button next to a text headline). */
export function barButton(rec) {
  if (/google|youtube/i.test(String(rec && rec.platform || ''))) return '';
  const fk = (rec && rec.result && rec.result.fix_kit) || {};
  return ctaLabel((rec && rec.adCta) || fk.button_cta || 'Learn More');
}

/* Shortest body that counts as using the room (Marina 24 Dec 2026, Neuron7 at the level of Max's version A: LinkedIn 160 to
   180; a 146-character body reads short). Below it the body is rewritten with BODY_RULE. Other platforms: their body_min. */
export const BODY_TARGET_MIN = { linkedin: 155 };
export function bodyMin(l) { return BODY_TARGET_MIN[l.key] || l.body_min || 0; }
/* Platform button casing: 'Learn more' -> 'Learn More', 'sign up' -> 'Sign Up'. */
export function ctaLabel(x) {
  return String(x || '').replace(/\s+/g, ' ').trim().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

/* Shortest useful title under the image: below this it reads as a fragment (Jira 'Add marketing, design, IT'). */
export const BAR_MIN_WORDS = { linkedin: 6, meta: 4 };

/* Everything deterministic a saved or new bar title can fail; '' when fine. */
export function barTitleProblem(t, { platform = 'linkedin', format = '', button = '' } = {}) {
  t = String(t || '').trim();
  const l = fixKitLimits(platform, format);
  if (l.key.startsWith('google')) return '';
  if (!t) return 'empty';
  if (adLen(t, l.key) > l.headline) return `${adLen(t, l.key)} chars, max ${l.headline}`;
  if (/[^.]\.\s*$/.test(t)) return 'ends with a period: a title under the image never does';
  const w = titleVsButton(t, button); if (w) return w;
  const n = t.split(/\s+/).filter(Boolean).length;
  const min = BAR_MIN_WORDS[l.key] || 4;
  if (n < min) return `${n} words, reads as a fragment: write a complete phrase of ${min}+ words`;
  if ((t.match(/,/g) || []).length >= 2) return 'a comma list reads as a fragment: write one complete phrase';
  return '';
}

/* A bar title that only works alone, not next to its button: a question, or a title that repeats the button's words. */
export function titleVsButton(t, button) {
  t = String(t || '').trim(); if (!t || !button) return '';
  if (/\?\s*$/.test(t)) return `a question reads isolated next to the "${button}" button: say what the click gives`;
  const bw = String(button).toLowerCase().split(/\s+/).filter((w) => w.length > 3);
  if (bw.length && bw.every((w) => new RegExp('\\b' + w + '\\b', 'i').test(t))) return `repeats the button "${button}" instead of saying what it gives`;
  return '';
}

/* The landing text the copy may quote: whitespace folded, cut on a word near max. */
export function landingExcerpt(text, max = 3500) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max); const sp = cut.lastIndexOf(' ');
  return cut.slice(0, sp > max * 0.8 ? sp : max);
}

/* Deterministic check of the three copy fields of a fix kit against this criterion and the platform limits (no model call).
   Used by the offline test on real roasts (test/fixkit/copy-rules.test.mjs). Returns a list of { field, index, why }. */
export function copyLineProblems(fk, { platform = 'linkedin', format = '', button = '', company = '' } = {}) {
  const l = fixKitLimits(platform, format);
  const google = l.key.startsWith('google');
  const txt = (x) => (x && typeof x === 'object') ? String(x.text || '') : String(x || '');
  const out = [];
  const titles = (Array.isArray(google ? fk.headlines : fk.bar_headlines) ? (google ? fk.headlines : fk.bar_headlines) : []).map(txt).filter(Boolean);
  const creative = (Array.isArray(fk.creative_headlines) ? fk.creative_headlines : []).map(txt).filter(Boolean);
  if (titles.length < 3) out.push({ field: 'titles', index: -1, why: `${titles.length} titles, needs 3` });
  titles.forEach((t, i) => {
    if (adLen(t, l.key) > l.headline) out.push({ field: 'titles', index: i, why: `${adLen(t, l.key)} chars, max ${l.headline}` });
    const w = !google && barTitleProblem(t, { platform, format, button }); if (w && !/ chars, max /.test(w)) out.push({ field: 'titles', index: i, why: w });
    for (const c of creative) if (copySimilarity(t, c, company)) out.push({ field: 'titles', index: i, why: `repeats the image headline "${c}"` });
  });
  creative.forEach((c, i) => {
    const n = creativeWordCount(c);
    if (n < CREATIVE_WORDS.min || n > CREATIVE_WORDS.max) out.push({ field: 'creative_headlines', index: i, why: `${n} words, needs ${CREATIVE_WORDS.min} to ${CREATIVE_WORDS.max}` });
    if (/\.\s*$/.test(c)) out.push({ field: 'creative_headlines', index: i, why: 'final period' });
    if (l.creative_headline && adLen(c, l.key) > l.creative_headline) out.push({ field: 'creative_headlines', index: i, why: `${adLen(c, l.key)} chars, max ${l.creative_headline}` });
  });
  const body = String(fk.body || '').trim();
  if (body) {
    const max = l.body || l.body_hook || Infinity;
    if (adLen(body, l.key) > max) out.push({ field: 'body', index: -1, why: `${adLen(body, l.key)} chars, max ${max}` });
    const first = (body.match(/^.*?[.!?](?=\s|$)/) || [body])[0];
    if (l.body_hook && adLen(first, l.key) > l.body_hook) out.push({ field: 'body', index: -1, why: `first sentence ${adLen(first, l.key)} chars, must end inside ${l.body_hook}` });
    if (bodyMin(l) && adLen(body, l.key) < bodyMin(l)) out.push({ field: 'body', index: -1, why: `${adLen(body, l.key)} chars, min ${bodyMin(l)}` });
    if (!/[.!?]["'\u201d\u2019)\]]*$/.test(body)) out.push({ field: 'body', index: -1, why: 'does not end a sentence' });
  }
  return out;
}

/* The advertiser's HOME page as plain text, for the lazy fixes of saved roasts (they did not keep the landing text). Marina,
   24 Dec 17:40: "only the homepage" is available, so the home is the one source. 4 s timeout, '' on any failure. */
export async function fetchHomeText(site, { timeoutMs = 4000 } = {}) {
  let u = String(site || '').trim(); if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try { const x = new URL(u); u = x.origin + '/'; } catch (e) { return ''; }
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', Accept: 'text/html' }, redirect: 'follow', signal: ctrl.signal });
    if (!r.ok) return '';
    let h = (await r.text()).slice(0, 600000);
    h = h.replace(/<(script|style|noscript|svg|template)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
    h = h.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;|&rsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&#x27;/g, "'");
    return landingExcerpt(h, 6000);
  } catch (e) { return ''; } finally { clearTimeout(tm); }
}

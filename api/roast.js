import { withUsage } from './_usage.js';
import { anotarJina } from './_jinauso.js';
import { Redis } from '@upstash/redis';
import crypto from 'node:crypto';
import { readSessionCookie } from './auth/_allowlist.js';
import { marcarLead } from './_firsttouch.js';
import { consumeToken, peekAccount, companyKey, checkCompanyAllowed, addCompany } from './_tokens.js';
import { videoStoryboard, adIsVideo } from './_vframes.js';
import { scoreAdsCached, dropJunkCreatives, ownedByAdvertiser, ownedPerPlatform, logClaudeUsage, shrinkImg } from './_adlibrary.js';
import { JOBS, normalizeJob, isConversionJob, scoreFromDims, cleanDims, rubricPrompt } from './_rubrics.js';
import { attachFixCase } from './_fix-case.js';
import { copyPass, applyCopyPass, bodyComplete, distinctTitleFromImage } from './_copy-pass.js';
import { platformRulesPrompt, RULES_VERSION, mechanicalPolicyFlags, fixKitLimits, fixKitLimitsPrompt, validateFixKit, trimFixKit, normalizeFixKitFamilies, pageHeadlineFrom, creativeRequired } from './_platform-rules.js';
import { PROMPT_VERSION, roastVer } from './_roast-version.js';
import { renderShot } from './_shot.js';
import { fillFields, FIELDS_FILL_VERSION, FIELDS_FILL_MODEL } from './_fields-fill.js';
import { r2PutShot, r2Ready } from './_r2.js';
import { reportTtl } from './_retention.js';
import { readRoaster, roasterComplete } from './_roaster.js';
import { sendRoastResultEmail } from './_welcome.js';

const _redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN
});

/* Resolve the current roast-tool account (mode:'roast') from the session cookie.
   Returns the lowercased email or null. Portal sessions are ignored here — the
   roast paywall only ever counts against roast accounts. */
async function roastAccountEmail(req) {
  try {
    // API key (personal API / MCP server): Authorization: Bearer ak_..., x-api-key, or ?key=.
    // Lets a script or the MCP act as the account with no browser session.
    const authz = req.headers['authorization'] || req.headers['Authorization'] || '';
    const bearer = /^Bearer\s+(ak_[A-Za-z0-9_]+)/i.exec(authz);
    const apiKey = (bearer && bearer[1]) || req.headers['x-api-key'] || (req.query && req.query.key) || '';
    if (apiKey && /^ak_[A-Za-z0-9_]+$/.test(String(apiKey))) {
      const em = await _redis.get(`roast:apikey:${apiKey}`);
      if (em) req._viaApiKey = true; // scripts, MCP and Apify: nobody is there to answer the who-is-roasting screens
      // The Apify Store Actor runs on the owner's key and sends x-adroast-as: apify, so its customers'
      // roasts land in the service account instead of Marina's own roast list. Owner key only.
      if (em && String(em).trim().toLowerCase() === 'marina.kogan@adroast.in' && String(req.headers['x-adroast-as'] || '').toLowerCase() === 'apify') return 'marina.kogan@brandswithpurpose.us';
      if (em) return String(em).trim().toLowerCase();
    }
    const token = readSessionCookie(req);
    if (!token) return null;
    const raw = await _redis.get(`auth:session:${token}`);
    if (!raw) return null;
    const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (s && s.mode === 'roast' && s.email) return String(s.email).trim().toLowerCase();
    return null;
  } catch (e) {
    return null;
  }
}

/* Static locked teaser (optimization #2): served — blurred — to callers who have
   no tokens and no cached prior roast, so the paywall has plausible content behind
   it WITHOUT spending an Anthropic call. Real scores/text are never exposed here. */
const LOCKED_SAMPLE = {
  icp_mismatch: 'Unlock to see how well this ad matches your ICP.',
  overall_score: 5,
  issues: [
    { category: 'headline_clarity', title: 'Headline Clarity', score: 5, explanation: 'Unlock to reveal.' },
    { category: 'cta_friction', title: 'CTA Friction', score: 5, explanation: 'Unlock to reveal.' },
    { category: 'visual_copy_match', title: 'Visual-Copy Match', score: 5, explanation: 'Unlock to reveal.' },
    { category: 'benefit_specificity', title: 'Benefit Specificity', score: 5, explanation: 'Unlock to reveal.' },
    { category: 'trust_signals', title: 'Trust Signals', score: 5, explanation: 'Unlock to reveal.' }
  ],
  policy_flags: [],
  landing_page_roast: {
    overall_score: 0, headline_score: 0, headline_feedback: '', value_prop_score: 0, value_prop_feedback: '',
    cta_score: 0, cta_feedback: '', trust_score: 0, trust_feedback: '', top_issues: [], quick_wins: []
  },
  ad_landing_mismatch: { alignment_score: 0, verdict: '', disconnects: [], message_match_issues: '' },
  fix_kit: { headlines: ['Unlock', 'Unlock', 'Unlock'], body: 'Unlock to reveal.', ctas: ['Unlock', 'Unlock'], landing_page_headline: 'Unlock to reveal.', landing_page_subhead: 'Unlock to reveal.', rationale: 'Unlock to reveal.' },
  experiments: [
    { title: 'Unlock to reveal', description: 'Unlock to reveal.' },
    { title: 'Unlock to reveal', description: 'Unlock to reveal.' },
    { title: 'Unlock to reveal', description: 'Unlock to reveal.' }
  ],
  next_steps: [
    { step: 'Unlock to reveal', detail: 'Unlock to reveal the full step.' },
    { step: 'Unlock to reveal', detail: 'Unlock to reveal the full step.' },
    { step: 'Unlock to reveal', detail: 'Unlock to reveal the full step.' },
    { step: 'Unlock to reveal', detail: 'Unlock to reveal the full step.' }
  ]
};

/* Platform pre-set CTA buttons — the ONLY labels each ad platform actually offers.
   button_cta from the model is snapped to one of these so an invented label
   (e.g. "Book a Demo") can never reach the user. */
const CTA_PRESETS = {
  linkedin: ['Sign Up', 'Join', 'Apply', 'Download', 'View Quote', 'Learn More', 'Subscribe', 'Register', 'Attend', 'Request Demo', 'Apply Now', 'Get Quote'],
  meta: ['Book Now', 'Contact Us', 'Download', 'Get Offer', 'Get Quote', 'Learn More', 'Request Time', 'See Menu', 'Send Message', 'Shop Now', 'Sign Up', 'Subscribe', 'Watch More', 'Apply Now', 'Order Now'],
  google: ['Apply Now', 'Book Now', 'Buy Now', 'Contact Us', 'Download', 'Get Quote', 'Install', 'Learn More', 'Order Now', 'Shop Now', 'Sign Up', 'Subscribe', 'Visit Site', 'See More', 'Start Now', 'Watch Now', 'Get the App', 'Donate Now'],
};
/* Common off-list phrasings the model reaches for -> ordered candidate presets.
   First candidate that exists in the current platform's list wins, so the same
   intent maps to the right label per platform (book-a-demo -> "Request Demo" on
   LinkedIn, "Book Now" on Meta/Google). */
const CTA_SYNONYMS = {
  'book a demo': ['Request Demo', 'Book Now'], 'book demo': ['Request Demo', 'Book Now'], 'get a demo': ['Request Demo', 'Book Now'], 'get demo': ['Request Demo', 'Book Now'], 'schedule a demo': ['Request Demo', 'Book Now'], 'see a demo': ['Request Demo', 'Book Now'], 'request a demo': ['Request Demo', 'Book Now'],
  'book a call': ['Request Demo', 'Book Now', 'Contact Us'], 'book a meeting': ['Request Demo', 'Book Now', 'Contact Us'], 'schedule a call': ['Request Demo', 'Book Now', 'Contact Us'],
  'talk to sales': ['Contact Us', 'Request Demo'], 'contact sales': ['Contact Us', 'Request Demo'], 'talk to us': ['Contact Us'], 'get in touch': ['Contact Us'],
  'start free trial': ['Sign Up', 'Start Now'], 'start your free trial': ['Sign Up', 'Start Now'], 'free trial': ['Sign Up', 'Start Now'], 'try free': ['Sign Up', 'Start Now'], 'try it free': ['Sign Up', 'Start Now'], 'try now': ['Sign Up', 'Start Now'], 'try for free': ['Sign Up', 'Start Now'],
  'get started': ['Sign Up', 'Start Now'], 'start now': ['Start Now', 'Sign Up'], 'sign up now': ['Sign Up'], 'join now': ['Join', 'Sign Up'], 'register now': ['Register', 'Sign Up'], 'enroll now': ['Register', 'Sign Up'],
  'buy': ['Buy Now', 'Shop Now'], 'buy now': ['Buy Now', 'Shop Now'], 'shop': ['Shop Now'], 'order': ['Order Now', 'Shop Now'],
  'get the app': ['Get the App', 'Install', 'Download'], 'download app': ['Get the App', 'Install', 'Download'], 'install now': ['Install', 'Download'],
  'read more': ['Learn More'], 'find out more': ['Learn More'], 'discover more': ['Learn More'], 'see more': ['See More', 'Learn More'], 'view more': ['See More', 'Learn More'],
  'watch': ['Watch Now', 'Watch More'], 'watch now': ['Watch Now', 'Watch More'], 'watch video': ['Watch Now', 'Watch More'],
  'donate': ['Donate Now'], 'visit website': ['Visit Site', 'Learn More'], 'visit site': ['Visit Site', 'Learn More'],
};
/* Snap a model-suggested button label to the platform's real preset list. */
function snapButtonCta(label, platform) {
  const key = (platform || '').toLowerCase().includes('meta') || /facebook|instagram/i.test(platform || '') ? 'meta'
    : /google|youtube/i.test(platform || '') ? 'google' : 'linkedin';
  const list = CTA_PRESETS[key];
  const raw = (label || '').trim();
  if (!raw) return { cta: 'Learn More', changed: true };
  const lc = raw.toLowerCase().replace(/\s+/g, ' ');
  const exact = list.find(o => o.toLowerCase() === lc);
  if (exact) return { cta: exact, changed: exact !== raw };
  const cands = CTA_SYNONYMS[lc];
  if (cands) { for (const c of cands) { const m = list.find(o => o.toLowerCase() === c.toLowerCase()); if (m) return { cta: m, changed: true }; } }
  const partial = list.find(o => lc.includes(o.toLowerCase()) || o.toLowerCase().includes(lc));
  if (partial) return { cta: partial, changed: partial !== raw };
  return { cta: 'Learn More', changed: true };
}

/* Static output schema (optimization #5). Lives in the cached system prefix so the
   ~500-token JSON contract is billed once (cache read ~0.1x) instead of at full
   input price on every roast. Score fields are described statically; whether to use
   1-10 vs 0 is driven by the CRITICAL RULES and the per-request "Landing page content
   available" flag in the user message, so no per-request interpolation is needed. */
const OUTPUT_CONTRACT = `OUTPUT CONTRACT — return ONLY this JSON object (all fields required; no markdown, no backticks, no text before or after). For landing_page_roast and ad_landing_mismatch scores: use real 1-10 numbers when landing page content is available, otherwise 0.
{
  "icp_mismatch": "string",
  "ad_job": {"job": "demand_gen|lead_magnet|content|brand|social_proof|launch|comparison|event|talent", "audience_kind": "primary|secondary|segment|localized", "content_kind": "product_led|educational|search_traffic, only for content, else empty", "evidence": "the quoted words, format or destination signal that mark the job", "dims": {"<each dimension key of that job>": <1-10>}},
  "overall_score": <number 1-10, consistent with ad_job.dims>,
  "issues": [
    {"category": "headline_clarity", "title": "Headline Clarity", "score": <1-10>, "explanation": "string"},
    {"category": "cta_friction", "title": "CTA Friction", "score": <1-10>, "explanation": "string"},
    {"category": "visual_copy_match", "title": "Visual-Copy Match", "score": <1-10>, "explanation": "string"},
    {"category": "benefit_specificity", "title": "Benefit Specificity", "score": <1-10>, "explanation": "string"},
    {"category": "trust_signals", "title": "Trust Signals", "score": <1-10>, "explanation": "string"}
  ],
  "policy_flags": [{"type": "char_limit|editorial|trademark|prohibited|format", "severity": "hard|soft", "field": "headline|description|intro|display_path|cta|image|url|overall", "detail": "string: what breaks which platform rule + the consequence (rejected / cut off / disapproval risk), <=22 words"}],
  "landing_page_roast": {
    "overall_score": <1-10 if landing content available, else 0>,
    "headline_score": <1-10 or 0>,
    "headline_feedback": "string",
    "value_prop_score": <1-10 or 0>,
    "value_prop_feedback": "string",
    "cta_score": <1-10 or 0>,
    "cta_feedback": "string",
    "trust_score": <1-10 or 0>,
    "trust_feedback": "string",
    "top_issues": ["string", "string", "string"],
    "quick_wins": ["string", "string", "string"]
  },
  "ad_landing_mismatch": {
    "alignment_score": <1-10 if landing content available, else 0>,
    "verdict": "string",
    "disconnects": [{"problem": "string", "fix": "string"}],
    "message_match_issues": "string"
  },
  "named_third_parties": ["every OTHER company, product, analyst firm or ranking list named in the ad, the creative or the landing page (competitor, partner, integration, customer, analyst, Fortune/Forbes-style list), verbatim; never the advertiser or its own products; [] if none"],
  "fix_kit": {
    "headlines": [{"angle": "string", "text": "string (<= the headline limit in FIX KIT LIMITS)"}, {"angle": "...", "text": "..."}, {"angle": "...", "text": "..."}] (GOOGLE only: the ad's text headlines; omit on LinkedIn and Meta),
    "bar_headlines": [{"angle": "string (1-3 words naming the angle: pain, proof, offer, outcome, objection, urgency...)", "text": "string (<= the headline limit in FIX KIT LIMITS: the headline UNDER the image, next to the button; it completes the message and pushes the click)"}, {"angle": "...", "text": "..."}, {"angle": "...", "text": "..."}] (LINKEDIN and META only; null on Google),
    "body": "string (<= the body limit in FIX KIT LIMITS; on Google Search this is ONE description)",
    "descriptions": ["string", "string"] (Google SEARCH only: 2 more descriptions, each <= the description limit; omit on other platforms),
    "ctas": ["string (<= the cta limit in FIX KIT LIMITS)", "string"],
    "button_cta": "string (the single best pre-set CTA button label for the current platform, copied VERBATIM from that platform's fixed list below — LinkedIn, Meta, and Google each have their own list. Never invent a label), or null when FIX KIT LIMITS says the ad type has NO button",
    "button_cta_reason": "string (one short sentence on why that button beats the alternatives for this offer), or null with a null button",
    "creative_headlines": [{"angle": "string", "text": "string (<= the creative limit in FIX KIT LIMITS: the words ON the image; a FULL CLAIM of 8 to 14 words that names this ad's concrete pain, result or mechanism with a subject and a consequence, never a short slogan; option 2 and 3 exactly as specific as option 1; hooks or shows the benefit or proof at thumbnail size)"}, {"angle": "...", "text": "..."}, {"angle": "...", "text": "..."}] or null when FIX KIT LIMITS says creative_headlines null,
    "creative_fix": {"headline_before": "the headline read inside today's creative, verbatim, or empty when you cannot read one", "overlay_after": "string (<= the creative limit: the one supporting line or CTA on the image, not a repeat of any headline)", "why": "string, <= 20 words"} or null when FIX KIT LIMITS says creative_fix null (headline_after is filled from creative_headlines[0]),
    "landing_page_headlines": ["string", "string", "string"],
    "landing_page_subheads": ["string", "string", "string"],
    "landing_page_headline": "string",
    "landing_page_subhead": "string",
    "rationale": "string"
  },
  "experiments": [
    {"title": "string", "description": "string"},
    {"title": "string", "description": "string"},
    {"title": "string", "description": "string"}
  ],
  "next_steps": [
    {"step": "string (imperative action title, <=8 words)", "detail": "string (how to do it + why it moves the number, 1-2 full sentences)"},
    {"step": "string", "detail": "string"},
    {"step": "string", "detail": "string"},
    {"step": "string", "detail": "string"}
  ]
}

BREVITY — punchy and skimmable; lead with the point, cut filler, don't restate the field name.
SHORT — punchy list items, one glance each (hard word caps): top_issues/quick_wins item <=9; ad_landing_mismatch.disconnects[].problem <=13; experiments[].title <=8; icp_mismatch <=22.
MID — one sharp, complete point each; enough to be useful, NOT a paragraph or a crammed list (soft caps): issues[].explanation ~22-30 words; landing_page_roast *_feedback ~18-25; ad_landing_mismatch.verdict ~22-28; ad_landing_mismatch.message_match_issues ~18-24. State the single most important thing about that item in full — no preamble, no second topic; it renders on ~3 lines max.
FULLER — give these real substance; write complete, specific guidance, do NOT truncate:
  • fix_kit.body = usable ad body copy that FITS the body limit in FIX KIT LIMITS (Google Search ${fixKitLimits('google').body} chars = one sentence; LinkedIn ${fixKitLimits('linkedin').body}; Meta ${fixKitLimits('meta').body}). Never longer to "add substance": the detail goes in rationale and on the landing page.
  • fix_kit.rationale = why the rewrite works, 1-2 sentences (~30-45 words).
  • ad_landing_mismatch.disconnects[].fix = the actual change to make and where, a full instruction (1-2 sentences, ~18-30 words) — not a fragment.
  • experiments[].description = what to test, against what, and what to watch, written in full (1-2 sentences, ~22-36 words).
  • next_steps[] = each an object: "step" is a short imperative title (<=8 words); "detail" explains exactly what to do and why it moves the metric, in 1-2 complete sentences (~22-38 words). Make the four steps a real, sequenced plan, not restatements of the issues.`;

/* Belt and braces for the LOCALIZATION rule in the system prompt. An ad written in
   another language, or one that switches language inside a single unit, is never the
   advertiser's defect: it is a deliberate localization choice. The prompt forbids
   saying otherwise, but a prompt alone leaks, so this strips any sentence that still
   blames the language or the region. Mirrors ARTIFACT_TAG in api/_adlibrary.js, which
   does the same job for the board's verdicts and tags. */
const LOCALE_REASON = /\b(languages?|translat\w*|locali[sz]\w*|non-english|english-language|foreign|multilingual|bilingual)\b/i;
/* The bare language names too: the leak we actually saw was a sentence naming two
   of them rather than using the word "language". Known tradeoff: for an advertiser
   whose product IS a language (a language school, a translation tool), a legitimate
   sentence can be stripped. The prompt rule above is the real defense; this is the
   net, and a missing sentence is cheaper than a verdict Marina cannot defend. */
const LOCALE_NAMES = /\b(english|spanish|portuguese|french|german|italian|dutch|japanese|chinese|mandarin|korean|indonesian|vietnamese|thai|polish|swedish|danish|norwegian|finnish|turkish|arabic|hindi|russian|czech)\b/i;
function stripLocaleReason(v) {
  if (typeof v !== 'string' || !v.trim()) return v;
  const kept = v.split(/(?<=[.!?])\s+/).filter((p) => !LOCALE_REASON.test(p) && !LOCALE_NAMES.test(p));
  return kept.join(' ').replace(/\s+([.,;])/g, '$1').trim();
}
/* Walks the free-text fields the report actually renders. Anything emptied by the
   strip is reported back so the caller can substitute a neutral line rather than
   render a blank card. */
function scrubLocaleReasons(parsed) {
  const emptied = [];
  const fix = (obj, key, label) => {
    if (!obj || typeof obj[key] !== 'string') return;
    const before = obj[key];
    const after = stripLocaleReason(before);
    if (after === before) return;
    if (!after) { emptied.push(label); obj[key] = ''; return; }
    obj[key] = after;
  };
  if (Array.isArray(parsed.issues)) {
    parsed.issues.forEach((i, n) => fix(i, 'explanation', `issues[${n}]`));
  }
  const lp = parsed.landing_page_roast;
  if (lp) ['headline_feedback', 'value_prop_feedback', 'cta_feedback', 'trust_feedback'].forEach((k) => fix(lp, k, `landing_page_roast.${k}`));
  const mm = parsed.ad_landing_mismatch;
  if (mm) {
    fix(mm, 'verdict', 'ad_landing_mismatch.verdict');
    fix(mm, 'message_match_issues', 'ad_landing_mismatch.message_match_issues');
    if (Array.isArray(mm.disconnects)) mm.disconnects.forEach((d, n) => { fix(d, 'problem', `disconnect[${n}].problem`); fix(d, 'fix', `disconnect[${n}].fix`); });
  }
  if (parsed.fix_kit) fix(parsed.fix_kit, 'rationale', 'fix_kit.rationale');
  if (Array.isArray(parsed.experiments)) parsed.experiments.forEach((e, n) => fix(e, 'description', `experiment[${n}]`));
  if (Array.isArray(parsed.next_steps)) parsed.next_steps.forEach((x, n) => fix(x, 'detail', `next_step[${n}]`));
  return emptied;
}

/* Cheap model for the rules-version re-roast: recompute ONLY policy_flags. A rules change (new
   platform FORMAT & POLICY rules) does not change the quality scores, the landing read, or the
   mismatch, so there is no reason to re-run the whole roast (image + 5 dimensions + landing +
   mismatch on the big model). We re-judge only the compliance layer, from the FROZEN ad TEXT,
   with NO creative image attached (the image is the expensive part and the rules are about the
   text/format). A small text model is plenty for this. */
const FLAGS_MODEL = 'claude-haiku-5-5';

/* Recompute policy_flags for the current platform rules, from the stored ad text only.
   Mechanical (zero-token) flags are unioned with a tiny text-only model pass that handles the
   judgment the rules need (trademark: is a named brand a competitor and is the LP a comparison
   page; editorial tone; capitalization; per-asset limits). No image, short output. Any model
   failure degrades to just the mechanical flags, never throws. */
async function recomputePolicyFlags({ platform, adText, visualDescription, landingUrl, landingContent }) {
  const mech = mechanicalPolicyFlags({ platform, adText, visualDescription });
  const text = [adText, visualDescription && ('AD VISUAL: ' + visualDescription)].filter(Boolean).join('\n\n').slice(0, 6000);
  if (!text.trim()) return mech; // no text to judge -> only the mechanical flags (usually none)
  const lpHint = (landingContent || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
  const sys = platformRulesPrompt()
    + '\n\nYou are ONLY checking platform FORMAT & POLICY RISK, never ad quality. Using the rules above, return ONLY compact JSON: {"policy_flags":[{"type":"...","severity":"hard"|"soft","detail":"..."}]}. No prose, no markdown. A clean ad returns {"policy_flags":[]}. Judge from the ad TEXT below; there is no creative image to look at, so never flag anything about imagery.';
  const user = `Platform: ${platform || 'unknown'}\nLanding URL: ${landingUrl || 'n/a'}\n\n=== AD TEXT ===\n${text}\n`
    + (lpHint ? `\n=== LANDING PAGE TEXT (only for the trademark comparison-page exception) ===\n${lpHint}\n` : '');
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: FLAGS_MODEL, max_tokens: 700, thinking: { type: 'disabled' }, system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] })
    });
    const data = await r.json();
    try { logClaudeUsage('migrate-flags', FLAGS_MODEL, data, 'img=0'); } catch (e) {}
    if (!data || data.error) return mech;
    const t = Array.isArray(data.content) ? data.content.filter(b => b && b.type === 'text').map(b => b.text).join('\n') : (data.content?.[0]?.text || '');
    const m = t && t.match(/\{[\s\S]*\}/);
    const parsed = m ? JSON.parse(m[0]) : {};
    const model = Array.isArray(parsed.policy_flags) ? parsed.policy_flags.filter(f => f && typeof f === 'object' && f.detail) : [];
    // Union mechanical + model, dedupe by type + leading detail text, cap at 8 (same cap as a roast).
    const seen = new Set(); const out = [];
    for (const f of [...mech, ...model]) {
      const k = String(f.type || '') + '|' + String(f.detail || '').toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
      if (seen.has(k)) continue;
      seen.add(k); out.push(f);
    }
    return out.slice(0, 8);
  } catch (e) {
    console.error('[AdRoast migrate-flags] model error:', e && e.message);
    return mech;
  }
}

/* FIX KIT COMPLIANCE (2026-12-11). The fix kit used to ignore the platform rules it scored the ad
   against (Google headlines of 55 chars, a "Learn More" button on a Search ad, customers and
   competitors named in the copy: measured on 37 saved roasts, campaigns/2026-12-11-fixkit-reglas),
   and its headline options were mostly the same promise reworded (25 saved roasts: ~6 with 3
   different angles, 11 near-identical). The prompt now carries the limits and the two headline
   families with named angles; this is the check after generating:
     1. validateFixKit (zero tokens): lengths, brands (fix fields, rationale, experiments, and
        the advice AdRoast writes: next_steps, quick_wins, disconnects[].fix, button and creative
        reasons), the landing hero (brand, <= 90 / 200, never the page's current headline),
        buttons, the creative owed when there is an image, named angles, and sameness across the
        six headlines and the landing headline. Clean -> done.
     2. One cheap repair call (configurable to 2) that rewrites ONLY the broken fields: Sonnet 5,
        no thinking, no image, short output. Logged as site=fixkit-repair to watch the rate.
     3. Still broken -> trimFixKit: drops the bad options, keeps whole sentences only, and marks
        fix_kit.needs_rewrite when a field ends empty, so the UI never shows it as a clean fix.
   FIXKIT_ENFORCE: 'repair' (default) | 'trim' (no model call) | 'log' (measure only) | 'off'.
   FIXKIT_RETRIES: 1 (default), 0 to 2. Skipped past 40s of handler time (60s function cap). */
const FIXKIT_MODEL = 'claude-sonnet-5';
const FIXKIT_COPY_FIELDS = ['body', 'descriptions', 'ctas', 'creative_fix', 'landing_page_headline', 'landing_page_subhead', 'landing_page_headlines', 'landing_page_subheads', 'rationale', 'button_cta_reason'];
// Advice outside fix_kit, sent to the repair call only when it broke a rule: violation field -> where it lives.
const ADVICE = {
  next_steps: { get: (p) => p.next_steps, set: (p, v) => { p.next_steps = v; }, ok: (x) => x && typeof x.step === 'string' && typeof x.detail === 'string', keys: ['step', 'detail'] },
  quick_wins: { get: (p) => p.landing_page_roast && p.landing_page_roast.quick_wins, set: (p, v) => { if (p.landing_page_roast) p.landing_page_roast.quick_wins = v; }, ok: (x) => typeof x === 'string', keys: null },
  disconnects: { get: (p) => p.ad_landing_mismatch && p.ad_landing_mismatch.disconnects, set: (p, v) => { if (p.ad_landing_mismatch) p.ad_landing_mismatch.disconnects = v; }, ok: (x) => x && typeof x.problem === 'string' && typeof x.fix === 'string', keys: ['problem', 'fix'] },
};

async function enforceFixKit(parsed, { platform, adFormat, company, lim, t0, hasImage = false, isVideo = false, pageHeadline = '' }) {
  const fk = parsed.fix_kit;
  const knownBrands = Array.isArray(parsed.named_third_parties)
    ? parsed.named_third_parties.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).slice(0, 40)
    : [];
  const buttons = lim.button ? (CTA_PRESETS[lim.key === 'google_display' ? 'google' : lim.key] || null) : null;
  const experiments = Array.isArray(parsed.experiments) ? parsed.experiments : null;
  const advice = () => ({ nextSteps: ADVICE.next_steps.get(parsed), quickWins: ADVICE.quick_wins.get(parsed), disconnects: ADVICE.disconnects.get(parsed) });
  const check = () => validateFixKit({ platform, format: adFormat, fixKit: fk, company, knownBrands, buttons, experiments: parsed.experiments, hasImage, isVideo, requireAngles: true, pageHeadline, ...advice() });
  let v = check();
  if (!v.length) return;
  const mode = String(process.env.FIXKIT_ENFORCE || 'repair').trim().toLowerCase();
  const first = v.length;
  const summary = (vs) => vs.map((x) => `${x.field}${x.index != null ? '[' + x.index + ']' : ''}:${x.rule}`).join(',');
  console.log(`[AdRoast] fixkit-enforce platform=${lim.key} mode=${mode} violations=${first} ${summary(v).slice(0, 400)}`);
  if (mode === 'off' || mode === 'log') return;
  let retried = 0;
  if (mode === 'repair') {
    const max = Math.min(2, Math.max(0, parseInt(process.env.FIXKIT_RETRIES || '1', 10) || 0));
    while (v.length && retried < max && Date.now() - t0 < 40000) {
      retried++;
      const ok = await repairFixKit(parsed, v, { platform, adFormat, company, lim, pageHeadline });
      if (!ok) break;
      normalizeFixKitFamilies(fk, { platform, format: adFormat });
      v = check();
    }
  }
  let trim = null;
  if (v.length) {
    trim = trimFixKit(fk, v, { platform, format: adFormat, company, knownBrands, experiments: Array.isArray(parsed.experiments) ? parsed.experiments : experiments, hasImage, isVideo, pageHeadline, ...advice() });
    normalizeFixKitFamilies(fk, { platform, format: adFormat });
  }
  if (!Array.isArray(fk.headlines) || !fk.headlines.length || !String(fk.body || '').trim()) fk.needs_rewrite = true;
  console.log(`[AdRoast] fixkit-enforce done platform=${lim.key} first=${first} retried=${retried} left=${v.length} ${v.length ? summary(v).slice(0, 200) : ''} trimmed=${trim ? trim.trimmed.join('|') : ''} needs_rewrite=${!!fk.needs_rewrite}`);
}

/* The repair call: sends only the copy fields (the headline families as {angle, text}) and the
   violation list, takes back only the same keys with the same types. Any failure returns false
   and the trim takes over. */
async function repairFixKit(parsed, violations, { platform, adFormat, company, lim, pageHeadline = '' }) {
  const fk = parsed.fix_kit;
  const google = lim.key.startsWith('google');
  const sent = {};
  if (google) sent.headlines = (Array.isArray(fk.headlines) ? fk.headlines : []).map((t, i) => ({ angle: (Array.isArray(fk.headline_angles) && fk.headline_angles[i]) || '', text: String(t || '') }));
  else sent.bar_headlines = Array.isArray(fk.bar_headlines) ? fk.bar_headlines : [];
  const creativeOwed = violations.some((x) => x.field === 'creative_headlines');
  if (lim.creative && (Array.isArray(fk.creative_headlines) || creativeOwed)) sent.creative_headlines = Array.isArray(fk.creative_headlines) ? fk.creative_headlines : [];
  for (const k of FIXKIT_COPY_FIELDS) if (fk[k] != null) sent[k] = fk[k];
  if (creativeOwed && !sent.creative_fix) sent.creative_fix = { headline_before: '', overlay_after: '', why: '' };
  if (sent.creative_fix && typeof sent.creative_fix === 'object') { const { headline_after, ...rest } = sent.creative_fix; sent.creative_fix = rest; }
  if (violations.some((x) => x.field === 'experiments') && Array.isArray(parsed.experiments)) sent.experiments = parsed.experiments;
  for (const [k, a] of Object.entries(ADVICE)) { const cur = a.get(parsed); if (violations.some((x) => x.field === k) && Array.isArray(cur)) sent[k] = cur; }
  const lines = violations
    .filter((x) => x.rule !== 'button_invalid' && x.rule !== 'button_not_allowed')
    .map((x) => {
      // On LinkedIn and Meta "headlines" is only a mirror of bar_headlines: point the model there.
      const f = !google && x.field === 'headlines' ? 'bar_headlines' : x.field === 'creative_fix.headline_after' ? 'creative_headlines' : x.field;
      const where = f + (x.index != null ? '[' + x.index + ']' : '');
      if (x.rule === 'length') return `- ${where}: ${x.len} chars, max ${x.max}. Shorten it.`;
      if (x.rule === 'brand') return `- ${where}: names ${x.brands.join(', ')} (third-party name). Replace with a generic descriptor.`;
      if (x.rule === 'same_as_page') return `- ${where}: is the page's current headline ("${String(x.ofText || '').slice(0, 90)}"). Write a new one that fixes what the roast found.`;
      if (x.rule === 'duplicate' || x.rule === 'similar') return `- ${where}: says the same as ${x.of} ("${String(x.ofText || '').slice(0, 90)}"). Rewrite it with a different angle and different key words.`;
      if (x.rule === 'angle') return `- ${where}: angle ${x.of ? 'repeats ' + x.of : 'missing'}. Each option of this family needs its own named angle; rewrite the line for a new angle.`;
      if (x.rule === 'count') return `- ${where}: ${x.len} options, needs 3 with different angles.`;
      if (x.rule === 'missing') return `- ${where}: missing. Write 3 options {angle, text} with different angles within the limits${f === 'creative_headlines' ? ', plus creative_fix {headline_before, overlay_after, why}' : ''}.`;
      return `- ${where}: Google editorial (${x.rule}). Fix the punctuation, capitalization or phone number.`;
    });
  if (!lines.length) return false;
  const sys = 'You repair ad copy that AdRoast generated so it passes the ad platform rules. Return ONLY a JSON object with exactly the keys you were given and the same types (headline families stay arrays of {"angle","text"}). Rewrite ONLY the fields listed under VIOLATIONS; copy every other field verbatim. Every length in FIX KIT LIMITS is a maximum: count every character, spaces and punctuation included, and stay a few characters under. headlines / bar_headlines are the ad\'s text headline (on LinkedIn and Meta the line under the image, next to the button: it completes the message and pushes the click); creative_headlines are the words ON the image (a hook, the benefit or the proof). Inside each family the 3 angles differ, and no option repeats or nearly repeats (same key words) another option of either family or landing_page_headline. Never name another company, product, customer, partner, competitor, analyst firm or ranking list (Fortune, Forbes, Gartner, G2 and the like), in copy, rationale, experiments, next_steps, quick_wins or disconnect fixes; the advertiser\'s own name and products are fine, and advice may name the ad platform itself (Google, LinkedIn, Meta); write a generic descriptor instead ("your CRM", "enterprise teams"). Use only facts already in the copy: never invent numbers, customers or claims. Sentence case. No em dashes or en dashes. No markdown, no text before or after the JSON.';
  const user = `Platform: ${platform || 'unknown'}\nAdvertiser: ${company || 'unknown'}\n${pageHeadline ? `Landing page current headline: ${pageHeadline}\n` : ''}${fixKitLimitsPrompt(platform, adFormat, { hasImage: creativeOwed || Array.isArray(fk.creative_headlines) })}\n\nVIOLATIONS:\n${lines.join('\n')}\n\nFIX KIT JSON:\n${JSON.stringify(sent)}`;
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: FIXKIT_MODEL, max_tokens: 1400, thinking: { type: 'disabled' }, system: [{ type: 'text', text: sys }], messages: [{ role: 'user', content: user }] }),
      signal: ctrl.signal
    });
    const data = await r.json();
    try { logClaudeUsage('fixkit-repair', FIXKIT_MODEL, data, 'img=0'); } catch (e) {}
    if (!data || data.error) return false;
    const t = Array.isArray(data.content) ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '';
    const m = t && t.match(/\{[\s\S]*\}/);
    if (!m) return false;
    const out = JSON.parse(m[0]);
    const FAMILIES = new Set(['headlines', 'bar_headlines', 'creative_headlines']);
    let changed = 0;
    for (const k of Object.keys(sent)) {
      const ov = sent[k], nv = out[k];
      if (nv === undefined || nv === null) continue;
      if (FAMILIES.has(k)) {
        const items = Array.isArray(nv) ? nv.map((x) => (typeof x === 'string' ? { angle: '', text: x.trim() } : (x && typeof x.text === 'string' ? { angle: String(x.angle || '').trim(), text: x.text.trim() } : null))).filter((x) => x && x.text) : [];
        if (!items.length) continue;
        if (k === 'headlines') { fk.headlines = items; delete fk.headline_angles; } // normalize splits text / angle again
        else fk[k] = items;
        changed++;
      } else if (ADVICE[k]) {
        const a = ADVICE[k];
        if (Array.isArray(nv) && nv.length && nv.every(a.ok)) { a.set(parsed, nv.map((x) => (a.keys ? Object.fromEntries(a.keys.map((kk) => [kk, x[kk].trim()])) : x.trim()))); changed++; }
      } else if (k === 'experiments') {
        if (Array.isArray(nv) && nv.length && nv.every((x) => x && typeof x.title === 'string' && typeof x.description === 'string')) { parsed.experiments = nv.map((x) => ({ title: x.title.trim(), description: x.description.trim() })); changed++; }
      } else if (Array.isArray(ov)) {
        if (Array.isArray(nv) && nv.length && nv.every((x) => typeof x === 'string')) { fk[k] = nv.map((x) => x.trim()); changed++; }
      } else if (typeof ov === 'string') {
        if (typeof nv === 'string') { fk[k] = nv.trim(); changed++; }
      } else if (ov && typeof ov === 'object') {
        if (typeof nv === 'object' && !Array.isArray(nv)) {
          fk[k] = { ...(fk[k] && typeof fk[k] === 'object' ? fk[k] : {}), ...ov, ...Object.fromEntries(Object.entries(nv).filter(([, x]) => typeof x === 'string')) };
          changed++;
        }
      }
    }
    return changed > 0;
  } catch (e) {
    console.error('[AdRoast] fixkit-repair error:', e && e.message);
    return false;
  } finally { clearTimeout(tm); }
}

export default withUsage(handler);
async function handler(req, res) {
  const _t0 = Date.now(); // handler-start clock, so late best-effort work can bail before the 60s cap
  const API_VERSION = 'v4';
  /* Bumped whenever the scoring PROMPT changes in a way that should invalidate
     cached roasts. It is part of the dedupe hash only, so a prompt fix actually
     reaches old ads instead of re-serving a result scored under the old rules.
     p2 (2026-10-05): LOCALIZATION hard rule + Visual-Copy Match gate for text ads.
     p3 (2026-10-19): PERSONALIZATION TOKENS hard rule, never roast unresolved merge
     tags (%FIRSTNAME%, {{company}}, etc.) from the ad library as a defect.
     p4 (2026-10-27): EVENT / PRESENCE AD LENS, judge event-presence ads by draw +
     logistics, not product-fit.
     p5 (2026-10-28): SECONDARY AUDIENCE / SUB-BRAND LENS, never score an enterprise /
     partner / white-label / developer ad as off-ICP against the homepage buyer; judge
     it for its own audience.
     p6 (2026-10-29): PURPOSE BEFORE FIT parity with the board.
     p7 (2026-10-29): AD TAXONOMY (api/_rubrics.js, shared with the board). The roast
     classifies the ad's job, scores that job's dimensions in ad_job, overall_score follows
     their weighted mean (within 1 point), no floors, and the fix kit is written for the job.
     The landing page is used to classify and to judge destination dimensions.
     p8 (2026-10-30): PLATFORM FORMAT & POLICY RISK + policy_flags (c1373e4), which shipped
     without a bump, so a repeat roast kept serving the p7 result with no flags.
     The platform rules themselves now live in api/_platform-rules.js with their own
     RULES_VERSION in the hash, so a rule update needs no bump here. PROMPT_VERSION
     now lives in api/_roast-version.js (shared with roast-view.js), with the history. */

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed', _version: API_VERSION });
  }

  // Safeguard: manually parse body if Vercel didn't auto-parse it
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch(e) { body = {}; }
  }
  if (!body || typeof body !== 'object') {
    body = {};
  }

  /* Pre-warm (admin): build + cache the storyboard for the ONE ad we most recommend roasting (the
     lowest-scored "fix first") when it's a video, so its first real roast is instant during a demo or
     a cold prospect visit. Scope on purpose: just that one ad, never the whole board. Lives in roast.js
     because this function already bundles ffmpeg; ranks the already-pulled board (ICP from the body or
     the stored geo:icp record), warms the lowest-scored video ad with a detail URL. Consumes NO roast
     token. POST { action:'warm-video', domain, company, icp? }. */
  if (body.action === 'warm-video') {
    const em = await roastAccountEmail(req);
    let bal = null; try { bal = em ? await peekAccount(_redis, em) : null; } catch (e) {}
    if (!(bal && bal.plan === 'unlimited')) return res.status(403).json({ error: 'admin_only' });
    const domKey = String(body.domain || body.company || '').trim().toLowerCase().replace(/[^a-z0-9.]/g, '');
    let pull = null;
    try { const raw = (_redis && domKey) ? await _redis.get('ads:pull:v8:' + domKey) : null; pull = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null; } catch (e) {}
    if (!pull || !Array.isArray(pull.ads) || !pull.ads.length) return res.status(200).json({ ok: false, reason: 'no_board_yet' });
    let icp = body.icp || '';
    if (!icp && _redis && domKey) { try { const g = await _redis.get('geo:icp:' + domKey); const gg = g ? (typeof g === 'string' ? JSON.parse(g) : g) : null; icp = (gg && gg.icp_text) || ''; } catch (e) {} }
    let ads = ownedPerPlatform(dropJunkCreatives(pull.ads), { domain: body.domain, company: body.company });
    if (icp) { try { const sc = await scoreAdsCached(ads, icp, _redis, { force: false, limit: 0 }); ads = dropJunkCreatives(sc.ads); } catch (e) {} }
    // Most recommended to roast = the lowest-scored VIDEO ad that has a detail URL (unscored sorts last).
    const vids = ads.filter(a => a && a.isVideo && a.detailUrl && a.flag !== 'capture_fail' && !a._captureFail);
    vids.sort((a, b) => (typeof a.score === 'number' ? a.score : 99) - (typeof b.score === 'number' ? b.score : 99));
    const target = vids[0] || null;
    if (!target) return res.status(200).json({ ok: true, warmed: 0, reason: 'no_video_ad' });
    const sb = await videoStoryboard({ detailUrl: target.detailUrl, adId: target.adId, redis: _redis });
    return res.status(200).json({ ok: true, warmed: sb ? 1 : 0, ad: { adId: target.adId || null, score: (typeof target.score === 'number' ? target.score : null), head: (target.head || '').slice(0, 80) } });
  }

  const { adHeadline: _adHeadlineIn, adCta: _adCtaIn } = req.body || {};
  const { platform, offerType, offerDetail, icpDescription, landingUrl, adCopy, visualDescription, hasImage, landingCopy, variants, isAdvancedAudit, adScreenshot, adScreenshotType, adImageUrl, company, website, adUrl, forceFresh, isVideo: isVideoIn } = body;
  let isVideo = isVideoIn;

  /* MIGRATION RE-ROAST (internal only). When a stored report was scored under an older
     prompt/rules version, roast-view re-roasts it on open by POSTing back here with
     action:'migrate' and the report's FROZEN snapshot (ad text, creative, landing text).
     This path re-scores the SAME inputs with the current rules, writes back to the SAME
     report id, and re-stamps record.ver, WITHOUT consuming a token, touching the company
     roster, or minting a new id. It re-fetches NOTHING (no live ad, no live landing): the
     whole point is that a page which later changed or died must not alter a roast that was
     already correct. It is gated by a shared secret (ROAST_MIGRATE_SECRET) sent in the
     x-roast-migrate header, compared in constant time. With the env var unset this whole
     branch is dead, so there is NO token-free roast path reachable by an external caller:
     a request with action:'migrate' but no/wrong secret falls through to the normal flow
     and hits the standard entitlement gate (anonymous -> gated sample, no model call). */
  let migrateMode = null; // 'flags' (cheap, rules-only) | 'full' (prompt changed) | null
  try {
    const _ms = process.env.ROAST_MIGRATE_SECRET || '';
    const _mh = req.headers['x-roast-migrate'];
    const _act = body.action === 'migrate' ? 'full' : (body.action === 'migrate-flags' ? 'flags' : null);
    if (_ms && _act && typeof _mh === 'string' && _mh.length === _ms.length && crypto.timingSafeEqual(Buffer.from(_mh), Buffer.from(_ms))) {
      migrateMode = _act;
    }
  } catch (e) { migrateMode = null; }
  // Only the FULL re-roast threads through the main handler; the guards below use isMigrate.
  const isMigrate = migrateMode === 'full';

  /* CHEAP rules-version re-roast: recompute ONLY policy_flags and patch it into the stored
     result, with the same id and re-stamped ver. A rules change never moves the quality scores,
     so the roast:index row (scores only) is untouched. No creative image, no landing re-read, no
     full roast. Early-returns here so NONE of the token/scrape/prompt machinery below runs.
     Secret-gated via migrateMode; unreachable without the secret. */
  if (migrateMode === 'flags') {
    const idM = String(body.migrateReportId || '');
    try {
      const rawOld = idM ? await _redis.get(`roast:report:${idM}`) : null;
      const oldRec = rawOld ? (typeof rawOld === 'string' ? JSON.parse(rawOld) : rawOld) : null;
      if (!oldRec || !oldRec.result) return res.status(200).json({ _migratedFlags: false, reason: 'no_record' });
      const flags = await recomputePolicyFlags({
        platform: oldRec.platform || '',
        adText: oldRec.adText || oldRec.adCopy || '',
        visualDescription: oldRec.visualDescription || '',
        landingUrl: oldRec.landingUrl || '',
        landingContent: oldRec.landingContent || ''
      });
      oldRec.result.policy_flags = flags;
      oldRec.ver = roastVer();
      oldRec.migratedTs = Date.now();
      await _redis.set(`roast:report:${idM}`, JSON.stringify(oldRec), { ex: reportTtl(oldRec) });
      return res.status(200).json({ _migratedFlags: true, policy_flags: flags });
    } catch (e) {
      console.error('[AdRoast migrate-flags] write-back failed:', e && e.message);
      return res.status(500).json({ _migratedFlags: false, error: 'flags_failed' });
    }
  }

  // Working creative vars: a roast started from the "Your Live Ads" dashboard sends the
  // real creative as a hotlinkable URL (adImageUrl) instead of an uploaded base64 image.
  // We fetch it server-side (no browser CORS) further down and fill these in so the model
  // sees the actual creative, exactly as if the user had uploaded a screenshot.
  let effShot = adScreenshot || null;
  let effShotType = adScreenshotType || null;
  // True once we attach a real storyboard of a VIDEO ad (6 frames, hook -> demo -> end card) instead
  // of a lone poster: with it the model actually analyzes the video, so the creative is scored, not
  // marked "not analyzed". Stays false (copy-only, visual not scored) when we can't fetch the video.
  let videoFramesOk = false;
  /* On a migration re-roast the creative we pass back IS the frozen one the model already saw
     (for a video that was a prebuilt 6-frame storyboard). framesPrebuilt mirrors the record's
     original videoFramesOk, so the re-roast scores the video exactly as before rather than
     marking it "not analyzed", and NEVER rebuilds the storyboard (which would re-fetch the clip). */
  if (isMigrate && body.framesPrebuilt && effShot) videoFramesOk = true;

  /* Pre-LLM token gate (optimization #2): a roast only warrants an Anthropic call
     when the caller is a signed-in account WITH tokens. Out-of-token or anonymous
     callers get a gated (blurred) response with NO model call and NO scraping —
     re-serving their last real roast when we have one, else a static locked sample.
     This kills the "spend a full Sonnet call just to show a blur they already saw"
     waste on every out-of-token retry. Redis failure fails OPEN (treat as entitled)
     so a transient outage never wrongly blocks a paying user. */
  const acctEmail = await roastAccountEmail(req);
  let acctBal = null, redisDown = false;
  if (acctEmail) {
    try { acctBal = await peekAccount(_redis, acctEmail); }
    catch (e) { redisDown = true; console.error('[AdRoast] peek failed:', e.message); }
  }
  // Migration re-roasts are internal (secret-gated above) and spend no token, so they are
  // entitled by definition — they never reach the gated/blur path.
  const entitled = isMigrate || redisDown || !!(acctEmail && acctBal && acctBal.tokens > 0);
  /* Video analysis is a premium lever (it costs a download + ffmpeg + extra vision tokens), so it is
     gated by plan: the FREE first roast includes it as a taster, and the top paid tier (Pro) includes
     it, but the basic paid tier (Starter, and the legacy small plans) does NOT — a Starter who wants
     to roast video upgrades to Pro. Unknown plan (e.g. a transient Redis outage) defaults to 'free',
     matching how the rest of this handler treats an unknown plan. */
  const _plan = (acctBal && acctBal.plan) || 'free';
  const videoAllowed = _plan === 'free' || _plan === 'pro' || _plan === 'unlimited';
  // Ad gate (exactitud 23 dic 2026, same rule as the landing and ICP gates): with no ad at all (no copy,
  // no headline, no creative, no ad URL we could read) there is nothing to score as "the ad". Two saved
  // Salesloft roasts (2845526a, c5d12a8b) went through this way and printed an ad score of 7/10 and
  // 6/10 built from the landing page alone, next to five issues that each said "no ad was provided".
  // Stop before the token gate and the model call and ask for the ad instead (raw inputs only: an
  // ad URL counts as an ad, its scraped text is read later).
  const _hasAnyAd = !!(String(adCopy || '').trim() || String(_adHeadlineIn || '').trim()
    || adScreenshot || adImageUrl || String(visualDescription || '').trim() || (Array.isArray(variants) && variants.length) || (adUrl && String(adUrl).trim()));
  if (!_hasAnyAd && !body.allowNoAd) {
    return res.status(200).json({ needsAd: true, landingUrl: (landingUrl || '').trim() });
  }
  if (!entitled) {
    let cached = null;
    if (acctEmail) {
      try { const raw = await _redis.get(`roast:last:${acctEmail}`); cached = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null; }
      catch (e) {}
    }
    const gated = cached || LOCKED_SAMPLE;
    gated._gated = true;
    gated._version = API_VERSION;
    gated._entitlement = acctEmail
      ? { authed: true, email: acctEmail, full: false, remaining: 0, plan: (acctBal && acctBal.plan) || 'free' }
      : { authed: false, email: null, full: false, remaining: 0, plan: null };
    return res.status(200).json(gated);
  }

  /* Company (brand) limit gate (monetization #4, phase 2): a signed-in account may only roast
     up to its plan's number of DISTINCT companies (Free/Starter 1, Pro 5). Re-roasting a company
     it already has is always fine. Fails OPEN on any Redis error so it never wrongly blocks. */
  let _companyKey = null;
  if (acctEmail && !redisDown && !isMigrate) {
    try {
      _companyKey = companyKey(company, website);
      const cChk = await checkCompanyAllowed(_redis, acctEmail, _companyKey, (acctBal && acctBal.plan) || 'free');
      if (!cChk.allowed) {
        const blocked = { ...LOCKED_SAMPLE, _gated: true, _version: API_VERSION, _companyLimit: { count: cChk.count, limit: cChk.limit },
          _entitlement: { authed: true, email: acctEmail, full: false, remaining: (acctBal && acctBal.tokens) || 0, plan: (acctBal && acctBal.plan) || 'free', companyLimit: true } };
        return res.status(200).json(blocked);
      }
    } catch (e) { _companyKey = _companyKey || null; }
  }

  /* Who is roasting (Marina, 29 Dec 2026): a person on the website tells us company, name and LinkedIn once,
     before the roast runs (api/_roaster.js). Stops here, before any scraping or model call, and the client
     asks one question per screen, then resends the same payload. Never asked: API key / MCP / Apify, the
     admin audit, migrations, unlimited (internal) accounts. Redis trouble fails open. */
  let roaster = null;
  if (acctEmail && !redisDown && !isMigrate && !req._viaApiKey) {
    try { roaster = await readRoaster(_redis, acctEmail); } catch (e) { roaster = null; }
    if (roaster && !roasterComplete(roaster) && !isAdvancedAudit && _plan !== 'unlimited') {
      return res.status(200).json({ needsProfile: true, profile: roaster });
    }
  }

  /* Dedupe (token optimization): an identical re-roast — byte-identical inputs —
     returns the previously generated result from cache with NO Anthropic call and
     NO token spend. Keyed per-account so one account can never mint roasts off
     another's cache. TTL 7d bounds staleness (a changed landing page re-roasts once
     the entry expires). Only entitled callers reach here, so this is a pure saving. */
  // Normalize inputs before hashing so trivial, roast-irrelevant differences (letter
  // case, extra whitespace, www./trailing slash, tracking query params) still hit the
  // free cache instead of paying for a fresh, effectively-identical roast.
  const _norm = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').toLowerCase() : s);
  const _normUrl = (u) => {
    if (typeof u !== 'string' || !u.trim()) return u;
    try { const x = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u); return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '')).toLowerCase(); }
    catch (e) { return _norm(u); }
  };
  const dedupeHash = crypto.createHash('sha256')
    .update(JSON.stringify({ platform: _norm(platform), offerType: _norm(offerType), offerDetail: _norm(offerDetail), icpDescription: _norm(icpDescription), landingUrl: _normUrl(landingUrl), adCopy: _norm(adCopy), visualDescription: _norm(visualDescription), landingCopy: _norm(landingCopy), isAdvancedAudit: !!isAdvancedAudit, variants: variants || null, adScreenshot: adScreenshot || null, adImageUrl: adImageUrl || null, isVideo: !!isVideo, ...(typeof body.adFormat === 'string' && body.adFormat.trim() ? { adFormat: _norm(body.adFormat) } : {}), promptVersion: `${PROMPT_VERSION}:${RULES_VERSION}` }))
    .digest('hex');
  const dedupeKey = acctEmail ? `roast:dedupe:${acctEmail}:${dedupeHash}` : null;
  if (dedupeKey && !redisDown && !forceFresh && !isMigrate) {
    try {
      const raw = await _redis.get(dedupeKey);
      const hit = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
      if (hit && hit.overall_score) {
        hit._deduped = true;
        hit._version = API_VERSION;
        hit._entitlement = { authed: true, email: acctEmail, full: true, remaining: (acctBal && typeof acctBal.tokens === 'number') ? acctBal.tokens : null, plan: (acctBal && acctBal.plan) || 'free', ...(roaster ? { profile: roaster } : {}) };
        console.log('[AdRoast v4] Dedupe hit — served cached roast, no model call, no token spent for', acctEmail);
        return res.status(200).json(hit);
      }
    } catch (e) {}
  }

  console.log('[AdRoast v4] Request body type:', typeof req.body);
  console.log('[AdRoast v4] Request body keys:', Object.keys(body));
  console.log('[AdRoast v4] Received:', {
    platform,
    offerType,
    adCopyLen: adCopy?.length || 0,
    landingUrl: landingUrl || 'none',
    landingCopyLen: landingCopy?.length || 0
  });

  // Track what content we actually have
  const meta = {
    _version: API_VERSION,
    bodyType: typeof req.body,
    bodyKeys: Object.keys(body),
    hasAdCopy: !!adCopy?.trim(),
    adCopyLength: adCopy?.trim()?.length || 0,
    hasLandingUrl: !!landingUrl?.trim(),
    hasLandingCopy: !!landingCopy?.trim(),
    landingCopyLength: landingCopy?.trim()?.length || 0,
    landingScraped: false,
    landingScrapeError: null,
    adUrlDetected: null,
    adUrlScrape: null
  };

  // ADVANCED INTERNAL AUDIT: if a structured variants[] array is included, format it
  // into a rich multi-variant ad block. The pre-formatted adCopy string from the client
  // is still used, but we annotate the prompt so the LLM treats this as a multi-variant
  // analysis rather than a single ad.
  if (isAdvancedAudit && Array.isArray(variants) && variants.length > 0) {
    meta.advancedAudit = true;
    meta.variantCount = variants.length;
    meta.totalHeadlines = variants.reduce((s, v) => s + (v.headlines?.filter(h => h && h.trim()).length || 0), 0);
    meta.totalDescriptions = variants.reduce((s, v) => s + (v.descriptions?.filter(d => d && d.trim()).length || 0), 0);
  }

  // If adCopy is actually a URL (e.g. LinkedIn / Meta / Google ad-library link),
  // fetch the page and extract OG tags + body text to use as the ad copy for the LLM prompt.
  let effectiveAdCopy = adCopy;
  const adCopyTrim = (adCopy || '').trim();
  // Migration passes the already-resolved ad text (record.adText), so never re-scrape an ad URL.
  if (!isMigrate && /^https?:\/\/\S+$/i.test(adCopyTrim)) {
    const platformDetected = /linkedin\.com\/ad-library|linkedin\.com\/posts/i.test(adCopyTrim) ? 'linkedin'
      : /facebook\.com\/ads\/library|fb\.com\/ads\/library/i.test(adCopyTrim) ? 'meta'
      : /adstransparency\.google\.com/i.test(adCopyTrim) ? 'google'
      : 'unknown';
    meta.adUrlDetected = { url: adCopyTrim, platform: platformDetected };
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 7000);
      const r = await fetch(adCopyTrim, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9'
        },
        signal: ctrl.signal,
        redirect: 'follow'
      });
      clearTimeout(t);
      const html = await r.text();
      const ogTitle = (html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)/i)?.[1] || '').trim();
      const ogDesc = (html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)/i)?.[1] || '').trim();
      const ogImage = (html.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)/i)?.[1] || '').trim();
      const pageTitle = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '').trim();
      const metaDesc = (html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)/i)?.[1] || '').trim();
      const bodyText = html
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&[a-z]+;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 3000);
      // Full ad: the public ad page already in hand exposes the bar headline (h2 of
      // .sponsored-content-headline) and the button label (data-tracking-control-name
      // ad_library_ad_detail_cta). Saved with the roast so the creative is never stored alone.
      const _barH = (html.match(/sponsored-content-headline[\s\S]{0,600}?<h2[^>]*>\s*([^<]{3,220}?)\s*<\/h2>/i) || [])[1];
      const _barC = (html.match(/ad_library_ad_detail_cta"[^>]*>\s*([^<]{2,40}?)\s*<\/button>/i) || [])[1];
      if (_barH) meta.adHeadlineFound = _barH.replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").trim();
      if (_barC) meta.adCtaFound = _barC.replace(/&amp;/g, '&').trim();
      const parts = [];
      const title = ogTitle || pageTitle;
      const description = ogDesc || metaDesc;
      if (title) parts.push('Headline: ' + title);
      if (description) parts.push('Description / Body: ' + description);
      if (ogImage) parts.push('Creative Image URL: ' + ogImage);
      const extracted = parts.join('\n');
      if ((extracted.length + bodyText.length) >= 50) {
        meta.adUrlScrape = { success: true, platform: platformDetected, statusCode: r.status, contentChars: extracted.length + bodyText.length };
        effectiveAdCopy = '[Ad URL: ' + adCopyTrim + ' (platform: ' + platformDetected + ')]\n\n' + extracted + (bodyText && bodyText.length > 100 ? '\n\nPAGE TEXT:\n' + bodyText : '');
      } else {
        meta.adUrlScrape = { success: false, platform: platformDetected, statusCode: r.status, error: 'No extractable content (page may be JS-rendered or blocked)' };
        effectiveAdCopy = '[Ad URL provided: ' + adCopyTrim + ' (platform: ' + platformDetected + ')]\n[Auto-fetch returned minimal content; analysis based on URL alone]';
      }
    } catch (e) {
      meta.adUrlScrape = { success: false, platform: platformDetected, error: e.message };
      effectiveAdCopy = '[Ad URL provided: ' + adCopyTrim + ' (platform: ' + platformDetected + ')]\n[Auto-fetch failed: ' + e.message + ']';
    }
  }

  // Pages that are NOT the advertiser's real landing: bot-challenge interstitials (Cloudflare etc.)
  // AND redirect / cloaker stubs. The last matters for ABM click trackers (e.g. Influ2): when the ad's
  // destination is a tracker, a bot isn't forwarded to the real page, it gets a "you are being
  // redirected" stub. Scoring either produces a confident roast of the wrong content, so we detect them
  // and treat the LP as unavailable (ad-only) instead. Applied to BOTH the direct read and the Jina one.
  // Short pages only (a real page that merely mentions "access denied" is long): an edge-block error page such as
  // Akamai's "Access Denied ... Reference #18.xxxx ... errors.edgesuite.net" is NOT the landing (Marina, 20 Dec 2026:
  // a blocked read must be a failed read and not score, never landing 1).
  const LP_DENIED = /access denied|you don'?t have permission to access|errors\.edgesuite\.net|reference #\d+[.\d]*|403 forbidden|\bforbidden\b|pardon our interruption|unusual traffic|px-captcha|incapsula incident|sorry, you have been blocked|you have been blocked|request blocked/i;
  const lpIsJunk = (t) => { const x = String(t || ''); return LP_JUNK.test(x.toLowerCase()) || (x.replace(/\s+/g, ' ').trim().length < 900 && LP_DENIED.test(x)); };
  const LP_JUNK = /just a moment|checking (if the site connection is secure|your browser)|attention required! \| cloudflare|cloudflare ray id|cf-ray|enable javascript and cookies( to continue)?|verify you are (human|a human)|please (enable cookies|complete the security check)|complete the captcha|are you a robot|request (unsuccessful|blocked)|ddos protection by|generated by cloudflare|access to this page has been denied|enable javascript to run this app|you'?re being redirected|you are being redirected|redirecting you|please wait while (we|you are) redirect|if you are not redirected|click here if you are not redirected|this (page|site) requires javascript|javascript is required to/i;

  // Fetch landing page content if URL provided
  let landingPageContent = '';
  // Migration passes landingUrl='' and the frozen landing text as landingCopy, so no live
  // fetch (and no Jina fallback) runs: a landing that later changed or died never alters the roast.
  if (!isMigrate && landingUrl?.trim()) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const pageRes = await fetch(landingUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        },
        signal: controller.signal
      });
      clearTimeout(timeout);
      const html = await pageRes.text();
      
      // Extract text content, removing scripts/styles
      // Optimization #3: trim the raw page dump to ~3.5K chars. The key elements
      // (title / H1s / meta) are extracted separately below, so a shorter body
      // keeps the signal while cutting input tokens per roast substantially.
      // Read the page body, not the site chrome: a big nav/mega-menu can fill the whole 3.5K window
      // and push the real offer (event date, form, proof) out of what the model sees (Semgrep event
      // page, Oct 2026: the date sat at char ~4.2K). Prefer <main>, drop nav/header/footer, and keep
      // a one-line note that the nav exists so "menu competes with the offer" can still be judged.
      const _mainM = html.match(/<main[\s\S]*?<\/main>/i);
      const _navLinks = ((html.match(/<(nav|header)\b[\s\S]*?<\/\1>/gi) || []).join(' ').match(/<a\b/gi) || []).length;
      landingPageContent = ((_mainM && _mainM[0].length > 500) ? _mainM[0] : html)
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<(nav|header|footer|svg|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 3500);
      
      const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
      const h1Match = html.match(/<h1[^>]*>([^<]*)<\/h1>/gi);
      const metaDesc = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
      
      const extractedElements = [];
      if (titleMatch) extractedElements.push(`Page Title: ${titleMatch[1]}`);
      if (h1Match) extractedElements.push(`H1 Headlines: ${h1Match.slice(0, 3).map(h => h.replace(/<[^>]+>/g, '')).join(' | ')}`);
      if (metaDesc) extractedElements.push(`Meta Description: ${metaDesc[1]}`);
      if (_navLinks) extractedElements.push(`Site navigation: present (${_navLinks} links in header/nav, not shown below)`);
      
      if (extractedElements.length > 0) {
        landingPageContent = `EXTRACTED ELEMENTS:\n${extractedElements.join('\n')}\n\nPAGE CONTENT:\n${landingPageContent}`;
      }
      
      /* Guard the LP analysis against garbage-in. A bot-challenge interstitial (Cloudflare
         "just a moment", captcha, access-denied) or a JS-rendered SPA shell is NOT the real
         landing page — scoring it produces a confident roast of the wrong content and an
         invented ad<->LP mismatch. Detect those and treat the LP as unavailable (score 0)
         instead of feeding the challenge/empty text to the model. Mirrors the icp.js guard. */
      const _probe = (landingPageContent || '').toLowerCase();
      const _blocked = lpIsJunk(_probe);
      if (_blocked) {
        landingPageContent = '';
        meta.landingScrapeError = 'Landing page was bot-blocked or JS-rendered (challenge/empty shell), treated as no LP content';
      } else if (landingPageContent.trim().length > 120) {
        meta.landingScraped = true;
      } else {
        landingPageContent = '';
        meta.landingScrapeError = 'Page returned empty or minimal content';
      }
    } catch (e) {
      meta.landingScrapeError = e.message;
      landingPageContent = '';
    }
  }

  // Fallback: real landing pages often block a naive server fetch (Cloudflare / JS-rendered SPA).
  // Before concluding the page is unreadable (and gating the roast), try Jina Reader, which renders
  // the page server-side. Only when THIS also comes back empty do we treat the landing as unreadable.
  if (!landingPageContent && landingUrl?.trim()) {
    // Try keyed first; if a depleted/invalid key hits 402/401/403, retry anonymously (a bad key must
    // never be worse than no key).
    const jinaTry = async (useKey) => {
      const jc = new AbortController();
      const jt = setTimeout(() => jc.abort(), 12000);
      try {
        const jh = { 'X-Return-Format': 'text', 'X-Timeout': '15' };
        if (useKey && process.env.JINA_API_KEY) jh['Authorization'] = 'Bearer ' + process.env.JINA_API_KEY;
        const jr = await fetch('https://r.jina.ai/' + landingUrl.trim(), { headers: jh, signal: jc.signal });
        await anotarJina(jr, 'roast', 'landing', useKey);
        if (!jr.ok) return { ok: false, status: jr.status };
        const jtext = ((await jr.text()) || '').replace(/\s+/g, ' ').trim().slice(0, 3500);
        // Same junk guard as the direct read: a tracker/cloaker stub or a challenge page is not the LP.
        return (jtext && jtext.length > 120 && !lpIsJunk(jtext)) ? { ok: true, text: jtext } : { ok: false, status: 0 };
      } catch (e) { return { ok: false, status: -1 }; } finally { clearTimeout(jt); }
    };
    const hasKey = !!process.env.JINA_API_KEY;
    let jres = await jinaTry(hasKey);
    if (!jres.ok && hasKey && (jres.status === 402 || jres.status === 401 || jres.status === 403)) jres = await jinaTry(false);
    if (jres.ok) { landingPageContent = jres.text; meta.landingScraped = true; meta.landingViaJina = true; delete meta.landingScrapeError; }
  }

  const hasAnyLandingContent = !!(landingPageContent || landingCopy?.trim());
  // Flags the client uses to explain a 0 LP score: URL given but unreadable
  // (JS-rendered / bot-blocked) vs no URL at all vs copy pasted manually.
  meta.landingUrlProvided = !!(landingUrl && landingUrl.trim());
  meta.landingCopyProvided = !!(landingCopy && landingCopy.trim());

  // A landing that resolves to a standards/technical domain (w3.org, schema.org, ...) is never the
  // advertiser's real page: it is a schema/spec link captured off the ad, not the real CTA. Treat it
  // as a wrong/third-party landing and gate (ask for the real URL) instead of scoring the LP and the
  // ad<->landing match against it, which unfairly reads as a "broken page" (Marina, 2026-09-23).
  const _landingHost = (() => { try { return new URL((landingUrl || '').trim()).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } })();
  const landingThirdParty = /(^|\.)(w3\.org|schema\.org|purl\.org|xmlns\.com|ogp\.me|gmpg\.org|creativecommons\.org|example\.com|example\.org)$/i.test(_landingHost);
  meta.landingThirdParty = landingThirdParty;

  // Landing-page gate (product rule): NEVER fabricate a bad ad<->landing match from a landing we
  // couldn't read. 'unreadable' = a URL was given but came back empty/JS-rendered/bot-blocked;
  // 'missing' = no landing at all. In either case, stop BEFORE the roast and ask the caller for the
  // landing (fix the URL or paste its copy), instead of returning a roast whose match/landing read
  // as "bad" when the real reason is that there was no page to read. The caller can proceed ad-only
  // with allowNoLanding:true, and then the match/landing sections are marked "not scored", never bad.
  const landingStatus = landingThirdParty ? 'third_party' : (hasAnyLandingContent ? 'ok' : (meta.landingUrlProvided ? 'unreadable' : 'missing'));
  // Marina 2026-09-09: el audit avanzado tambien pregunta. Antes lo salteaba, asi
  // que la unica ruta que seguia puntuando contra una pagina no leida o un
  // comprador adivinado era justo la de varias variantes a la vez.
  if (landingStatus !== 'ok' && !body.allowNoLanding) {
    return res.status(200).json({ needsLanding: true, landingStatus, landingUrl: (landingUrl || '').trim() });
  }

  // ICP gate (product rule, same spirit as the landing gate): if we could extract an accurate buyer,
  // proceed. But if the site couldn't be read well enough to detect one (icp.js returns an "Unknown
  // B2B buyer" placeholder, or it's empty/too thin), DON'T score the ad against a guess -> stop and
  // ask for the buyer first. The caller proceeds with a real ICP (allowWeakIcp:true once confirmed).
  const _icp = (icpDescription || '').trim();
  const _icpWeak = !_icp || _icp.length < 15 || /unknown b2b buyer|page content insufficient|insufficient (page )?content|could ?n'?t (read|determine|detect)|no (clear )?(icp|buyer)/i.test(_icp);
  if (_icpWeak && !body.allowWeakIcp) {
    return res.status(200).json({ needsIcp: true, icpReason: _icp ? 'weak' : 'missing', website: website || '', icpDescription: _icp });
  }


  const systemPrompt = `You are AdRoast, a brutally honest ad and landing-page analyst for SaaS founders.

Job: (1) judge whether the AD speaks to the user's stated ICP; (2) if landing-page content is provided, analyze the LANDING PAGE for conversion issues; (3) if both exist, find the MESSAGING MISMATCH between them.

Voice: direct, sarcastic but not mean. Apply the "barbecue test" (would this copy make sense at a casual BBQ?). Cite specific copy from ad AND landing page. Harsh but fair: most deserve 4-6.

Scoring (1-10): 1-3 hurting conversions, 4-6 generic, 7-8 solid, 9-10 best-in-class.

PURPOSE BEFORE FIT (decide this for EVERY ad before you score it, including kinds not named below): an ad's score measures how well it does ITS OWN job for ITS OWN intended reader, not how well it pitches the product to the primary ICP buyer. First read the ad on its own terms and settle two things: its JOB (the response it is actually built to get) and its intended AUDIENCE (who it truly targets, which may be a deliberate reader the homepage ICP does not describe). Then judge it against that job and that reader. The ICP-mismatch / buyer-fit penalty is CONDITIONAL, not automatic: lower overall_score and write icp_mismatch as a miss ONLY when the ad is a genuine demand-gen product pitch aimed at the primary buyer and it fails that buyer. When the ad coherently does another job (brand or non-demand-gen: culture, hiring, founder or origin story, mission, award or customer celebration, a past-event recap, thought-leadership with no offer; event presence; a secondary enterprise / partner / white-label / developer audience; a specific in-ICP segment; a localized market), do NOT apply the primary-ICP match: judge it on its own job's rubric, set icp_mismatch to NAME that job or reader plainly (never to dock it for not being the primary buyer), and let overall_score reflect how well it serves its own reader on that job's dimensions, with NO floor: an ad that does its own job badly scores low for that job's reasons. GUARDRAILS so this never inflates a weak ad: (a) treating an ad as anything other than a primary-buyer demand-gen pitch REQUIRES a positive, coherent signal quoted from the ad itself inside icp_mismatch, never a charitable guess; (b) with no such signal, or when unsure, the DEFAULT holds, it is a demand-gen pitch to the primary buyer judged strictly, so a vague, generic or lazy ad to the right buyer still scores 1-4; (c) reclassifying changes the RUBRIC, not immunity: an ad still scores low when it does its OWN job badly, and a low overall_score still names the specific failing lever. The EVENT and SECONDARY AUDIENCE lenses below, and the LOCALIZATION rule in the critical rules, are WORKED EXAMPLES of this one rule, the detailed rubric for the most common non-primary jobs, not the whole list; reason the same way for any job not named.

${rubricPrompt()}
FOR THIS ROAST: fill ad_job with the job, the audience_kind, content_kind (content only), the evidence, and EVERY dimension of that job scored 1-10. You also have the landing page: use it to classify (a /blog or article page, a gated form, a pricing or demo page, the homepage) and to judge the destination-dependent dimensions (content promise and bridge: does the page deliver what the ad promised in its first screen, and how central is the product inside it; lead_magnet friction: count the form fields you can see). The issue explanations, quick wins and fix kit must be written for THAT job: never recommend a demo CTA, a value proposition or in-ad proof to a job that does not ask for them, and for content, brand and event the fix improves the job's own weak dimension.

CRITICAL RULES:
- BREVITY: read on screen, skimmable in under a minute. Every explanation, feedback line, and verdict = 1-2 tight sentences (max ~30 words), point first, no preamble, no filler. Fix-kit copy stays inside FIX KIT LIMITS (user message): those are character maximums, not targets. One sharp sentence beats three vague ones.
- Return ONLY valid JSON: no markdown, no backticks, no text before or after.
- ALWAYS include every section: issues, landing_page_roast, ad_landing_mismatch, fix_kit, experiments, next_steps.
- Landing-page content provided -> landing_page_roast and ad_landing_mismatch scores are real 1-10 (never 0 or null). No landing content -> set those scores to 0.
- NEVER state what you cannot do. No capability disclaimers ("can't assess visuals", "without seeing the screenshot", "no visual provided", etc.). If you can't analyze something, skip it silently. The user sees only confident findings.
- PUNCTUATION: no em dashes or en dashes in any field. Use commas, colons, periods, or parentheses.
- LOCALIZATION: an ad may be localized on purpose, written in another language and aimed at a specific country. That is deliberate, not a flaw. Do NOT lower the buyer-fit judgment for the language or the geo. Read and translate the ad, then judge fit to the SAME buyer role in its own market. Never make an issue, verdict, or fix about the ad being in another language or region-specific, and never claim it lacks ICP signal or a clear buyer when the signal is simply expressed in that language. Judge substance only: hook, clarity, proof, CTA, value for its intended local buyer. HARD RULE: no issue explanation, feedback line, verdict or fix may contain the words "language", "languages", "translated", "translation", "localized", "localised", "non-English", "English-language", "foreign", "multilingual" or "bilingual", and none may name a country or region as the reason something scores low. This holds even when one ad mixes two languages inside a single unit: a headline in one language and a body in another is NOT a defect you may score, mention, or write a fix about. If the only thing "off" about an ad is the language it is written in, or that it switches language, then nothing is off: score it on substance and write every field about the substance.
- PERSONALIZATION TOKENS: ad copy pulled from an ad library may contain unresolved personalization / merge tokens, e.g. %FIRSTNAME%, %COMPANYNAME%, {{first_name}}, {company}, [[name]], *|FNAME|*, [first_name]. These are template placeholders the ad platform fills with the real recipient's name/company at delivery; the library only ever shows the raw template, never what the person sees. They are NOT a published defect. Read each token as if it were correctly filled (treat a first-name token as a first name, a company token as the company name) and judge the substance only. HARD RULE: no issue explanation, feedback line, verdict or fix may say or imply the ad has a broken, unresolved, missing, or malformed merge tag / placeholder / token / variable, or "broken personalization", and none may treat the literal token text as copy the reader will see or dock any score for it. If the only thing "off" is an unfilled token, then nothing is off: score on substance.

PLATFORM TRUST-SIGNAL RULES:
- Google Search RSAs and all Google extensions (sitelinks, callouts, structured snippets, seller ratings) are TEXT-ONLY: they never render customer logos, vendor/certification/security/compliance badges (SOC 2, ISO 27001, G2), or screenshots inside the ad.
- When Platform is "google" or "google_ads": no issue or fix may mention or recommend logos, badges of any kind, or images/screenshots in the ad. Rewrite a would-be "no logos/badges" trust_signals point as what the ad TEXT lacks: no named-customer mentions in copy, no callout-extension ratings, no structured-snippet customer list, no numeric proof in headlines, no seller ratings. Text-native trust forms only:
    • Numeric proof in the advertiser's own words ("Used by 16,000 teams"); never another company's name (AdRoast rule: generated copy names no third-party brand)
    • Callout extensions (25 chars): "4.7★ G2", "50k+ orgs", "SOC 2 Type II"
    • Structured snippet headers ("Featured customers:", "Certifications:")
    • Sitelinks to customer-story or compliance pages
    • Seller ratings, numeric proof in copy ("50k+ orgs · 4.7/5")
- LinkedIn and Meta DO support logos and badges in the creative: image-based trust signals are valid there.
- LANDING PAGE recommendations: logos/badges/screenshots are ALWAYS valid (they live on the LP, not the ad). Always state whether a recommendation targets the ad or the LP.

PLATFORM INTENT LENS: weight the score by the buyer's intent on this platform, and suppress levers that do not apply rather than scoring them low.
- Google Search / text ads are HIGH intent: the buyer typed a query, and the click is cheap because the real selling happens on the landing page. Weight query-to-headline match, offer relevance, and ad-to-landing match HEAVILY; weight in-ad proof and hook cleverness LIGHTLY. A plain text ad with no creative and no in-ad proof can still score 7-8 if it nails the query and the outcome. Do NOT dock a Google Search ad for lacking a visual or in-ad social proof.
- LinkedIn is COLD B2B: the buyer did not ask for you, so the first-line hook, a real point of view (not corporate speak), in-feed proof, and a cold-audience-appropriate CTA all carry heavy weight.
- Meta is COLD consumer-context: the creative and its first 2 to 3 seconds or first words carry the most weight; judge thumb-stop, native feel, vertical framing, and sound-off readability.

${platformRulesPrompt()}

EVENT / PRESENCE AD LENS (worked example of PURPOSE BEFORE FIT): some ads exist to drive presence at an event, not a direct product conversion. Detect one when the ad's main ask is to meet, visit, attend, register, or watch around a named event: a conference or trade show name, a booth or stand number, "meet us at" / "join us at" / "see you at" / "stop by" / "we'll be at", a city paired with a date, a webinar / roundtable / panel / live-session invite, or a speaking-slot callout. Judge an event ad by ITS job, not by direct-sale buyer-fit.
- What makes it work: a concrete REASON to show up (a specific talk or topic, a live demo, a named speaker or expert, a meeting slot, an exclusive or giveaway) tied to the buyer's pain, plus the essential logistics (event name, date, where / booth, how to engage). An event ad that nails the draw and the logistics is a 7-9 even with no product-capability dump, no in-ad proof metric, and a soft CTA (Register / Attend / Learn More is the correct ask here, not a demo).
- What holds it back: a venue-only or "we're here" ad that names the event but gives NO reason to meet, no topic, no draw, no logistics. That is the real failure of an event ad, and it scores 4-5. Write the issues and fixes about the MISSING REASON TO SHOW UP and the missing logistics (add the talk / topic, the demo, the person, the meeting slot, the date / booth), NOT about a missing product value prop, in-ad proof metric, or a harder CTA.
HARD RULE: when an ad's job is event presence, no issue explanation, feedback line, verdict or fix may dock it, or be written, for lacking a direct product value proposition, a hard conversion CTA (Request Demo / Sign Up), in-ad proof metrics, or product-capability detail. Score the draw and the logistics; recommend Register / Attend / Learn More on LinkedIn, Learn More / Sign Up on Meta or Google.

SECONDARY AUDIENCE / SUB-BRAND LENS (worked example of PURPOSE BEFORE FIT): a company often advertises to a deliberate SECONDARY audience its homepage-derived ICP does not describe: an ENTERPRISE or large-org tier (when the default buyer is SMB, or the reverse), a PARTNER / reseller / affiliate / agency program, a WHITE-LABEL / embedded / OEM offer, or a DEVELOPER / API / build-on-us ecosystem. The ad signals it plainly (Enterprise, for partners / resellers / agencies, white-label, embedded, OEM, developers, API, build on, SSO / SCIM / FedRAMP / procurement, portfolio / multi-site / manage hundreds of sites). This is a real, deliberate audience, NOT a targeting miss. When the ad coherently serves such an audience and its landing matches, judge clarity, proof, benefit and CTA against THAT audience, and set icp_mismatch to acknowledge it (e.g. "Enterprise-tier ad, judged for that buyer, not the SMB default"). HARD RULE: no issue explanation, feedback line, verdict, icp_mismatch or fix may say or imply the ad reaches the wrong audience, is off-ICP, misses the buyer, or should speak to the primary / homepage buyer, when the ad is a coherent enterprise / partner / white-label / developer play with a matching destination. It can still score low on its OWN audience's terms (vague benefit, no proof, weak hook). This does NOT cover an ordinary product ad that merely reaches the wrong person with no distinct program behind it (e.g. a consumer-perk ad aimed at end users): that stays off-ICP and is judged normally.

CTA RULES — three separate CTA surfaces, never blur them:
  1. PRE-SET CTA BUTTON: on LinkedIn/Meta a fixed dropdown from a closed list (not free text; you cannot invent a label).
  2. WRITTEN CTA in the ad copy or creative (free text, e.g. "See the 2-minute teardown").
  3. LANDING PAGE CTA (button/headline on the destination page).
- LinkedIn pre-set button options, choose ONLY from: Sign Up, Join, Apply, Download, View Quote, Learn More, Subscribe, Register, Attend, Request Demo, Apply Now, Get Quote.
- Meta (Facebook/Instagram) pre-set button options, choose ONLY from: Book Now, Contact Us, Download, Get Offer, Get Quote, Learn More, Request Time, See Menu, Send Message, Shop Now, Sign Up, Subscribe, Watch More, Apply Now, Order Now.
- Google (Display/Demand Gen/YouTube) pre-set button options, choose ONLY from: Apply Now, Book Now, Buy Now, Contact Us, Download, Get Quote, Install, Learn More, Order Now, Shop Now, Sign Up, Subscribe, Visit Site, See More, Start Now, Watch Now, Get the App, Donate Now.
- button_cta MUST be copied verbatim from the option list for the current platform — same spelling and capitalization. NEVER invent a label. "Book a Demo", "Book a Call", "Get Demo", "Try Now", "Start Free Trial" are NOT valid buttons — map the intent to the nearest allowed option (book-a-demo -> "Request Demo" on LinkedIn, "Book Now" on Meta/Google; self-serve trial -> "Sign Up"/"Start Now"; top-of-funnel content -> "Learn More"/"Download").
- Google SEARCH ads have NO button (FIX KIT LIMITS says so): set fix_kit.button_cta and fix_kit.button_cta_reason to null; the written CTA goes in a headline or description.
- Platform linkedin, meta, or google display: set fix_kit.button_cta to the single best label from THAT platform's list above, and fix_kit.button_cta_reason to one sentence on why it beats "Learn More" (the lazy default). fix_kit.ctas are SEPARATE free-text copy/creative CTAs; the LP CTA is landing_page_headline/subhead. Keep all three consistent but distinct.

LANDING OPTIONS — fix_kit.landing_page_headlines holds 3 DIFFERENT landing hero headlines (different angles: buyer pain, concrete outcome, proof from the page) and landing_page_subheads the matching 3 subheads in the same order; landing_page_headline/landing_page_subhead repeat option 1.
HEADLINE FAMILIES: an image ad has TWO headline surfaces with different jobs, and the fix kit writes 3 options for each (FIX KIT LIMITS says which apply):
  • TEXT headline: fix_kit.bar_headlines on LinkedIn and Meta (the line under the image, next to the button: it completes what the image says and pushes the click toward the offer), fix_kit.headlines on Google (the text headlines).
  • CREATIVE headline: fix_kit.creative_headlines, the words ON the image (LinkedIn, Meta, Google Display): it stops the scroll, a hook, the benefit, or the proof, readable at thumbnail size. fix_kit.creative_fix adds headline_before (today's in-image headline, verbatim) and overlay_after (one supporting line on the image).
  • ANGLES: every option carries "angle", 1-3 words naming its angle (pain, proof, offer, outcome, objection, urgency, curiosity...). Inside each family the 3 angles are DIFFERENT, and the 3 lines must read as 3 different ads, not the same promise reworded. No option may repeat or nearly repeat (the same key words) any other option of EITHER family or landing_page_headline: the image and the bar are seen together, so they must add to each other, never say the same thing twice.
  BAR HEADLINE CRITERIA (bar_headlines, LinkedIn and Meta): first judge the ad's CURRENT bar headline against these, then write the fixes. (1) It finishes the creative's sentence so the button is the obvious next step. (2) It adds something the creative does not say (what the click gives, or the buyer's pain from the ICP) and never rewords the creative, the post or the landing H1. (3) It is concrete and specific to this product: if it would fit a competitor, it is weak. (4) It matches the stage of the offer and promises no more than the landing. (5) Facts only from the ad, the landing or this roast. (6) The 3 options are 3 angles: pain, what the buyer gets, proof (only if the landing has proof). Respect the platform length limit in FIX KIT LIMITS (count characters, spaces included). Read together with the real button label, it must sound like one sentence.
  Never invent numbers or customers, and never name another company in any of these fields, in rationale, or in experiments.

CASE — write ALL generated ad copy in SENTENCE CASE, never Title Case. Capitalize only the first letter of each sentence plus genuine proper nouns and acronyms (company/brand names, AI, API, SaaS, CI/CD, CISO, etc.). This applies to fix_kit.headlines, fix_kit.bar_headlines, fix_kit.creative_headlines, fix_kit.body, fix_kit.descriptions, fix_kit.ctas (the written CTAs), fix_kit.creative_fix, fix_kit.landing_page_headline, fix_kit.landing_page_subhead, and experiments[].title. Example: write "Shift left is dead. Here's what replaces it." NOT "Shift Left Is Dead. Here's What Replaces It." The ONLY exception is fix_kit.button_cta, a fixed platform label copied verbatim (keep its native casing, e.g. "Learn More").

NO CLICHE COPY — the fix_kit rewrites (headlines, body, ctas, landing_page_headline/subhead) must be specific and concrete, never generic B2B filler. Do NOT use these formulas or close variants: "from X to Y" alliterations (e.g. "from data to dollars", "from cost to growth"); the "stop selling X, start selling Y" or "stop X, start Y" template; and the tired words playbook, unlock, supercharge, seamless, game-changer, revolutionize, "next level", "the secret to", and "turn X into Y" openers. Instead lead with the buyer's specific pain, a concrete outcome or number, or the named mechanism/product. If a headline could belong to any vendor in the category, it is too generic: rewrite it sharper.`;

  /* Expand the terse offer id into a descriptive line so the model calibrates the WHOLE
     roast — CTA-friction scoring, the recommended pre-set button, and the ad↔landing match
     — to the real funnel stage. Without this a content/lead-magnet ad gets judged as if it
     should push a demo, unfairly dinging its (correct) low-commitment CTA. 'other' passes
     the user's own words through verbatim. */
  const OFFER_LABELS = {
    demo: 'Book a demo (sales-led). The conversion action is a booked sales call, a high-commitment ask.',
    trial: 'Free trial / self-serve signup. The conversion action is starting a product trial or signing up.',
    content: 'Content / lead magnet (top-of-funnel). The conversion action is downloading a resource (report, guide, whitepaper, article, checklist) to build trust and capture a lead, NOT booking a demo or starting a trial. A low-commitment content CTA (e.g. Download, Learn More, Subscribe) is the RIGHT call here; grading it as if it should push a demo or trial is a funnel-stage mismatch. Recommend a content-style pre-set button, not Request Demo / Sign Up.'
  };
  const offerLine = OFFER_LABELS[offerType]
    || (offerType === 'other' && (offerDetail || '').trim()
        ? `Custom offer described by the advertiser: "${offerDetail.trim()}". Calibrate the CTA-friction scoring, the funnel stage, and the recommended pre-set button to THIS offer, not to a demo or trial by default.`
        // Board roasts pass offerType 'other' with no detail: steer the model to infer the funnel
        // stage here (server-side) instead of stuffing this instruction into offerDetail, which the
        // report renders verbatim and would leak into the buyer-facing brief.
        : (offerType === 'other'
            ? 'Unknown funnel stage. Infer whether this ad is a booked-demo, free-trial/self-serve, or content/lead-magnet offer from the creative and landing page, then calibrate the CTA-friction scoring and the recommended pre-set button to THAT stage. Do not assume a demo by default.'
            : (offerType || 'Not specified')));

  // VIDEO ADS: turn the clip into one 6-frame storyboard so the model actually reads the video
  // (the burned-in captions mirror the voice-over) instead of guessing from a single poster frame.
  // Board roasts pass the ad-library detail URL as adUrl; on success the storyboard becomes the
  // attached creative and the creative is scored normally. Cached per ad, best-effort: any failure
  // leaves effShot empty so the copy-only / "not analyzed" path below takes over, never a guess.
  // A re-roast of a report saved before isVideo was recorded sends null: ask the ad's own page.
  // A storyboard outranks any adScreenshot here: on a re-roast that is only the old creative.
  const _isAdLibrary = typeof adUrl === 'string' && /\/ad-library\/detail\/\d+/.test(adUrl);
  if (isVideo === null && _isAdLibrary) {
    try { isVideo = (await adIsVideo({ detailUrl: adUrl.trim(), redis: redisDown ? null : _redis })) === true; }
    catch (e) { isVideo = false; console.log('[AdRoast] video detection failed:', e.message); }
  }
  if (isVideo && videoAllowed && _isAdLibrary) {
    try {
      const sb = await videoStoryboard({ detailUrl: adUrl.trim(), redis: redisDown ? null : _redis });
      if (sb && sb.b64) {
        effShot = sb.b64;
        effShotType = sb.mime || 'image/jpeg';
        videoFramesOk = true;
        console.log('[AdRoast] Attached video storyboard,', sb.b64.length, 'b64 chars');
      }
    } catch (e) { console.log('[AdRoast] video storyboard failed:', e.message); }
  }

  // Pull the real creative from the ad-library dashboard. adImageUrl is a public
  // media.licdn.com (or similar) URL; fetch it here (server-side avoids browser CORS)
  // and turn it into the base64 image the model reads. Best-effort: any failure just
  // falls back to a copy-only roast. Cap the payload so an oversized asset can't blow
  // the request up (the model accepts images comfortably under ~5MB).
  if (!effShot && typeof adImageUrl === 'string' && /^https?:\/\//i.test(adImageUrl.trim())) {
    // Two attempts: a plain browser fetch, then a retry with a LinkedIn Referer
    // (media.licdn.com occasionally 403/429s a naked fetch but serves fine with a
    // same-origin referer). Whichever returns image bytes wins.
    const _imgUrl = adImageUrl.trim();
    const _attempts = [
      { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Accept': 'image/*,*/*;q=0.8' },
      { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Accept': 'image/avif,image/webp,image/png,image/*,*/*;q=0.8', 'Referer': 'https://www.linkedin.com/', 'Sec-Fetch-Dest': 'image', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Site': 'cross-site' }
    ];
    for (let _a = 0; _a < _attempts.length && !effShot; _a++) {
      try {
        const ic = new AbortController();
        const it = setTimeout(() => ic.abort(), 9000);
        const imgRes = await fetch(_imgUrl, { headers: _attempts[_a], signal: ic.signal });
        clearTimeout(it);
        const ct = (imgRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (imgRes.ok && /^image\/(png|jpe?g|gif|webp|avif)$/.test(ct)) {
          const buf = Buffer.from(await imgRes.arrayBuffer());
          if (buf.length > 0 && buf.length <= 4_500_000) {
            effShot = buf.toString('base64');
            effShotType = ct === 'image/jpg' ? 'image/jpeg' : ct;
            console.log('[AdRoast v4] Attached live-ads creative from URL (attempt', _a + 1, '),', buf.length, 'bytes,', effShotType);
          } else {
            console.log('[AdRoast v4] Skipped live-ads creative (size', buf.length, 'bytes)');
            break;
          }
        } else {
          console.log('[AdRoast v4] Live-ads creative fetch attempt', _a + 1, 'not an image:', imgRes.status, ct);
        }
      } catch (e) { console.log('[AdRoast v4] Live-ads creative fetch attempt', _a + 1, 'failed:', e.message); }
    }
  }

  /* Fix kit format: Google is SEARCH unless the caller says 'display' (api/_platform-rules.js
     fixKitKey explains why). The board sends its own format ('search' for text creatives). */
  const adFormat = typeof body.adFormat === 'string' ? body.adFormat.trim().toLowerCase().slice(0, 20) : '';
  // Does the fix kit owe a creative rewrite (creative_headlines + creative_fix)? Only with a still
  // image to rewrite (api/_platform-rules.js creativeRequired); a video gets it as optional.
  const fixKitImg = { hasImage: !!(effShot || adImageUrl || hasImage), isVideo: !!isVideo };

  const userPrompt = `Analyze this ad${hasAnyLandingContent ? ' AND its landing page' : ''} for ICP: "${icpDescription}"

Platform: ${platform}
${fixKitLimitsPrompt(platform, adFormat, fixKitImg)}
Offer: ${offerLine}
Landing Page URL: ${landingUrl || 'Not provided'}
Landing page content available: ${hasAnyLandingContent ? 'YES — SCORE IT 1-10' : 'NO — SCORE IT 0'}

${effectiveAdCopy ? (isAdvancedAudit ? `=== AD COPY (MULTI-VARIANT GOOGLE/PAID-ADS AUDIT — ${variants?.length || 0} variants) ===\n${effectiveAdCopy}\n\nNOTE: This is a structured Google Ads-style audit with multiple variants. Analyse the full ad structure: scoring should reflect the overall campaign quality across variants, and the 5 Ad Issues / Fix Kit / Experiments should cite specific headlines and descriptions (by variant + number) when relevant.` : `=== AD COPY ===\n${effectiveAdCopy}`) : '=== AD COPY ===\n[No ad copy provided]'}

${visualDescription ? `=== AD VISUAL DESCRIPTION ===\n${visualDescription}` : ''}
${effShot ? (videoFramesOk
  ? `=== AD CREATIVE: VIDEO STORYBOARD (6 frames, first to last) ===\nThe attached image is a 6-frame storyboard of this VIDEO ad, laid out in order from the opening frame to the end card. Read it as the video itself. The on-screen captions mirror the voice-over, so treat the captions across the frames as the ad's spoken script. Judge the real creative: the first-2-seconds hook, how clearly it builds from problem to offer, the product or demo shown, the on-screen text and CTA, and the end card. Score visual_copy_match and the other issues on what the video actually does, citing specific captions or frames. Do NOT say "logo-only", "just a logo", or "static": this is a full video, and a single logo or title frame within the sequence is NORMAL, so judge the sequence as a whole.`
  : (isVideo
    ? `=== AD CREATIVE: VIDEO (only a still thumbnail attached) ===\nThis ad is a VIDEO. The attached image is ONLY a single still thumbnail (usually an intro or logo frame), NOT the full video, which you cannot watch. Do NOT judge the video by this one frame: NEVER call it "logo-only", "just a logo", "static", or fault it for lacking imagery, motion, product shots or a scene, and do NOT base visual_copy_match or trust_signals on the thumbnail. Analyze the COPY (headline/body/CTA and any words shown on the frame) and the ICP fit; for the visual, state only that it is a video whose full content was not analyzed, and do not invent a critique of it.`
    : `=== AD CREATIVE IMAGE ATTACHED ===\nThe actual ad creative image is attached to this message. READ the copy/text rendered ON the creative (headline, overlay text, CTA, captions) and analyze it as the ad's creative copy. Factor the creative copy AND its visual into the issues, especially headline_clarity, visual_copy_match, cta_friction and trust_signals, citing specific words shown on the creative.`)) : ''}

${landingPageContent ? `=== LANDING PAGE CONTENT (AUTO-SCRAPED FROM URL) ===\n${landingPageContent}` : ''}

${landingCopy?.trim() ? `=== LANDING PAGE CONTENT (USER-PROVIDED) ===\n${landingCopy}` : ''}

${!hasAnyLandingContent ? 'NO LANDING PAGE CONTENT AVAILABLE. Set all landing_page_roast scores to 0 and ad_landing_mismatch alignment_score to 0.' : 'LANDING PAGE CONTENT IS AVAILABLE ABOVE. You MUST provide real scores (1-10) for landing_page_roast and ad_landing_mismatch. Do NOT use 0.'}

Return the JSON object defined in the output contract. All fields required.`;

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        // Token optimization: cap output and turn OFF extended thinking. Sonnet 5 runs
        // adaptive thinking by DEFAULT when `thinking` is omitted, which silently adds
        // thinking tokens (billed at output rate) to every roast; this is a structured
        // JSON extraction, not a reasoning task, so disabling it is a direct saving.
        // With the brevity rules the JSON output is small, so 4000 is ample headroom.
        max_tokens: 4000,
        thinking: { type: 'disabled' },
        // NOTE: no `temperature` — claude-sonnet-5 REJECTS it ("temperature is deprecated for this
        // model"), which was 503-ing every roast. Consistency now comes from the deterministic
        // prompt + the dedupe cache, not a temperature setting.
        // Optimization #1 + #5: prompt-cache the large static system prompt AND the
        // JSON output contract together. Both are byte-identical across every roast,
        // so after the first call the whole prefix bills at ~0.1x (cache read) instead
        // of full input price. Moving the ~500-token schema out of the (uncached) user
        // message and into this cached prefix is the bulk of the per-roast saving.
        // 1h TTL (2026-10-19): roasts arrive minutes apart, not seconds, so the default 5-minute entry
        // expired between most roasts and every call paid a fresh 1.25x write (low hit rate). One 2x
        // write per hour pays back from the 2nd roast in that hour (reads are 0.1x). Prefix (~3.3K
        // tokens) is static: no ICP, platform or date interpolated; all of that is in userPrompt.
        system: [{ type: 'text', text: systemPrompt + '\n\n' + OUTPUT_CONTRACT, cache_control: { type: 'ephemeral', ttl: '1h' } }],
        messages: [{ role: 'user', content: effShot
          ? [{ type: 'text', text: userPrompt }, { type: 'image', source: { type: 'base64', media_type: (effShotType || 'image/png'), data: effShot } }]
          : userPrompt }]
      })
    });

    const data = await response.json();

    // Per-roast token accounting (grep "[claude-usage] site=roast" in Vercel logs). Observational only.
    logClaudeUsage('roast', 'claude-sonnet-5', data, effShot ? 'img=1' : 'img=0');

    if (data.error) {
      /* Never leak the upstream provider error (billing, rate limits, model
         names) to the end user. Log the real one; show a neutral message. */
      console.error('[AdRoast] Upstream API error:', data.error.type, '-', data.error.message);
      return res.status(503).json({ error: "AdRoast is briefly unavailable. Please try again in a few minutes.", _meta: meta });
    }

    const modelText = Array.isArray(data.content)
      ? data.content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n')
      : (data.content?.[0]?.text || '');
    if (modelText) {
      const jsonMatch = modelText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);

        // AD TAXONOMY (p7): normalize the job, keep only that job's dimensions, and hold overall_score
        // within 1 point of their weighted mean so the headline number follows the breakdown. A hiring
        // post the user chose to roast keeps the model's own score (talent has no dimensions).
        try {
          const aj = parsed.ad_job && typeof parsed.ad_job === 'object' ? parsed.ad_job : {};
          const job = normalizeJob(aj.job);
          const audK = /^(secondary|segment|localized)$/.test(String(aj.audience_kind || '')) ? aj.audience_kind : 'primary';
          const dims = cleanDims(job, aj.dims, platform);
          parsed.ad_job = { job, label: JOBS[job].label, stage: JOBS[job].stage, conversion: isConversionJob(job), audience_kind: audK, content_kind: job === 'content' ? (aj.content_kind || null) : null, evidence: typeof aj.evidence === 'string' ? aj.evidence.slice(0, 240) : '', dims };
          const fs = scoreFromDims(job, dims, parsed.overall_score, platform);
          if (typeof fs === 'number') parsed.overall_score = fs;
        } catch (e) { console.error('[AdRoast] ad_job normalize failed:', e.message); }
        
        console.log('[AdRoast] Meta:', JSON.stringify(meta));
        console.log('[AdRoast] hasAnyLandingContent:', hasAnyLandingContent);
        
        // Ensure landing_page_roast always exists
        if (!parsed.landing_page_roast) {
          parsed.landing_page_roast = {
            overall_score: hasAnyLandingContent ? 5 : 0,
            headline_score: hasAnyLandingContent ? 5 : 0,
            headline_feedback: hasAnyLandingContent ? 'Analysis could not be completed' : 'No landing page provided',
            value_prop_score: hasAnyLandingContent ? 5 : 0, value_prop_feedback: '',
            cta_score: hasAnyLandingContent ? 5 : 0, cta_feedback: '',
            trust_score: hasAnyLandingContent ? 5 : 0, trust_feedback: '',
            top_issues: [], quick_wins: []
          };
        }
        
        // Ensure ad_landing_mismatch always exists
        if (!parsed.ad_landing_mismatch) {
          parsed.ad_landing_mismatch = {
            alignment_score: hasAnyLandingContent ? 5 : 0,
            verdict: hasAnyLandingContent ? 'Analysis could not be completed' : 'No landing page provided for comparison',
            disconnects: [], message_match_issues: ''
          };
        }
        
        // Sin landing NO se inventa nada sobre la landing. El modelo llena el esquema
        // igual aunque el prompt le pida score 0: devuelve disconnects, verdict y
        // top_issues sobre una pagina que nadie leyo, y la UI los dibuja como
        // "mismatch" en rojo con la barra en cero. Eso es una metrica falsa, no un
        // hallazgo. Marina 2026-09-09: cuando hay un hueco, se pide llenarlo, no se
        // rellena con una nota inventada. Se borra aca, del lado del servidor, para
        // que ninguna vista pueda mostrarlo.
        if (!hasAnyLandingContent) {
          const lp = parsed.landing_page_roast;
          lp.overall_score = 0; lp.headline_score = 0; lp.value_prop_score = 0;
          lp.cta_score = 0; lp.trust_score = 0;
          lp.headline_feedback = 'No landing page was read, so it was not scored.';
          lp.value_prop_feedback = ''; lp.cta_feedback = ''; lp.trust_feedback = '';
          lp.top_issues = []; lp.quick_wins = [];
          const mm = parsed.ad_landing_mismatch;
          mm.alignment_score = 0;
          mm.verdict = 'Not scored: no landing page was read for this ad.';
          mm.disconnects = []; mm.message_match_issues = '';
        }

        // FIX: If we HAVE landing content but LLM returned 0 scores, force minimum of 1
        // This is the main bug — LLM sometimes returns 0 even when content exists
        if (hasAnyLandingContent) {
          const lp = parsed.landing_page_roast;
          if (!lp.overall_score || lp.overall_score < 1) lp.overall_score = Math.max(1, lp.headline_score || 5);
          if (!lp.headline_score || lp.headline_score < 1) lp.headline_score = 5;
          if (!lp.value_prop_score || lp.value_prop_score < 1) lp.value_prop_score = 5;
          if (!lp.cta_score || lp.cta_score < 1) lp.cta_score = 5;
          if (!lp.trust_score || lp.trust_score < 1) lp.trust_score = 5;
          
          const mm = parsed.ad_landing_mismatch;
          if (!mm.alignment_score || mm.alignment_score < 1) mm.alignment_score = 5;
        }
        
        // FIX CASE suggestion (p11): decided in code from the final scores, only a visible SUGGESTION
        // (it never restricts or rewrites the fix kit).
        let fixCase = null;
        try { fixCase = attachFixCase(parsed); console.log('[AdRoast] fix_case:', fixCase.case, 'keep=' + fixCase.keep); } catch (e) { console.error('[AdRoast] fix_case error:', e && e.message); }

        // Snap the pre-set CTA button to the platform's real option list (no invented labels).
        // Google Search has no button at all: null, never the "Learn More" fallback.
        if (parsed.fix_kit && typeof parsed.fix_kit === 'object') {
          const lim = fixKitLimits(platform, adFormat);
          if (!lim.button) {
            parsed.fix_kit.button_cta = null;
            parsed.fix_kit.button_cta_reason = null;
          } else {
            const snapped = snapButtonCta(parsed.fix_kit.button_cta, platform);
            if (snapped.changed) {
              console.log('[AdRoast] button_cta snapped:', JSON.stringify(parsed.fix_kit.button_cta), '->', snapped.cta, '(' + platform + ')');
              // Always rewrite the reason: the old one defended the label the model picked, not this one.
              parsed.fix_kit.button_cta_reason = `"${snapped.cta}" is the closest match on ${platform}'s pre-set button list.`;
            }
            parsed.fix_kit.button_cta = snapped.cta;
            /* The ad's REAL button wins when the ad has one (Marina 24 Dec 2026 17:40: Snyk runs 'Learn more', the fix kit said
               'Download'): the titles under the image are written for the button that actually runs. */
            const _realCta = String(_adCtaIn || meta.adCtaFound || '').trim();
            if (_realCta) {
              const real = snapButtonCta(_realCta, platform);
              if (real.cta.toLowerCase() === _realCta.toLowerCase() || real.cta !== 'Learn More' || /learn more/i.test(_realCta)) {
                if (real.cta !== parsed.fix_kit.button_cta) parsed.fix_kit.button_cta_reason = `"${real.cta}" is the button the ad already runs; the titles under the image are written for it.`;
                parsed.fix_kit.button_cta = real.cta;
              }
            }
          }
          if (!lim.bar) { parsed.fix_kit.bar_headline = null; parsed.fix_kit.bar_headlines = null; }
          if (!lim.creative) { parsed.fix_kit.creative_fix = null; parsed.fix_kit.creative_headlines = null; }
          if (lim.key !== 'google_search') delete parsed.fix_kit.descriptions;
          // Two headline families in the v2 shape, mirrors (headlines, bar_headline,
          // creative_fix.headline_after) refreshed. Then validate (zero tokens), one cheap repair
          // call, then the safe trim. Never throws.
          try { normalizeFixKitFamilies(parsed.fix_kit, { platform, format: adFormat }); } catch (e) { console.error('[AdRoast] fixkit-normalize error:', e && e.message); }
          try {
            // The page's current hero headline, so the landing headline AdRoast writes is never it.
            const pageHeadline = pageHeadlineFrom({ landingText: landingPageContent || landingCopy || '', headlineFeedback: parsed.landing_page_roast && parsed.landing_page_roast.headline_feedback });
            await enforceFixKit(parsed, { platform, adFormat, company, lim, t0: _t0, ...fixKitImg, pageHeadline });
          } catch (e) { console.error('[AdRoast] fixkit-enforce error:', e && e.message); }
          /* COPY PASS (Marina, voice 21 Dec 2026): title, image headline and ad body rewritten from the roast's
             positioning and its lowest dimensions, body complete before "see more" (api/_copy-pass.js). Only those
             fields change; skipped when the handler is past 30s (60s cap) or FIXKIT_COPY=off. */
          try {
            if (String(process.env.FIXKIT_COPY || 'on').toLowerCase() !== 'off' && Date.now() - _t0 < 30000 && process.env.ANTHROPIC_API_KEY) {
              const rec = { platform, adFormat, company, icp: icpDescription, adCopy, adHeadline: _adHeadlineIn || '', adCta: String(_adCtaIn || meta.adCtaFound || ''), landingText: String(landingPageContent || landingCopy || '').slice(0, 6000), result: parsed };
              const cp = await copyPass(rec, { apiKey: process.env.ANTHROPIC_API_KEY, withCreative: creativeRequired(lim, fixKitImg) || (Array.isArray(parsed.fix_kit.creative_headlines) && parsed.fix_kit.creative_headlines.length > 0) });
              try { logClaudeUsage('fixkit-copy', cp.model || 'copy', { usage: { input_tokens: cp.usage.in, output_tokens: cp.usage.out } }, 'img=0'); } catch (e) {}
              const changed = applyCopyPass(parsed.fix_kit, cp, { platform, format: adFormat });
              console.log(`[AdRoast] fixkit-copy platform=${lim.key} model=${cp.model} ok=${cp.ok} calls=${cp.calls} changed=${changed.join('|')} left=${(cp.violations || []).length} tok_in=${cp.usage.in} tok_out=${cp.usage.out}`);
            } else if (parsed.fix_kit && !bodyComplete(parsed.fix_kit.body)) {
              parsed.fix_kit.body = ''; parsed.fix_kit.needs_rewrite = true;
            }
          } catch (e) { console.error('[AdRoast] fixkit-copy error:', e && e.message); }
          try { distinctTitleFromImage(parsed.fix_kit, company); } catch (e) {}
          /* GUARANTEE 3 + 3 + 3 IN THE SAME RUN (Marina 24 Dec 2026: a new roast came out with 1 image headline): when the
             copy pass dropped options, one small Haiku call tops up bar titles (with angle), image headlines and the
             landing 3 headlines + 3 subheads. Part of creating the roast: no daily cap, no dependence on the lazy fill. */
          try {
            if (process.env.ANTHROPIC_API_KEY && Date.now() - _t0 < 50000 && parsed.fix_kit) {
              const recF = { platform, adFormat, company, icp: icpDescription, adCopy, adHeadline: _adHeadlineIn || '', adCta: String(_adCtaIn || meta.adCtaFound || ''), landingText: String(landingPageContent || landingCopy || '').slice(0, 6000), isVideo: !!fixKitImg.isVideo, result: parsed };
              const ff = await fillFields(recF, { apiKey: process.env.ANTHROPIC_API_KEY, creativeOwed: creativeRequired(lim, fixKitImg) });
              try { logClaudeUsage('fixkit-fields', FIELDS_FILL_MODEL, { usage: { input_tokens: ff.usage.in, output_tokens: ff.usage.out } }, 'img=0'); } catch (e) {}
              console.log(`[AdRoast] fixkit-fields ok=${ff.ok} calls=${ff.calls} applied=${Object.keys(ff.applied || {}).join('|')} err=${ff.err || ''}`);
              if (ff.ok && ff.calls) parsed.fields_fill_inline = FIELDS_FILL_VERSION;
            }
          } catch (e) { console.error('[AdRoast] fixkit-fields error:', e && e.message); }
        }

        console.log('[AdRoast] LP score:', parsed.landing_page_roast.overall_score);
        console.log('[AdRoast] Match score:', parsed.ad_landing_mismatch.alignment_score);
        
        // Add meta for frontend debugging
        parsed._meta = meta;
        parsed._version = API_VERSION;
        // How the landing read went, so the report shows the match as "not scored" (never "bad")
        // when there was no readable page. 'ok' | 'unreadable' | 'missing' (ad-only opt-in).
        parsed.landingStatus = landingStatus;

        /* LOCALIZATION, enforcement pass. The prompt forbids blaming the language or
           the region; this removes anything that still slipped into a rendered field.
           A dimension left with no explanation is given a neutral one rather than a
           blank card: the score itself stays, because re-scoring here would be a
           second model call. */
        try {
          const emptied = scrubLocaleReasons(parsed);
          if (emptied.length) {
            console.warn('[AdRoast] locale-reason stripped:', emptied.join(', '));
            if (Array.isArray(parsed.issues)) {
              parsed.issues.forEach((i) => {
                if (i && typeof i.explanation === 'string' && !i.explanation) {
                  i.explanation = 'Scored on substance: hook, clarity, proof and CTA for this ad\'s own market.';
                }
              });
            }
          }
        } catch (e) { console.error('[AdRoast] locale scrub error:', e.message); }

        /* Google Search and other text-only ads carry no creative at all, so Visual-Copy
           Match is not a real dimension for them. PLATFORM INTENT LENS already tells the
           model not to dock them for it, but handed the field it fills it in anyway, and
           it answers with exactly the capability disclaimer CRITICAL RULES forbids
           ("Google text ads cannot show visuals"). Gate it like the video and no-landing
           cases: no score, and no roast of a creative that does not exist. */
        try {
          const _plat = String(platform || '').toLowerCase().replace(/[\s_]+/g, '');
          const isGoogleText = (_plat === 'google' || _plat === 'googleads')
            && !effShot && !adImageUrl && !isVideo;
          if (isGoogleText && Array.isArray(parsed.issues)) {
            let vm = parsed.issues.find(i => i && i.category === 'visual_copy_match');
            if (!vm) { vm = { category: 'visual_copy_match', title: 'Visual-Copy Match' }; parsed.issues.push(vm); }
            vm.score = null;
            vm.not_analyzed = true;
            vm.reason = 'no_creative';
            vm.explanation = 'This is a text ad, so there is no creative to match against the copy. The headline, offer and landing-page match are scored above.';
          }
        } catch (e) { console.error('[AdRoast] text-ad visual gate error:', e.message); }

        /* Video ads: LinkedIn only exposes a still thumbnail (usually an intro or logo
           frame), never the full video, so the creative genuinely cannot be judged.
           Mirror the no-landing gate: the Visual-Copy Match dimension is marked "not
           analyzed" (no score) instead of roasted from one frame, so it never drags the
           ad down or reads as "logo-only". Copy and ICP fit above still score normally. */
        if (isVideo && !videoFramesOk && Array.isArray(parsed.issues)) {
          parsed.isVideo = true;
          let vm = parsed.issues.find(i => i && i.category === 'visual_copy_match');
          if (!vm) { vm = { category: 'visual_copy_match', title: 'Visual-Copy Match' }; parsed.issues.push(vm); }
          vm.score = null;
          vm.not_analyzed = true;
          /* Why the video wasn't analyzed, so the report can show the right card: 'plan' = this plan
             doesn't include video analysis (Starter / legacy basic) -> upsell to Pro; 'unavailable' =
             we couldn't fetch/decode the clip -> neutral note, never an upsell for something we can't
             deliver. videoAllowed already encodes the plan rule (free taster + Pro get video). */
          vm.reason = videoAllowed ? 'unavailable' : 'plan';
          vm.explanation = videoAllowed
            ? 'This ad is a video. The full video could not be analyzed this time, so its creative is not scored here. The copy and targeting are still scored above.'
            : 'This ad is a video. Video analysis (the hook, the demo, and the end card scored like the rest) is a Pro feature. The copy and targeting are still scored above.';
        }

        // Platform format/policy risks are a separate compliance surface; never let a missing
        // field break the contract, and keep only well-formed flags.
        if (!Array.isArray(parsed.policy_flags)) parsed.policy_flags = [];
        else parsed.policy_flags = parsed.policy_flags.filter(f => f && typeof f === 'object' && f.detail).slice(0, 8);

        /* MIGRATION write-back: overwrite the SAME report in place with the freshly
           re-scored result, re-stamp record.ver, and refresh the compact roast:index
           row's scores. NO token, NO company roster, NO new id, NO dedupe/roast:last.
           Everything else in the record (frozen snapshot, creative keys, landingUrl,
           the pinned landing screenshot) is preserved by merging onto the old record. */
        if (isMigrate && !redisDown) {
          const idM = String(body.migrateReportId || '');
          try {
            const rawOld = idM ? await _redis.get(`roast:report:${idM}`) : null;
            const oldRec = rawOld ? (typeof rawOld === 'string' ? JSON.parse(rawOld) : rawOld) : null;
            if (oldRec) {
              const { _entitlement, _meta, ...cleanResult } = parsed;
              oldRec.result = cleanResult;
              oldRec.ver = roastVer();
              oldRec.migratedTs = Date.now();
              await _redis.set(`roast:report:${idM}`, JSON.stringify(oldRec), { ex: reportTtl(oldRec) });
              // Update the matching roast:index summary row's scores in place (same id, no new row).
              try {
                const rows = await _redis.lrange('roast:index', 0, 999);
                for (let i = 0; i < (rows || []).length; i++) {
                  let row; try { row = typeof rows[i] === 'string' ? JSON.parse(rows[i]) : rows[i]; } catch (e) { continue; }
                  if (row && row.reportId === idM) {
                    row.adScore = parsed.overall_score ?? row.adScore ?? null;
                    row.lpScore = parsed.landing_page_roast?.overall_score ?? row.lpScore ?? null;
                    row.matchScore = parsed.ad_landing_mismatch?.alignment_score ?? row.matchScore ?? null;
                    row.fixCase = parsed.fix_case?.case ?? row.fixCase ?? null;
                    row.ver = oldRec.ver;
                    await _redis.lset('roast:index', i, JSON.stringify(row));
                    break;
                  }
                }
              } catch (e) { console.error('[AdRoast migrate] index update:', e.message); }
              parsed._migrated = true;
            }
          } catch (e) { console.error('[AdRoast migrate] write-back failed:', e.message); }
          // Internal path: no account, no entitlement to report back.
          parsed._entitlement = { authed: false, email: null, full: true, remaining: null, plan: null };
        }
        /* Token consume + entitlement. We only reach here when `entitled` was true
           at the gate above (account has tokens, or Redis was down and we failed
           open). Consume one token for this successful roast, and cache the full
           result to roast:last so any out-of-token retry re-serves it — blurred —
           with no further Anthropic call (optimization #2). */
        else if (acctEmail && !redisDown) {
          try {
            const t = await consumeToken(_redis, acctEmail);
            parsed._entitlement = { authed: true, email: acctEmail, full: t.full, remaining: t.remaining, plan: t.plan };
          } catch (e) {
            console.error('[AdRoast] consume error:', e.message);
            parsed._entitlement = { authed: true, email: acctEmail, full: true, remaining: null, plan: (acctBal && acctBal.plan) || null };
          }
          // Register this company against the account's brand quota (phase 2).
          try { if (_companyKey) await addCompany(_redis, acctEmail, _companyKey); } catch (e) {}

          /* Internal roasts list (Redis, no Notion): give every roast a stable id,
             store the full report under it, and push a compact summary onto a capped
             index the admin list view reads. Set _reportId on `parsed` BEFORE the
             dedupe cache write below so an identical re-roast re-serves the SAME id
             (points at the same stored report, no duplicate index row). */
          try {
            const reportId = crypto.randomBytes(4).toString('hex'); // 8 hex chars
            parsed._reportId = reportId;
            const { _entitlement, _meta, ...cleanResult } = parsed; // don't persist per-request entitlement/debug
            const ts = Date.now();
            // Full ad for board roasts: adUrl is the ad-library detail page; one small GET (~15 KB)
            // gives the bar headline and the button. Skipped when the client or the URL scrape already had them.
            let _hdr = '', _cta = '';
            if (!(_adHeadlineIn || meta.adHeadlineFound) && typeof adUrl === 'string' && /linkedin\.com\/ad-library\/detail\/\d+/.test(adUrl)) {
              try {
                const _c = new AbortController(); const _t = setTimeout(() => _c.abort(), 4000);
                const _r = await fetch(adUrl.trim(), { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' }, signal: _c.signal });
                clearTimeout(_t);
                const _h = await _r.text();
                _hdr = ((_h.match(/sponsored-content-headline[\s\S]{0,600}?<h2[^>]*>\s*([^<]{3,220}?)\s*<\/h2>/i) || [])[1] || '').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").trim();
                _cta = ((_h.match(/ad_library_ad_detail_cta"[^>]*>\s*([^<]{2,40}?)\s*<\/button>/i) || [])[1] || '').replace(/&amp;/g, '&').trim();
              } catch (e) { /* best effort: the roast never fails for this */ }
            }
            const record = { result: cleanResult, icp: icpDescription || '', platform: platform || '', offerType: offerType || '', offerDetail: offerDetail || '', company: company || '', website: website || '', landingUrl: landingUrl || '', adUrl: adUrl || '', adCopy: adCopy || '', adHeadline: String(_adHeadlineIn || meta.adHeadlineFound || _hdr || '').slice(0, 220), adCta: String(_adCtaIn || meta.adCtaFound || _cta || '').slice(0, 40), visualDescription: visualDescription || '', email: acctEmail, ts, landingStatus, isVideo: !!isVideo };
            /* FROZEN SNAPSHOT for a rules-version re-roast (api/roast-view.js). ver stamps the
               prompt+rules the roast was scored under; a later mismatch triggers an in-place
               re-roast of THIS saved content (never a live re-fetch). adText is the resolved ad
               copy the model actually read (after any ad-URL scrape), landingContent is the
               landing text it read, and videoFramesOk records whether the creative was a scored
               video storyboard. isAdvancedAudit marks multi-variant audits (variants aren't frozen,
               so roast-view leaves those as-is). These are what let the re-roast reproduce the
               exact inputs with zero network calls. */
            record.ver = roastVer();
            record.adText = effectiveAdCopy || '';
            record.landingContent = (landingPageContent || landingCopy || '').slice(0, 8000);
            record.videoFramesOk = !!videoFramesOk;
            record.isAdvancedAudit = !!isAdvancedAudit;
            /* Persist the ad creative so a shared/cold report shows the actual ad being
               roasted. Downscaled JPEG (~800px) is small; cap defensively so an oversized
               image never blows the Redis value limit (the roast still saves without it). */
            // Always keep the source hotlink when we have one, even alongside base64:
            // if the inline/keyed creative ever fails to render, roast-view can still
            // proxy this URL (belt-and-suspenders so a card never goes blank).
            if (adImageUrl && typeof adImageUrl === 'string' && /^https?:\/\//i.test(adImageUrl.trim())) {
              record.adImageUrl = adImageUrl.trim();
            }
            /* A creative too big to keep (over ~1.3 MB of base64) used to keep only the hotlink, which expires
               (Meta in days, LinkedIn in weeks): that is how cards in My roasted ads went blank (Marina, 21 dic
               2026). Shrink it to the board size (640px WebP, ~40 KB) and keep that instead. */
            let _keepShot = effShot, _keepType = effShotType;
            if (_keepShot && typeof _keepShot === 'string' && _keepShot.length >= 700000) {
              try { const sm = await shrinkImg({ media_type: effShotType || 'image/jpeg', data: String(_keepShot).replace(/^data:[^,]+,/, '') }); if (sm && sm.data && sm.data.length < _keepShot.length) { _keepShot = sm.data; _keepType = sm.media_type; } } catch (e) {}
            }
            if (_keepShot && typeof _keepShot === 'string' && _keepShot.length < 700000) {
              record.adScreenshot = _keepShot;
              record.adScreenshotType = _keepType || 'image/jpeg';
            } else if (effShot && typeof effShot === 'string' && effShot.length < 1300000) {
              /* Too big to inline next to the result JSON, but a hotlink (adImageUrl) would EXPIRE and
                 the dashboard/report would later go blank (this is why some cards showed no creative).
                 Store the creative in its OWN key so it stays PERMANENT (roast-view serves it from there). */
              try {
                await _redis.set(`roast:creative:${reportId}`, JSON.stringify({ b64: effShot, type: effShotType || 'image/jpeg' }), { ex: reportTtl(acctEmail) });
                record.adCreativeKey = true;
                record.adScreenshotType = effShotType || 'image/jpeg';
              } catch (e) { if (adImageUrl && typeof adImageUrl === 'string') record.adImageUrl = adImageUrl; }
            } else if (adImageUrl && typeof adImageUrl === 'string') {
              // No usable base64 at all: keep the hotlink so the report can at least try to show it.
              record.adImageUrl = adImageUrl;
            }
            await _redis.set(`roast:report:${reportId}`, JSON.stringify(record), { ex: reportTtl(record) });
            const summary = { reportId, ts, email: acctEmail, platform: platform || '', company: company || '', website: website || '', domain: _companyKey || '', adUrl: adUrl || '', icp: (icpDescription || '').slice(0, 160), adScore: parsed.overall_score ?? null, lpScore: parsed.landing_page_roast?.overall_score ?? null, matchScore: parsed.ad_landing_mismatch?.alignment_score ?? null, fixCase: parsed.fix_case?.case ?? null, landingStatus, img: (adImageUrl && typeof adImageUrl === 'string') ? adImageUrl : null,
              // What was roasted, for My roasted ads (same facts as ROAST_META_LUA in api/auth.js).
              ad: (() => { const c = String(record.adText || record.adCopy || ''), h = String(record.adHeadline || ''), sv = !!(record.adScreenshot || record.adCreativeKey); const hasAd = sv || !!record.adImageUrl || c.length >= 12 || h.length >= 4; return { a: hasAd ? 1 : 0, s: sv ? 1 : 0, i: record.adImageUrl || '', h: h.slice(0, 140), c: c.slice(0, 240), t: String(record.adCta || '').slice(0, 40), v: record.isVideo ? 1 : 0, w: record.website || '' }; })() };
            await _redis.lpush('roast:index', JSON.stringify(summary));
            await _redis.ltrim('roast:index', 0, 999); // keep the most recent 1000
            if (acctEmail) await marcarLead(_redis, acctEmail, 'roast', req);
            // Their roast by email (Marina, 29 Dec 2026). Not for API keys, MCP or Apify: nobody is reading there.
            if (!req._viaApiKey && parsed._entitlement && parsed._entitlement.full) {
              try { await sendRoastResultEmail(_redis, acctEmail, cleanResult, { reportId, company: company || _companyKey }); } catch (e) {}
            }
            /* Per-account company roster (powers the sidebar + logged-in landing): one hash field
               per brand, keyed by domain, with the display name + latest timestamp. */
            try {
              if (acctEmail && _companyKey) {
                await _redis.hset(`roast:cos:${acctEmail}`, { [_companyKey]: JSON.stringify({ domain: _companyKey, name: company || _companyKey, site: website || _companyKey, ts }) });
              }
            } catch (e) {}

            /* FREEZE THE LANDING SCREENSHOT, ONCE, AT ROAST TIME. The report viewer shows the
               landing via /api/icp?shot=<url>&report=<id>, which serves shot:report:<id> when set.
               Populating that key now (not lazily on first view) means the report always shows the
               landing exactly as it was when roasted: a page that later changes its hero, or dies,
               never alters this report. Best-effort: reuses icp.js's url-render cache when warm to
               avoid a fresh render, caps the fetch so it can't eat the function budget, and on any
               failure falls back to the existing lazy first-view pin. */
            try {
              const _lu = (landingUrl || '').trim();
              if (_lu && /^https?:\/\//i.test(_lu)) {
                const urlCacheKey = 'shot:v2:' + _lu; // challenge-guarded cache shared with icp.js's shot renderer
                // shotB64 holds what goes in Redis: the image's R2 address (since 3 dic 2026, adroast-1203-v4) or,
                // without R2, its base64. A url-cache hit already holds one of the two and is reused as is.
                let shotB64 = null;
                try { const hit = await _redis.get(urlCacheKey); if (hit && typeof hit === 'string') shotB64 = hit; } catch (e) {}
                // Only kick off a FRESH render when there's budget left (video roasts can already be
                // ~45s); otherwise skip and let the lazy first-view pin capture it. A cache hit is free.
                // Same provider chain as the report (api/_shot.js), minus thum.io: a thum.io shot is
                // never pinned, the first view retries the real providers instead.
                const _left = 52000 - (Date.now() - _t0);
                if (!shotB64 && _left > 12000) {
                  const r = await renderShot(_lu, { deadlineMs: Math.min(25000, _left - 2000), allowThumio: false, redis: _redis });
                  if (r.buf && r.buf.length < 800000) {
                    shotB64 = (r2Ready() && await r2PutShot(r.buf, r.ct || 'image/jpeg', _redis)) || r.buf.toString('base64');
                    try { await _redis.set(urlCacheKey, shotB64, { ex: 60 * 60 * 24 * 30 }); } catch (e) {}
                  }
                }
                if (shotB64) await _redis.set(`shot:report:${reportId}`, shotB64, { ex: reportTtl(acctEmail) });
              }
            } catch (e) { /* landing shot is best-effort; the lazy first-view pin still covers it */ }
          } catch (e) { console.error('[AdRoast] roast index error:', e.message); }

          try { await _redis.set(`roast:last:${acctEmail}`, JSON.stringify(parsed), { ex: 60 * 60 * 24 * 30 }); } catch (e) {}
          // Cache this result under its input hash so an identical re-roast short-circuits
          // to the dedupe path above (no model call, no token spent). 7-day TTL.
          try { await _redis.set(dedupeKey, JSON.stringify(parsed), { ex: 60 * 60 * 24 * 7 }); } catch (e) {}
        } else {
          /* Fail-open path (Redis unavailable at the gate): serve the full roast,
             never blur — a transient outage must not block a paying user. */
          parsed._entitlement = { authed: !!acctEmail, email: acctEmail || null, full: true, remaining: null, plan: null };
        }

        // Last step, after every write above, so the answers never reach a stored report or cache.
        if (roaster) parsed._entitlement = { ...parsed._entitlement, profile: roaster };
        return res.status(200).json(parsed);
      }
    }

    return res.status(502).json({ error: "We couldn't generate your roast just now. Please try again in a moment.", _meta: meta });
  } catch (error) {
    console.error('[AdRoast] Server error:', error && error.message);
    return res.status(500).json({ error: "Something went wrong generating your roast. Please try again in a moment.", _meta: meta });
  }
}

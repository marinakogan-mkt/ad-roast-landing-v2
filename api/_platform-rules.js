/* Platform format and policy rules for the roaster, as data. platformRulesPrompt() renders
   them into the system prompt in api/roast.js, and RULES_VERSION goes in the dedupe hash, so
   a rule change reaches repeat roasts without touching PROMPT_VERSION.
   The JSON between the markers is rewritten by scripts/refresh_platform_rules.py, which
   checks the Google and LinkedIn spec pages once a month: keep it strict JSON. To change the
   wording of a rule, edit "prompt" by hand; "{google.headline}" style tokens read "limits".
   source_urls is the single source of truth for those spec-page URLs: the refresh script reads
   them from here, so do not keep a second copy elsewhere. version is the rule content's date;
   last_checked is the day the limits were last confirmed against the pages (the script bumps
   both when it applies a change). */
const RULES = /*RULES-JSON-START*/{
  "version": "2026-12-11",
  "last_checked": "2026-12-26",
  "visible_before_see_more": {
    "why": "fix_kit.body is written to show COMPLETE before the feed's see-more cut (Marina, voice 21 Dec 2026), not to the platform maximum.",
    "linkedin": "150 characters show before 'see more' (LinkedIn official, linkedin.com/help/lms/answer/a426534); max 3000. Measured 23 Dec 2026 on 71 real LinkedIn ads: body 75 to 2870 chars, median 243, 87% longer than 125. Marina 23 Dec: what shows before 'see more' is the size to write everywhere. So fix_kit.body targets 130 to 180 characters as ONE paragraph with no line breaks, complete sentences, message inside the first 150, never cut; hard cap 3000. (Replaces the 125 phone-column rule of 23 Dec.)",
    "meta": "125. Meta's widely cited primary-text length before the feed cut (Meta ads guide recommends 50-150; no official cut figure found).",
    "google": "90. One RSA description, hard limit, no see-more."
  },
  "source_urls": {
    "google-rsa": "https://support.google.com/google-ads/answer/7684791?hl=en",
    "google-editorial": "https://support.google.com/adspolicy/answer/6021546?hl=en",
    "google-trademarks": "https://support.google.com/adspolicy/answer/6118?hl=en",
    "linkedin-single-image": "https://www.linkedin.com/help/lms/answer/a426534",
    "linkedin-ads-policy": "https://www.linkedin.com/legal/ads-policy",
    "meta-ads-guide": "https://www.facebook.com/business/ads-guide",
    "meta-feed-image": "https://www.facebook.com/business/ads-guide/update/image/facebook-feed",
    "meta-ads-policy": "https://transparency.meta.com/policies/ad-standards/"
  },
  "limits": {
    "google": {
      "headline": 30,
      "description": 90,
      "display_path": 15
    },
    "linkedin": {
      "intro_max": 3000,
      "headline_max": 200,
      "description_max": 300,
      "intro_truncate": 150,
      "see_more_lines": 3,
      "intro_visible": 150,
      "intro_target_min": 130,
      "intro_target_max": 180,
      "headline_truncate": 70,
      "description_truncate": 100,
      "emoji_max": 10
    },
    "meta": {
      "primary_truncate": 125,
      "see_more_lines": 3,
      "primary_visible": 125,
      "headline_truncate": 40,
      "description_truncate": 30
    },
    "landing_copy": {
      "headline": 90,
      "subhead": 200
    },
    "fix_kit": {
      "google_search": {
        "headline": "google.headline",
        "body": "google.description",
        "description": "google.description",
        "cta": "google.headline",
        "button": false,
        "bar": false,
        "creative": false,
        "descriptions": true,
        "hard": true
      },
      "google_display": {
        "headline": "google.headline",
        "body": "google.description",
        "cta": "google.headline",
        "button": true,
        "bar": false,
        "creative": true,
        "creative_headline": 76,
        "creative_overlay": 40,
        "descriptions": false,
        "hard": true
      },
      "linkedin": {
        "headline": "linkedin.headline_truncate",
        "body": "linkedin.intro_target_max",
        "body_min": "linkedin.intro_target_min",
        "body_hook": "linkedin.intro_truncate",
        "cta": "linkedin.headline_truncate",
        "button": true,
        "bar": true,
        "creative": true,
        "creative_headline": 76,
        "creative_overlay": 40,
        "descriptions": false,
        "hard": false
      },
      "meta": {
        "headline": 27,
        "body": "meta.primary_visible",
        "cta": "@headline",
        "button": true,
        "bar": true,
        "creative": true,
        "creative_headline": 76,
        "creative_overlay": 40,
        "descriptions": false,
        "hard": false
      }
    }
  },
  "prompt": [
    "PLATFORM FORMAT & POLICY RISK (fill the policy_flags array; this is SEPARATE from the quality scores above): check the ad against the CURRENT platform's hard limits and editorial/content policies and list every real compliance or format risk in policy_flags. These answer \"would this ad be rejected, disapproved or cut off\", NOT how good the ad is, so they never change the issue scores; a clean ad returns policy_flags: []. The opposite rule also holds: never let a format FACT (listed below) become an issue or lower a score.",
    "- GOOGLE SEARCH (RSA): HARD char limits = a headline over {google.headline} chars, a description over {google.description}, or a display path over {google.display_path} (rejected / will not save; spaces, punctuation and symbols all count, and CJK double-width characters count as 2). HARD editorial (disapproval risk): gimmicky or ALL-CAPS / MiXeD-case capitalization (allowed: trademarks, accepted abbreviations like ASAP); punctuation or symbol misuse, repeated \"!\", invalid characters; omitted, extra or gimmicky spacing (s p a c e d-out letters); gimmicky repetition of a word or phrase (including the same text repeated across the ad's assets); a phone number in the ad text (belongs in a call extension); non-standard spelling or grammar, or copy that does not make sense; not naming the business or product promoted.",
    "- LINKEDIN SINGLE IMAGE: HARD char limits = intro over {linkedin.intro_max}, headline over {linkedin.headline_max}, or description over {linkedin.description_max} (hard-cut). SOFT (truncation, the buyer never sees the tail) = intro over {linkedin.intro_truncate} (\"see more\" cutoff), headline over {linkedin.headline_truncate}, or description over {linkedin.description_truncate}. HARD policy: breaking the Professional Community Policies or a prohibited category (illegal products, drugs, adult, counterfeit, gambling or sweepstakes, political, affiliate, weapons, misleading health or weight-loss, unsafe behavior); misinformation or an unsupported claim; implied affiliation or endorsement without permission; a shortened or vanity URL in the link; a third-party trademark without authorization; non-standard formatting (excessive emojis beyond ~{linkedin.emoji_max}, excessive capitalization except valid acronyms, unrelated hashtags); clickbait or aggressive sales language (LinkedIn enforces a professional tone strictly).",
    "- TRADEMARK (both platforms): a DIRECT COMPETITOR using a rival's registered name in the ad TEXT is restricted (complaint-triggered disapproval): flag it, type trademark. NEVER a fault, never flag: the rival as a keyword, in the display-URL domain, or anywhere on the landing page. Exception: a reseller, an informational or comparison site, or a maker/seller of compatible components MAY name the mark in ad text when the landing page is primarily about those products, so weigh the advertiser type and the LP before flagging.",
    "- META (Facebook / Instagram): in-feed truncation, keep primary text to about {meta.primary_truncate} chars, the headline to about {meta.headline_truncate}, the link description to about {meta.description_truncate} (soft, recommended lengths). HARD policy: prohibited or restricted categories; personal attributes (asserting or implying the viewer's race, religion, age, health, sexual orientation or finances); fake UI (play buttons, fake notifications) in the creative; sensational or misleading before/after; unsupported claims; a third-party trademark or implied endorsement.",
    "- GENERATED COPY (fix_kit, creative_fix, experiments, next_steps, landing quick_wins, the fixes of ad_landing_mismatch.disconnects): everything AdRoast WRITES must pass these same rules for the CURRENT platform, plus two AdRoast rules that are stricter than scoring. (1) NO THIRD-PARTY BRANDS: a fix never names another company, product or list (competitor, partner, integration, customer, analyst firm, ranking such as a Fortune or Forbes list), in text or logo; write a generic descriptor instead (\"your CRM\", \"the AI tools your team already uses\", \"enterprise teams\"). The advertiser's own brand and its own products are fine, and advice (next_steps, quick_wins, disconnect fixes) may name the ad platform itself (Google, LinkedIn, Meta). A real ad MAY name a brand and you must not dock it for that; only what AdRoast proposes stays brand-free. (2) HARD LENGTHS: the per-platform lengths in FIX KIT LIMITS (user message) are maximums; count every character, spaces and punctuation included. A fix that would be rejected, cut off or disapproved is not a fix.",
    "- FORMAT FACTS, never score as a fault and never put in policy_flags: a Google RSA serving with as few as 1 headline + 1 description, or assets not showing or copy trimmed (normal, never \"missing headline / CTA\"); a Google search ad having no image; a LinkedIn description showing only in some placements; a LinkedIn in-text URL over 23 chars auto-converting to a LinkedIn short link (the platform does this, it is NOT a shortened-URL violation); a LinkedIn image serving as a thumbnail under 401px.",
    "- VISUAL-COPY MATCH on Google: for a Google SEARCH ad this dimension is headline-to-description-to-path coherence, never a visual. It stays that way EVEN when the ad arrives as a text-rendered search-result CARD image (a screenshot of the search result): that card IS the text ad, not a visual creative, so never score it \"no product shot\", \"just text\", or \"static card\", and never dock it for lacking imagery. Only a true Google Display or Demand Gen banner (real photography, illustration or product imagery) has a visual creative to score."
  ],
  "limits_status": {
    "meta": "Meta 125/40/30 score the ROASTED ad (soft, in-feed truncation, not a rejection). Checked live 26 Dec 2026 on the Facebook feed image ads guide (source_urls.meta-feed-image): Text Recommendations = primary text 50-150 characters, headline 27 characters, no description figure, no published hard maximum. The copy AdRoast WRITES uses 27 (limits.fix_kit.meta) and 125 for the body.",
    "verified_2026_12_26": "Checked live 26 Dec 2026 (ped-1226-roast-titulos-dentro-del-limite). LinkedIn a426534: intro 150 to avoid truncation, 3000 max; headline 70 to avoid truncation, 200 max; description 100, 300 max. Google 7684791: headline 30, description 90, path 15 (hard, CJK counts 2). Meta: headline 27 and primary 50-150 are recommendations only. enforceCharBudget holds generated copy to the no-truncation figure.",
    "fix_kit": "Lengths AdRoast's OWN generated copy must fit, per platform. String values point at limits.<platform>.<key> so a spec-page update reaches the fix kit too; \"@key\" points at another key of the same profile; numbers are AdRoast rules (creative_headline 76 and creative_overlay 40 = legibility on the image (3 lines at phone-thumbnail size), not a platform limit). headline is also the limit of bar_headlines (LinkedIn, Meta).",
    "landing_copy": "AdRoast rules for the landing hero it writes (fix_kit.landing_page_headline(s) and landing_page_subhead(s)), the same on every platform: a hero headline a buyer reads in one glance (<= 90) and a subhead of one or two sentences (<= 200). Not a platform limit.",
    "fix_kit_meta_headline": "DECIDED (Marina, 11 dic 2026, card adroast-1211-fixkit-meta-limite): 27 = Meta's official headline length. limits.fix_kit.meta.headline is the ONLY place the Meta headline limit of generated copy lives (bar_headlines, headlines mirror, ctas via @headline)."
  }
}/*RULES-JSON-END*/;

export const RULES_VERSION = RULES.version;

export function platformRulesPrompt() {
  return RULES.prompt.join('\n').replace(/\{(\w+)\.(\w+)\}/g, (_, platform, key) => RULES.limits[platform][key]);
}

/* Deterministic, ZERO-TOKEN policy flags for the cheap rules-version re-roast (api/roast.js
   migrate-flags). This covers only the fully mechanical, structure-free case: LinkedIn excessive
   emoji, measured straight off the stored ad text. Everything else in the rules needs either the
   ad's per-asset structure (char limits: the stored text is one blob, not individual headlines /
   descriptions) or judgment (trademark needs to know who the competitor is; editorial tone), so
   those are left to the tiny text-only model pass that unions its result with this one. Kept
   conservative on purpose: a false policy flag would degrade a permanent report. */
export function mechanicalPolicyFlags({ platform, adText, visualDescription } = {}) {
  const text = [adText, visualDescription].filter(Boolean).join('\n');
  if (!text.trim()) return [];
  const plat = String(platform || '').toLowerCase().replace(/[\s_]+/g, '');
  const flags = [];
  if (plat === 'linkedin') {
    const emoji = (text.match(/\p{Extended_Pictographic}/gu) || []).length;
    if (emoji > RULES.limits.linkedin.emoji_max) {
      flags.push({ type: 'format', severity: 'soft', detail: `Ad text uses ${emoji} emojis; LinkedIn treats more than about ${RULES.limits.linkedin.emoji_max} as non-standard formatting.` });
    }
  }
  return flags;
}

/* ===== FIX KIT COMPLIANCE (2026-12-11) =====
   The rules above used to be applied only to the ad being roasted. Everything below applies them
   to the copy AdRoast WRITES (fix_kit), with the lengths as data (limits.fix_kit) so the prompt and
   the validator read the same numbers. Pure functions, no I/O: api/roast.js runs the cheap repair
   call; this file only measures and trims (zero tokens). */

/* Which fix_kit profile applies. Google is SEARCH unless the caller says 'display' explicitly:
   the board renders many search ads as images, so an image is no proof of a display banner, and
   the stricter search profile (30/90, no button) is the safe default. */
export function fixKitKey(platform, format) {
  const p = String(platform || '').toLowerCase();
  if (/meta|facebook|instagram/.test(p)) return 'meta';
  if (/google|youtube/.test(p)) return String(format || '').toLowerCase() === 'display' ? 'google_display' : 'google_search';
  return 'linkedin';
}

/* limits.fix_kit[key] with every "platform.key" reference resolved to its number, and every
   "@key" reference to another key of the same profile.
   DECIDED (Marina, 11 dic 2026): 27, Meta's official length. The Meta
   headline limit of generated copy is limits.fix_kit.meta.headline (27, decided) and nothing else
   (bar_headlines, the headlines mirror and, through "@headline", the written CTAs all read it).
   limits.meta.headline_truncate is the Meta guide number used to SCORE the roasted ad. */
/* What every renderer needs to show a body the way the platform does (Marina 23 Dec 2026: each platform follows its own guidelines,
   in the core): lines visible before "see more" (0 = no see more, Google), characters, and pre-wrap so line breaks are shown as written. */
export function seeMore(platform, format) {
  const l = fixKitLimits(platform, format);
  const lim = RULES.limits[l.key.startsWith('google') ? 'google' : l.key] || {};
  return { platform: l.key, lines: lim.see_more_lines || 0, chars: l.body_hook || l.body || 0, pre_wrap: true };
}

/* Words of an image headline (Marina 24 Dec 2026: the 2nd and 3rd were short slogans, "too reductionist"): each option is a
   full claim that names the ad's concrete pain, result or mechanism, 8 to 14 words, 76 characters at most (3 lines on a phone). */
export const CREATIVE_WORDS = { min: 8, max: 14 };
export const creativeWordCount = (t) => String(t || '').trim().split(/\s+/).filter(Boolean).length;

export function fixKitLimits(platform, format) {
  const key = fixKitKey(platform, format);
  const raw = RULES.limits.fix_kit[key] || RULES.limits.fix_kit.linkedin;
  const out = { key };
  const resolve = (v, depth = 0) => {
    if (typeof v !== 'string' || depth > 3) return v;
    if (v.startsWith('@')) return resolve(raw[v.slice(1)], depth + 1);
    if (/^\w+\.\w+$/.test(v)) {
      const [plat, field] = v.split('.');
      return RULES.limits[plat] ? RULES.limits[plat][field] : undefined;
    }
    return v;
  };
  for (const [k, v] of Object.entries(raw)) out[k] = resolve(v);
  // The landing hero AdRoast writes has one rule on every platform (limits.landing_copy).
  const lc = RULES.limits.landing_copy || {};
  out.landing_headline = lc.headline;
  out.landing_subhead = lc.subhead;
  return out;
}

/* Does this roast owe a creative rewrite? The profile allows it (LinkedIn, Meta, Google Display)
   and there is a still image to rewrite: Google Display always is one; LinkedIn and Meta only when
   the roast got an image (a text-only paste has no creative); a video is a storyboard, not one
   image, so it is never required there. */
export function creativeRequired(l, { hasImage = false, isVideo = false } = {}) {
  if (!l || !l.creative || isVideo) return false;
  return l.key === 'google_display' || !!hasImage;
}

/* The short per-request block for the USER message (the system prompt stays byte-identical, so
   the prompt cache is not broken). ~110-150 tokens. */
/* One line, per platform, that tells the writer which figure is the budget (the no-truncation length) and
   which is only the platform's hard maximum, so "200 allowed" never reads as "200 is fine" (Marina, 26 Dec 2026). */
export function budgetBasisLine(platform, format) {
  const l = fixKitLimits(platform, format);
  const L = RULES.limits;
  if (l.key.startsWith('google')) return `CHARACTER BUDGET (Google, hard: over = the ad will not save): headline ${L.google.headline}, description ${L.google.description}, display path ${L.google.display_path}; spaces and punctuation count, CJK characters count 2.`;
  if (l.key === 'linkedin') return `CHARACTER BUDGET (LinkedIn: write to the no-truncation length, the hard maximum only says what saves): headline under the image ${L.linkedin.headline_truncate} (hard max ${L.linkedin.headline_max}), intro text ${L.linkedin.intro_truncate} before "see more" (hard max ${L.linkedin.intro_max}), description ${L.linkedin.description_truncate} (hard max ${L.linkedin.description_max}). Every title, CTA and image line you propose fits its budget; spaces and punctuation count.`;
  return `CHARACTER BUDGET (Meta: recommended lengths, no published hard maximum, the feed cuts the rest): headline ${l.headline}, primary text ${L.meta.primary_visible} before "see more". Every title, CTA and image line you propose fits its budget; spaces and punctuation count.`;
}

export function fixKitLimitsPrompt(platform, format, opts = {}) {
  const l = fixKitLimits(platform, format);
  const name = { google_search: 'Google SEARCH ad (RSA)', google_display: 'Google DISPLAY / Demand Gen ad', linkedin: 'LinkedIn single image ad', meta: 'Meta (Facebook / Instagram) feed ad' }[l.key];
  const google = l.key.startsWith('google');
  const needCreative = creativeRequired(l, opts);
  const parts = [
    google
      ? `fix_kit.headlines = 3 {angle, text}, text <= ${l.headline} chars (the ad's text headlines); fix_kit.bar_headlines = null`
      : `fix_kit.bar_headlines = 3 {angle, text}, text <= ${l.headline} chars (the headline under the image, next to the button); omit fix_kit.headlines`,
    l.key === 'google_search'
      ? `fix_kit.body <= ${l.body} (it is ONE Google description, one sentence), fix_kit.descriptions = 2 more descriptions <= ${l.description} each`
      : l.body_min
        ? `fix_kit.body ${l.body_min} to ${l.body} characters, complete sentences, never cut mid-word; the message must already be in the first ${l.body_hook || 150} characters (the feed cuts there with "see more")`
        : `fix_kit.body <= ${l.body}`,
    `fix_kit.ctas <= ${l.cta} each`,
    l.button ? 'fix_kit.button_cta from this platform\'s pre-set list' : 'fix_kit.button_cta and button_cta_reason = null (this ad type has NO button)',
    needCreative
      ? `fix_kit.creative_headlines = 3 {angle, text}, text <= ${l.creative_headline} (the words ON the image), REQUIRED; fix_kit.creative_fix REQUIRED with overlay_after <= ${l.creative_overlay}`
      : l.creative && opts.isVideo
        ? `fix_kit.creative_headlines = 3 {angle, text}, text <= ${l.creative_headline}, OPTIONAL (video: the words on the opening frame), with creative_fix; or both null`
      : l.creative
        ? 'fix_kit.creative_headlines and fix_kit.creative_fix = null (no still image to rewrite)'
        : 'fix_kit.creative_headlines and fix_kit.creative_fix = null (no visual creative)',
  ];
  parts.push(`fix_kit.landing_page_headlines and landing_page_headline <= ${l.landing_headline} chars, landing_page_subheads and landing_page_subhead <= ${l.landing_subhead}, never the page's current headline`);
  const fam = google ? (needCreative ? 'headlines and creative_headlines' : 'headlines') : (needCreative ? 'bar_headlines and creative_headlines' : 'bar_headlines');
  // Firm first-generation budgets (Marina, voice 20 Dec 2026: the platform rules must hold from the FIRST
  // generation, the retry only a safety net). A/B on 7 real roasts x2 runs with the same limits text: plain
  // limits 5/14 runs broke a rule (over length or repeated options), with these budgets 0/14.
  const bud = (m) => Math.max(1, Math.floor(Number(m) * 0.8));
  const budgets = [
    !google && l.headline ? `bar_headlines at ${bud(l.headline)} characters or fewer` : (google && l.headline ? `headlines at ${bud(l.headline)} or fewer` : ''),
    needCreative && l.creative_headline ? `creative_headlines at ${bud(l.creative_headline)} or fewer` : '',
    l.cta ? `ctas at ${bud(l.cta)} or fewer` : '',
    l.body ? (l.body_min ? `body ${l.body_min} to ${l.body} characters` : `body at ${bud(l.body)} or fewer`) : '',
    l.landing_headline ? `landing headlines at ${bud(l.landing_headline)} or fewer` : '',
    l.landing_subhead ? `landing subheads at ${bud(l.landing_subhead)} or fewer` : '',
  ].filter(Boolean).join(', ');
  const firm = ` HARD BUDGETS (the system rejects anything over its maximum, so aim under): write ${budgets}. Count the characters of each string (spaces and punctuation count) BEFORE you answer and shorten any that is over its budget. All headline options (under the image, on the image, landing) must start with different first words and share no two content words. Never use a company, product or person name other than the advertiser's own.`;
  return `${budgetBasisLine(platform, format)}\nFIX KIT LIMITS (${name}${l.hard ? ', hard limits: over = rejected' : ', over = cut off in the feed'}): ${parts.join('; ')}. ANGLES: ${fam.includes(' and ') ? `inside ${fam} each family uses` : `${fam} use`} 3 DIFFERENT named angles, and no option repeats or nearly repeats (same key words) any other option of either family or landing_page_headline. No third-party brand, customer, partner, competitor or ranking list in any fix field, rationale, experiment, next step, quick win or disconnect fix.${firm}`;
}

/* Third-party names a generated fix might use. Marina's rule (23 nov 2026, kept 11 dec): an
   AdRoast fix never names another company, product or list. This is a NET, not a registry: the
   per-roast list the model fills (named_third_parties) covers the long tail (customers, niche
   competitors). Dictionary-word brands (Box, Teams, Monday, Wiz, Ramp, Cursor, Sheets) stay out
   on purpose; they only count when the roast itself lists them. Matched case-sensitively with
   word boundaries: generated copy is sentence case, so a brand keeps its capital. */
const THIRD_PARTY_BRANDS = [
  'ChatGPT', 'OpenAI', 'Claude', 'Anthropic', 'Gemini', 'Copilot', 'Perplexity', 'Mistral', 'Midjourney',
  'Salesforce', 'HubSpot', 'Marketo', 'Pardot', 'Slack', 'Notion', 'Zapier', 'Microsoft', 'Google', 'Gmail', 'Outlook',
  'Copilot Studio', 'Power Automate', 'Power Apps', 'Power BI', 'Dynamics 365', 'Agentforce', 'Vertex AI',
  'SharePoint', 'Confluence', 'Jira', 'Atlassian', 'ServiceNow', 'Workday', 'UiPath', 'Oracle', 'NetSuite', 'SAP', 'Adobe',
  'Azure', 'AWS', 'Amazon', 'Apple', 'IBM', 'Cisco', 'Zoom', 'Asana', 'Airtable', 'Figma', 'Canva', 'GitHub', 'GitLab',
  'Okta', 'Snowflake', 'Databricks', 'Stripe', 'Shopify', 'Zendesk', 'Intercom', 'Datadog', 'Splunk', 'Twilio',
  'Mailchimp', 'Dropbox', 'Vanta', 'Drata', 'Secureframe', 'CrowdStrike', 'Palo Alto Networks', 'Zscaler', 'Snyk',
  'SentinelOne', 'Cloudflare', 'Auth0', 'Rippling', 'Gusto', 'Deel', 'QuickBooks', 'Xero',
  'Uber', 'Coinbase', 'Toyota', 'Revolut', 'Netflix', 'Airbnb', 'Spotify', 'Nike', 'Walmart', 'Tesla',
  'Gartner', 'Forrester', 'IDC', 'GigaOm', 'Frost & Sullivan', 'Capterra', 'TrustRadius', 'Forbes', 'Fortune',
];
/* Rankings and review sites written as lists ("Fortune 500", "Forbes Cloud 100", "Inc. 5000", "G2"). */
const RANKING_RE = /\b(?:Fortune|Forbes(?: Cloud)?|Inc\.?|Deloitte Fast)\s*\d{2,4}\b|\bG2\b/g;

const _esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const _norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* Is this name the advertiser's own (company "Atlassian (Jira)" owns Jira; "Intuit Mailchimp" owns
   Mailchimp; a "Snyk" ad may say Snyk)? Token overlap on the normalized names. */
function _ownName(name, company) {
  const n = _norm(name), c = _norm(company);
  if (!n || !c) return false;
  if (c === n || c.includes(n) || n.includes(c)) return true;
  const ct = c.split(' ').filter((t) => t.length >= 3);
  return n.split(' ').some((t) => t.length >= 3 && ct.includes(t));
}

/* Third-party names found in one string. knownBrands = the per-roast list the model wrote. */
export function brandsIn(text, { company = '', knownBrands = [] } = {}) {
  const s = String(text || '');
  if (!s) return [];
  const hits = new Set();
  const names = [...THIRD_PARTY_BRANDS, ...(Array.isArray(knownBrands) ? knownBrands : [])]
    .map((b) => String(b || '').trim()).filter((b) => b.length >= 2);
  for (const b of names) {
    if (_ownName(b, company)) continue;
    const re = new RegExp('(^|[^A-Za-z0-9])' + _esc(b) + '(?![A-Za-z0-9])');
    if (re.test(s)) hits.add(b);
  }
  for (const m of s.match(RANKING_RE) || []) if (!_ownName(m, company)) hits.add(m.trim());
  // "Copilot Studio" and "Copilot" both hit on one mention: keep the longest.
  const all = [...hits];
  return all.filter((h) => !all.some((o) => o !== h && o.includes(h)));
}

/* Advice (next steps, quick wins, disconnect fixes, button and creative reasons) may name the ad
   platform it is about ("Google disapproves ALL-CAPS", "a LinkedIn lead gen form"): that is the
   channel, not a third party the fix borrows from. Only advice gets this exemption; ad copy and
   the landing hero never name another company. */
const AD_PLATFORMS = new Set(['Google', 'Google Ads', 'LinkedIn', 'Meta', 'Facebook', 'Instagram', 'YouTube']);
export function adviceBrandsIn(text, opts = {}) {
  return brandsIn(text, opts).filter((b) => !AD_PLATFORMS.has(b));
}

/* Character count as the platform counts it. Google counts CJK double-width characters as 2. */
export function adLen(s, key) {
  const chars = [...String(s || '')];
  if (!String(key || '').startsWith('google')) return chars.length;
  let n = 0;
  for (const ch of chars) n += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1;
  return n;
}

const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const ALLCAPS_OK = new Set(['FEDRAMP', 'HIPAA', 'GDPR', 'CISSP', 'ISO', 'SOC', 'NIST', 'MITRE', 'OWASP', 'DORA', 'NIS2', 'SASE', 'SIEM', 'XDR', 'CNAPP', 'CSPM', 'DSPM']);

/* ===== HEADLINE FAMILIES (2026-12-11, v2) =====
   Two families of 3 options, each option {angle, text}:
   - the TEXT headline: bar_headlines on LinkedIn and Meta (the line under the image, next to the
     button: it completes the message and pushes the click), headlines on Google (RSA / responsive
     text headlines). On LinkedIn and Meta fix_kit.headlines and fix_kit.bar_headline are kept as
     mirrors of bar_headlines, so every older reader (board, synthesize, emails) keeps working;
   - creative_headlines: the words ON the image (hook, benefit or proof), LinkedIn, Meta, Google
     Display. creative_fix.headline_after mirrors creative_headlines[0].
   Measured on 25 saved roasts before this change: only ~6 had 3 headlines with different angles
   and 11 were near-identical variants, so the angle is named by the model and the sameness is
   checked here, deterministically. */

/* [{angle, text}] from either the new objects or the old plain strings (angle ''). */
export function familyItems(v) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => {
    if (typeof x === 'string') return { angle: '', text: x.trim() };
    if (x && typeof x === 'object') return { angle: String(x.angle || '').trim(), text: String(x.text || x.headline || '').trim() };
    return null;
  }).filter((x) => x && x.text);
}

/* Puts any fix kit (new model output, a repaired one, or a roast saved before the families) in the
   v2 shape and refreshes the mirrors. Idempotent, mutates and returns fk. */
export function normalizeFixKitFamilies(fk, { platform, format } = {}) {
  if (!fk || typeof fk !== 'object') return fk;
  const l = fixKitLimits(platform, format);
  if (l.key.startsWith('google')) {
    const h = familyItems(fk.headlines);
    fk.headlines = h.map((x) => x.text);
    if (h.some((x) => x.angle)) fk.headline_angles = h.map((x) => x.angle); else delete fk.headline_angles;
    fk.bar_headlines = null;
  } else {
    let bar = familyItems(fk.bar_headlines);
    if (!bar.length) {
      // Saved before the families: prod roasts only have headlines (that WAS the bar headline on
      // LinkedIn and Meta); ad-completo roasts also have a single bar_headline, which goes first.
      const legacy = [];
      if (typeof fk.bar_headline === 'string' && fk.bar_headline.trim()) legacy.push({ angle: '', text: fk.bar_headline.trim() });
      for (const x of familyItems(fk.headlines)) if (!legacy.some((y) => y.text === x.text)) legacy.push(x);
      bar = legacy.slice(0, 3);
    }
    fk.bar_headlines = bar;
    fk.headlines = bar.map((x) => x.text);
    fk.bar_headline = bar.length ? bar[0].text : null;
  }
  if (l.creative) {
    const cf = fk.creative_fix && typeof fk.creative_fix === 'object' ? fk.creative_fix : null;
    let cr = familyItems(fk.creative_headlines);
    if (!cr.length && cf && typeof cf.headline_after === 'string' && cf.headline_after.trim()) cr = [{ angle: '', text: cf.headline_after.trim() }];
    if (cr.length) {
      fk.creative_headlines = cr;
      fk.creative_fix = { headline_before: '', overlay_after: '', why: '', ...(cf || {}), headline_after: cr[0].text };
    } else {
      fk.creative_headlines = null;
      if (cf && !String(cf.overlay_after || '').trim()) fk.creative_fix = null;
    }
  } else {
    fk.creative_headlines = null;
    fk.creative_fix = null;
  }
  return fk;
}

/* Key words of a line: lowercase, light stemming, no stop words, no advertiser name. Two lines that
   share most of their key words say the same thing, whatever the order. */
const STOP = new Set(('a an the and or but nor to of in on for with from by at as into onto per via your you youre yours our ours we us its it is are be been being was were this that these those than then so no not every all each any one ones more most less just only now today here there how what why who when where which get gets got do does did can will would should could may might has have had s t re ll ve d m i my me they them their').split(' '));
function _stem(w) {
  if (/^\d/.test(w)) return w;
  let s = w;
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ied')) s = s.slice(0, -3) + 'y';
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 4 && /(ss|x|z|ch|sh)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith('ies')) s = s.slice(0, -3) + 'y';
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}
export function copyKeywords(text, company = '') {
  const toks = (t) => String(t || '').toLowerCase().replace(/[‘’]/g, "'").replace(/'s\b/g, '')
    .match(/\d+(?:[.,]\d+)?%?|[a-z][a-z0-9]*/g) || [];
  const own = new Set(toks(company).filter((w) => w.length >= 3).map(_stem));
  const out = new Set();
  for (const w of toks(text)) {
    if (STOP.has(w)) continue;
    const s = _stem(w.replace(/%$/, ''));
    if (!s || (s.length < 2 && !/^\d/.test(s)) || own.has(s)) continue;
    out.add(s);
  }
  return out;
}

/* 'same' | 'near' | ''. near = at least 2 shared key words covering half or more of the shorter
   line, or a Jaccard of 0.5. Tuned on the 25 saved roasts (campaigns/2026-12-11-fixkit-reglas). */
export function copySimilarity(a, b, company = '') {
  const na = _norm(a), nb = _norm(b);
  if (!na || !nb) return '';
  if (na === nb) return 'same';
  const A = copyKeywords(a, company), B = copyKeywords(b, company);
  const min = Math.min(A.size, B.size);
  if (!min) return '';
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  const union = A.size + B.size - inter;
  if ((inter >= 2 && inter / min >= 0.5) || inter / union >= 0.5) return 'near';
  return '';
}


/* The landing page's CURRENT hero headline, so the landing headline AdRoast writes is never the
   same line. From the direct read ("H1 Headlines: a | b", first one), else a markdown "# " line
   (Jina), else the line the model quoted at the start of landing_page_roast.headline_feedback
   ("'Smart AI Governance. Zero Friction.' is generic..."). '' when none is known. */
export function pageHeadlineFrom({ landingText = '', headlineFeedback = '' } = {}) {
  const t = String(landingText || '');
  const h1 = t.match(/H1 Headlines:\s*([^\n|]+)/);
  if (h1 && h1[1].trim().length >= 4) return h1[1].trim();
  const md = t.match(/(?:^|\n)#\s+([^\n#]{4,160})/);
  if (md) return md[1].trim();
  const q = String(headlineFeedback || '').match(/^\s*(?:["“]([^"”]{4,160})["”]|['‘]([^’]{4,160}?)['’](?=[\s,.;:]|$))/);
  return q ? (q[1] || q[2] || '').trim() : '';
}

/* Deterministic, ZERO-TOKEN validator for the generated fix kit. Returns violations
   {field, index, rule, severity, len, max, text, brands, of}. rule: length | brand |
   button_not_allowed | button_invalid | duplicate | similar | angle | count | missing |
   exclamation | phone | caps. severity: hard on Google and for brands, buttons, sameness, angles
   and missing families (rejected / disapproved / Marina's rule), soft for LinkedIn and Meta
   truncation. requireAngles = the roast was generated with the v2 prompt (old saved roasts have
   no angle labels, so the measurement turns it off). experiments and rationale are AdRoast's
   copy too: brand rule only. Landing hero (2026-12-11 v3): brand, length (limits.landing_copy)
   and same_as_page (equal to pageHeadline, the page's current headline). Advice AdRoast writes
   (next_steps, quick_wins, disconnects[].fix, button_cta_reason, creative_fix.why): brand only. */
export function validateFixKit({ platform, format, fixKit, company = '', knownBrands = [], buttons = null, experiments = null, hasImage = false, isVideo = false, requireAngles = false, pageHeadline = '', nextSteps = null, quickWins = null, disconnects = null } = {}) {
  const out = [];
  if (!fixKit || typeof fixKit !== 'object') return out;
  const l = fixKitLimits(platform, format);
  const lenSev = l.hard ? 'hard' : 'soft';
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => (typeof v === 'string' ? v : '');
  const len = (field, index, text, max) => {
    const n = adLen(text, l.key);
    if (max && n > max) out.push({ field, index, rule: 'length', severity: lenSev, len: n, max, text });
  };
  const brand = (field, index, text) => {
    const b = brandsIn(text, { company, knownBrands });
    if (b.length) out.push({ field, index, rule: 'brand', severity: 'hard', brands: b, text });
  };
  const adviceBrand = (field, index, text) => {
    const b = adviceBrandsIn(text, { company, knownBrands });
    if (b.length) out.push({ field, index, rule: 'brand', severity: 'hard', brands: b, text });
  };
  const google = l.key.startsWith('google');
  const editorial = (field, index, text) => {
    if (!google || !text) return;
    if ((text.match(/!/g) || []).length > 1) out.push({ field, index, rule: 'exclamation', severity: 'hard', text });
    if (PHONE_RE.test(text)) out.push({ field, index, rule: 'phone', severity: 'hard', text });
    const caps = (text.match(/\b[A-Z]{6,}\b/g) || []).filter((w) => !ALLCAPS_OK.has(w));
    if (caps.length) out.push({ field, index, rule: 'caps', severity: 'hard', text });
  };

  // The two families. On LinkedIn and Meta the text family is bar_headlines (headlines is its
  // mirror and is not checked twice); a roast saved before v2 falls back to headlines.
  const textField = google ? 'headlines' : (familyItems(fixKit.bar_headlines).length ? 'bar_headlines' : 'headlines');
  const textFam = familyItems(fixKit[textField]);
  // Google keeps headlines as plain strings (older readers) with the angles beside them.
  if (textField === 'headlines' && Array.isArray(fixKit.headline_angles)) textFam.forEach((h, i) => { if (!h.angle) h.angle = String(fixKit.headline_angles[i] || '').trim(); });
  const cf = fixKit.creative_fix && typeof fixKit.creative_fix === 'object' ? fixKit.creative_fix : null;
  let crField = 'creative_headlines';
  let crFam = l.creative ? familyItems(fixKit.creative_headlines) : [];
  if (l.creative && !crFam.length && cf && str(cf.headline_after).trim()) { crField = 'creative_fix.headline_after'; crFam = [{ angle: '', text: str(cf.headline_after).trim() }]; }
  const needCreative = creativeRequired(l, { hasImage, isVideo });

  textFam.forEach((h, i) => { len(textField, i, h.text, l.headline); brand(textField, i, h.text); editorial(textField, i, h.text); });
  crFam.forEach((h, i) => { len(crField, crField === 'creative_headlines' ? i : null, h.text, l.creative_headline); brand(crField, crField === 'creative_headlines' ? i : null, h.text); });

  if (!textFam.length) out.push({ field: textField, index: null, rule: 'missing', severity: 'hard', text: '' });
  else if (requireAngles && textFam.length < 3) out.push({ field: textField, index: null, rule: 'count', severity: 'hard', len: textFam.length, max: 3, text: '' });
  if (needCreative && !crFam.length) out.push({ field: 'creative_headlines', index: null, rule: 'missing', severity: 'hard', text: '' });
  else if (needCreative && requireAngles && crField === 'creative_headlines' && crFam.length < 3) out.push({ field: 'creative_headlines', index: null, rule: 'count', severity: 'hard', len: crFam.length, max: 3, text: '' });

  // Angles: named, and different inside each family.
  if (requireAngles) {
    for (const [field, fam] of [[textField, textFam], [crField, crFam]]) {
      if (field !== 'creative_headlines' && field !== textField) continue;
      const seenA = new Map();
      fam.forEach((h, i) => {
        const a = _norm(h.angle);
        if (!a) out.push({ field, index: i, rule: 'angle', severity: 'hard', text: h.text });
        else if (seenA.has(a)) out.push({ field, index: i, rule: 'angle', severity: 'hard', text: h.text, of: `${field}[${seenA.get(a)}] (${h.angle})` });
        else seenA.set(a, i);
      });
    }
  }

  // Sameness: no option equal or nearly equal to an earlier one, across both families and the
  // landing headline. The later one is flagged (the landing headline is the anchor).
  const pool = [];
  const lph = str(fixKit.landing_page_headline).trim();
  if (lph) pool.push({ ref: 'landing_page_headline', text: lph });
  const indexed = (field) => field === 'creative_fix.headline_after' ? null : true;
  textFam.forEach((h, i) => pool.push({ field: textField, index: i, ref: `${textField}[${i}]`, text: h.text }));
  crFam.forEach((h, i) => pool.push({ field: crField, index: indexed(crField) ? i : null, ref: indexed(crField) ? `${crField}[${i}]` : crField, text: h.text }));
  for (let j = 0; j < pool.length; j++) {
    if (!pool[j].field) continue;
    for (let i = 0; i < j; i++) {
      const sim = copySimilarity(pool[i].text, pool[j].text, company);
      if (sim) { out.push({ field: pool[j].field, index: pool[j].index, rule: sim === 'same' ? 'duplicate' : 'similar', severity: 'hard', text: pool[j].text, of: pool[i].ref, ofText: pool[i].text }); break; }
    }
  }

  const body = str(fixKit.body);
  len('body', null, body, l.body); brand('body', null, body); editorial('body', null, body);
  if (l.descriptions) arr(fixKit.descriptions).forEach((d, i) => { const t = str(d); len('descriptions', i, t, l.description); brand('descriptions', i, t); editorial('descriptions', i, t); });
  arr(fixKit.ctas).forEach((c, i) => { const t = str(c); len('ctas', i, t, l.cta); brand('ctas', i, t); editorial('ctas', i, t); });

  const btn = str(fixKit.button_cta).trim();
  if (!l.button && btn) out.push({ field: 'button_cta', index: null, rule: 'button_not_allowed', severity: 'hard', text: btn });
  if (l.button && Array.isArray(buttons) && buttons.length && !buttons.includes(btn)) out.push({ field: 'button_cta', index: null, rule: 'button_invalid', severity: 'hard', text: btn });

  if (l.creative && cf) { len('creative_fix.overlay_after', null, str(cf.overlay_after), l.creative_overlay); brand('creative_fix.overlay_after', null, str(cf.overlay_after)); }
  // Landing hero: no platform limit, AdRoast's own (limits.landing_copy), soft like truncation;
  // brand and "the page's current headline again" are hard.
  const ph = str(pageHeadline).trim();
  const samePage = (field, index, text) => {
    if (ph && text.trim() && copySimilarity(ph, text) === 'same') out.push({ field, index, rule: 'same_as_page', severity: 'hard', text, of: 'page headline', ofText: ph });
  };
  const landing = (field, index, text, max, isHead) => {
    const n = [...text].length;
    if (max && n > max) out.push({ field, index, rule: 'length', severity: 'soft', len: n, max, text });
    brand(field, index, text);
    if (isHead) samePage(field, index, text);
  };
  landing('landing_page_headline', null, str(fixKit.landing_page_headline), l.landing_headline, true);
  landing('landing_page_subhead', null, str(fixKit.landing_page_subhead), l.landing_subhead, false);
  arr(fixKit.landing_page_headlines).forEach((h, i) => landing('landing_page_headlines', i, str(h), l.landing_headline, true));
  arr(fixKit.landing_page_subheads).forEach((h, i) => landing('landing_page_subheads', i, str(h), l.landing_subhead, false));
  brand('rationale', null, str(fixKit.rationale));
  if (cf) adviceBrand('creative_fix.why', null, str(cf.why));
  adviceBrand('button_cta_reason', null, str(fixKit.button_cta_reason));
  arr(experiments).forEach((e, i) => { if (e && typeof e === 'object') brand('experiments', i, `${str(e.title)} ${str(e.description)}`.trim()); });
  // Advice AdRoast writes outside the fix kit: the same no-third-party rule.
  arr(nextSteps).forEach((x, i) => { if (x && typeof x === 'object') adviceBrand('next_steps', i, `${str(x.step)} ${str(x.detail)}`.trim()); });
  arr(quickWins).forEach((x, i) => adviceBrand('quick_wins', i, str(x)));
  arr(disconnects).forEach((x, i) => { if (x && typeof x === 'object') adviceBrand('disconnects', i, str(x.fix)); });
  return out;
}

/* Safe trim, the last resort after the repair call: never cuts mid-sentence, never invents copy.
   - list fields (headlines, descriptions, ctas) and the two families: drop the items that break a
     rule (an angle label problem alone never drops a line: the copy is still usable);
   - body and rationale: drop sentences that name a brand, then keep whole sentences while they fit;
   - Google body that empties: promote the first clean description;
   - experiments: drop brand sentences from the description, drop the experiment if nothing is left
     or the title names a brand (mutates opts.experiments in place);
   - short single fields (creative overlay, landing headline) that break a rule: emptied;
   - landing headline/subhead options: drop the pair; the single landing fields repeat option 1.
     A broken landing_page_headline takes the first option that passes (no brand, fits, not the
     page's headline) with its subhead; none -> emptied. A broken subhead keeps whole clean
     sentences within limits.landing_copy.subhead;
   - advice (next_steps, quick_wins, disconnects[].fix, button_cta_reason, creative_fix.why):
     brand sentences dropped; an item left empty (or a step title with a brand) is dropped
     (mutates opts.nextSteps / quickWins / disconnects in place).
   Sets fix_kit.needs_rewrite = true when any field ends empty (or the required creative is gone),
   so the UI never shows it as a clean fix. Mutates and returns { trimmed: [fields], needsRewrite }. */
export function trimFixKit(fixKit, violations, { platform, format, company = '', knownBrands = [], experiments = null, hasImage = false, isVideo = false, pageHeadline = '', nextSteps = null, quickWins = null, disconnects = null } = {}) {
  const fk = fixKit;
  const l = fixKitLimits(platform, format);
  const trimmed = new Set();
  const KEEP = new Set(['button_invalid', 'button_not_allowed', 'angle', 'count', 'missing']);
  const bad = (field) => new Set(violations.filter((v) => v.field === field && !KEEP.has(v.rule)).map((v) => v.index));
  const hasBrand = (t) => brandsIn(t, { company, knownBrands }).length > 0;
  const sentences = (t) => String(t || '').split(/(?<=[.!?])\s+/).filter(Boolean);
  const fitSentences = (t, max, has = hasBrand) => {
    let acc = '';
    for (const s of sentences(t).filter((x) => !has(x))) {
      const next = acc ? acc + ' ' + s : s;
      if (max && adLen(next, l.key) > max) break;
      acc = next;
    }
    return acc;
  };
  for (const field of ['headlines', 'descriptions', 'ctas', 'bar_headlines', 'creative_headlines']) {
    const b = bad(field);
    if (!b.size || !Array.isArray(fk[field])) continue;
    fk[field] = fk[field].filter((_, i) => !b.has(i));
    if (field === 'headlines' && Array.isArray(fk.headline_angles)) fk.headline_angles = fk.headline_angles.filter((_, i) => !b.has(i));
    trimmed.add(field);
  }
  // Keep the mirrors in step with what survived.
  if (trimmed.has('bar_headlines')) {
    const bar = familyItems(fk.bar_headlines);
    fk.headlines = bar.map((x) => x.text);
    fk.bar_headline = bar.length ? bar[0].text : '';
  }
  if (bad('creative_fix.headline_after').size && fk.creative_fix) { fk.creative_fix.headline_after = ''; trimmed.add('creative_fix.headline_after'); }
  if (trimmed.has('creative_headlines')) {
    const cr = familyItems(fk.creative_headlines);
    fk.creative_headlines = cr.length ? cr : null;
    if (fk.creative_fix && typeof fk.creative_fix === 'object') fk.creative_fix.headline_after = cr.length ? cr[0].text : '';
  }
  if (bad('body').size) {
    const before = fk.body;
    fk.body = fitSentences(before, l.body);
    if (!fk.body && l.descriptions && Array.isArray(fk.descriptions) && fk.descriptions.length) fk.body = fk.descriptions.shift();
    trimmed.add('body');
  }
  if (bad('rationale').size) { fk.rationale = fitSentences(fk.rationale, 0); trimmed.add('rationale'); }
  if (Array.isArray(experiments) && bad('experiments').size) {
    const b = bad('experiments');
    for (let i = experiments.length - 1; i >= 0; i--) {
      if (!b.has(i)) continue;
      const e = experiments[i] || {};
      const desc = fitSentences(e.description, 0);
      if (hasBrand(e.title) || !desc) experiments.splice(i, 1);
      else e.description = desc;
    }
    trimmed.add('experiments');
  }
  if (fk.creative_fix && typeof fk.creative_fix === 'object') {
    if (bad('creative_fix.overlay_after').size) { fk.creative_fix.overlay_after = ''; trimmed.add('creative_fix.overlay_after'); }
    if (!fk.creative_fix.headline_after && !fk.creative_fix.overlay_after) fk.creative_fix = null;
  }
  const bh = bad('landing_page_headlines'), bs = bad('landing_page_subheads');
  if ((bh.size || bs.size) && Array.isArray(fk.landing_page_headlines)) {
    const keep = (_, i) => !bh.has(i) && !bs.has(i);
    const subs = Array.isArray(fk.landing_page_subheads) ? fk.landing_page_subheads : [];
    fk.landing_page_subheads = subs.filter(keep);
    fk.landing_page_headlines = fk.landing_page_headlines.filter(keep);
    trimmed.add('landing_page_headlines');
  }
  const ph = String(pageHeadline || '').trim();
  const landingOk = (h) => typeof h === 'string' && h.trim() && !hasBrand(h) && [...h].length <= (l.landing_headline || Infinity) && !(ph && copySimilarity(ph, h) === 'same');
  const subOk = (t) => typeof t === 'string' && t.trim() && !hasBrand(t) && [...t].length <= (l.landing_subhead || Infinity);
  const fitSub = (t) => { let acc = ''; for (const x of sentences(t).filter((y) => !hasBrand(y))) { const n = acc ? acc + ' ' + x : x; if (l.landing_subhead && [...n].length > l.landing_subhead) break; acc = n; } return acc; };
  if (bad('landing_page_headline').size) {
    const opts = Array.isArray(fk.landing_page_headlines) ? fk.landing_page_headlines : [];
    const k = opts.findIndex(landingOk);
    // Over the length alone (soft) and no clean option: keep it; a long hero beats an empty one.
    const onlyLen = violations.filter((v) => v.field === 'landing_page_headline').every((v) => v.rule === 'length');
    fk.landing_page_headline = k >= 0 ? opts[k] : (onlyLen ? fk.landing_page_headline : '');
    const pairSub = k >= 0 && Array.isArray(fk.landing_page_subheads) ? fk.landing_page_subheads[k] : null;
    if (subOk(pairSub)) fk.landing_page_subhead = pairSub;
    trimmed.add('landing_page_headline');
  }
  if (bad('landing_page_subhead').size && !subOk(fk.landing_page_subhead)) {
    const onlyLen = violations.filter((v) => v.field === 'landing_page_subhead').every((v) => v.rule === 'length');
    fk.landing_page_subhead = fitSub(fk.landing_page_subhead) || (onlyLen ? fk.landing_page_subhead : '');
    trimmed.add('landing_page_subhead');
  }
  // Advice AdRoast writes: drop the brand sentences (the ad platform's own name may stay), drop an
  // item left empty.
  const advHas = (t) => adviceBrandsIn(t, { company, knownBrands }).length > 0;
  const fitAdvice = (t) => fitSentences(t, 0, advHas);
  if (bad('button_cta_reason').size) { fk.button_cta_reason = fitAdvice(fk.button_cta_reason); trimmed.add('button_cta_reason'); }
  if (bad('creative_fix.why').size && fk.creative_fix && typeof fk.creative_fix === 'object') { fk.creative_fix.why = fitAdvice(fk.creative_fix.why); trimmed.add('creative_fix.why'); }
  const prune = (list, field, clean) => {
    if (!Array.isArray(list)) return;
    const b = bad(field);
    if (!b.size) return;
    for (let i = list.length - 1; i >= 0; i--) if (b.has(i) && !clean(list, i)) list.splice(i, 1);
    trimmed.add(field);
  };
  prune(nextSteps, 'next_steps', (L, i) => { const x = L[i] || {}; const d = fitAdvice(x.detail); if (advHas(x.step) || !d) return false; x.detail = d; return true; });
  prune(quickWins, 'quick_wins', (L, i) => { const d = fitAdvice(L[i]); if (!d) return false; L[i] = d; return true; });
  prune(disconnects, 'disconnects', (L, i) => { const x = L[i] || {}; const d = fitAdvice(x.fix); if (!d) return false; x.fix = d; return true; });
  const empty = (v) => (Array.isArray(v) ? v.length === 0 : !String(v || '').trim());
  let needsRewrite = [...trimmed].some((f) => {
    if (f.startsWith('creative_fix.') || f === 'creative_headlines') return false;
    // advice, not copy to ship
    if (['experiments', 'rationale', 'button_cta_reason', 'next_steps', 'quick_wins', 'disconnects'].includes(f)) return false;
    return empty(fk[f]);
  });
  if (creativeRequired(l, { hasImage, isVideo }) && !familyItems(fk.creative_headlines).length && !(fk.creative_fix && fk.creative_fix.headline_after)) needsRewrite = true;
  if (needsRewrite) fk.needs_rewrite = true;
  return { trimmed: [...trimmed], needsRewrite };
}

/* ===== CHARACTER BUDGET GATE (Marina, voice 26 Dec 2026 11:52, ped-1226-roast-titulos-dentro-del-limite:
   "make sure that the product itself, like our roast, proposes titles within the character budget").
   The generator already gets the limits in its prompt (fixKitLimitsPrompt, copy pass limitsLine), and
   enforceFixKit / copyPass re-ask once when a line is over. But passes that run AFTER that check (copy pass,
   acronym fix, field fill, view-time edits) used to reach the buyer with no final count. This is the last,
   zero-token gate, run on every fix kit we save AND every fix kit we serve:
     - counts every proposed ad field the way the platform counts it (adLen: Google CJK = 2);
     - the budget is the NO-TRUNCATION figure (what the buyer sees whole), never the hard maximum:
       LinkedIn title 70 (hard 200), intro 150 before "see more" (hard 3000; AdRoast body target per
       limits.fix_kit.linkedin), Meta headline 27 (no published hard max), primary 125, Google 30 / 90 (hard);
     - a title / CTA / description / image line over budget is dropped when another option fits, else cut at a
       word boundary without a dangling connector; the body keeps whole sentences only (never a cut sentence);
     - writes fix_kit.char_budget = { platform, checked, over_before, fixed, all_within, fields[] } so the
       output itself shows each line's count against its budget and the platform's hard maximum.
   Mutates fk, returns the report. Landing hero lines are AdRoast's own rule (limits.landing_copy), not a
   platform's: reported, never cut here (trimFixKit owns them). */
const _DANGLE = /\b(a|an|the|and|or|but|nor|of|to|for|with|without|at|by|from|as|into|onto|than|your|our|their|its|his|her|my|so|that|because|while|which|when|where|who|plus|via|per|yet|is|are|was|were|be|will|can|in|on|across|about|over|under|before|after|through|within|instead|using|every|each|any|no|not)$/i;
/* A line cut to max without cutting a word: first the longest clause that fits (before ", so / with / by / across /
   for / before / without / while / and / instead of / that / which"), when it keeps at least 55% of the budget and
   4 words; else the longest run of whole words, with any dangling connector or article removed. '' when nothing fits. */
const _CLAUSE = /,|;|\s(?=(?:so|with|without|by|across|for|before|after|while|and|instead of|because|that|which|through|using|from)\s)/gi;
export function wordFit(text, max, key) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!max || adLen(t, key) <= max) return t;
  const tidy = (c) => { c = c.replace(/[\s,;:\-\u2013\u2014]+$/, ''); while (_DANGLE.test(c) && c.includes(' ')) c = c.replace(/\s+\S+$/, '').replace(/[\s,;:]+$/, ''); return _DANGLE.test(c) ? '' : c; };
  let clause = '';
  for (const m of t.matchAll(_CLAUSE)) {
    const c = tidy(t.slice(0, m.index));
    if (c && adLen(c, key) <= max && adLen(c, key) > adLen(clause, key)) clause = c;
  }
  if (clause && adLen(clause, key) >= max * 0.55 && clause.split(' ').length >= 4) return clause;
  const words = t.split(' ');
  while (words.length > 1) {
    words.pop();
    const c = tidy(words.join(' '));
    if (c && adLen(c, key) <= max) return c;
  }
  return '';
}
function _fitSentences(text, max, key) {
  let acc = '';
  for (const s of String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter(Boolean)) {
    const next = acc ? acc + ' ' + s : s;
    if (adLen(next, key) > max) break;
    acc = next;
  }
  return acc;
}
/* Platform hard maximum behind each budget (null = the platform publishes none). */
function _hardMax(lkey, field) {
  const L = RULES.limits;
  if (lkey.startsWith('google')) return field === 'body' || field === 'descriptions' ? L.google.description : (field === 'creative_headlines' || field === 'creative_fix.overlay_after' ? null : L.google.headline);
  if (lkey === 'linkedin') return field === 'body' ? L.linkedin.intro_max : (field === 'creative_headlines' || field === 'creative_fix.overlay_after' ? null : L.linkedin.headline_max);
  return null; // Meta: recommended lengths only
}
export function enforceCharBudget(fk, { platform, format } = {}) {
  if (!fk || typeof fk !== 'object') return null;
  const l = fixKitLimits(platform, format);
  const key = l.key;
  const google = key.startsWith('google');
  const fields = [];
  const fixed = [];
  let overBefore = 0;
  const txt = (x) => (x && typeof x === 'object' ? String(x.text || '') : String(x || ''));
  const setTxt = (x, t) => (x && typeof x === 'object' ? { ...x, text: t } : t);
  const list = (field, max) => {
    const arr = fk[field];
    if (!max || !Array.isArray(arr) || !arr.length) return;
    const over = arr.map((x) => adLen(txt(x), key) > max);
    const nOver = over.filter(Boolean).length;
    overBefore += nOver;
    let next = arr;
    if (nOver) {
      const keepIdx = arr.map((_, i) => i).filter((i) => !over[i]);
      if (keepIdx.length) {
        next = keepIdx.map((i) => arr[i]);
        arr.forEach((x, i) => { if (over[i]) fixed.push({ field, index: i, action: 'dropped', len: adLen(txt(x), key), max, text: txt(x) }); });
        if (field === 'headlines') for (const side of ['headline_angles', 'headline_whys']) if (Array.isArray(fk[side]) && fk[side].length === arr.length) fk[side] = keepIdx.map((i) => fk[side][i]);
      } else {
        next = arr.map((x, i) => { const cut = wordFit(txt(x), max, key); fixed.push({ field, index: i, action: cut ? 'cut_at_word' : 'emptied', len: adLen(txt(x), key), max, text: txt(x), after: cut }); return setTxt(x, cut); }).filter((x) => txt(x));
      }
      fk[field] = next;
    }
    next.forEach((x, i) => fields.push({ field, index: i, len: adLen(txt(x), key), max, hard_max: _hardMax(key, field) }));
  };
  const textField = google ? 'headlines' : 'bar_headlines';
  list(textField, l.headline);
  if (!google && Array.isArray(fk.bar_headlines)) {
    // the plain mirrors follow the surviving bar titles
    fk.headlines = fk.bar_headlines.map(txt);
    fk.bar_headline = fk.headlines[0] || null;
  } else if (!google) list('headlines', l.headline);
  if (l.creative && l.creative_headline) list('creative_headlines', l.creative_headline);
  if (l.descriptions) list('descriptions', l.description);
  list('ctas', l.cta);
  if (fk.creative_fix && typeof fk.creative_fix === 'object') {
    const cr = Array.isArray(fk.creative_headlines) ? fk.creative_headlines.map(txt).filter(Boolean) : [];
    if (cr.length) fk.creative_fix.headline_after = cr[0];
    const ov = String(fk.creative_fix.overlay_after || '');
    if (ov && l.creative_overlay) {
      if (adLen(ov, key) > l.creative_overlay) { overBefore++; const cut = wordFit(ov, l.creative_overlay, key); fixed.push({ field: 'creative_fix.overlay_after', index: null, action: cut ? 'cut_at_word' : 'emptied', len: adLen(ov, key), max: l.creative_overlay, text: ov, after: cut }); fk.creative_fix.overlay_after = cut; }
      fields.push({ field: 'creative_fix.overlay_after', index: null, len: adLen(fk.creative_fix.overlay_after, key), max: l.creative_overlay, hard_max: null });
    }
  }
  const body = String(fk.body || '');
  if (body && l.body) {
    if (adLen(body, key) > l.body) {
      overBefore++;
      let cut = _fitSentences(body, l.body, key);
      if (!cut && google && Array.isArray(fk.descriptions)) { const k = fk.descriptions.findIndex((d) => d && adLen(d, key) <= l.body); if (k >= 0) cut = fk.descriptions.splice(k, 1)[0]; }
      fixed.push({ field: 'body', index: null, action: cut ? 'whole_sentences' : 'emptied', len: adLen(body, key), max: l.body, text: body, after: cut });
      fk.body = cut;
      if (!cut) fk.needs_rewrite = true;
    }
    fields.push({ field: 'body', index: null, len: adLen(fk.body, key), max: l.body, hard_max: _hardMax(key, 'body'), ...(l.body_hook ? { visible_before_see_more: l.body_hook } : {}) });
  }
  for (const f of ['landing_page_headline', 'landing_page_subhead']) {
    const t = String(fk[f] || '');
    if (t) fields.push({ field: f, index: null, len: [...t].length, max: f.endsWith('headline') ? l.landing_headline : l.landing_subhead, hard_max: null, rule: 'adroast' });
  }
  if (!familyItems(fk[textField]).length && !(Array.isArray(fk.headlines) && fk.headlines.length)) fk.needs_rewrite = true;
  const adFields = fields.filter((x) => x.rule !== 'adroast');
  const report = {
    platform: key,
    basis: 'no-truncation length (the buyer sees the whole line); hard_max = the platform maximum, null when none is published',
    checked: adFields.length,
    over_before: overBefore,
    fixed,
    all_within: adFields.every((x) => !x.max || x.len <= x.max),
    fields,
    verified: RULES.last_checked,
  };
  fk.char_budget = report;
  return report;
}

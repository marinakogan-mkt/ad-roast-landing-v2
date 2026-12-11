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
  "last_checked": "2026-10-31",
  "source_urls": {
    "google-rsa": "https://support.google.com/google-ads/answer/7684791?hl=en",
    "google-editorial": "https://support.google.com/adspolicy/answer/6021546?hl=en",
    "google-trademarks": "https://support.google.com/adspolicy/answer/6118?hl=en",
    "linkedin-single-image": "https://www.linkedin.com/help/lms/answer/a426534",
    "linkedin-ads-policy": "https://www.linkedin.com/legal/ads-policy",
    "meta-ads-guide": "https://www.facebook.com/business/ads-guide",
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
      "headline_truncate": 70,
      "description_truncate": 100,
      "emoji_max": 10
    },
    "meta": {
      "primary_truncate": 125,
      "headline_truncate": 40,
      "description_truncate": 30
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
        "creative_headline": 40,
        "creative_overlay": 40,
        "descriptions": false,
        "hard": true
      },
      "linkedin": {
        "headline": "linkedin.headline_truncate",
        "body": "linkedin.intro_truncate",
        "cta": "linkedin.headline_truncate",
        "button": true,
        "bar": true,
        "creative": true,
        "creative_headline": 40,
        "creative_overlay": 40,
        "descriptions": false,
        "hard": false
      },
      "meta": {
        "headline": "meta.headline_truncate",
        "body": "meta.primary_truncate",
        "cta": "meta.headline_truncate",
        "button": true,
        "bar": true,
        "creative": true,
        "creative_headline": 40,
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
    "- GENERATED COPY (fix_kit, creative_fix, experiments): everything AdRoast WRITES must pass these same rules for the CURRENT platform, plus two AdRoast rules that are stricter than scoring. (1) NO THIRD-PARTY BRANDS: a fix never names another company, product or list (competitor, partner, integration, customer, analyst firm, ranking such as a Fortune or Forbes list), in text or logo; write a generic descriptor instead (\"your CRM\", \"the AI tools your team already uses\", \"enterprise teams\"). The advertiser's own brand and its own products are fine. A real ad MAY name a brand and you must not dock it for that; only what AdRoast proposes stays brand-free. (2) HARD LENGTHS: the per-platform lengths in FIX KIT LIMITS (user message) are maximums; count every character, spaces and punctuation included. A fix that would be rejected, cut off or disapproved is not a fix.",
    "- FORMAT FACTS, never score as a fault and never put in policy_flags: a Google RSA serving with as few as 1 headline + 1 description, or assets not showing or copy trimmed (normal, never \"missing headline / CTA\"); a Google search ad having no image; a LinkedIn description showing only in some placements; a LinkedIn in-text URL over 23 chars auto-converting to a LinkedIn short link (the platform does this, it is NOT a shortened-URL violation); a LinkedIn image serving as a thumbnail under 401px.",
    "- VISUAL-COPY MATCH on Google: for a Google SEARCH ad this dimension is headline-to-description-to-path coherence, never a visual. It stays that way EVEN when the ad arrives as a text-rendered search-result CARD image (a screenshot of the search result): that card IS the text ad, not a visual creative, so never score it \"no product shot\", \"just text\", or \"static card\", and never dock it for lacking imagery. Only a true Google Display or Demand Gen banner (real photography, illustration or product imagery) has a visual creative to score."
  ],
  "limits_status": {
    "meta": "Meta 125/40/30 are the recommended lengths from Meta's ads guide (soft, in-feed truncation, not a rejection). PENDING: confirm against the official page before treating them as final; the Nov 2026 branch used 27/27.",
    "fix_kit": "Lengths AdRoast's OWN generated copy must fit, per platform. String values point at limits.<platform>.<key> so a spec-page update reaches the fix kit too; numbers are AdRoast rules (creative_fix 40 = legibility, not a platform limit)."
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

/* limits.fix_kit[key] with every "platform.key" reference resolved to its number. */
export function fixKitLimits(platform, format) {
  const key = fixKitKey(platform, format);
  const raw = RULES.limits.fix_kit[key] || RULES.limits.fix_kit.linkedin;
  const out = { key };
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && /^\w+\.\w+$/.test(v)) {
      const [plat, field] = v.split('.');
      out[k] = RULES.limits[plat] ? RULES.limits[plat][field] : undefined;
    } else out[k] = v;
  }
  return out;
}

/* The short per-request block for the USER message (the system prompt stays byte-identical, so
   the prompt cache is not broken). ~60-90 tokens. */
export function fixKitLimitsPrompt(platform, format) {
  const l = fixKitLimits(platform, format);
  const name = { google_search: 'Google SEARCH ad (RSA)', google_display: 'Google DISPLAY / Demand Gen ad', linkedin: 'LinkedIn single image ad', meta: 'Meta (Facebook / Instagram) feed ad' }[l.key];
  const parts = [
    `fix_kit.headlines <= ${l.headline} chars each`,
    l.key === 'google_search'
      ? `fix_kit.body <= ${l.body} (it is ONE Google description, one sentence), fix_kit.descriptions = 2 more descriptions <= ${l.description} each`
      : `fix_kit.body <= ${l.body}`,
    `fix_kit.ctas <= ${l.cta} each`,
    l.button ? 'fix_kit.button_cta from this platform\'s pre-set list' : 'fix_kit.button_cta and button_cta_reason = null (this ad type has NO button)',
    l.bar ? `fix_kit.bar_headline <= ${l.headline}` : 'fix_kit.bar_headline = null',
    l.creative ? `fix_kit.creative_fix.headline_after <= ${l.creative_headline}, overlay_after <= ${l.creative_overlay}` : 'fix_kit.creative_fix = null (no visual creative)',
  ];
  return `FIX KIT LIMITS (${name}${l.hard ? ', hard limits: over = rejected' : ', over = cut off in the feed'}): ${parts.join('; ')}. No third-party brand, customer, partner, competitor or ranking list in any fix field.`;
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

/* Deterministic, ZERO-TOKEN validator for the generated fix kit. Returns violations
   {field, index, rule, severity, len, max, text, brands}. rule: length | brand | button_not_allowed |
   button_invalid | duplicate | exclamation | phone | caps. severity: hard on Google and for brands and
   buttons (rejected / disapproved / Marina's rule), soft for LinkedIn and Meta truncation. */
export function validateFixKit({ platform, format, fixKit, company = '', knownBrands = [], buttons = null } = {}) {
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
  const google = l.key.startsWith('google');
  const editorial = (field, index, text) => {
    if (!google || !text) return;
    if ((text.match(/!/g) || []).length > 1) out.push({ field, index, rule: 'exclamation', severity: 'hard', text });
    if (PHONE_RE.test(text)) out.push({ field, index, rule: 'phone', severity: 'hard', text });
    const caps = (text.match(/\b[A-Z]{6,}\b/g) || []).filter((w) => !ALLCAPS_OK.has(w));
    if (caps.length) out.push({ field, index, rule: 'caps', severity: 'hard', text });
  };

  const seen = new Map();
  arr(fixKit.headlines).forEach((h, i) => {
    const t = str(h);
    len('headlines', i, t, l.headline); brand('headlines', i, t); editorial('headlines', i, t);
    const k = _norm(t);
    if (google && k) { if (seen.has(k)) out.push({ field: 'headlines', index: i, rule: 'duplicate', severity: 'hard', text: t }); else seen.set(k, i); }
  });
  const body = str(fixKit.body);
  len('body', null, body, l.body); brand('body', null, body); editorial('body', null, body);
  if (l.descriptions) arr(fixKit.descriptions).forEach((d, i) => { const t = str(d); len('descriptions', i, t, l.description); brand('descriptions', i, t); editorial('descriptions', i, t); });
  arr(fixKit.ctas).forEach((c, i) => { const t = str(c); len('ctas', i, t, l.cta); brand('ctas', i, t); editorial('ctas', i, t); });

  const btn = str(fixKit.button_cta).trim();
  if (!l.button && btn) out.push({ field: 'button_cta', index: null, rule: 'button_not_allowed', severity: 'hard', text: btn });
  if (l.button && Array.isArray(buttons) && buttons.length && !buttons.includes(btn)) out.push({ field: 'button_cta', index: null, rule: 'button_invalid', severity: 'hard', text: btn });

  if (l.bar && str(fixKit.bar_headline)) { len('bar_headline', null, fixKit.bar_headline, l.headline); brand('bar_headline', null, fixKit.bar_headline); }
  const cf = fixKit.creative_fix;
  if (l.creative && cf && typeof cf === 'object') {
    len('creative_fix.headline_after', null, str(cf.headline_after), l.creative_headline); brand('creative_fix.headline_after', null, str(cf.headline_after));
    len('creative_fix.overlay_after', null, str(cf.overlay_after), l.creative_overlay); brand('creative_fix.overlay_after', null, str(cf.overlay_after));
  }
  // Landing fields have no platform length, but they are AdRoast's copy too: brand rule only.
  brand('landing_page_headline', null, str(fixKit.landing_page_headline));
  brand('landing_page_subhead', null, str(fixKit.landing_page_subhead));
  arr(fixKit.landing_page_headlines).forEach((h, i) => brand('landing_page_headlines', i, str(h)));
  arr(fixKit.landing_page_subheads).forEach((h, i) => brand('landing_page_subheads', i, str(h)));
  return out;
}

/* Safe trim, the last resort after the repair call: never cuts mid-sentence, never invents copy.
   - list fields (headlines, descriptions, ctas): drop the items that break a rule;
   - body: drop sentences that name a brand, then keep whole sentences while they fit;
   - Google body that empties: promote the first clean description;
   - short single fields (bar, creative_fix, landing headline) that break a rule: emptied;
   - landing headline/subhead options: drop the pair; the single landing fields repeat option 1.
   Sets fix_kit.needs_rewrite = true when any field ends empty, so the UI never shows it as a
   clean fix. Mutates and returns { trimmed: [fields], needsRewrite }. */
export function trimFixKit(fixKit, violations, { platform, format, company = '', knownBrands = [] } = {}) {
  const fk = fixKit;
  const l = fixKitLimits(platform, format);
  const trimmed = new Set();
  const bad = (field) => new Set(violations.filter((v) => v.field === field && v.rule !== 'button_invalid' && v.rule !== 'button_not_allowed').map((v) => v.index));
  const hasBrand = (t) => brandsIn(t, { company, knownBrands }).length > 0;
  const sentences = (t) => String(t || '').split(/(?<=[.!?])\s+/).filter(Boolean);
  const fitSentences = (t, max) => {
    let acc = '';
    for (const s of sentences(t).filter((x) => !hasBrand(x))) {
      const next = acc ? acc + ' ' + s : s;
      if (max && adLen(next, l.key) > max) break;
      acc = next;
    }
    return acc;
  };
  for (const field of ['headlines', 'descriptions', 'ctas']) {
    const b = bad(field);
    if (!b.size || !Array.isArray(fk[field])) continue;
    fk[field] = fk[field].filter((_, i) => !b.has(i));
    trimmed.add(field);
  }
  if (bad('body').size) {
    const before = fk.body;
    fk.body = fitSentences(before, l.body);
    if (!fk.body && l.descriptions && Array.isArray(fk.descriptions) && fk.descriptions.length) fk.body = fk.descriptions.shift();
    trimmed.add('body');
  }
  if (bad('bar_headline').size) { fk.bar_headline = ''; trimmed.add('bar_headline'); }
  if (fk.creative_fix && typeof fk.creative_fix === 'object') {
    if (bad('creative_fix.headline_after').size) { fk.creative_fix.headline_after = ''; trimmed.add('creative_fix.headline_after'); }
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
  if (bad('landing_page_headline').size) {
    const alt = Array.isArray(fk.landing_page_headlines) ? fk.landing_page_headlines.find((h) => !hasBrand(h)) : '';
    fk.landing_page_headline = alt || '';
    trimmed.add('landing_page_headline');
  }
  if (bad('landing_page_subhead').size) {
    fk.landing_page_subhead = fitSentences(fk.landing_page_subhead, 0);
    trimmed.add('landing_page_subhead');
  }
  const empty = (v) => (Array.isArray(v) ? v.length === 0 : !String(v || '').trim());
  const needsRewrite = [...trimmed].some((f) => {
    if (f.startsWith('creative_fix.')) return !fk.creative_fix;
    return empty(fk[f]);
  });
  if (needsRewrite) fk.needs_rewrite = true;
  return { trimmed: [...trimmed], needsRewrite };
}

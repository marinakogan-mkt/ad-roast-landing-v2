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
    "meta-ads-policy": "https://transparency.meta.com/policies/ad-standards/",
    "linkedin-carousel": "https://www.linkedin.com/help/lms/answer/88137",
    "linkedin-carousel-specs": "https://business.linkedin.com/advertise/ads/sponsored-content/carousel-ads/specs",
    "linkedin-video": "https://www.linkedin.com/help/lms/answer/a424737",
    "linkedin-document": "https://www.linkedin.com/help/lms/answer/a493903",
    "linkedin-message": "https://www.linkedin.com/help/lms/answer/a425533",
    "linkedin-conversation": "https://www.linkedin.com/help/lms/answer/a426057",
    "linkedin-text": "https://www.linkedin.com/help/lms/answer/a423705",
    "linkedin-event-specs": "https://business.linkedin.com/advertise/ads/sponsored-content/event-ads/specs",
    "meta-feed-link-clicks": "https://www.facebook.com/business/ads-guide/update/image/facebook-feed/link-clicks",
    "meta-stories": "https://www.facebook.com/business/ads-guide/update/image/facebook-story/outcome-sales",
    "meta-reels": "https://www.facebook.com/business/ads-guide/update/video/instagram-reels",
    "meta-carousel": "https://www.facebook.com/business/ads-guide/update/carousel",
    "google-sitelinks": "https://support.google.com/google-ads/answer/2375416",
    "google-callouts": "https://support.google.com/google-ads/answer/6079510",
    "google-display": "https://support.google.com/google-ads/answer/17090561",
    "google-pmax": "https://support.google.com/google-ads/answer/14528373",
    "google-pmax-short-description": "https://support.google.com/google-ads/answer/15865045",
    "google-demand-gen": "https://support.google.com/google-ads/answer/17091672",
    "google-video": "https://support.google.com/google-ads/answer/17091270",
    "youtube-in-feed": "https://support.google.com/google-ads/answer/6227733"
  },
  "specs_status": "SINGLE SOURCE OF TRUTH for character counts per platform, format and part (ped-1226-roast-limites-exactos-por-plataforma-y-parte, Marina typed 26 Dec 13:41: 'get the characters quantity accurately for each platform and each part of the ad'). Every number read live on 26 Dec 2026 on the page named by src (a key of source_urls). budget = the no-truncation length (what the buyer sees whole) and is what AdRoast ENFORCES on the copy it writes; hard = the platform maximum (null = none published). A string value 'platform.key' points at limits (kept there because scripts/refresh_platform_rules.py re-reads those pages monthly). preset = a fixed button list, no character count. adroast = AdRoast's own rule, not a platform figure. X, TikTok and Reddit are not roast platforms and no official figure could be read (help.x.com 403, TikTok help gives none, Reddit help 404), so they have no spec.",
  "specs": {
    "linkedin": {
      "single_image": { "label": "LinkedIn single image ad", "src": "linkedin-single-image", "parts": {
        "intro": { "label": "Intro text", "budget": "linkedin.intro_truncate", "hard": "linkedin.intro_max" },
        "headline": { "label": "Headline (under the image)", "budget": "linkedin.headline_truncate", "hard": "linkedin.headline_max" },
        "description": { "label": "Description", "budget": "linkedin.description_truncate", "hard": "linkedin.description_max" },
        "cta": { "label": "CTA button", "preset": true } } },
      "carousel": { "label": "LinkedIn carousel ad", "src": "linkedin-carousel", "parts": {
        "intro": { "label": "Intro text", "budget": 150, "hard": 255 },
        "headline": { "label": "Card headline", "budget": 45, "hard": null, "src": "linkedin-carousel-specs" },
        "cta": { "label": "CTA button", "preset": true } } },
      "video": { "label": "LinkedIn video ad", "src": "linkedin-video", "parts": {
        "intro": { "label": "Intro text", "budget": 150, "hard": 3000 },
        "headline": { "label": "Headline", "budget": 70, "hard": 200 },
        "cta": { "label": "CTA button", "preset": true } } },
      "document": { "label": "LinkedIn document ad", "src": "linkedin-document", "parts": {
        "intro": { "label": "Intro text", "budget": 150, "hard": 3000 },
        "headline": { "label": "Headline", "budget": 70, "hard": 200 },
        "cta": { "label": "CTA button", "preset": true } } },
      "message": { "label": "LinkedIn message ad", "src": "linkedin-message", "parts": {
        "headline": { "label": "Subject", "budget": 60, "hard": 60 },
        "intro": { "label": "Message body", "budget": 1500, "hard": 1500 },
        "cta": { "label": "CTA button label", "budget": 20, "hard": 20 } } },
      "conversation": { "label": "LinkedIn conversation ad", "src": "linkedin-conversation", "parts": {
        "intro": { "label": "Intro message", "budget": 8000, "hard": 8000 },
        "cta": { "label": "CTA button label", "budget": 25, "hard": 25 } } },
      "text": { "label": "LinkedIn text ad", "src": "linkedin-text", "parts": {
        "headline": { "label": "Headline", "budget": 25, "hard": 25 },
        "description": { "label": "Description", "budget": 75, "hard": 75 } } },
      "event": { "label": "LinkedIn event ad", "src": "linkedin-event-specs", "parts": {
        "intro": { "label": "Intro text", "budget": 600, "hard": 600 },
        "headline": { "label": "Event name", "budget": 255, "hard": 255 } } }
    },
    "meta": {
      "feed": { "label": "Meta feed ad (Facebook / Instagram)", "src": "meta-feed-link-clicks", "parts": {
        "intro": { "label": "Primary text", "budget": "meta.primary_visible", "hard": null, "note": "page recommends 50 to 150; 125 = what shows before See more" },
        "headline": { "label": "Headline", "budget": 27, "hard": null },
        "description": { "label": "Link description", "budget": 27, "hard": null, "adroast": true, "note": "no figure on the page; AdRoast holds it to the headline's 27" },
        "cta": { "label": "CTA button", "preset": true } } },
      "stories": { "label": "Meta Stories ad", "src": "meta-stories", "parts": {
        "intro": { "label": "Primary text", "budget": 125, "hard": null },
        "headline": { "label": "Headline", "budget": 40, "hard": null },
        "cta": { "label": "CTA button", "preset": true } } },
      "reels": { "label": "Meta Reels ad", "src": "meta-reels", "parts": {
        "intro": { "label": "Primary text", "budget": 44, "hard": null },
        "headline": { "label": "Headline", "budget": 40, "hard": null, "adroast": true, "note": "no figure on the Reels page; AdRoast uses the Stories 40" },
        "cta": { "label": "CTA button", "preset": true } } },
      "carousel": { "label": "Meta carousel ad (Facebook feed)", "src": "meta-carousel", "parts": {
        "intro": { "label": "Primary text", "budget": 80, "hard": null },
        "headline": { "label": "Card headline", "budget": 20, "hard": null },
        "description": { "label": "Card description", "budget": 18, "hard": null },
        "cta": { "label": "CTA button", "preset": true } } }
    },
    "google": {
      "search": { "label": "Google Search responsive search ad", "src": "google-rsa", "parts": {
        "headline": { "label": "Headline (3 to 15)", "budget": "google.headline", "hard": "google.headline" },
        "description": { "label": "Description (2 to 4)", "budget": "google.description", "hard": "google.description" },
        "path": { "label": "Display path (each of 2)", "budget": "google.display_path", "hard": "google.display_path" },
        "sitelink_text": { "label": "Sitelink text", "budget": 25, "hard": 25, "src": "google-sitelinks" },
        "sitelink_description": { "label": "Sitelink description line", "budget": 35, "hard": 35, "src": "google-sitelinks", "note": "35 is not printed on the sitelinks page (Google Ads UI and community answer); held to it anyway" },
        "callout": { "label": "Callout", "budget": 25, "hard": 25, "src": "google-callouts" } } },
      "display": { "label": "Google responsive display ad", "src": "google-display", "parts": {
        "headline": { "label": "Short headline (1 to 5)", "budget": 30, "hard": 30 },
        "long_headline": { "label": "Long headline", "budget": 90, "hard": 90 },
        "description": { "label": "Description (1 to 5)", "budget": 90, "hard": 90 },
        "business_name": { "label": "Business name", "budget": 25, "hard": 25 },
        "cta": { "label": "CTA button", "preset": true } } },
      "pmax": { "label": "Google Performance Max asset group", "src": "google-pmax", "parts": {
        "headline": { "label": "Headline (3 to 15)", "budget": 30, "hard": 30 },
        "long_headline": { "label": "Long headline (1 to 5)", "budget": 90, "hard": 90 },
        "description": { "label": "Description (2 to 5)", "budget": 90, "hard": 90 },
        "short_description": { "label": "Short description (one)", "budget": 60, "hard": 60, "src": "google-pmax-short-description" },
        "business_name": { "label": "Business name", "budget": 25, "hard": 25 },
        "cta": { "label": "CTA button", "preset": true } } },
      "demand_gen": { "label": "Google Demand Gen ad", "src": "google-demand-gen", "parts": {
        "headline": { "label": "Headline", "budget": 40, "hard": 40 },
        "description": { "label": "Description", "budget": 90, "hard": 90 },
        "business_name": { "label": "Business name", "budget": 25, "hard": 25 },
        "cta": { "label": "CTA button", "preset": true } } }
    },
    "youtube": {
      "video": { "label": "YouTube video ad (video responsive / action)", "src": "google-video", "parts": {
        "headline": { "label": "Headline", "budget": 30, "hard": 30 },
        "long_headline": { "label": "Long headline", "budget": 90, "hard": 90 },
        "description": { "label": "Description", "budget": 90, "hard": 90 },
        "cta": { "label": "Call to action text", "budget": 10, "hard": 10 } } },
      "in_feed": { "label": "YouTube in-feed video ad", "src": "youtube-in-feed", "parts": {
        "headline": { "label": "Headline (2 lines of 40)", "budget": 40, "hard": 100 },
        "description": { "label": "Description line (2 lines)", "budget": 35, "hard": 35 } } }
    },
    "adroast": {
      "label": "AdRoast legibility and landing rules (not platform limits)",
      "parts": {
        "creative_headline": { "label": "Image headline (words on the image)", "budget": 76, "hard": null, "adroast": true },
        "creative_overlay": { "label": "Image supporting line", "budget": 40, "hard": null, "adroast": true },
        "landing_headline": { "label": "Landing hero headline", "budget": 90, "hard": null, "adroast": true },
        "landing_subhead": { "label": "Landing subhead", "budget": 200, "hard": null, "adroast": true } } }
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

/* ===== PLATFORM OF THE LIVE AD (ped-1226-roast-limites-exactos-por-plataforma-y-parte) =====
   The BambooHR roast 62f566ac is a Meta ad (adUrl facebook.com/ads/library) but its After was written to LinkedIn
   limits (147/150, 69/70): every reader had its own fallback ('linkedin' in some files, 'meta' in others) and a
   builder took the platform from a chat line instead of the record. One resolver now: the ad's own URL wins (it is
   the live ad), then the declared platform, then the platform written inside the ad text "[Ad URL: ... (platform: x)]".
   '' when nothing is known (callers must not guess). */
export function platformFromUrl(url) {
  const u = String(url || '');
  if (/(?:facebook|fb|instagram)\.com\/ads\/library|facebook\.com\/|instagram\.com\//i.test(u)) return 'meta';
  if (/linkedin\.com\//i.test(u)) return 'linkedin';
  if (/youtube\.com\/|youtu\.be\//i.test(u)) return 'youtube';
  if (/adstransparency\.google\.com|google\.com\/ads|googleadservices/i.test(u)) return 'google';
  return '';
}
export function canonicalPlatform(p) {
  const s = String(p || '').toLowerCase();
  if (/meta|facebook|instagram/.test(s)) return 'meta';
  if (/youtube/.test(s)) return 'youtube';
  if (/google/.test(s)) return 'google';
  if (/linkedin/.test(s)) return 'linkedin';
  return '';
}
export function resolvePlatform(rec = {}) {
  const r = rec || {};
  const fromUrl = platformFromUrl(r.adUrl) || platformFromUrl(String(r.adCopy || '').trim().match(/^https?:\/\/\S+$/) ? r.adCopy : '');
  if (fromUrl) return fromUrl;
  const declared = canonicalPlatform(r.platform) || canonicalPlatform(r.result && r.result.platform);
  if (declared) return declared;
  const tag = String(r.adCopy || r.adText || '').match(/\(platform: (\w+)\)/);
  return tag ? canonicalPlatform(tag[1]) : '';
}

/* The spec (platform x format x part) that governs a roast. Format words: LinkedIn carousel / video / document /
   message (inmail, sponsored messaging) / conversation / text / event, default single_image; Meta stories / reels /
   carousel, default feed; Google display / pmax / demand_gen, default search (a video goes to youtube.video);
   YouTube in_feed, default video. Each part comes back resolved: {label, budget, hard, preset, adroast, src, url}. */
function _num(v) {
  if (typeof v === 'number' || v === null || v === undefined) return v === undefined ? null : v;
  if (/^\w+\.\w+$/.test(v)) { const [p, k] = v.split('.'); return RULES.limits[p] ? RULES.limits[p][k] : null; }
  return null;
}
export function specFormat(platform, format, { isVideo = false } = {}) {
  const p = canonicalPlatform(platform) || 'linkedin';
  const f = String(format || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (p === 'linkedin') {
    if (/carousel/.test(f)) return ['linkedin', 'carousel'];
    if (/document/.test(f)) return ['linkedin', 'document'];
    if (/inmail|message|sponsored_messaging/.test(f)) return ['linkedin', 'message'];
    if (/conversation/.test(f)) return ['linkedin', 'conversation'];
    if (/^text/.test(f)) return ['linkedin', 'text'];
    if (/event/.test(f)) return ['linkedin', 'event'];
    if (/video/.test(f) || isVideo) return ['linkedin', 'video'];
    return ['linkedin', 'single_image'];
  }
  if (p === 'meta') {
    if (/stor/.test(f)) return ['meta', 'stories'];
    if (/reel/.test(f)) return ['meta', 'reels'];
    if (/carousel/.test(f)) return ['meta', 'carousel'];
    return ['meta', 'feed'];
  }
  if (p === 'youtube') return ['youtube', /in_feed|discovery/.test(f) ? 'in_feed' : 'video'];
  if (/pmax|performance_max/.test(f)) return ['google', 'pmax'];
  if (/demand_gen|demandgen|discovery/.test(f)) return ['google', 'demand_gen'];
  if (/display/.test(f)) return ['google', 'display'];
  if (/youtube|video/.test(f)) return ['youtube', 'video'];
  return ['google', 'search'];
}
export function specFor(platform, format, opts = {}) {
  const [p, f] = specFormat(platform, format, opts);
  const s = RULES.specs[p][f];
  const parts = {};
  for (const [k, v] of Object.entries(s.parts)) {
    const src = v.src || s.src;
    parts[k] = { label: v.label, budget: v.preset ? null : _num(v.budget), hard: v.preset ? null : _num(v.hard), preset: !!v.preset, adroast: !!v.adroast, src, url: RULES.source_urls[src] || null, ...(v.note ? { note: v.note } : {}) };
  }
  for (const [k, v] of Object.entries(RULES.specs.adroast.parts)) if (!(p === 'google' && f === 'search' && k.startsWith('creative'))) parts[k] = { label: v.label, budget: v.budget, hard: null, preset: false, adroast: true, src: 'adroast', url: null };
  return { platform: p, format: f, id: `${p}.${f}`, label: s.label, src: s.src, url: RULES.source_urls[s.src] || null, checked: RULES.last_checked, parts };
}
/* Every platform x format x part in the table (the coverage test walks this). */
export function allSpecs() {
  const out = [];
  for (const [p, fmts] of Object.entries(RULES.specs)) {
    if (p === 'adroast') continue;
    for (const f of Object.keys(fmts)) out.push(specFor(p === 'youtube' ? 'youtube' : p, p === 'google' && f === 'search' ? '' : f));
  }
  return out;
}
/* Which fix_kit field carries each spec part (the validator and the gate read this; the coverage test fails when a
   spec part has no field here). Fields are on fix_kit; '[].x' = a key of each item. */
export const PART_FIELDS = {
  intro: ['body'],
  headline: ['bar_headlines', 'headlines', 'ctas'],
  description: ['descriptions', 'description', 'link_description', 'card_descriptions'],
  long_headline: ['long_headlines', 'long_headline'],
  short_description: ['short_description'],
  business_name: ['business_name'],
  path: ['paths', 'display_paths'],
  sitelink_text: ['sitelinks[].text'],
  sitelink_description: ['sitelinks[].description1', 'sitelinks[].description2'],
  callout: ['callouts'],
  cta: ['button_cta'],
  creative_headline: ['creative_headlines'],
  creative_overlay: ['creative_fix.overlay_after'],
  landing_headline: ['landing_page_headline', 'landing_page_headlines'],
  landing_subhead: ['landing_page_subhead', 'landing_page_subheads'],
};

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
  if (/youtube/.test(p)) return 'google_display';
  if (/google/.test(p)) return /display|pmax|performance|demand|discovery|youtube|video/.test(String(format || '').toLowerCase()) ? 'google_display' : 'google_search';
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

export function fixKitLimits(platform, format, opts = {}) {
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
  /* Per format and part (RULES.specs, the single table): the spec's no-truncation budget replaces the profile
     default part by part. Single image / feed / search / display give the same numbers as before. */
  const spec = specFor(platform, format, opts);
  const P = spec.parts;
  const b = (k) => (P[k] && !P[k].preset && typeof P[k].budget === 'number' ? P[k].budget : null);
  out.spec = spec;
  if (b('headline')) { out.headline = b('headline'); if (raw.cta === '@headline' || /headline/.test(String(raw.cta))) out.cta = out.headline; }
  const keepLinkedinBody = spec.platform === 'linkedin' && ['single_image', 'video', 'document'].includes(spec.format);
  if (b('intro') && !keepLinkedinBody) {
    out.body = b('intro'); out.body_hook = Math.min(b('intro'), out.body_hook || b('intro'));
    if (out.body_min && out.body_min >= out.body) delete out.body_min;
  }
  if (!b('intro') && b('description') && key.startsWith('google')) out.body = b('description');
  if (b('description')) out.description = b('description');
  for (const k of ['long_headline', 'short_description', 'business_name', 'path', 'sitelink_text', 'sitelink_description', 'callout']) if (b(k)) out[k] = b(k);
  if (b('cta')) out.button_max = b('cta');
  if (P.cta && !P.cta.preset && b('cta')) out.button_text = true; // a typed CTA label, not a preset list
  if (!P.headline) { out.headline_absent = true; }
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
export function budgetBasisLine(platform, format, opts = {}) {
  const l = fixKitLimits(platform, format, opts);
  const L = RULES.limits;
  if (!['linkedin.single_image', 'meta.feed', 'google.search', 'google.display'].includes(l.spec.id)) {
    const parts = Object.entries(l.spec.parts).filter(([k, v]) => !v.adroast || !/^(creative|landing)/.test(k)).filter(([, v]) => !v.adroast)
      .map(([, v]) => (v.preset ? `${v.label} from the preset list` : `${v.label} ${v.budget}${v.hard && v.hard !== v.budget ? ` (hard max ${v.hard})` : (v.hard ? ' (hard)' : '')}`));
    return `CHARACTER BUDGET (${l.spec.label}: write to the no-truncation length; null hard max = none published): ${parts.join(', ')}. Every line you propose fits the budget of its part; spaces and punctuation count.`;
  }
  if (l.key.startsWith('google')) return `CHARACTER BUDGET (Google, hard: over = the ad will not save): headline ${L.google.headline}, description ${L.google.description}, display path ${L.google.display_path}; spaces and punctuation count, CJK characters count 2.`;
  if (l.key === 'linkedin') return `CHARACTER BUDGET (LinkedIn: write to the no-truncation length, the hard maximum only says what saves): headline under the image ${L.linkedin.headline_truncate} (hard max ${L.linkedin.headline_max}), intro text ${L.linkedin.intro_truncate} before "see more" (hard max ${L.linkedin.intro_max}), description ${L.linkedin.description_truncate} (hard max ${L.linkedin.description_max}). Every title, CTA and image line you propose fits its budget; spaces and punctuation count.`;
  return `CHARACTER BUDGET (Meta: recommended lengths, no published hard maximum, the feed cuts the rest): headline ${l.headline}, primary text ${L.meta.primary_visible} before "see more". Every title, CTA and image line you propose fits its budget; spaces and punctuation count.`;
}

export function fixKitLimitsPrompt(platform, format, opts = {}) {
  const l = fixKitLimits(platform, format, opts);
  const name = { google_search: 'Google SEARCH ad (RSA)', google_display: 'Google DISPLAY / Demand Gen ad', linkedin: 'LinkedIn single image ad', meta: 'Meta (Facebook / Instagram) feed ad' }[l.key]
  const nameFull = ['linkedin.single_image', 'meta.feed', 'google.search', 'google.display'].includes(l.spec.id) ? name : l.spec.label;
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
  return `${budgetBasisLine(platform, format)}\nFIX KIT LIMITS (${nameFull}${l.hard ? ', hard limits: over = rejected' : ', over = cut off in the feed'}): ${parts.join('; ')}. ANGLES: ${fam.includes(' and ') ? `inside ${fam} each family uses` : `${fam} use`} 3 DIFFERENT named angles, and no option repeats or nearly repeats (same key words) any other option of either family or landing_page_headline. No third-party brand, customer, partner, competitor or ranking list in any fix field, rationale, experiment, next step, quick win or disconnect fix.${firm}`;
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
/* The spec parts beyond title / body / ctas / Google descriptions / image lines: link description (LinkedIn, Meta),
   long headline, short description, business name, display paths, sitelinks, callouts. Only what the kit carries.
   [{field, index, text, max, part}] */
export function extraParts(fk, l) {
  const out = [];
  if (!fk || typeof fk !== 'object') return out;
  const t = (x) => (x && typeof x === 'object' ? String(x.text || '') : String(x || ''));
  const add = (field, part, max) => {
    if (!max) return;
    const m = field.match(/^(\w+)\[\]\.(\w+)$/);
    if (m) { (Array.isArray(fk[m[1]]) ? fk[m[1]] : []).forEach((it, i) => { const v = it && typeof it === 'object' ? String(it[m[2]] || '') : ''; if (v) out.push({ field, index: i, text: v, max, part }); }); return; }
    const v = fk[field];
    if (Array.isArray(v)) v.forEach((x, i) => { if (t(x)) out.push({ field, index: i, text: t(x), max, part }); });
    else if (t(v)) out.push({ field, index: null, text: t(v), max, part });
  };
  const google = l.key.startsWith('google');
  for (const f of ['description', 'link_description', 'card_descriptions']) add(f, 'description', l.description);
  if (google && !l.descriptions) add('descriptions', 'description', l.description);
  for (const f of ['long_headlines', 'long_headline']) add(f, 'long_headline', l.long_headline);
  add('short_description', 'short_description', l.short_description);
  add('business_name', 'business_name', l.business_name);
  for (const f of ['paths', 'display_paths']) add(f, 'path', l.path);
  add('sitelinks[].text', 'sitelink_text', l.sitelink_text);
  add('sitelinks[].description1', 'sitelink_description', l.sitelink_description);
  add('sitelinks[].description2', 'sitelink_description', l.sitelink_description);
  add('callouts', 'callout', l.callout);
  return out;
}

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

  // Every other part of the spec that the kit carries (ped-1226: each platform AND each part).
  for (const x of extraParts(fixKit, l)) { len(x.field, x.index, x.text, x.max); brand(x.field, x.index, x.text); editorial(x.field, x.index, x.text); }
  const btn = str(fixKit.button_cta).trim();
  if (l.button_max && btn && adLen(btn, l.key) > l.button_max) out.push({ field: 'button_cta', index: null, rule: 'length', severity: 'hard', len: adLen(btn, l.key), max: l.button_max, text: btn });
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
/* A finished line never ends on these (an article, possessive, conjunction or a preposition that needs its object). Narrower
   than _DANGLE on purpose: "join in", "keep using", "sign up" are complete. */
const _DANGLE_END = /\b(a|an|the|and|or|but|nor|of|to|for|with|without|at|by|from|as|than|your|our|their|its|my|so|that|because|while|which|via|per|is|are|was|were|be|will|can|every|each|any)$/i;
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
/* Which spec part a fix_kit field is, and the platform hard maximum behind its budget (null = none published). */
const FIELD_PART = {};
for (const [part, fields] of Object.entries(PART_FIELDS)) for (const f of fields) if (!FIELD_PART[f]) FIELD_PART[f] = part;
FIELD_PART.ctas = 'written_cta';
FIELD_PART.descriptions = 'description';
function _partOf(field) { return FIELD_PART[field] || field; }
function _hardMax(l, field) {
  const part = _partOf(field);
  const P = (l.spec && l.spec.parts) || {};
  if (part === 'intro' && !P.intro && P.description) return P.description.hard;
  if (part === 'written_cta') return P.headline ? P.headline.hard : null;
  return P[part] ? P[part].hard : null;
}
function _partLabel(l, field) {
  const part = _partOf(field);
  const P = (l.spec && l.spec.parts) || {};
  if (part === 'intro' && !P.intro && P.description) return P.description.label.replace(/ \(.*\)$/, '') + ' (the body)';
  if (part === 'written_cta') return 'Written CTA (copy and creative)';
  return P[part] ? P[part].label : field;
}
export function enforceCharBudget(fk, { platform, format, isVideo = false, rec = null } = {}) {
  if (!fk || typeof fk !== 'object') return null;
  // The live ad's platform wins (ped-1226): a record passed in is resolved, never a guessed default.
  const plat = rec ? (resolvePlatform(rec) || platform) : (canonicalPlatform(platform) || platform);
  const l = fixKitLimits(plat, format, { isVideo });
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
    // over the budget, or a line that ends on a dangling word ("...fits your"): both are a broken line
    const over = arr.map((x) => adLen(txt(x), key) > max || (field !== 'creative_headlines' && _DANGLE_END.test(txt(x).trim().replace(/[.!?]$/, '')) && txt(x).trim().split(/\s+/).length > 1));
    const nOver = over.filter(Boolean).length;
    overBefore += nOver;
    let next = arr;
    if (nOver) {
      const keepIdx = arr.map((_, i) => i).filter((i) => !over[i]);
      if (keepIdx.length) {
        next = keepIdx.map((i) => arr[i]);
        arr.forEach((x, i) => { if (over[i]) fixed.push({ field, index: i, action: 'dropped', reason: adLen(txt(x), key) > max ? 'over_budget' : 'ends_on_a_dangling_word', len: adLen(txt(x), key), max, text: txt(x) }); });
        if (field === 'headlines') for (const side of ['headline_angles', 'headline_whys']) if (Array.isArray(fk[side]) && fk[side].length === arr.length) fk[side] = keepIdx.map((i) => fk[side][i]);
      } else {
        const undangle = (t0) => { let c = t0.trim().replace(/[.!?]$/, ''); while (_DANGLE_END.test(c) && c.includes(' ')) c = c.replace(/\s+\S+$/, '').replace(/[\s,;:]+$/, ''); return c; };
        next = arr.map((x, i) => { const cut = adLen(txt(x), key) > max ? wordFit(txt(x), max, key) : undangle(txt(x)); fixed.push({ field, index: i, action: cut ? 'cut_at_word' : 'emptied', len: adLen(txt(x), key), max, text: txt(x), after: cut }); return setTxt(x, cut); }).filter((x) => txt(x));
      }
      fk[field] = next;
    }
    next.forEach((x, i) => fields.push({ field, index: i, part: _partOf(field), label: _partLabel(l, field), len: adLen(txt(x), key), max, hard_max: _hardMax(l, field) }));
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
      fields.push({ field: 'creative_fix.overlay_after', index: null, part: 'creative_overlay', label: _partLabel(l, 'creative_fix.overlay_after'), len: adLen(fk.creative_fix.overlay_after, key), max: l.creative_overlay, hard_max: null });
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
    fields.push({ field: 'body', index: null, part: 'intro', label: _partLabel(l, 'body'), len: adLen(fk.body, key), max: l.body, hard_max: _hardMax(l, 'body'), ...(l.body_hook ? { visible_before_see_more: l.body_hook } : {}) });
  }
  // Every other part the kit carries (link description, long headline, short description, business name, paths,
  // sitelinks, callouts): a list item over budget is dropped when another fits, else cut at a word; a single field is cut.
  for (const x of extraParts(fk, l)) {
    const n = adLen(x.text, key);
    let finalText = x.text;
    if (n > x.max) {
      overBefore++;
      let cut = wordFit(x.text, x.max, key);
      if (!cut && x.part === 'path') cut = x.text.slice(0, x.max).replace(/[-_/][^-_/]*$/, '') || x.text.slice(0, x.max);
      const m = x.field.match(/^(\w+)\[\]\.(\w+)$/);
      if (m) { fk[m[1]][x.index] = { ...fk[m[1]][x.index], [m[2]]: cut }; }
      else if (x.index === null) fk[x.field] = cut;
      else fk[x.field][x.index] = typeof fk[x.field][x.index] === 'object' ? { ...fk[x.field][x.index], text: cut } : cut;
      fixed.push({ field: x.field, index: x.index, action: cut ? 'cut_at_word' : 'emptied', len: n, max: x.max, text: x.text, after: cut });
      finalText = cut;
    }
    if (!finalText) continue; // emptied: removed from the kit, listed in fixed
    fields.push({ field: x.field, index: x.index, part: x.part, label: _partLabel(l, x.part === 'description' ? 'description' : x.field), len: adLen(finalText, key), max: x.max, hard_max: (l.spec.parts[x.part] || {}).hard ?? null });
  }
  for (const f of ['descriptions', 'callouts', 'paths', 'display_paths']) if (Array.isArray(fk[f])) fk[f] = fk[f].filter((v) => String(v && typeof v === 'object' ? v.text : v || '').trim());
  // The button: a preset label (no count), or a typed label with its own limit (LinkedIn message 20, conversation 25, YouTube 10).
  const btn = String(fk.button_cta || '').trim();
  if (btn && (l.button || l.button_max)) {
    if (l.button_max) {
      if (adLen(btn, key) > l.button_max) { overBefore++; const cut = wordFit(btn, l.button_max, key); fixed.push({ field: 'button_cta', index: null, action: cut ? 'cut_at_word' : 'emptied', len: adLen(btn, key), max: l.button_max, text: btn, after: cut }); fk.button_cta = cut || null; }
      fields.push({ field: 'button_cta', index: null, part: 'cta', label: _partLabel(l, 'button_cta'), len: adLen(fk.button_cta, key), max: l.button_max, hard_max: (l.spec.parts.cta || {}).hard ?? null });
    } else fields.push({ field: 'button_cta', index: null, part: 'cta', label: _partLabel(l, 'button_cta'), len: adLen(btn, key), max: null, hard_max: null, preset: true });
  }
  for (const f of ['landing_page_headline', 'landing_page_subhead']) {
    const t = String(fk[f] || '');
    if (t) fields.push({ field: f, index: null, part: _partOf(f), label: _partLabel(l, f), len: [...t].length, max: f.endsWith('headline') ? l.landing_headline : l.landing_subhead, hard_max: null, rule: 'adroast' });
  }
  if (!familyItems(fk[textField]).length && !(Array.isArray(fk.headlines) && fk.headlines.length)) fk.needs_rewrite = true;
  const adFields = fields.filter((x) => x.rule !== 'adroast');
  const report = {
    platform: key,
    spec: l.spec.id,
    spec_label: l.spec.label,
    source_url: l.spec.url,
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

import crypto from 'node:crypto';
import { anotarJina } from './_jinauso.js';

// Helper (underscore prefix => NOT a Vercel Serverless Function, so it does not count
// against the Hobby 12-function cap). Pulls a company's REAL live LinkedIn ads (with the
// actual creative images) for the "Your Live Ads" dashboard.
//
// Why Jina: LinkedIn's official Ad Library API returns no creative image, and its ad-library
// pages block server reads (Cloudflare 403). Jina Reader (r.jina.ai) renders the public
// ad-library search page through its own proxy pool, gets past the block, and is FREE (no
// key needed; an optional JINA_API_KEY raises rate limits). The rendered HTML carries each
// ad's creative as media.licdn.com URLs (data-delayed-url), which are hotlinkable, plus the
// ad copy and the advertiser. We parse those cards and score them.
//
// Env: JINA_API_KEY (optional, higher limits). ANTHROPIC_API_KEY reused for the gravity score.
//
// Called from api/icp.js (action: 'ads-fetch') so we add no new function. Synchronous:
// one fetch + parse + score, no polling.

// Sonnet 4.6 (not Haiku): it reads non-English creative copy and judges buyer-fit far more
// accurately. How each generation is held to a deterministic answer is in modelParams below.
// Token cost is bounded HARD by scoreAdsCached: only creatives NOT already in the score cache
// are sent to the model, so a re-scored board pays Sonnet vision only for new/changed ads, and
// _downscale caps what a creative's pixels can cost when one does have to be scored.
import { recordUsage } from './_usage.js';
import { JOBS, normalizeJob, isConversionJob, scoreFromDims, cleanDims, rubricPrompt } from './_rubrics.js';
import zlib from 'node:zlib';
import { r2Ready, r2Put, r2Path } from './_r2.js';

// ANTHROPIC_SCORE_MODEL overrides the board scorer ALONE, which is what makes a model comparison
// safe to run in production: ANTHROPIC_ICP_MODEL (kept as a fallback for existing deploys) also
// drives ICP detection in api/icp.js, and a different ICP model writes different ICP text, whose
// hash is part of every score cache key. So flipping that one would re-score boards as their 60-day
// ICP cache turns over, which is the single most expensive thing this product can do. Flip
// ANTHROPIC_SCORE_MODEL to try a scorer, and leave ICP detection where it is.
const SCORE_DEFAULT = 'claude-sonnet-4-6';
// The scorer does NOT inherit the ICP's model. It used to, and that was a trap: pointing the ICP
// at a cheaper model (ANTHROPIC_ICP_MODEL, the var that exists precisely to try one) also moved
// the model that writes the board's scores, silently, without touching SCORE_NS. So scores from
// two different models landed in the SAME cache key with no way to tell which wrote which. The
// two are now chosen independently (2026-11-19).
const SCORE_MODEL = process.env.ANTHROPIC_SCORE_MODEL || SCORE_DEFAULT;
// Suffix for the score cache namespace: empty unless a scorer is being tried on purpose. Comparing
// against SCORE_DEFAULT, not against the var being set at all (2026-11-18): the only way to try
// another ICP model without dragging the scorer along is to PIN the scorer, and pinning it to the
// model it already runs meant setting ANTHROPIC_SCORE_MODEL=claude-sonnet-4-6, which used to add a
// suffix and orphan every score already paid for. Pinning the current model is now a no-op on the
// cache, which is what makes an ICP-model test affordable.
const SCORE_NS = (process.env.ANTHROPIC_SCORE_MODEL && process.env.ANTHROPIC_SCORE_MODEL !== SCORE_DEFAULT) ? ':' + String(process.env.ANTHROPIC_SCORE_MODEL).replace(/[^a-z0-9]+/gi, '') : '';

// One compact line per Anthropic call so prompt-cache hits can be checked in Vercel runtime logs
// (grep "[claude-usage]"). in = uncached input, cw = cache write, cr = cache read. Never throws.
export function logClaudeUsage(site, model, data, extra) {
  try {
    const u = (data && data.usage) || null;
    if (!u) return;
    recordUsage(site, model, u);
    const cc = u.cache_creation || {};
    console.log('[claude-usage] site=' + site + ' model=' + model + ' in=' + (u.input_tokens || 0) + ' cw=' + (u.cache_creation_input_tokens || 0) + (cc.ephemeral_1h_input_tokens ? ' cw1h=' + cc.ephemeral_1h_input_tokens : '') + ' cr=' + (u.cache_read_input_tokens || 0) + ' out=' + (u.output_tokens || 0) + ' stop=' + ((data && data.stop_reason) || '') + (extra ? ' ' + extra : ''));
  } catch (e) { /* logging only */ }
}

function decodeHtml(s) {
  return (s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&hellip;/g, '…').replace(/&#x27;/g, "'");
}
function stripTags(s) { return (s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); }
function norm(s) { return (s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Homonym guard. An ad-library search by NAME (LinkedIn accountOwner, Google domain, Meta
// search_terms) can return ads from OTHER companies that share the name: searching "Chaos" (the 3D
// render company, chaos.com) pulls in "Fogo de Chao", a Brazilian steakhouse. Keep only ads whose
// advertiser matches the target company/domain token; if none match but a SINGLE advertiser owns the
// whole result, keep all (a person or agency account that does not contain the brand, e.g.
// semgrep.dev -> "Pablo Estrada"); else (several advertisers, none match) we cannot identify the
// company's own ads, so keep none rather than show a stranger's ads. `extraToks` lets a caller add
// resolved identities (e.g. a LinkedIn company slug) as extra accepted tokens.
export function ownedByAdvertiser(ads, { domain = '', company = '', extraToks = [], strict = false } = {}) {
  const nn = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const wordsOf = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // >= 3, not 4: a 3-letter brand ("Wiz", "Box") would otherwise yield no token, so the fuzzy
  // accountOwner search's strangers (an airline-hiring or wholesale ad under "Wiz") passed through
  // unfiltered. Matching is whole-word (below), so a 3-char token stays safe from substring noise.
  const domBase = nn(String(domain).replace(/\.[a-z.]+$/i, ''));
  const toks = [domBase, nn(company), ...extraToks.map(nn)].filter(t => t && t.length >= 3);
  if (!toks.length) return ads; // nothing to match on, don't over-filter
  // HOMONYM GUARD (runs first): the ad-library search matches NAME, so a different company sharing the
  // name slips in (two "Fluency"s). Some cards expose the advertiser's LinkedIn company slug
  // (/company/<vanity>). When the board's domain clearly identifies ONE slug as the owner, drop cards
  // whose slug belongs to a DIFFERENT company. Only drops cards with an explicit, conflicting slug;
  // cards with no slug are kept (they belong to the dominant real advertiser). Safe no-op otherwise.
  const slugHit = (s) => s && domBase && (s === domBase || (domBase.length >= 5 && (s.includes(domBase) || domBase.includes(s))));
  const ownerSlug = ads.map(a => nn(a.vanity)).find(slugHit);
  if (ownerSlug) {
    const kept = ads.filter(a => { const s = nn(a.vanity); return !s || s === ownerSlug || slugHit(s); });
    if (kept.length) ads = kept;
  }
  // Match by WHOLE WORD, not substring: a name search returns near-names (searching "Vanta" pulls
  // "Vantage", "VantaSec"; "Miro" pulls "Mirolin", "Miroslava") that a substring test would wrongly
  // keep. Own it only if a whole word of the advertiser equals the token, the collapsed name equals
  // the token exactly, or (for a long token >= 6 chars, safe from short-name collisions) the token
  // appears glued inside the collapsed name. That keeps sub-brands ("Chaos Cylindo", "Vanta
  // Incorporated", "Notion Labs Japan") while dropping the homonyms.
  // Partners and agencies put the brand in their own page name ("HubSpot Platinum Partner",
  // "MAN Digital: HubSpot & RevOps Agency", "Onward | Atlassian Partner of the Year 2026"), so the
  // whole-word match let their ads into the brand's board. Their ads are not the brand's ads.
  const PARTNER_PAGE = /\b(partner|partners|agency|agencia|agentur|reseller|consulting|consultancy)\b/i;
  const nameMatches = (adv) => {
    const aw = wordsOf(adv);
    const ac = aw.join('');
    if (!ac) return false;
    if (PARTNER_PAGE.test(String(adv || '')) && !toks.some(t => ac === t)) return false;
    return toks.some(t => aw.includes(t) || ac === t || (t.length >= 6 && (ac.includes(t) || t.includes(ac))));
  };
  const owned = ads.filter(a => nameMatches(a.advertiser));
  if (owned.length) return owned;
  const distinct = new Set(ads.map(a => nn(a.advertiser))).size;
  return (distinct <= 1 && !strict) ? ads : []; // strict: a lone advertiser isn't enough, the name must match
}

// Same guard, run PER PLATFORM. Each source identifies the company differently: LinkedIn by page
// name, Google by landing DOMAIN (the advertiser is the legal entity, often a name that has nothing
// to do with the brand, e.g. RepMove's Google ads run under its holding company). On a mixed list
// the name match from LinkedIn made ownedByAdvertiser return ONLY the matching LinkedIn ads, so the
// Google ads vanished from the board as soon as LinkedIn finished loading (RepMove, 4 nov 2026).
export function ownedPerPlatform(ads, opts = {}) {
  if (!Array.isArray(ads)) return ads;
  const groups = new Map();
  for (const a of ads) { const p = (a && a.plat) || ''; if (!groups.has(p)) groups.set(p, []); groups.get(p).push(a); }
  const keep = new Set();
  for (const [, g] of groups) for (const a of ownedByAdvertiser(g, opts)) keep.add(a);
  return ads.filter(a => keep.has(a)); // keep the original order
}

// LinkedIn's accountOwner search wants the page name as LinkedIn spells it. When the site gives no
// clean company name the board falls back to the domain stem ("Onitsecurity"), which matches no
// page, while "Onit Security" returns the company's live ads. Split a glued stem at a common
// company-name word so the search has a second try. Returns [] when there is nothing to split.
const NAME_WORDS = ['security', 'cyber', 'labs', 'lab', 'software', 'systems', 'technologies', 'technology', 'tech', 'cloud', 'data', 'analytics', 'networks', 'network', 'solutions', 'digital', 'media', 'health', 'group', 'ai', 'hq', 'app', 'apps', 'io', 'online', 'global', 'marketing', 'sales', 'finance', 'pay', 'capital', 'partners', 'studio', 'works', 'hub', 'ops', 'insights', 'intelligence', 'robotics', 'bio', 'energy', 'logistics', 'legal', 'learning', 'commerce', 'connect', 'platform', 'agency'];
export function linkedInNameVariants(company, domain = '') {
  const out = [];
  const add = (s) => { s = String(s || '').trim(); if (s && !out.some(x => x.toLowerCase() === s.toLowerCase())) out.push(s); };
  const name = String(company || '').trim();
  const stem = String(domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('.')[0];
  for (const base of [name, stem]) {
    if (!base || /\s/.test(base)) continue;
    // camelCase first ("OnitSecurity" -> "Onit Security")
    const camel = base.replace(/([a-z])([A-Z])/g, '$1 $2');
    if (camel !== base) add(camel);
    const lc = base.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const w of NAME_WORDS) {
      if (lc.length > w.length + 2 && lc.endsWith(w)) {
        const head = lc.slice(0, lc.length - w.length);
        const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
        add(cap(head) + ' ' + (w.length <= 2 ? w.toUpperCase() : cap(w)));
        break;
      }
    }
  }
  return out.filter(v => v.toLowerCase() !== name.toLowerCase());
}

// Parse the rendered ad-library search HTML into ad cards. Each preview card contains the
// advertiser name (a font-bold div), the body copy (commentary__content), and a content
// image anchor (/ad-library/detail/{id}) whose <img data-delayed-url> is the real creative
// and whose alt is the headline. We anchor on that image link and read back for the rest.
function parseAdCards(html, company) {
  const out = [];
  const seen = new Set();
  // Each ad card is a <li class="search-result-item ...">...</li>. LinkedIn changed the
  // ad-library markup (the old `ad_library_ad_preview_content_image` anchor no longer exists),
  // which silently cut every board down to the one card that happened to still match. So we now
  // split on the card boundary and read each block independently, which is robust to the exact
  // class names and captures image, video and status-update creatives alike.
  const blocks = html.split('<li class="search-result-item');
  for (let bi = 1; bi < blocks.length; bi++) {
    const block = blocks[bi].split('</li>')[0];
    const idM = block.match(/\/ad-library\/detail\/(\d+)/);
    if (!idM) continue;
    const id = idM[1];
    if (seen.has(id)) continue;
    seen.add(id);
    // advertiser (and creative type) from the card's aria-label: "Otter.ai, Video Ad, View details"
    const aria = block.match(/aria-label="([^"]+?),\s*([^",]+),\s*View details"/);
    const advertiser = aria ? decodeHtml(aria[1]).trim() : '';
    // Is this a VIDEO ad? We only ever capture its poster/thumbnail (one frame, often a logo/intro
    // card), never the video itself, so the scorer must be told not to judge the still as the whole ad.
    const _ctype = (block.match(/data-creative-type="([^"]*)"/) || [])[1] || '';
    const isVideo = /video/i.test(_ctype) || /\bvideo\b/i.test((aria && aria[2]) || '');
    // body copy
    const bod = block.match(/commentary__content[^>]*>([\s\S]*?)<\/p>/);
    const body = bod ? decodeHtml(stripTags(bod[1])).trim() : '';
    // real creative image: the first media.licdn image that is NOT the advertiser's company logo
    // (video ads carry a thumbnail, image ads the creative; both live on media.licdn.com).
    let img = null;
    const imgRe = /(?:data-delayed-url|src)="(https:\/\/media\.licdn\.com\/[^"]+)"/g;
    let im;
    while ((im = imgRe.exec(block))) {
      // Skip the card's IDENTITY image, not just the company logo: thought-leader ads front a
      // person, whose avatar (profile-displayphoto / profile-framedphoto) is a media.licdn image
      // too. Taking it showed a headshot instead of the real creative (the video thumbnail).
      if (/company-logo|profile-displayphoto|profile-framedphoto/.test(im[1])) continue;
      img = decodeHtml(im[1]);
      break;
    }
    // headline: an <img alt> that isn't a logo's alt OR a generic auto-generated placeholder.
    // LinkedIn stamps content-less alts like "Ad image", "member logo" or "Image" on cards where the
    // real creative/copy lives elsewhere (a video poster, an end card). Taking one as the headline fed
    // the scorer a fake copy line ("Ad image") over a logo image and it scored the ad 1 "just a logo,
    // nothing to communicate" - a false negative on the advertiser's own board. Reject those so the
    // headline stays empty and the no-copy capture is caught downstream instead of mis-scored.
    let headline = '';
    // Junk alt text LinkedIn stamps when there's no real headline: bare logos/placeholders, AND the
    // auto-generated creative-TYPE descriptors that end in "Ad" ("Image Ad", "Video Ad", "Carousel Ad",
    // "<Brand> Document Ad"...). Taking one as the headline made the card describe the creative instead
    // of reading it (Terra, Evaluate), so reject them and let the no-copy capture be caught downstream.
    const JUNK_ALT = /^(?:(?:advertiser|company|member)\s+)?logo$|^(?:ad|ad image|image|photo|feed ?image)$|\b(?:image|video|carousel|document|event|single image|text|dynamic|spotlight|sponsored|promoted)\s+ad$/i;
    const altRe = /<img[^>]*\balt="([^"]*)"/g;
    let am;
    while ((am = altRe.exec(block))) {
      const a = decodeHtml(am[1]).trim();
      if (a && !JUNK_ALT.test(a)) { headline = a; break; }
    }
    // Advertiser's LinkedIn company slug (/company/<vanity>), when the card exposes it. Not every card
    // carries it, but when present it pins the ad to a SPECIFIC company page, which lets us drop a
    // same-named DIFFERENT company's ads that the name-only search pulled in (homonym contamination).
    const vanity = (block.match(/\/company\/([a-z0-9][a-z0-9\-]{1,})/) || [])[1] || '';
    // Thought-leader ad: the card fronts a PERSON (their profile photo is the identity image), and
    // LinkedIn only runs these for awareness/engagement, so the scorer must not read it as a demo pitch.
    const isTL = /profile-displayphoto|profile-framedphoto/.test(block);
    out.push({ id, advertiser, headline, body, img, isVideo, isTL, vanity });
  }
  // Collapse repeats so the board shows distinct ads, not the same one many times:
  //  (1) the SAME creative reused across campaigns -> dedupe by image (then headline / id);
  //  (2) a TEMPLATE CAMPAIGN -> one ad personalized per target brand ("Hey Nike...", "Hey Lowe's...",
  //      each with its own image), which by (1) never collapses and floods the board with near-identical
  //      cards that also score inconsistently. We detect it by normalizing the body (stripping the
  //      leading "Hey <brand> 👋" greeting + trailing truncation) and collapse a group ONLY when 3+ ads
  //      share that signature, so a normal 2-image A/B test is never merged.
  const normBody = (b) => String(b || '').replace(/\s+/g, ' ').trim().toLowerCase()
    .replace(/^(?:hey|hi|hello|hola|bonjour|hallo)\b[^.!?]{0,40}?(?:👋|,|:)\s*/u, '')
    .replace(/[…\.\s]+$/, '').slice(0, 80); // PREFIX only: the ad-library preview truncates each brand's body at a different point (a longer brand name shifts the cut), so compare the shared opening, not the divergent tail
  const txtKey = (a) => { const nb = normBody(a.body); return nb.length >= 25 ? ('t|' + String(a.headline || '').toLowerCase().trim() + '|' + nb) : null; };
  const txtCount = {};
  for (const a of out) { const t = txtKey(a); if (t) txtCount[t] = (txtCount[t] || 0) + 1; }
  // A template group is NOT dropped here: each variant carries its own image and the scorer reads
  // the image, so the variants legitimately score differently (Outset: the same 'Hey <brand>' copy
  // scored 5 on one brand's image and 8 on another). Keeping only the FIRST variant before scoring
  // hid the 5s and left an 8 as the board's 'fix first'. So every variant is kept and tagged with
  // `tpl` (the group signature); collapseTemplateGroups() folds each group to its LOWEST-scored
  // variant AFTER scoring, so the board still shows one card per campaign, and it's the worst one.
  const uniq = [];
  const seenKey = new Set();
  for (const a of out) {
    const t = txtKey(a);
    const k = (a.img ? a.img.split('?')[0] : '') || (a.headline || '') || a.id;
    if (seenKey.has(k)) continue;
    seenKey.add(k);
    if (t && txtCount[t] >= 3) a.tpl = t;
    uniq.push(a);
  }
  // We query by accountOwner (advertiser), so every returned card already belongs to the
  // company; no name filtering needed (and thought-leader ads show a person in the byline).
  return uniq.map(a => ({
    plat: 'LinkedIn',
    head: a.headline || (a.body || '').slice(0, 80) || '(untitled ad)',
    body: a.body || '',
    img: a.img,                 // real creative image (media.licdn.com), or null for text ads
    cta: null,
    ctaUrl: null,
    dom: null,
    advertiser: a.advertiser || null,
    vanity: a.vanity || null,   // advertiser's LinkedIn company slug, when the card exposed it (homonym guard)
    isVideo: !!a.isVideo,       // true = we only have a thumbnail/poster frame, not the full video
    tl: !!a.isTL,               // thought-leader ad (person-fronted), see parseAdCards
    doc: /document-cover-images/.test(String(a.img || '')), // LinkedIn document ad (its cover is the creative)
    detailUrl: 'https://www.linkedin.com/ad-library/detail/' + a.id,
    adId: a.id,
    tpl: a.tpl || null,         // template-campaign group signature (see collapseTemplateGroups)
  }));
}

// Fold each template-campaign group (ads tagged with the same `tpl` in parseAdCards) into ONE card:
// its LOWEST-scored real variant, so the board's 'fix first' is the genuinely worst ad, never a
// better-scoring sibling. Brand/culture verdicts and capture failures are skipped as the pick (same
// rule that keeps them off the board, Leadfeeder) unless the whole group is like that. Run it only on
// SCORED output: unscored variants are ignored while scored ones exist (progressive scoring).
const _BRAND_VERDICT = /\bnot a (direct )?demand[\s-]?gen\b|\bbrand \/ culture post\b|\bbrand or culture post\b/i;
export function collapseTemplateGroups(ads) {
  if (!Array.isArray(ads)) return ads;
  const groups = {};
  for (const a of ads) if (a && a.tpl) (groups[a.tpl] = groups[a.tpl] || []).push(a);
  const pick = {};
  for (const k of Object.keys(groups)) {
    const g = groups[k];
    const scored = g.filter(a => typeof a.score === 'number');
    // Pick from conversion ads (the ones a 'fix first' is about); rows cached before the taxonomy carry
    // no `conversion`, so they fall back to the old brand-verdict test.
    const real = scored.filter(a => a.flag !== 'capture_fail' && (typeof a.conversion === 'boolean' ? a.conversion : (a.fit !== false && !_BRAND_VERDICT.test(String(a.verdict || '')))));
    const pool = real.length ? real : (scored.length ? scored : g);
    const best = pool.reduce((m, a) => ((typeof a.score === 'number' ? a.score : 99) < (typeof m.score === 'number' ? m.score : 99) ? a : m), pool[0]);
    pick[k] = { ...best, variants: g.length };
  }
  const out = [];
  const done = new Set();
  for (const a of ads) {
    if (!a || !a.tpl) { out.push(a); continue; }
    if (done.has(a.tpl)) continue;
    done.add(a.tpl);
    out.push(pick[a.tpl]);
  }
  return out;
}

// One Sonnet 4.6 vision call scores the whole set: 1-10 fit-to-ICP + a diagnosis verdict (what is off
// and WHY it loses the buyer, no fix; the fix is reserved for the full roast).
// Multimodal: each ad contributes a text line AND (capped) its creative image, because the
// copy that sells the ad usually lives ON the creative, and Google image ads carry no
// separate text at all. Images are passed as URL sources (Anthropic fetches them), so we
// don't download them here. Best-effort; any failure returns the ads unscored.
// Sampling and thinking differ by model generation, and both scorer models are switchable by env
// (ANTHROPIC_SCORE_MODEL / ANTHROPIC_KIND_MODEL) so one can be tried without a code change. Claude 4.x
// accepts temperature, which is how the board got its determinism. Every 5.x model returns a 400 on
// a non-default sampling parameter AND runs adaptive thinking by default, which would quietly bill
// reasoning tokens on a scoring call that does not need any. So: temperature 0 on 4.x, thinking off
// on 5.x. Sonnet 5.5 is the exception that rejects "disabled" and wants "between_tools" instead.
export function modelParams(model) {
  const m = String(model || '');
  if (/-4-\d/.test(m)) return { temperature: 0 };
  if (/sonnet-5-5/.test(m)) return { thinking: { type: 'between_tools' } };
  return { thinking: { type: 'disabled' } };
}

// Creative images are about 85% of the scorer's input tokens, and vision is billed by pixel area
// (roughly width * height / 750), so a creative's ORIGINAL size is paid again on every score. Ads
// are built to be read in a feed a few hundred pixels wide, so 800px on the long edge keeps the
// headline and CTA legible, which the OCR rule depends on, while cutting a 1200x627 creative from
// about 1000 image tokens to about 450. This also makes the two scorer models comparable: Sonnet 5
// keeps vision up to 2576px where Sonnet 4.6 stops at 1568px, so without a cap of our own the newer
// model would be charged MORE for the same creative. Raise ANTHROPIC_IMG_MAX_EDGE if OCR ever starts
// missing small print. sharp is imported lazily and EVERY failure falls back to the original bytes,
// so a missing or broken dependency costs tokens, never a board that cannot be scored.
const IMG_MAX_EDGE = Math.max(320, Number(process.env.ANTHROPIC_IMG_MAX_EDGE) || 800);
const IMG_HARD_BYTES = 12_000_000; // sanity bound on what we pull into a function's memory
let _sharp; // undefined = not tried yet, null = unavailable
async function _downscale(buf, ct) {
  try {
    if (_sharp === undefined) {
      try { _sharp = (await import('sharp')).default; }
      catch (e) { _sharp = null; console.log('[adscore] sharp unavailable, creatives go at full size:', e.message); }
    }
    if (!_sharp) return { buf, ct };
    const img = _sharp(buf, { animated: false, failOn: 'none' });
    const md = await img.metadata();
    if (!md || !md.width || !md.height) return { buf, ct };
    if (Math.max(md.width, md.height) <= IMG_MAX_EDGE) return { buf, ct };
    // Vision is billed by PIXELS, not by file weight, so quality 88 is free and keeps small print
    // readable. Transparency has to be flattened onto white first: a logo PNG with a transparent
    // background and dark text would otherwise come out as dark text on JPEG black, unreadable,
    // and the OCR rule would read the creative as having no copy at all.
    let pipe = img.resize({ width: IMG_MAX_EDGE, height: IMG_MAX_EDGE, fit: 'inside', withoutEnlargement: true });
    if (md.hasAlpha) pipe = pipe.flatten({ background: '#ffffff' });
    const out = await pipe.jpeg({ quality: 88 }).toBuffer();
    // Keep the resized version even when it weighs MORE than the original: we only get here with
    // the pixel count genuinely reduced, and pixels are what is billed. LinkedIn's CDN serves
    // byte-small WebP at full pixel size, which a weight comparison would have kept at full cost.
    if (!out || !out.length || out.length > IMG_HARD_BYTES) return { buf, ct };
    return { buf: out, ct: 'image/jpeg' };
  } catch (e) { return { buf, ct }; }
}

// Fetch a creative and return it as a base64 image block. Anthropic's own URL-image fetch
// silently fails for many ad CDNs (tpc.googlesyndication.com in particular), which made the
// model score image-only ads "no copy, cannot evaluate" = a bogus 1. Fetching server-side
// (same path the /api/icp?img= proxy uses) and sending base64 GUARANTEES the model sees the
// creative, so image-only Google ads get judged on the copy printed on them.
async function _fetchImgB64(url) {
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 8000);
    let r;
    try {
      r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36', Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' } });
    } finally { clearTimeout(t); }
    /* MUERTO, no "no pude": el servidor del anunciante contesto y dijo que esa imagen no esta
       (404/403/410). Anthropic va a pedir la MISMA URL publica y va a recibir lo mismo, asi que
       pasarsela no es un segundo intento, es garantizar un `invalid_request_error` que mata el
       pedido COMPLETO, con los otros creativos adentro. Medido el 18 nov 2026: 2 de 28 pedidos del
       lote volvieron "Unable to download the file" y sus boards se puntuaron en vivo a precio
       entero. Un timeout o un error de red si merecen el reintento por URL, porque pueden ser
       nuestros; un 404 no. El creativo sin imagen sigue el camino que ya existe: si tampoco tiene
       copy, parseScoreText lo marca como fallo de captura y isJunkCreative lo saca del board. */
    if (!r.ok) return 'muerto';
    let ct = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (ct === 'image/jpg') ct = 'image/jpeg';
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) return 'muerto'; // contesto 200 con cero bytes: no hay imagen que bajar
    if (buf.length > IMG_HARD_BYTES) return null;
    // Trust the BYTES, not the header. Google (simgad) sometimes serves a real PNG/JPEG with a
    // missing or generic content-type (octet-stream), so a strict header check dropped a valid
    // creative -> the ad reached the scorer with empty copy and no image and got scored "broken" (a
    // false 2 on the prospect's own ad). Sniff the magic bytes and use them when the header isn't a
    // type Anthropic's vision accepts (png/jpeg/gif/webp).
    const sniff = (b) => {
      if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
      if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
      if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
      if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
      return null;
    };
    // The bytes win even when the header names a valid type: LinkedIn served a PNG labeled image/jpeg
    // (Superwise, 2026-10-29) and Anthropic rejected the WHOLE batch over that one image.
    const m = sniff(buf);
    if (m) ct = m;
    else if (!/^image\/(png|jpe?g|gif|webp)$/.test(ct)) return null;
    const small = await _downscale(buf, ct);
    // Nothing was resized (no sharp, or already small enough). The old 4MB guard still applies in
    // that case: sending a huge base64 payload is worse than letting Anthropic fetch the URL.
    if (small.buf === buf && buf.length > 4_000_000) return null;
    return { media_type: small.ct, data: small.buf.toString('base64') };
  } catch (e) { return null; }
}

// Preview artifacts that are never the advertiser's defect (see NOT A DEFECT in the prompt).
// Belt and braces: the prompt forbids them, this removes any chip that slips through anyway.
const ARTIFACT_TAG = /truncat|cut ?off|incomplete|placeholder|dynamic|language|translat|locali[sz]/i;
const stripCut = (s) => String(s || '').replace(/(\s*(\u2026|\.{3}))+\s*$/, '').trim();
// The verdict can still mention the cut in passing when the copy is rendered INSIDE the
// creative image (a Google text ad captured as a picture), where stripCut can't reach it
// (Greenly "...than the truncated body", Stream.security "...and the sitelinks are truncated").
// Drop just that clause at read time, for cached and fresh scores alike. A verdict that is
// ONLY about the cut is left as is: there is nothing true to replace it with.
const CONJ = 'and|but|though|although|while|yet|with|plus';
const ARTIFACT_CLAUSE = new RegExp('\\s*,?\\s*\\b(?:' + CONJ + ')\\b(?:(?!\\b(?:' + CONJ + ')\\b)[^,.;])*?\\b(?:truncat\\w*|cut ?off|incomplete)\\b[^,.;]*', 'gi');
function cleanVerdict(v) {
  if (!v) return v;
  const out = String(v).replace(ARTIFACT_CLAUSE, '').replace(/\s+([.,;])/g, '$1').replace(/[,;]\s*$/, '').trim();
  if (out.split(/\s+/).length < 4) return v;
  return /[.!?]$/.test(out) ? out : out + '.';
}

// Text the scorer READ off a Google image creative (head/body), cleaned. Only ever used when the
// pulled ad had no copy of its own, so a LinkedIn/Meta ad keeps its real text.
const _ocr = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 300);
// A title that DESCRIBES the ad ("CDP Starter Kit Display Ad", "M365 Management Tool Ad") instead of
// quoting it. The prompt forbids it; this is the belt and braces, so a described title never becomes
// the ad's headline on the board (a prospect would see copy they never wrote).
const DESCRIBED_TITLE = /\bad\s*$|\b(display|banner|image) creative\s*$|^(ad|sponsored|promoted)?\s*(image|photo|graphic|logo|picture)s?$/i;
const _ownWords = (v) => { const s = String(v || '').trim(); return s && !DESCRIBED_TITLE.test(s) ? s : ''; };

// The exact Anthropic request scoreAds sends for `ads`, split out so the Batch API path (see
// prescorePrepare) can ship the SAME prompt, the same images and the same parameters: one place owns
// the scorer's prompt, so a rubric bump can never leave the batch and the live call out of sync.
// Returns { params, hadImg }: params is the /v1/messages body, hadImg[i] says whether ad i went as base64.
export async function buildScoreRequest(ads, icp, { ttl = '5m', model = SCORE_MODEL } = {}) {
  const IMG_CAP = 14; // bound the vision tokens per board load
  // Pre-fetch the creatives (parallel, server-side) as base64 so the model actually sees them.
  const toFetch = [];
  for (let i = 0; i < ads.length && toFetch.length < IMG_CAP; i++) {
    if (ads[i].img && /^https:\/\//i.test(ads[i].img)) toFetch.push(i);
  }
  const b64s = await Promise.all(toFetch.map(i => _fetchImgB64(ads[i].img)));
  const imgByIdx = {};
  const muerto = new Set(); // la URL contesto 404/403/410 o cero bytes: no se la ofrecemos a Anthropic
  toFetch.forEach((i, k) => {
    if (b64s[k] === 'muerto') muerto.add(i);
    else if (b64s[k]) imgByIdx[i] = b64s[k];
  });
  if (muerto.size) console.warn('[buildScoreRequest] ' + muerto.size + ' creativo(s) con imagen caida, van sin imagen');

  const lines = [];
  const content = [{ type: 'text', text: '' }]; // header filled in after the loop
  for (let i = 0; i < ads.length; i++) {
    const a = ads[i];
    // The ad library cuts copy with a trailing ellipsis; the live ad is complete. The prompt
    // says never to flag truncation, but the model still did (Infiterra, 2026-09-20: "Truncated
    // Body", scored 6). Strip the cut marker so it never SEES a truncation to complain about.
    lines.push(`#${i} [${a.plat}]${a.isVideo ? ' [VIDEO AD - only a still thumbnail is shown below, NOT the full video]' : ''}${(a.doc || /document-cover-images/.test(String(a.img || ''))) ? ' [DOCUMENT AD]' : ''}${a.tl ? ' [THOUGHT-LEADER AD - fronted by a person]' : ''} advertiser="${(a.advertiser || '').slice(0, 60)}" headline="${stripCut(a.head).slice(0, 140)}" body="${stripCut(a.body).slice(0, 220)}"`);
    const imgLabel = a.isVideo ? `Thumbnail (one still frame) of VIDEO ad #${i}: this is NOT the full video, often just an intro/logo frame:` : `Creative image for ad #${i}:`;
    if (imgByIdx[i]) {
      content.push({ type: 'text', text: imgLabel });
      content.push({ type: 'image', source: { type: 'base64', media_type: imgByIdx[i].media_type, data: imgByIdx[i].data } });
    } else if (a.img && /^https:\/\//i.test(a.img) && !muerto.has(i)) {
      // Fallback: couldn't fetch it ourselves, let Anthropic try the URL.
      content.push({ type: 'text', text: imgLabel });
      content.push({ type: 'image', source: { type: 'url', url: a.img } });
    }
  }
  content[0].text = `ICP: ${icp}\n\nClassify each ad's JOB and score it 1-10 on that job's dimensions for its intended reader (1 = fails its job, 10 = excellent). This ICP is the primary buyer; buyer-fit to it is scored only for direct-conversion ads. Several ads include their creative image below; READ the copy/text rendered on each creative and judge it as the ad's copy. Ads:\n${lines.join('\n')}`;
  const sys = `You are a B2B ad auditor. Return ONLY a JSON array, one object per ad index (include EVERY index you are given, none skipped), shape: {"i":0,"score":5,"title":"3 to 6 word name for the ad","verdict":"one short diagnosis line","tags":["2 to 4 short labels"],"job":"demand_gen|lead_magnet|content|brand|social_proof|launch|comparison|event|talent","audience_kind":"primary|secondary|segment|localized","audience":"who this ad is actually for, a short phrase","content_kind":"product_led|educational|search_traffic (content only)","dims":{"dimension_key":6},"evidence":"at most 6 words, quoted from the ad, that mark its job and reader","flag":"OMIT normally; set to \"capture_fail\" ONLY when what was captured is NOT the advertiser's real ad, per the CAPTURE ARTIFACT rule below"}. The job, audience_kind, audience, dims and evidence fields are REQUIRED on every scored row and are set per the PURPOSE BEFORE FIT rule and the AD TAXONOMY below. The title names the ad in a list using the ad's OWN words (its headline or the main line printed on the creative, shortened if needed), under 6 words, no trailing period. NEVER describe the ad instead of quoting it: no invented category labels and never end the title with "Ad", "Display Ad", "Banner" or "Creative" (WRONG: "CDP Starter Kit Display Ad", "M365 Management Tool Ad"; RIGHT: "CDP Starter Kit", "Microsoft 365 management tool").

READ THE CREATIVE (OCR): when an ad's text line has an EMPTY headline AND an EMPTY body (Google image ads come this way), its copy exists only on the creative image. For those ads ONLY, also return "head" = the ad's headline (the most prominent line of ad copy) and "body" = the rest of its ad copy (description, offer, CTA text), both transcribed VERBATIM from the image, exactly as printed: no paraphrase, no summary, no description of the visual. Leave out the advertiser name, the display URL/domain and UI chrome ("Sponsored", menus, the logo). Use "" for body when only one line of copy exists. Omit "head"/"body" for ads whose text line already has copy. If such an ad's creative has NO readable ad copy at all (pure imagery or illustration, nothing to read besides at most a logo or brand name), do NOT invent a title or copy and do NOT judge it: return {"i":N,"textless":true,"score":null,"title":"","verdict":"","tags":[]} so it is shown unscored and left out of every average (a capture artifact per the CAPTURE ARTIFACT rule still takes "flag" instead). The verdict is ONE short scannable line (max ~10 words) naming the single biggest reason this ad wins or loses the intended buyer: a diagnosis, not a prescription. Do NOT write a paragraph, and do NOT include a fix or an instruction verb (add, make, change, use, swap, put, rewrite); the fix is delivered separately in the full roast. The tags are 2 to 4 VERY short labels (1 to 3 words each, Title Case, no punctuation) that name the specific levers behind the score, so the reader scans them like chips: for a weak ad the missing/broken levers (e.g. "No proof", "Generic hook", "No differentiator", "Weak CTA", "Vague offer", "Wrong buyer"); for a strong ad what it does well (e.g. "Sharp hook", "Clear proof", "Strong CTA"). Base everything on the ad's actual copy (from the text line and, when present, the words on its creative image).

SCORING SCALE (calibrate consistently, the SAME ad must always land on the same score, do NOT cluster at 0-1 or 9-10):
1-3 = actively hurting the click (severe ICP mismatch, no clear value, confusing).
4-6 = generic / average, where MOST real ads land (understandable but forgettable, weak proof or CTA).
7-8 = solid (clear ICP fit, specific value, a real reason to click).
9-10 = best-in-class (sharp hook, strong proof, unmistakable CTA).
An image-only ad with a readable value proposition is NOT a 1: judge the copy shown on the creative. Only score 1-2 when the ad is genuinely broken or badly mismatched to the ICP.

VIDEO ADS: some ads are marked [VIDEO AD] and you are shown ONLY a still thumbnail (one frame, usually an intro or logo card), NEVER the full video. Do NOT judge a video ad as if that still frame is the whole ad. NEVER say "logo-only", "just a logo", "static", "no imagery/visuals", or fault it for lacking a scene, motion, or product shots, and keep the thumbnail out of the verdict and tags. Score a video ad on its COPY and ICP fit only, treating the visual as a video you cannot watch. A logo or intro thumbnail is NORMAL for a video, never a capture_fail.

BLANK / EMPTY CREATIVE: if a creative is a blank or collapsed ad slot with NO visible content (a solid or empty image, no text, no logo, no offer), do NOT invent content or a verdict for it. Set title EXACTLY to "Blank ad", score 1, verdict "Empty ad slot, nothing to show." These are filtered out of the board, so a clean canonical title matters.

CAPTURE ARTIFACT (OUR problem, NOT the advertiser's ad): sometimes what was captured is not the real ad but an artifact of scraping the ad library or of how it renders a preview. When you see one of these, set "flag":"capture_fail" and do NOT judge it as the advertiser's ad (still return the row: score 5, a short neutral title, verdict "Capture issue on our side, not the advertiser's ad."). It must NEVER be shown to the advertiser as their broken ad. Treat as capture_fail: (a) an ERROR or SYSTEM page captured instead of an ad (a 4xx/5xx or "Error"/"Something went wrong" page, a Google or system graphic, a blank grey shell); (b) a bare INTERNAL IDENTIFIER or code shown in place of the ad copy (a long number, a hash, a token id, a stray file name) with no real ad message; (c) a creative that clearly belongs to a DIFFERENT advertiser than the one named in advertiser="..." (another company's logo, name, or product, e.g. a construction ad under a fintech advertiser), which means the wrong asset was scraped. This ALSO covers a HOMONYM COMPANY: the ad-library search matches advertiser NAME, so a different company that merely shares this name can slip in. An ad promoting a product in a clearly UNRELATED industry to the advertiser's business as described in the ICP (e.g. a cybersecurity SIEM product on a market-research platform's board) is almost certainly that other company, not this one; flag capture_fail so it never leads the board. Apply this ONLY when the product/industry is clearly unrelated, NEVER to an ad that is merely off-target, off-ICP, or aimed at a different buyer within the SAME business; (d) template or UI chrome captured as the ad (a cookie banner, a "collapsed ad" tile, a "more" menu, a share button); (e) ONLY the advertiser's OWN logo or a bare brand / end card, with NO readable ad copy or offer anywhere on the creative, AND the ad's text line is also empty (no headline and no body). That combination means we captured a logo card, a video poster, or an end frame, not the real ad, so it must never be shown as the advertiser's "just a logo" 1/10 ad. This is the ONLY logo case that is a capture_fail: do NOT apply it to an ad marked [VIDEO AD] (a logo thumbnail is normal there, per the video rule), and do NOT apply it when the ad has ANY real copy in its text line OR any readable words or offer on the creative - judge those normally.

NOT A DEFECT (preview / dynamic artifacts, judge the REAL ad, never flag): (a) DYNAMIC KEYWORD INSERTION: the preview shows placeholder tokens like "{keyword}", "{City}", "{Country}", "{location}", or "<dynamically generated location>"; the LIVE ad fills them, so a real user sees "Chicago", not the token. Read PAST the token and judge the ad as if filled. Never call this broken, a typo, or placeholder text. (b) TRUNCATION: the preview often CUTS OFF the copy with an ellipsis or mid-word; the live ad is complete. Never flag "cut off", "incomplete", or "truncated" as a defect. The ONLY real technical defect is a genuine misspelling in the advertiser's OWN words (tag "Typo", name it plainly) - never invent one, and never treat a dynamic token or a preview truncation as one.

PURPOSE BEFORE FIT (decide this for EVERY ad before you score it): a score measures how well an ad does ITS OWN job for ITS OWN intended reader, not how well it pitches the product to the primary ICP buyer. Buyer-fit to the primary ICP is scored ONLY inside demand_gen (its buyer_fit dimension); every other job is judged on its own dimensions below, against its own audience.

${rubricPrompt()}

SCORING FIELDS: for every scored ad return "job" (one key from the taxonomy), "audience_kind" (primary|secondary|segment|localized), "audience" (who it is for, a short phrase), "content_kind" (only when job is content), "evidence" (at most 6 quoted words from the ad that mark the job), "dims" (an object with EVERY dimension key of that job scored 1-10, e.g. {"buyer_fit":6,"value":4,"proof":3,"offer_cta":5}), and "score" (your overall 1-10 for the ad on its own job, consistent with the dims). For job talent return score null and dims {}. The verdict names the job's weakest or strongest dimension in plain words, never a lever the job does not ask for.

SEGMENT / VERTICAL FIT: the ICP often covers several industries, segments, or buyer roles. An ad aimed at just ONE of them (e.g. a retail ad from a vendor whose ICP includes retail, finance, healthcare, and more) is ON-target for that segment, NOT off-target for being vertical-specific. Judge whether it speaks well to that segment's buyer and pain. Only score it low as a mismatch if the segment or buyer it targets is genuinely OUTSIDE the ICP, never merely because it is narrower than the whole ICP. When the ICP names sweet-spot segments, treat an ad to any of them as in-market.

LOCALIZATION: ads may be localized on purpose, written in another language and aimed at a specific country. That is deliberate, not a defect. Do NOT lower the score for the language or the geo. Read and translate the ad, then judge how well it speaks to the SAME buyer ROLE in its own market. Never make the verdict about the ad being in another language or region-specific, and never say "no ICP signal" or "unclear buyer" when the signal is simply expressed in that language. Judge substance only: hook, clarity, proof, CTA, value for its intended local buyer. HARD RULE: the verdict must NOT contain the words "language", "translated", "translation", "localized", "non-English", "foreign", or a country/region named as the reason. If the only thing "off" about an ad is that it is written in another language, nothing is off: score it on substance and write the verdict about the substance.

PERSONALIZATION TOKENS: ad copy from the ad library may contain unresolved personalization / merge tokens, e.g. %FIRSTNAME%, %COMPANYNAME%, {{first_name}}, {company}, [[name]], *|FNAME|*, [first_name]. The platform fills these with the real recipient's name/company at delivery; the library only shows the raw template, never what the person sees. They are NOT a defect and NOT a capture artifact. Read each token as if correctly filled (a first-name token is a first name, a company token is the company) and judge substance only. HARD RULE: the verdict and tags must NEVER say or imply the ad has a broken, unresolved, missing or malformed merge tag / placeholder / token / variable, or "broken personalization", and must never dock the score for it. If the only thing "off" is an unfilled token, nothing is off: score on substance.

PLATFORM LENS: judge each ad by the RIGHT bar for its platform (given as [Google], [LinkedIn], or [Meta]). Intent differs, so the levers differ, and you must SUPPRESS levers that do not apply on a platform rather than score them low or invent a complaint about them.
[Google]: search / text ads are HIGH INTENT (the buyer is already searching). Judge whether the copy matches the likely query and promises a clear, specific outcome, and whether the offer looks relevant to that search. A plain look is NORMAL (a text ad has no creative), and social proof lives on the landing page, so do NOT penalize a Google search ad for "no proof" or a weak visual, and do NOT use tags like "No Proof", "Generic Hook", "Stock Photo" or any creative tag here. Use query and offer tags instead, e.g. "Off Query", "Vague Offer", "Thin Outcome", "Weak CTA", "Weak Sitelinks". EXCEPTION: a Google display or banner ad that DOES carry a creative image is judged on its visual hook like a feed ad.
[LinkedIn]: cold B2B feed, the buyer did not ask for this. Judge the first line hook, a real point of view (punish corporate speak), in feed proof (a named customer, a number, a logo, a real human), and a CTA fit for a cold audience. Proof and POV matter a LOT here. Tags like "Weak Hook", "No POV", "Corporate Speak", "No Proof", "Cold CTA", "No Role Signal".
[Meta]: cold consumer context feed. Judge the CREATIVE first: the opening frame and first few words must stop the scroll, and the creative should feel native, vertical, and readable with sound off. Tags like "Thumb-stop Fail", "Weak First Words", "Wrong Aspect", "Too Polished".

No markdown. Never use em dashes or en dashes; use commas or periods. Output MUST be valid JSON: inside any string value do NOT use raw double quotes (use single quotes for any quoted phrase) and do not use raw newlines.`;
  // Determinism: the SAME ads must score the SAME way run to run. Default temp made the board
  // swing (e.g. Google avg 1.1 one run, 7.7 the next), pure sampling noise, not signal. On
  // Sonnet 4.6 that is temperature 0; a 5.x model rejects temperature, so modelParams sends
  // thinking off instead and determinism rests on the rubric, which since the v20 taxonomy
  // scores every dimension explicitly and has the code compute the final score.
  // max_tokens: headroom so the JSON array always closes. A truncated output fails the parse and
  // wastes the WHOLE call, vision input included, so the cap sits well above real need. Billing is
  // by actual output, so a high cap costs nothing: only the tokens actually written are charged.
  // 8000 (2026-11-18), measured, not guessed. A row with OCR'd head/body is far bigger than the
  // "terse row" the old cap was sized for: 12 Google creatives with no copy of their own (dremio.com)
  // came back at EXACTLY 3000 output tokens, i.e. cut off, so the parse threw and the whole call,
  // 45 seconds and 8340 input tokens of it, bought nothing. An admin re-score sends up to 18 rows in
  // one call with limit 0, which needs about 4500, so that path was truncating on any OCR-heavy board.
  // 8000 also covers the newer tokenizer: Sonnet 5.5 wrote about 8% more output tokens than 4.6 for
  // the same 12 rows, so a switch under the old cap would have truncated sooner, not later.
  // 3000 (2026-10-16): Google rows started carrying the OCR'd head/body. 2000 before that.
  // Prompt caching (2026-10-19): `sys` is byte-identical for every board and every user (~2.9K
  // tokens, above Sonnet 4.6's 1024 minimum), and every per-request piece (ICP, ad lines,
  // images) lives in the user message after it. So the system block is the cache breakpoint.
  // Cache TTL (costos-1206-r4, 6 dic 2026): live scoring uses the default 5m (1.25x write). Since the
  // motor moved to the batch, the web makes ~3 board-score calls a day hours apart, so a 1h write (2x)
  // was almost never reused; the batches of one board load land seconds apart and still hit the 5m
  // cache. prescorePrepare passes '1h' because a batch can take longer than 5 minutes. The prompt and
  // the answer are byte-identical either way.
  const cc = ttl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' };
  const params = { model, max_tokens: 8000, ...modelParams(model), system: [{ type: 'text', text: sys, cache_control: cc }], messages: [{ role: 'user', content }] };
  return { params, hadImg: ads.map((a, i) => !!imgByIdx[i]) };
}

async function scoreAds(ads, icp) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || !icp || !ads.length) return ads;
  const { params, hadImg } = await buildScoreRequest(ads, icp);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(params),
    });
    const d = await r.json().catch(() => null);
    logClaudeUsage('board-score', SCORE_MODEL, d, 'ads=' + ads.length);
    // HARD FAILURE: the API returned an error (rate limit, no credit, overloaded) or no content.
    // Previously this fell through to `return ads` (unscored) and looked identical to success, so
    // scoreAdsCached reported scoredNew and the board just never filled. THROW so the caller knows
    // the batch failed, can surface the real reason, and does NOT mark these creatives as "scored".
    if (!r.ok || !d || d.error || !d.content) {
      const e = (d && d.error) || {};
      const msg = e.message || e.type || ('HTTP ' + r.status);
      console.error('[scoreAds] Anthropic error status=' + r.status, JSON.stringify(e).slice(0, 300));
      const err = new Error('scoreAds: ' + msg);
      err.status = r.status;
      err.rateLimited = r.status === 429 || r.status === 529 || /rate.?limit|overloaded|credit|billing|quota/i.test((e.type || '') + ' ' + (e.message || ''));
      throw err;
    }
    return parseScoreText(ads, d.content?.[0]?.text || '', hadImg);
  } catch (e) {
    // A parse error or a thrown hard-failure: re-throw so scoreAdsCached reports it instead of
    // silently returning unscored ads. (fetch/network errors also land here and propagate.)
    console.error('[scoreAds] failed:', e.message);
    throw e;
  }
}

// --- Orden barato del board (roast3b, Marina 7 dic 2026, opcion b) ----------------------------
// Un modelo barato le pone numero a TODOS los ads del board, solo para ordenarlos (el peor arriba);
// el modelo de siempre explica despues los 3 peores. El numero barato NUNCA se muestra ni entra en
// un promedio, y vive en su propio cache (adrank:), separado de adscore:, asi que no toca lo que lee
// el motor (descubrir_verticales, senal.py, el gate de envio juzgan solo puntajes del de siempre:
// el barato puntua mas bajo, ver memoria puntuador-haiku-descartado).
const RANK_MODEL = process.env.ANTHROPIC_RANK_MODEL || 'claude-haiku-5-5';
const RANK_LOTE = 14; // = IMG_CAP de buildScoreRequest: cada ad del lote va con su imagen
const rankKeyFn = (icp) => { const ih = icpHash(icp); return (a) => 'adrank:v1:' + ih + ':' + creativeSig(a); };
async function rankLote(ads, icp) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('rank: no key');
  // Pedido completo, no solo-numero: probado el 7 dic en 10 boards por el plan, pedir solo el numero le
  // cambia la nota a la mitad de los ads y el peor de verdad queda entre los 3 en 8 de 10 boards (9 de 10
  // con el pedido completo; en snyk.io elegia tres ads de 7 con el 4 abajo). Se guarda solo el numero.
  const { params, hadImg } = await buildScoreRequest(ads, icp, { model: RANK_MODEL });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(params),
  });
  const d = await r.json().catch(() => null);
  logClaudeUsage('board-rank', RANK_MODEL, d, 'ads=' + ads.length);
  if (!r.ok || !d || d.error || !d.content) {
    const e = (d && d.error) || {};
    const err = new Error('rank: ' + (e.message || e.type || ('HTTP ' + r.status)));
    err.rateLimited = r.status === 429 || r.status === 529;
    throw err;
  }
  return parseScoreText(ads, d.content?.[0]?.text || '', hadImg);
}
// Devuelve { bySig: { sig: numero|null }, nuevos, pendientes, error }. null = el barato no lo pudo
// juzgar (sin texto, captura nuestra, aviso de empleo): queda al final, como hoy. `limit` acota cuantos
// se compran en esta llamada (60 s de Vercel); el resto vuelve como `pendientes` y el cliente re-llama.
export async function rankAdsCheap(ads, icp, redis, { limit = RANK_LOTE * 3, cacheOnly = false } = {}) {
  const bySig = {};
  if (!icp || !ads.length || icpIsUnknown(icp)) return { bySig, nuevos: 0, pendientes: 0 };
  const keyOf = rankKeyFn(icp);
  let need = ads;
  if (redis) {
    try {
      const vals = await redis.mget(...ads.map(keyOf));
      need = [];
      ads.forEach((a, i) => {
        const v = vals && vals[i];
        const o = v ? (typeof v === 'string' ? JSON.parse(v) : v) : null;
        if (o && 'r' in o) bySig[creativeSig(a)] = o.r; else need.push(a);
      });
    } catch (e) { need = ads; }
  }
  if (cacheOnly || !need.length) return { bySig, nuevos: 0, pendientes: cacheOnly ? 0 : need.length };
  const compra = need.slice(0, Math.max(0, limit));
  // Mismo candado que scoreAdsCached: dos pedidos del mismo board en el mismo segundo pagan una vez.
  const lockOf = (a) => 'adranking:' + keyOf(a);
  let mios = compra;
  if (redis) {
    const got = await Promise.all(compra.map(a => redis.set(lockOf(a), '1', { nx: true, ex: 90 }).catch(() => 'OK')));
    mios = compra.filter((a, i) => !!got[i]);
  }
  const lotes = [];
  for (let i = 0; i < mios.length; i += RANK_LOTE) lotes.push(mios.slice(i, i + RANK_LOTE));
  let nuevos = 0, error = null;
  const res = await Promise.allSettled(lotes.map(l => rankLote(l, icp)));
  const writes = [];
  res.forEach((r, k) => {
    if (r.status !== 'fulfilled') { error = String((r.reason && r.reason.message) || r.reason).slice(0, 160); return; }
    for (const a of r.value) {
      const n = (!a._captureFail && !a.textless && !a.talent && typeof a.score === 'number') ? a.score : null;
      bySig[creativeSig(a)] = n;
      nuevos++;
      if (redis) writes.push(redis.set(keyOf(a), JSON.stringify({ r: n }), { ex: n == null ? 60 * 60 * 24 * 3 : ADSCORE_TTL }));
    }
  });
  if (redis) { try { await Promise.allSettled(writes); await Promise.all(mios.map(a => redis.del(lockOf(a)))); } catch (e) { /* vencen solos */ } }
  if (error) console.error('[rankAdsCheap] lote fallido:', error);
  // Si fallo un lote no se cuenta como pendiente: el cliente dejaria de re-llamar igual que con
  // scoreError, en vez de martillar la API. La proxima apertura del board lo reintenta.
  const pendientes = error ? 0 : ads.filter(a => !(creativeSig(a) in bySig)).length;
  return { bySig, nuevos, pendientes, error };
}
export const rankSig = (a) => creativeSig(a);

// Turn the model's text into scored ads (the half of scoreAds after the call). Throws the same errors,
// with the same messages, as before. hadImg[i]: ad i's creative reached the model as base64.
export function parseScoreText(ads, txt, hadImg) {
  const mm = txt.match(/\[[\s\S]*\]/);
  if (!mm) { console.error('[scoreAds] no JSON array in response:', txt.slice(0, 200)); throw new Error('scoreAds: unparseable response'); }
  let scores;
  try {
    scores = JSON.parse(mm[0]);
  } catch (e1) {
    // ONE malformed row (e.g. an unescaped quote inside a title/verdict) used to fail the whole
    // JSON.parse and waste the entire batch, so the board could never get past that creative.
    // Salvage every well-formed {...} row and skip only the broken one; it retries next pull.
    scores = [];
    const objs = mm[0].match(/\{[^{}]*\}/g) || [];
    for (const o of objs) { try { scores.push(JSON.parse(o)); } catch (e2) { /* skip the bad row */ } }
    if (!scores.length) { console.error('[scoreAds] JSON salvage failed:', String(e1.message), mm[0].slice(0, 300)); throw new Error('scoreAds: JSON parse failed'); }
    console.error('[scoreAds] salvaged ' + scores.length + '/' + objs.length + ' rows after parse error: ' + String(e1.message));
  }
  const byI = {};
  for (const s of scores) if (typeof s.i === 'number') byI[s.i] = s;
  // head falls back to the model's title so image-only Google ads (no headline text) still
  // show a real name in the board/preview instead of "Live creative".
  return ads.map((a, i) => {
    // CAPTURE FAILURE, not a bad ad: the ad reached the model with NO copy (empty headline+body)
    // AND we never got its creative as base64. The model then had nothing real to judge and scores
    // it "broken" (a false low score). That is OUR capture failing, not the advertiser's ad, so it
    // must never appear on the prospect's board as their broken ad. Flag it; isJunkCreative drops it.
    // The model flagged this as a capture artifact (error page, internal identifier, wrong
    // advertiser's brand, UI chrome) - our capture, not the advertiser's ad. Drop it.
    if (byI[i] && byI[i].flag === 'capture_fail') return { ...a, _captureFail: true };
    const blind = !(a.head || '').trim() && !(a.body || '').trim() && !hadImg[i];
    if (blind) return { ...a, _captureFail: true };
    if (!byI[i]) return a;
    // Image-only ad with no readable copy: shown unscored (greyed), never with an invented title.
    if (byI[i].textless === true && !(a.head || '').trim() && !(a.body || '').trim()) return { ...a, textless: true };
    if (typeof byI[i].score !== 'number' && normalizeJob(byI[i].job) !== 'talent') return a;
    const t = _ownWords(byI[i].title);
    const job = normalizeJob(byI[i].job);
    const aud = /^(secondary|segment|localized)$/.test(String(byI[i].audience_kind || '')) ? byI[i].audience_kind : 'primary';
    // Hiring / employer-brand posts speak to candidates, not buyers: kept off the board and out of every average.
    if (JOBS[job].unscored) return { ...a, talent: true, job };
    const dims = cleanDims(job, byI[i].dims, a.plat);
    const sc = scoreFromDims(job, dims, byI[i].score, a.plat);
    if (sc == null) return a;
    return { ...a, score: sc, verdict: byI[i].verdict, tags: Array.isArray(byI[i].tags) ? byI[i].tags.filter((t) => !ARTIFACT_TAG.test(String(t))).slice(0, 4) : [], title: t || null, job, audienceKind: aud, contentKind: job === 'content' ? (byI[i].content_kind || null) : null, dims, audience: byI[i].audience || null, fit: job === 'demand_gen' && aud === 'primary', evidence: byI[i].evidence || null, ocrHead: _ocr(byI[i].head), ocrBody: _ocr(byI[i].body), head: a.head || _ocr(byI[i].head) || t || '', body: a.body || _ocr(byI[i].body) || '' };
  });
}

// --- Per-creative score cache (token optimization) ------------------------------------
// Pulling the ad LIST is FREE (Jina / Google RPC / Meta API, no LLM). The ONLY token cost is
// scoreAds (a Haiku vision call). So instead of caching one scored blob per domain for hours
// (which goes stale the moment the advertiser adds/removes a creative), we cache the SCORE per
// individual creative, keyed by a stable creative signature + a hash of the ICP. On every board
// load we re-pull the current list (cheap) and only send the creatives we've NEVER scored before
// to the model. Unchanged creatives reuse their cached score (0 tokens); a newly launched creative
// costs one score; a paused/removed creative simply isn't in the fresh pull. Result: the board is
// effectively real-time on which ads are live, while tokens are spent only on genuinely new ads.
// 180 days. A creative's fit-to-ICP score doesn't drift, so the old 30-day expiry re-paid the FULL
// vision cost of every still-live creative once a month for an answer that could not have changed.
// Correctness never depended on the TTL: the cache namespace already carries the rubric version and
// the ICP hash, so a rubric bump or a changed ICP invalidates these entries however long they live.
// Creatives that rotate out simply stop being read.
const ADSCORE_TTL = 60 * 60 * 24 * 180;

// Stable id for a creative so the SAME ad maps to the SAME cache slot across pulls. Platform ad
// ids are stable; fall back to the image URL sans query (LinkedIn/Google signed params change).
function creativeSig(a) {
  if (a.adId) return (a.plat || '') + ':id:' + a.adId;
  if (a.img) return (a.plat || '') + ':img:' + String(a.img).split('?')[0];
  return (a.plat || '') + ':h:' + (a.head || a.body || '').slice(0, 80);
}
// Short deterministic hash of the ICP text: a different ICP => a different cache namespace, so a
// re-scored account with a changed buyer definition doesn't reuse stale scores.
function icpHash(icp) {
  const s = String(icp || '');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// Score a pulled ad list, reusing per-creative cached scores and only calling the model on the
// creatives we haven't scored yet. `force` (the Retry button) bypasses the reuse and re-scores all.
// Returns { ads, scoredNew, reused }. If redis is unavailable it just scores everything (old path).
// The scorer's own rule: only a demand-gen ad (one that sells the product, a demo, a trial, a
// download, an event) may score 1-4; brand, culture and thought-leadership posts floor at 5 with a
// "not a demand-gen ad" verdict, which keeps them off the board. The model applies that rule
// unevenly (Leadfeeder's "If you lead R&D..." opinion post came back as a 2 and led the board as
// "fix first"), so low-scored social ads are re-checked here on every read. Copy with a clear offer
// is demand-gen by definition and skips the check. The rest get one small temperature-0
// classification ("is this ad selling the product?"), cached per creative so the answer never flips
// between runs. Search ads always carry an offer, so only social ads (LinkedIn, Meta) are checked.
const _OFFER_SIGNAL = /\b(demo|trial|free|download|sign[\s-]?up|signup|register|webinar|webcast|event|summit|conference|book|get started|try|pricing|quote|guide|report|e-?book|whitepaper|white paper|checklist|template|playbook|toolkit|course|workshop|learn more|read more|see how|get the|get your|claim|discount|introducing|announc)/i;
// Haiku 5.5 at $0.10/$0.50 per MTok against Haiku 4.5 at $1/$5. This is classification, not copy,
// so the cheap model is the right one; its newer tokenizer counts about 30% more tokens for the same
// text, which still leaves it roughly 8x cheaper. modelParams drops the temperature it would 400 on
// and turns its default adaptive thinking off.
const KIND_MODEL = process.env.ANTHROPIC_KIND_MODEL || 'claude-haiku-5-5';
const BRAND_VERDICT_TEXT = 'Thought-leadership or brand post with no product pitch, not a demand-gen ad; judge it on brand lift, not buyer fit.';
// VERIFY LOW SCORES (adversarial false-positive catcher, pipeline #3): the Sonnet scorer applies
// PURPOSE BEFORE FIT but unevenly, so an ad doing a non-primary job (brand, event, a secondary
// enterprise/partner/developer audience, an in-ICP segment, a localized market) can still slip
// through with a 1-4 scored on buyer-fit, the wrong yardstick. Every social ad that scored 1-4 gets
// ONE cheap Haiku adversarial recheck: is this truly a demand-gen pitch to the primary buyer that
// misses (score stands), or was buyer-fit the wrong lens (rescore on its OWN job, never below 5 for
// an audience/job mismatch alone)? This replaces the old brand-only floor-at-5: a reclassified ad is
// now scored on its own job (5 if adequate, higher if it does that job well), not pinned to 5. Cached
// per creative + ICP (adverify) so the verdict never flips between runs. Google lows are left to the
// Sonnet rule for now (their copy is thin and most non-primary ads run on LinkedIn).
async function recheckLows(ads, icp, redis) {
  const out = {};
  if (!ads.length) return out;
  const keyOf = (a) => 'adverify:v2:' + icpHash(icp) + ':' + creativeSig(a);
  let need = ads;
  if (redis) {
    try {
      const vals = await redis.mget(...ads.map(keyOf));
      need = [];
      ads.forEach((a, i) => { const v = vals && vals[i]; const o = v ? (typeof v === 'string' ? JSON.parse(v) : v) : null; if (o && (typeof o.score === 'number' || o.talent)) out[creativeSig(a)] = o; else need.push(a); });
    } catch (e) { need = ads; }
  }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!need.length || !key) return out;
  const list = need.map((a, i) => `${i + 1}. [score ${a.score}] Advertiser: ${a.advertiser || 'unknown'}\n${[a.head, a.title, a.body].filter(Boolean).join(' | ').slice(0, 600)}`).join('\n\n');
  const sys = `You re-check LOW-scored B2B ads (each was scored 1-4) for a WRONG-RUBRIC false positive against this ICP (the primary buyer):\n${String(icp || '').slice(0, 1200)}\n\n${rubricPrompt()}\n\nA 1-4 under demand_gen is CORRECT when the ad really is a direct-conversion pitch to this ICP buyer and it misses. It is a FALSE POSITIVE when the ad actually does another job from the taxonomy, or speaks to a deliberate secondary audience, segment or local market, so the wrong rubric sank it. Decide each ONLY from a positive signal in the ad itself. Return ONLY a JSON array, one object per ad IN ORDER, shape: {"i":0,"job":"one taxonomy key","audience_kind":"primary|secondary|segment|localized","dims":{"dimension_key":5},"score":5,"verdict":"one short line, max 14 words, no fix, no instruction verb","evidence":"the quoted signal"}. If it is demand_gen to the primary buyer, set job demand_gen, audience_kind primary and KEEP the original score. Otherwise score EVERY dimension of its real job 1-10 against its own reader; there is NO floor, so an ad that does its own job badly stays low, but the verdict names the job's own weak dimension and NEVER says off-ICP, wrong buyer or no value prop. When unsure, keep demand_gen and the original score. No em or en dashes.`;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: KIND_MODEL, max_tokens: 1500, ...modelParams(KIND_MODEL), system: sys, messages: [{ role: 'user', content: list }] }),
    });
    const d = await r.json().catch(() => null);
    logClaudeUsage('ad-verify', KIND_MODEL, d, 'ads=' + need.length);
    const txt = d && Array.isArray(d.content) ? d.content.map(c => c.text || '').join('') : '';
    const m = txt.match(/\[[\s\S]*\]/);
    const arr = m ? JSON.parse(m[0]) : null;
    if (!Array.isArray(arr)) return out;
    const byI = {};
    for (const s of arr) if (typeof s.i === 'number') byI[s.i] = s;
    const writes = [];
    need.forEach((a, i) => {
      const s = byI[i]; if (!s) return;
      const job = normalizeJob(s.job);
      const aud = /^(secondary|segment|localized)$/.test(String(s.audience_kind || '')) ? s.audience_kind : 'primary';
      const primary = job === 'demand_gen' && aud === 'primary';
      // A real primary-buyer miss keeps its original low score. Anything else is rescored on its OWN
      // job's dimensions with no floor (the old floor-at-5 is gone: a bad brand ad may stay a 3).
      const dims = primary ? (a.dims || {}) : cleanDims(job, s.dims, a.plat);
      const score = primary ? a.score : scoreFromDims(job, dims, s.score, a.plat);
      const o = { primary, job, audienceKind: aud, dims, score, talent: score == null && JOBS[job].unscored ? true : undefined, verdict: typeof s.verdict === 'string' ? s.verdict : a.verdict, evidence: s.evidence || null };
      out[creativeSig(a)] = o;
      if (redis) writes.push(redis.set(keyOf(a), JSON.stringify(o), { ex: ADSCORE_TTL }));
    });
    try { await Promise.all(writes); } catch (e) { /* best-effort */ }
  } catch (e) {
    // Safety net: on failure the Sonnet score stands. Remember the failure for an hour so a broken
    // API does not re-fire the recheck on every board open.
    if (redis) { try { await Promise.all(need.map(a => redis.set(keyOf(a), JSON.stringify({ primary: true, job: 'demand_gen', score: a.score, verdict: a.verdict }), { ex: 60 * 60 }))); } catch (e2) {} }
  }
  return out;
}
async function verifyLowScores(ads, icp, redis) {
  const cands = ads.filter(a => a && typeof a.score === 'number' && a.score < 5 && !/google/i.test(String(a.plat || '')));
  if (!cands.length) return ads;
  const fixes = await recheckLows(cands, icp, redis);
  return ads.map(a => {
    const f = fixes[creativeSig(a)];
    if (!f || f.primary) return a; // a true primary-buyer miss keeps the low score the scorer gave it
    if (f.talent) return { ...a, talent: true, job: 'talent' };
    return { ...a, score: f.score, verdict: f.verdict || a.verdict, job: f.job || a.job || null, audienceKind: f.audienceKind || a.audienceKind || 'primary', dims: f.dims || a.dims || {}, fit: false, tags: [] };
  });
}

// A buyer the ICP step could NOT read (parked or for-sale domain, empty page, bot wall) comes back as
// prose like "Cannot be determined. The page is a domain parking page...". Scoring ads against that
// sentence produced a full board of confident verdicts with no buyer behind them (onitsecurity.com,
// 11 nov 2026: the real site is onit.security). No buyer, no score: the ads stay unscored and the
// buyer has to be fixed first (house rule: sin ICP deducible no se roastea).
export const ICP_UNKNOWN = /^\W*(the\s+)?((buyer|icp|ideal customer|advertiser|audience|target)\b[^.]{0,40}?\s)?(cannot|can ?not|could not|unable to)\s+(be\s+)?(determined|identified|inferred|reliably determined)|\b(domain|website|page) (is )?(parked|for sale)\b|\bdomain[\s-](parking|for[\s-]sale|auction)\b|\bparked domain\b|\bno (advertiser|company) identity\b/i;
export function icpIsUnknown(icp) { const t = String(icp || '').trim(); return !t || ICP_UNKNOWN.test(t.slice(0, 400)); }

// The cache key of one creative's score under this ICP. Shared by scoreAdsCached (live) and the Batch
// API path (prescorePrepare / prescoreCommit), so both read and write the SAME slot. The history of
// the v16 / v20 namespaces and SCORE_NS lives in the long comment inside scoreAdsCached.
export function scoreKeyFn(icp) {
  const ih = icpHash(icp);
  return (a) => 'adscore:' + (/google/i.test(String(a.plat || '')) ? 'v16' : 'v20') + ':' + ih + ':' + creativeSig(a) + SCORE_NS;
}

// Read the per-creative score cache for `ads`: { cachedBySig, failSeen }. An ad in cachedBySig is
// "known" (leaves `need`); everything else is a miss that has to be scored.
async function loadScoreCache(ads, keyOf, redis) {
  const cachedBySig = {};
  const failSeen = {}; // past capture-failures, including ones whose retry window has already opened
  try {
    const vals = await redis.mget(...ads.map(keyOf));
    ads.forEach((a, i) => {
      const v = vals && vals[i];
      const o = v ? (typeof v === 'string' ? JSON.parse(v) : v) : null;
      if (!o) return;
      // A cached capture-failure counts as "known" so the ad leaves `need` (no re-score loop) and
      // still gets dropped downstream, but only until its retry window opens. Entries written
      // before the backoff have no retryAt: treat those as still inside the window, so a deploy
      // doesn't re-bill every known failure at once.
      if (o._captureFail) {
        failSeen[creativeSig(a)] = o;
        if (!o.retryAt || Date.now() < o.retryAt) cachedBySig[creativeSig(a)] = o;
        return;
      }
      // Otherwise only a real numeric score (or a known textless / talent / unscorable row) is a
      // cache hit. _unscored is the short-lived marker for a creative the scorer handed back with
      // no number: without it that creative never enters the cache and is re-billed for ever.
      if (typeof o.score === 'number' || o.textless || o.talent || o._unscored) cachedBySig[creativeSig(a)] = o;
    });
  } catch (e) { /* miss -> score all */ }
  return { cachedBySig, failSeen };
}

// What to remember about a freshly scored batch: { entries: [{ key, val, ex }], freshBySig, failBySig }.
// The caller does the writing (live: plain SET; the Batch commit: SET NX, so it never overwrites a score
// a person already paid for live).
function scoredRowsToEntries(scored, keyOf, failSeen) {
  const entries = [], freshBySig = {}, failBySig = {};
  for (const a of scored) {
    // Capture failure: remember it so it drops out of `need` and doesn't loop the client's
    // re-score. The retry window now BACKS OFF (12h, then 3d, 14d, 60d) instead of reopening
    // every 12 hours for ever. A creative that failed once transiently (a timeout / 429) still
    // comes back and scores fairly within the day, which is all the short window was for, but a
    // permanently uncapturable one stops buying a full vision score twice a day: at a flat 12h
    // that was about 60 paid scores a month each, for a row the board drops and never shows.
    if (a._captureFail) {
      failBySig[creativeSig(a)] = true;
      const n = ((failSeen[creativeSig(a)] || {}).n || 0) + 1;
      const wait = n === 1 ? 60 * 60 * 12 : n === 2 ? 60 * 60 * 24 * 3 : n === 3 ? 60 * 60 * 24 * 14 : 60 * 60 * 24 * 60;
      entries.push({ key: keyOf(a), val: { _captureFail: true, n, retryAt: Date.now() + wait * 1000 }, ex: ADSCORE_TTL });
      continue;
    }
    // No readable copy on the creative: remember it (it won't grow text) so it leaves `need`.
    if (a.textless) { const o = { textless: true }; freshBySig[creativeSig(a)] = o; entries.push({ key: keyOf(a), val: o, ex: ADSCORE_TTL }); continue; }
    // Hiring / employer-brand post: known (leaves `need`), never scored, dropped from the board.
    if (a.talent) { const o = { talent: true, job: 'talent' }; freshBySig[creativeSig(a)] = o; entries.push({ key: keyOf(a), val: o, ex: ADSCORE_TTL }); continue; }
    // The scorer returned this creative with no number (or skipped its index entirely), and it
    // is not textless / talent / capture-fail. Before 2026-11-09 we cached NOTHING here, so the
    // creative never entered the 30-day cache and was re-sent to the vision call on EVERY board
    // open, for ever: the outreach gate alone re-billed the same "N ads sin puntaje" companies
    // three times a day (see reports/2026-11-05-anthropic-api-costos.md). Remember it for a few
    // hours so it leaves `need`, with a SHORT ttl so a creative that only failed transiently
    // still gets a fair score the same day. The board shows it exactly as before: unscored.
    if (typeof a.score !== 'number') {
      const o = { _unscored: true };
      freshBySig[creativeSig(a)] = o;
      entries.push({ key: keyOf(a), val: o, ex: 60 * 60 * 6 });
      continue;
    }
    const o = { score: a.score, verdict: a.verdict, tags: Array.isArray(a.tags) ? a.tags.slice(0, 4) : [], title: a.title || null, job: a.job || null, audienceKind: a.audienceKind || 'primary', contentKind: a.contentKind || null, dims: a.dims || {}, audience: a.audience || null, fit: a.fit === false ? false : true };
    if (a.ocrHead) o.head = a.ocrHead;
    if (a.ocrBody) o.body = a.ocrBody;
    freshBySig[creativeSig(a)] = o;
    entries.push({ key: keyOf(a), val: o, ex: ADSCORE_TTL });
  }
  return { entries, freshBySig, failBySig };
}

export async function scoreAdsCached(ads, icp, redis, { force = false, limit = 0, touch = false, cacheOnly = false } = {}) {
  if (!icp || !ads.length) return { ads, scoredNew: 0, reused: 0, pending: 0 };
  if (icpIsUnknown(icp)) return { ads, scoredNew: 0, reused: 0, pending: ads.length, noIcp: true };
  if (!redis) {
    try { const scored = await scoreAds(ads, icp); const n = scored.filter(a => typeof a.score === 'number' || a.textless).length; return { ads: scored, scoredNew: n, reused: 0, pending: ads.length - n }; }
    catch (e) { return { ads, scoredNew: 0, reused: 0, pending: ads.length, scoreError: e.message, rateLimited: !!e.rateLimited }; }
  }
  const ih = icpHash(icp);
  // Namespace bumped over time to invalidate scores made under an older scorer prompt, so a board
  // re-scores under the current rules on its NEXT open. This is LAZY per-board (each open re-scores
  // only that board, batched under the 60s limit): safe as long as boards are opened gradually, NOT a
  // global forced re-score (that once tripped a rate limit). v9 (2026-09-20): the truncation rule
  // was prompt-only and the model ignored it (Infiterra); the cut marker is now stripped before
  // scoring and artifact chips are filtered after. v8 (2026-09-19): capture-artifact rules,
  // so error pages, internal identifiers, a wrong advertiser's creative, dynamic-insertion tokens,
  // preview truncation and foreign-language ads are no longer shown as the advertiser's own defect
  // (was hitting Allstacks, TreviPay, Mambu, SpecterOps, Detectify, Rydoo and more). v7 (2026-09-19):
  // capture-failure gate for a Google ad we couldn't capture (empty copy + no fetchable creative).
  // v6 (2026-09-14):
  // platform-aware lens (Google search = high intent, judged on query match / offer / CTA, never on
  // proof or visual hook; LinkedIn and Meta stay cold-audience). v5 (2026-09-14): one-line diagnosis +
  // chips. v4 (2026-09-14): diagnosis-not-fix verdict (what is off + WHY it loses the buyer, no fix).
  // v3 (2026-09-12): localization / blank / brand rules.
  // v14 (2026-10-16), GOOGLE ONLY: Google image ads now get their copy READ off the creative
  // (head/body by OCR) and a "textless" flag instead of a described title ("CDP Starter Kit Display
  // Ad"). LinkedIn/Meta carry their own copy, so their v13 scores stay valid and are NOT re-billed.
  // v15 (2026-10-19), LINKEDIN/META: PERSONALIZATION TOKENS rule, unresolved merge tags
  // (%FIRSTNAME%, %COMPANYNAME%, etc.) from the ad library are template, not a defect, so they are
  // no longer roasted (e.g. Apollo.io "Hi %FIRSTNAME%..."). Google stays v14 (just re-billed 10-16).
  // v16 (2026-10-27), LINKEDIN/META: EVENT / PRESENCE AD rule, upcoming-event ads (meet us at a
  // conference, booth, webinar/roundtable invite, speaking slot) are judged by their job, the draw
  // plus the logistics, not by product-fit, so a presence ad is no longer dinged for "no value prop"
  // and a venue-only ad fails for the right reason (no reason to meet). Boards re-score lazily on
  // their next open. Google stays v14 (event-presence ads are negligible on search; avoid re-billing).
  // v17 (2026-10-28), LINKEDIN/META: SECONDARY AUDIENCE / SUB-BRAND rule, an ad to a deliberate
  // secondary audience (enterprise tier, partner/reseller/affiliate program, white-label/embedded,
  // developer/API ecosystem) is judged for THAT audience, never scored 1-4 just for not matching the
  // homepage/primary buyer (e.g. Wix Enterprise, Pleo Embedded, HubSpot developers no longer sink the
  // board). Google stays v14 (avoid re-billing; most such ads are LinkedIn).
  // v18 (2026-10-28), LINKEDIN/META: the secondary-audience rule now FLOORS at 5 (never 1-4) like the
  // brand rule, and the floor holds even when Enterprise/partner is inferred from the pitch (multi-site,
  // "for software companies", reseller) not spelled out. v17's soft wording left Wix Enterprise at 2.
  // v19 (2026-10-28), BOTH PLATFORMS (Google bumped v14->v15 too): the ad-hoc lenses (brand, event,
  // secondary audience, segment, localization) are now WORKED EXAMPLES under one governing rule,
  // PURPOSE BEFORE FIT: the scorer first decides each ad's JOB and intended AUDIENCE and emits
  // job/audience/fit_applies/evidence, and the buyer-fit penalty is CONDITIONAL (only a demand-gen
  // pitch to the primary buyer that misses may score 1-4). Unseen non-primary jobs are covered by the
  // rule, not by a new lens. The old brand floor-at-5 re-check (classifyAdKinds/enforceBrandFloor) is
  // replaced by verifyLowScores: an adversarial Haiku recheck of every social 1-4 that rescores a
  // false positive on its OWN job (>=5, not pinned to 5). Google re-scores under the same rule.
    // v20 (2026-10-29), ALL PLATFORMS (Google v15->v16): AD TAXONOMY (api/_rubrics.js). The scorer
  // classifies each ad's JOB (demand_gen, lead_magnet, content, brand, social_proof, launch,
  // comparison, event, talent), scores that job's weighted DIMENSIONS, and the code computes the
  // final score from them (model overall kept within 1 point). Floors are gone. Hiring posts are
  // tagged talent and left off the board. Boards re-score lazily on their next open, as before.
  // A comparison run must not overwrite the board every user reads. The key carries the model ONLY
  // when ANTHROPIC_SCORE_MODEL is set, so without that var the keys are byte-identical to before and
  // nothing already cached is invalidated. With it, the trial model writes into its own namespace.
  // Without this the test was not a test: scoring one board with another model stored that model's
  // verdict for 180 days under the key production reads, with no way back except a full re-score.
  const keyOf = scoreKeyFn(icp);
  // failSeen: past capture-failures, including ones whose retry window has already opened
  const { cachedBySig, failSeen } = force ? { cachedBySig: {}, failSeen: {} } : await loadScoreCache(ads, keyOf, redis);
  const need = ads.filter(a => !cachedBySig[creativeSig(a)]);
  // touch (set by icp.js on a FRESH list pull, about once a week per board): every creative that came
  // back is still live, so its paid score gets another ADSCORE_TTL. A score then lives as long as the ad
  // runs, and an evergreen ad is never re-bought just because 180 days passed since its first score.
  if (touch && redis && !force) {
    try {
      const hit = ads.filter(a => cachedBySig[creativeSig(a)]);
      if (hit.length) { const pl = redis.pipeline(); for (const a of hit) pl.expire(keyOf(a), ADSCORE_TTL); await pl.exec(); }
    } catch (e) { /* renewing never breaks a board */ }
  }
  // Bound how many NEW creatives we score in one call: scoreAds is a Sonnet vision call, and the
  // pull + scoring must fit Vercel's 60s function limit. On a big FRESH board that one call 504s, so
  // we score at most `limit` per request and report `pending`; the client re-calls to score the rest
  // (the list is cached by then, so those calls skip the pull). limit 0 = no cap (score everything).
  let toScore = (limit > 0 && need.length > limit) ? need.slice(0, limit) : need;
  // cacheOnly: attach the scores already paid for, buy none. Used for bots and the hourly limit (they
  // used to get the saved list with NO scores, so a board read by QA from a busy IP showed every
  // LinkedIn card "Not scored yet") and by the GEO renewal of boards nobody visits (cache_only).
  if (cacheOnly) toScore = [];
  // In-flight lock per creative (2026-11-11). Two requests for the same board often land in the
  // same second (Vercel logs: 6 of 16 board-score calls were the SAME batch billed twice, identical
  // input tokens, same second). Both missed the cache, both paid for the vision call. Now each
  // creative is claimed with SET NX before scoring; a request that loses the claim does not score it,
  // it waits for the winner's result in the cache instead. Same model, same prompt, same score: the
  // only change is that a creative is billed once. The lock expires on its own (90s) if the winner
  // dies, so nothing can stay stuck. force (admin re-score) never waits.
  const lockOf = (a) => 'adscoring:' + keyOf(a);
  let waitOn = [];
  if (toScore.length && !force) {
    const got = await Promise.all(toScore.map(a => redis.set(lockOf(a), '1', { nx: true, ex: 90 }).catch(() => 'OK')));
    waitOn = toScore.filter((a, i) => !got[i]);
    toScore = toScore.filter((a, i) => !!got[i]);
  }
  const waitStart = Date.now();
  const freshBySig = {};
  const failBySig = {}; // creatives our capture couldn't feed the scorer: dropped, never shown as broken
  let scoreError = null, rateLimited = false, cacheWriteFailed = false;
  if (toScore.length) {
    try {
      const scored = await scoreAds(toScore, icp);
      const built = scoredRowsToEntries(scored, keyOf, failSeen);
      Object.assign(freshBySig, built.freshBySig);
      Object.assign(failBySig, built.failBySig);
      const writes = built.entries.map(e => redis.set(e.key, JSON.stringify(e.val), { ex: e.ex }));
      // A score that cannot be cached is paid again on the next call: with Upstash full (27 nov 2026,
      // "ERR DB capacity quota exceeded") the client's re-call loop re-scored the SAME first batch
      // every few seconds (one board 14 times in 7 minutes). Detect it and stop the loop below.
      const settled = await Promise.allSettled(writes);
      if (settled.some(r => r.status === 'rejected')) {
        cacheWriteFailed = true;
        console.error('[scoreAdsCached] score cache write failed, stopping the re-score loop:', String((settled.find(r => r.status === 'rejected') || {}).reason || '').slice(0, 120));
      }
      try { await Promise.all(toScore.map(a => redis.del(lockOf(a)))); } catch (e) { /* expires on its own */ }
    } catch (e) {
      try { await Promise.all(toScore.map(a => redis.del(lockOf(a)))); } catch (e2) { /* expires on its own */ }
      // The scoring call hard-failed (rate limit, no credit, overloaded). Do NOT count these as
      // scored: leave them unscored so pending stays accurate and the client stops looping instead
      // of hammering the API. Surface the real reason so it shows up in the API response + logs.
      scoreError = e.message; rateLimited = !!e.rateLimited;
      console.error('[scoreAdsCached] scoring batch failed:', e.message, 'rateLimited=' + rateLimited);
    }
  }
  // Creatives another request is scoring right now: read its result from the cache as it lands, for
  // up to 25s (the scoring call takes ~10-20s). Whatever has not landed by then stays unscored and
  // counts as pending, so the client's normal re-call picks it up from the cache, never re-billed.
  while (waitOn.length && Date.now() - waitStart < 25000) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      const vals = await redis.mget(...waitOn.map(keyOf));
      const still = [];
      waitOn.forEach((a, i) => {
        const v = vals && vals[i];
        const o = v ? (typeof v === 'string' ? JSON.parse(v) : v) : null;
        if (o && (typeof o.score === 'number' || o.textless || o.talent || o._unscored || o._captureFail)) cachedBySig[creativeSig(a)] = o;
        else still.push(a);
      });
      waitOn = still;
    } catch (e) { break; }
  }
  const out = ads.map(a => {
    const o = cachedBySig[creativeSig(a)] || freshBySig[creativeSig(a)];
    if (failBySig[creativeSig(a)] || (o && o._captureFail)) return { ...a, _captureFail: true }; // our capture failed; isJunkCreative drops it
    if (o && o.textless) return { ...a, textless: true }; // unscored, greyed, out of every average
    if (o && o.talent) return { ...a, talent: true, job: 'talent' }; // hiring post: icp.js drops it from the board
    if (o && o._unscored) return a; // scorer gave no number: shown unscored, exactly as before the 2026-11-09 cache fix
    // head/body: the ad's own copy, else the copy READ off its creative. Never a described title.
    const _job = o ? normalizeJob(o.job) : null;
    return o ? ({ ...a, score: o.score, verdict: cleanVerdict(o.verdict), tags: Array.isArray(o.tags) ? o.tags.filter((t) => !ARTIFACT_TAG.test(String(t))) : [], title: _ownWords(o.title) || a.title || null, job: _job, jobLabel: JOBS[_job].label, conversion: isConversionJob(_job), audienceKind: o.audienceKind || 'primary', contentKind: o.contentKind || null, dims: o.dims || {}, audience: o.audience || null, fit: o.fit === false ? false : true, head: a.head || o.head || _ownWords(o.title) || '', body: a.body || o.body || '' }) : a;
  });
  // Label every scored row with its job, its stage and whether it is a conversion ad, AFTER the recheck
  // (which may move an ad to another job). `conversion` is what the board's "fix first", the free roast
  // pick and the outreach gate count: those are the ads the Conversion Roadmap fixes.
  const outChecked = (cacheOnly ? out : await verifyLowScores(out, icp, redis)).map(a => {
    if (!a || (typeof a.score !== 'number' && !a.talent)) return a;
    const j = normalizeJob(a.job);
    return { ...a, job: j, jobLabel: JOBS[j].label, stage: JOBS[j].stage, conversion: isConversionJob(j) };
  });
  // scoredNew = creatives that ACTUALLY got a number this call (not what we tried). pending falls
  // by real scores AND by capture-failures (resolved: dropped), so a board with an uncapturable
  // creative doesn't loop the client's re-score forever waiting on an ad that can never score.
  const scoredNew = Object.keys(freshBySig).length;
  const failedNew = Object.keys(failBySig).length;
  const _pending = Math.max(0, need.length - scoredNew - failedNew - need.filter(a => cachedBySig[creativeSig(a)]).length);
  // pending 0 when the cache would not take the scores: the next call would re-buy this same batch.
  return { ads: outChecked, scoredNew, reused: Object.keys(cachedBySig).length, pending: cacheWriteFailed ? 0 : _pending, scoreError: scoreError || (cacheWriteFailed ? 'score_cache_write_failed' : null), rateLimited, cacheWriteFailed };
}

// --- Batch API pre-scoring (admin only; nothing calls it until the outreach engine does) ----------
// The outreach engine scores the board of every candidate it DISCOVERS, and nobody is waiting on that
// answer: it is the one place where the Batch API (50% price, up to 24h) fits without making anyone
// wait. The split is: the SERVER owns the prompt and the parsing (so a rubric bump can never leave
// the batch out of sync with the live scorer), the CLIENT owns the transport (lotes.py in the engine).
//   prescorePrepare: the creatives that are NOT in the score cache, as ready-to-send batch requests
//                    (identical to what scoreAds would send), plus a job in Redis to commit against.
//   prescoreCommit:  the batch's answers go through the SAME parser and write the SAME adscore keys,
//                    so the board the engine reads next is a pure cache hit (0 tokens).
// Anything the batch does not resolve (expired, cancelled, unparseable) stays a cache miss and is
// scored live exactly as before, so this can only ever save money, never leave a board unscored.
const PRESCORE_TTL = 60 * 60 * 48;
const PRESCORE_PER_REQUEST = 8; // what the live path scores per call on a cached list
const PRESCORE_MAX_BYTES = 3_800_000; // Vercel caps a response at 4.5 MB; base64 creatives are the weight
const prescoreJobKey = (id) => 'prescore:job:' + id;

export async function prescorePrepare(ads, icp, redis, { perRequest = PRESCORE_PER_REQUEST } = {}) {
  if (!redis) return { ok: false, reason: 'no_redis' };
  if (!icp || icpIsUnknown(icp)) return { ok: false, reason: 'no_icp' };
  const keyOf = scoreKeyFn(icp);
  const { cachedBySig } = await loadScoreCache(ads, keyOf, redis);
  const seen = new Set();
  const need = ads.filter(a => { const sig = creativeSig(a); if (cachedBySig[sig] || seen.has(sig)) return false; seen.add(sig); return true; });
  const out = { ok: true, jobId: null, requests: [], need: need.length, cached: Object.keys(cachedBySig).length, truncated: false };
  if (!need.length) return out;
  const jobId = crypto.randomBytes(8).toString('hex');
  const chunks = [];
  let bytes = 0;
  for (let i = 0, n = 0; i < need.length; i += perRequest, n++) {
    const part = need.slice(i, i + perRequest);
    const { params, hadImg } = await buildScoreRequest(part, icp, { ttl: '1h' });
    const size = JSON.stringify(params).length;
    if (chunks.length && bytes + size > PRESCORE_MAX_BYTES) { out.truncated = true; break; } // the rest scores live later
    bytes += size;
    const cid = jobId + '-' + n;
    chunks.push({ cid, ads: part, hadImg });
    out.requests.push({ custom_id: cid, params });
  }
  await redis.set(prescoreJobKey(jobId), JSON.stringify({ icp, at: Date.now(), chunks }), { ex: PRESCORE_TTL });
  out.jobId = jobId;
  return out;
}

// results: { custom_id: { texto, usage } } as lotes.correr returns it. Missing / unparseable chunks are
// skipped (they stay cache misses). A score a person already paid for live is never overwritten.
export async function prescoreCommit(jobId, results, redis) {
  if (!redis) return { ok: false, reason: 'no_redis' };
  if (!/^[0-9a-f]{16}$/.test(String(jobId || ''))) return { ok: false, reason: 'bad_job' };
  const raw = await redis.get(prescoreJobKey(jobId));
  if (!raw) return { ok: false, reason: 'job_expired_or_done' };
  const job = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const keyOf = scoreKeyFn(job.icp);
  const res = { ok: true, written: 0, alreadyThere: 0, skipped: 0, failed: [] };
  for (const ch of job.chunks || []) {
    const r = results && results[ch.cid];
    if (!r || typeof r.texto !== 'string') { res.skipped += ch.ads.length; continue; }
    if (r.usage) recordUsage('board-score-lote', SCORE_MODEL, r.usage);
    let scored;
    try { scored = parseScoreText(ch.ads, r.texto, ch.hadImg); }
    catch (e) { res.failed.push({ custom_id: ch.cid, error: String(e.message).slice(0, 120) }); continue; }
    const { failSeen } = await loadScoreCache(ch.ads, keyOf, redis);
    const { entries } = scoredRowsToEntries(scored, keyOf, failSeen);
    let existing = [];
    try { existing = await redis.mget(...entries.map(e => e.key)); } catch (e) { existing = []; }
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const cur = existing[i] ? (typeof existing[i] === 'string' ? JSON.parse(existing[i]) : existing[i]) : null;
      // Only an empty slot, or a placeholder (an unscored marker / a capture failure whose retry window
      // opened), may be written. A real score, textless or talent row is somebody's finished work.
      const placeholder = !cur || cur._unscored || (cur._captureFail && !(cur.retryAt && Date.now() < cur.retryAt));
      if (!placeholder) { res.alreadyThere++; continue; }
      const wrote = await redis.set(e.key, JSON.stringify(e.val), cur ? { ex: e.ex } : { ex: e.ex, nx: true });
      if (wrote) res.written++; else res.alreadyThere++;
    }
  }
  try { await redis.del(prescoreJobKey(jobId)); } catch (e) { /* expires in 48h */ }
  return res;
}

// --- LinkedIn (free, via Jina Reader) -------------------------------------------------
// Pull a company's real LinkedIn ads (creative image + copy). Returns UNSCORED cards.
// PRIMARY LinkedIn source: the Apify public LinkedIn Ad Library actor. Unlike Jina's anonymous pool
// (shared IP rate-limit + fingerprinting) this is reliable, needs no login, and is cheap-per-ad
// ($0.0015/ad, capped by maxResults). Needs APIFY_TOKEN. Returns our normalized ad shape, or a
// reason so fetchLinkedInAds can fall back to Jina.
async function fetchLinkedInAdsViaApify({ company, limit = 12 } = {}) {
  const token = process.env.APIFY_TOKEN;
  if (!token) return { ok: false, reason: 'no_apify_token', ads: [] };
  const q = (company || '').trim();
  if (!q) return { ok: false, reason: 'no_company', ads: [] };
  // countries must be real ISO codes (not "ALL") and dateOption is required — matching the actor's
  // validated example. A spread of major B2B markets so we don't miss a company's ads by region.
  // Force RESIDENTIAL proxies — datacenter proxies (the default/free) get blocked by LinkedIn's
  // Cloudflare, which is exactly why the actor's runs were failing. Residential IPs get through, and
  // a LinkedIn scrape is small (~MBs) so it stays within Apify's free monthly credits.
  // dateOption: 'last-30-days' (not 'last-year') so the board shows ads CURRENTLY LIVE, not a year of
  // history. LinkedIn's ad library has no active/paused flag and the detail page exposes no run dates,
  // so its date filter is the only recency signal: it keeps ads that were DELIVERED (had impressions)
  // in a rolling 30-day window ending today, regardless of when they started. An ad still running shows;
  // one that stopped >30 days ago drops. Without this we told a prospect "your live ads" and showed
  // 6-month-dead campaigns (Softlandia: 83 historical ads vs 5 actually live). Same value as the Jina path.
  const input = { searchTerms: [q], searchMode: 'accountOwner', countries: ['US'], dateOption: 'last-30-days', maxResults: 20, fetchAdDetails: false, proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'] } };
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 30000); // cap wasted time when LinkedIn blocks the actor's proxies; falls back to Jina after
    const r = await fetch('https://api.apify.com/v2/acts/khadinakbar~linkedin-ads-scraper/run-sync-get-dataset-items?token=' + encodeURIComponent(token), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: c.signal,
    });
    clearTimeout(t);
    if (!r.ok) return { ok: false, reason: 'apify_' + r.status, ads: [] };
    const items = await r.json();
    if (!Array.isArray(items) || !items.length) return { ok: false, reason: 'apify_no_ads', ads: [] };
    // Field names vary across actor versions, so read each defensively.
    const pick = (o, keys) => { for (const k of keys) { if (o && o[k] != null && o[k] !== '') return o[k]; } return null; };
    const ads = items.map(it => {
      const cr = it.creative || it;
      const img = pick(it, ['imageUrl', 'image', 'imageURL', 'creativeImageUrl', 'creativeImage', 'thumbnailUrl']) || pick(cr, ['imageUrl', 'image', 'imageURL']);
      const head = pick(it, ['headline', 'title', 'head']) || pick(cr, ['headline', 'title']) || '';
      const body = pick(it, ['copy', 'body', 'text', 'description', 'commentary']) || pick(cr, ['copy', 'body', 'text']) || '';
      const adId = pick(it, ['adId', 'id', 'adLibraryId']) || (it.url ? (String(it.url).match(/(\d{6,})/) || [])[1] : null);
      const detailUrl = pick(it, ['url', 'adUrl', 'detailUrl', 'sourceUrl']) || (adId ? 'https://www.linkedin.com/ad-library/detail/' + adId : null);
      const advertiser = pick(it, ['advertiserName', 'advertiser', 'payerName', 'accountName']) || null;
      return { plat: 'LinkedIn', head: (head || (body || '').slice(0, 80) || '(untitled ad)'), body: body || '', img, cta: pick(it, ['ctaText', 'cta', 'callToAction', 'buttonText', 'ctaLabel']) || pick(cr, ['ctaText', 'cta', 'callToAction', 'buttonText']) || null, ctaUrl: null, dom: null, advertiser, detailUrl, adId, doc: /document-cover-images/.test(String(img || '')) };
    }).filter(a => a.img && /^https?:\/\//i.test(String(a.img)));
    // Same ad often repeats across countries — keep one per creative/id.
    const seen = new Set();
    const uniq = [];
    for (const a of ads) { const k = a.adId || String(a.img).split('?')[0]; if (seen.has(k)) continue; seen.add(k); uniq.push(a); }
    const out = uniq.slice(0, limit);
    if (!out.length) return { ok: false, reason: 'apify_no_creatives', ads: [] };
    return { ok: true, ads: out, via: 'apify', total: uniq.length };
  } catch (e) { return { ok: false, reason: 'apify_error:' + String(e && e.message || e).slice(0, 40), ads: [] }; }
}

export async function fetchLinkedInAds({ company, domain = '', limit = 12, _variant = false } = {}) {
  const t0 = Date.now();
  const r0 = await fetchLinkedInAdsOnce({ company, domain, limit });
  if (_variant || (r0.ok && r0.ads && r0.ads.length) || r0.reason !== 'no_ads') return r0;
  // A clean read that found nothing: the name may just be spelled differently from the LinkedIn page
  // ("Onitsecurity" vs "Onit Security"). One browser-engine try per variant, at most two, and only
  // while there is room left under the 60s function limit (scoring still has to run after).
  for (const v of linkedInNameVariants(company, domain).slice(0, 2)) {
    if (Date.now() - t0 > 22000) break;
    const r1 = await fetchLinkedInAdsOnce({ company: v, domain, limit, single: true });
    if (r1.ok && r1.ads && r1.ads.length) return { ...r1, _nameVariant: v };
  }
  return r0;
}

async function fetchLinkedInAdsOnce({ company, domain = '', limit = 12, single = false } = {}) {
  const q = (company || '').trim();
  if (!q) return { ok: false, reason: 'no_company', ads: [] };
  // Try Apify first (reliable, no rate-limit fingerprint); fall back to Jina's anon pool if it's not
  // configured or comes back empty.
  // Apify is wired up (fetchLinkedInAdsViaApify), but the khadinakbar actor is currently broken —
  // even with residential proxies it fails at page 0 ("LinkedIn search requests failed"), so calling
  // it only adds ~18s of latency for nothing. Gate it behind APIFY_LINKEDIN=1 so it's trivial to
  // re-enable once a WORKING actor is found (just set the env var), without slowing pulls today.
  let apifyReason = process.env.APIFY_TOKEN ? (process.env.APIFY_LINKEDIN === '1' ? 'apify_not_run' : 'apify_disabled') : 'apify_no_token';
  if (process.env.APIFY_TOKEN && process.env.APIFY_LINKEDIN === '1') {
    const ap = await fetchLinkedInAdsViaApify({ company: q, limit });
    if (ap.ok && ap.ads && ap.ads.length) { const owned = ownedByAdvertiser(ap.ads, { domain, company: q }); if (owned.length) return { ...ap, ads: owned, _apify: 'ok' }; }
    apifyReason = ap.reason || 'apify_empty';
  }
  // &dateOption=last-30-days => only ads DELIVERED in the last 30 days (LinkedIn's own filter), so the
  // board reflects what is CURRENTLY LIVE instead of every ad the advertiser ever ran. See the Apify
  // path above for why: no active flag / no per-ad run dates are exposed, this date filter is the only
  // recency signal. Verified it cuts a stale advertiser from 83 ads to 5 and drops months-dead campaigns.
  const target = 'https://www.linkedin.com/ad-library/search?accountOwner=' + encodeURIComponent(q) + '&dateOption=last-30-days';
  // A JINA_API_KEY lifts the anonymous rate limit. BUT a depleted/invalid key returns 401/402/403
  // and would make LinkedIn fail HARDER than no key at all — so if a keyed attempt hits one of
  // those, we DROP the key and fall back to Jina's anonymous pool for the remaining attempts.
  // Never let a bad key be worse than no key.
  let useKey = !!process.env.JINA_API_KEY;
  let lastReason = 'error';
  // 2 attempts stay under the 60s function limit (Google runs in parallel; scoring runs after).
  // Attempt 0: default engine (fast; an auth/credit failure returns in ~1s so the key-drop is cheap).
  // Attempt 1: Jina's browser engine, which gets past LinkedIn's Cloudflare far more often.
  for (let attempt = single ? 1 : 0; attempt < 2; attempt++) {
    if (attempt > 0 && !single) await new Promise(r => setTimeout(r, 600));
    // Jina bills per OUTPUT token, so strip the heavy non-content before it counts: scripts, styles,
    // svg, iframes. These are the bulk of a LinkedIn page's weight and CANNOT contain an ad card
    // (whose detail-anchor + data-delayed-url creative is real DOM), so parseAdCards is unaffected
    // while the returned payload — and the token cost per read — drops sharply. (Deliberately does
    // NOT strip nav/header/footer/aside: tiny extra savings, small risk of eating a card, not worth it.)
    const h = { 'X-Return-Format': 'html', 'X-Timeout': '20', 'X-Remove-Selector': 'script,style,noscript,svg,iframe' };
    if (useKey) h['Authorization'] = 'Bearer ' + process.env.JINA_API_KEY;
    // Solo las tarjetas (Costos, costos-1206-mas-ahorro a, Marina, 7 dic 2026): Jina devuelve el outerHTML
    // de cada <li class="search-result-item"> y nada mas de la pagina. parseAdCards corta justo por ese
    // li, asi que lee lo mismo. Medido el 7 dic: mismas 24 tarjetas, mismos ids y orden, en los dos
    // motores (8 empresas por defecto, 3 con browser y clave), y la mitad de tokens (Gong 53,8k -> 26,7k).
    // Sin ads Jina contesta 422 (no se cobra) en vez de 200 con 0 tarjetas: se trata como no_ads abajo.
    h['X-Target-Selector'] = 'li.search-result-item';
    const lastTry = attempt === 1;
    if (lastTry) h['X-Engine'] = 'browser';
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), lastTry ? 26000 : 15000);
      const r = await fetch('https://r.jina.ai/' + target, { headers: h, signal: controller.signal });
      await anotarJina(r, 'adlibrary', 'busqueda', useKey);
      clearTimeout(t);
      // 422 con el selector = la pagina cargo y no tiene ninguna tarjeta: una empresa sin ads, igual que el
      // 200 con 0 tarjetas de antes. Se sigue al otro motor, como se hacia con no_ads.
      if (r.status === 422) { lastReason = 'no_ads'; continue; }
      if (!r.ok) {
        lastReason = 'jina_' + r.status + (useKey ? '_keyed' : '_anon');
        // Key out of credits (402) or unauthorized (401/403): drop it, retry anonymously next round.
        if (useKey && (r.status === 402 || r.status === 401 || r.status === 403)) useKey = false;
        continue;
      }
      const html = await r.text();
      // Only keep ads that carry a real creative image — every board card must show a real
      // creative, never a text-only placeholder tile.
      // Filter to the company's OWN ads BEFORE slicing: the accountOwner name search is fuzzy and
      // returns homonyms (searching "Chaos" the 3D-render co pulls in "Fogo de Chao", a steakhouse).
      // `limit` counts DISTINCT cards: a template group's variants share one slot, so they can't crowd
      // the company's other ads out of the pull.
      const _ownAll = ownedByAdvertiser(parseAdCards(html, q).filter(a => a.img), { domain, company: q });
      const _slots = new Set();
      const ads = _ownAll.filter(a => { const k = a.tpl || a.adId; if (_slots.has(k)) return true; if (_slots.size >= limit) return false; _slots.add(k); return true; });
      // total = distinct creatives on the ad-library page (before the `limit` slice), for "12 of N".
      const _total = new Set(_ownAll.map(a => a.tpl || a.adId)).size;
      if (ads.length) return { ok: true, ads, _apify: apifyReason, total: _total };
      lastReason = 'no_ads';
    } catch (e) { lastReason = String(e && e.message || e); }
  }
  return { ok: false, reason: lastReason, ads: [], _apify: apifyReason };
}

// --- Google (free, via Ads Transparency Center RPC) -----------------------------------
// The Transparency Center site loads an advertiser's ads through an internal RPC that
// needs no auth. We call it directly with the domain and pull the real static creatives
// (tpc.googlesyndication.com/archive/simgad/...). Region 2764 = "anywhere". We keep only
// image creatives so every Google card shows a real creative (display/HTML ads carry no
// static image and no separate copy, so they'd be empty cards). Returns UNSCORED cards.
// A Google "collapsed ad" PLACEHOLDER is a Transparency Center UI artifact, NOT a real creative:
// a reused static simgad asset, tiny, black text on white reading "Collapsed ad on mobile /
// Collapsed ad on desktop / Expanded ad / more_vert". Google occasionally returns it as if it were
// an ad. It must never reach the board (we'd tell an advertiser their worst ad is an empty slot) or
// the counts. Detect it three ways so BOTH fresh pulls and already-cached/scored boards are covered:
// a known placeholder simgad id, a tiny render size, or a scorer verdict that flagged it blank.
export const GOOGLE_PLACEHOLDER_SIMGAD = new Set(['6364307266515146391']);
export function isJunkCreative(a) {
  if (!a) return true;
  if (a._captureFail) return true; // our capture gave the scorer nothing real; never show it as the advertiser's broken ad
  if (a.talent) return true;       // hiring / employer-brand post: speaks to candidates, not buyers (AD TAXONOMY)
  const id = (String(a.img || '').match(/simgad\/(\d+)/) || [])[1];
  if (id && GOOGLE_PLACEHOLDER_SIMGAD.has(id)) return true;                 // the reused placeholder asset
  if (a._w && a._h && a._w < 200 && a._h < 100) return true;               // too small to be a real ad creative
  const t = (String(a.title || a.head || '') + ' ' + String(a.verdict || '')).toLowerCase();
  if (/collapsed ad on (mobile|desktop)|expanded ad|more_vert/.test(t)) return true;
  if (/\b(blank|empty|collapsed)\b[\s\S]*\b(ad|unit|slot|creative)\b/.test(t) || t.indexOf('empty ad slot') !== -1 || t.indexOf('nothing to show') !== -1) return true;
  return false;
}
export const dropJunkCreatives = (ads) => (Array.isArray(ads) ? ads.filter(a => !isJunkCreative(a)) : ads);

// A Google "responsive"/search creative carries no static simgad image: its copy lives in a
// gzipped protobuf blob on the creative's preview URL (cr['1']['4'], a googleusercontent.com
// /ads/preview/content.js?...&overlay=<gzip-base64url>). Decode it to the ad's headline +
// description so search/responsive TEXT ads show on the board (scored from copy, no vision call)
// instead of being dropped the way they were before. Tolerant by design: any malformed blob
// returns null and that one ad is simply skipped — this never throws and never blocks the pull.
function _gproto(buf) {
  // minimal protobuf wire reader -> { fieldNo: [value, ...] } (Buffer for length-delimited, Number for varint)
  const out = {}; let i = 0;
  const vint = () => { let r = 0, s = 0; for (;;) { const b = buf[i++]; r += (b & 0x7f) * Math.pow(2, s); if (!(b & 0x80) || i > buf.length) break; s += 7; } return r; };
  while (i < buf.length) {
    const tag = vint(), fn = tag >> 3, wt = tag & 7; let v;
    if (wt === 0) v = vint();
    else if (wt === 2) { const ln = vint(); v = buf.slice(i, i + ln); i += ln; }
    else if (wt === 5) { v = buf.slice(i, i + 4); i += 4; }
    else if (wt === 1) { v = buf.slice(i, i + 8); i += 8; }
    else break;
    (out[fn] = out[fn] || []).push(v);
  }
  return out;
}
export function decodeGoogleOverlay(previewUrl) {
  try {
    const at = previewUrl.indexOf('overlay=');
    if (at < 0) return null;                       // asset-only responsive display ad: no inline copy
    let blob = previewUrl.slice(at + 'overlay='.length);
    const amp = blob.indexOf('&'); if (amp >= 0) blob = blob.slice(0, amp);
    blob = decodeURIComponent(blob).replace(/^=+/, '').replace(/-/g, '+').replace(/_/g, '/');
    const raw = zlib.gunzipSync(Buffer.from(blob, 'base64'));
    const top = _gproto(raw);
    const m = {};
    for (const chunk of (top[9] || [])) {          // repeated field 9 = { 1: key, 2: { 1: value } }
      if (!Buffer.isBuffer(chunk)) continue;
      const inner = _gproto(chunk);
      const name = inner[1] && Buffer.isBuffer(inner[1][0]) ? inner[1][0].toString('utf8') : '';
      let val = '';
      if (inner[2] && Buffer.isBuffer(inner[2][0])) { const sub = _gproto(inner[2][0]); if (sub[1] && Buffer.isBuffer(sub[1][0])) val = sub[1][0].toString('utf8'); }
      if (name && !(name in m)) m[name] = val;
    }
    const head = (m.headline || '').trim(), body = (m.description || '').trim();
    if (!head && !body) return null;
    return { head, body, visurl: (m.visurl || '').trim() };
  } catch (e) { return null; }
}

export async function fetchGoogleAds({ domain, company, limit = 12 } = {}) {
  const dom = (domain || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/^www\./i, '').toLowerCase();
  if (!dom) return { ok: false, reason: 'no_domain', ads: [] };
  const url = 'https://adstransparency.google.com/anji/_/rpc/SearchService/SearchCreatives?authuser=';
  const reqBody = 'f.req=' + encodeURIComponent(JSON.stringify({ '2': 100, '3': { '12': { '1': dom, '2': true } }, '7': { '1': 1, '2': 0, '3': 2764 } }));
  let data;
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 20000);
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'x-same-domain': '1',
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'accept': '*/*',
      },
      body: reqBody,
      signal: c.signal,
    });
    clearTimeout(t);
    if (!r.ok) return { ok: false, reason: 'google_' + r.status, ads: [] };
    data = JSON.parse(await r.text());
  } catch (e) { return { ok: false, reason: 'google_error', detail: String(e && e.message || e), ads: [] }; }

  const arr = Array.isArray(data && data['1']) ? data['1'] : [];
  const ads = [];
  const seen = new Set();
  // Only ads Google showed in the last 30 days (2026-11-11). The transparency search has no date
  // filter and returns a creative's whole history: highspot.com came back 82 of 100 creatives last
  // shown more than 30 days ago, sana.ai 30 of 30. Those were scored at full vision cost and shown as
  // "live" ads. Field 7 is the last-shown time in epoch seconds, the same 30-day window LinkedIn
  // (dateOption last-30-days) and Meta (activeStatus active) already use. No date = kept.
  const _cutoff = Date.now() / 1000 - 30 * 24 * 60 * 60;
  for (const c of arr) {
    const _last = Number(c && c['7'] && c['7']['1']);
    if (_last && _last < _cutoff) continue;
    const cr = c && c['3'];
    const htmlImg = cr && cr['3'] && cr['3']['2'];   // image creatives: an <img src="...simgad..."> string
    let img = null;
    if (typeof htmlImg === 'string') {
      const m = htmlImg.match(/https:\/\/tpc\.googlesyndication\.com\/archive\/simgad\/\d+/);
      if (m) img = m[0];
    }
    const AR = c['1'], CR = c['2'];
    const detailUrl = (AR && CR) ? `https://adstransparency.google.com/advertiser/${AR}/creative/${CR}?region=anywhere` : 'https://adstransparency.google.com/?region=anywhere&domain=' + encodeURIComponent(dom);
    if (img) {
      if (seen.has(img)) continue;
      // Drop Google's "collapsed ad" placeholder at the source (by known id or tiny render size) so it
      // never gets scored (wasted vision call) or shown as an empty slot.
      const _w = parseFloat((htmlImg.match(/width="?([\d.]+)/) || [])[1] || 0);
      const _h = parseFloat((htmlImg.match(/height="?([\d.]+)/) || [])[1] || 0);
      if (isJunkCreative({ img, _w, _h })) continue;
      seen.add(img);
      ads.push({
        plat: 'Google', head: '', body: '', img,
        cta: null, ctaUrl: null, dom,
        advertiser: c['12'] || null,
        detailUrl,
        adId: CR || null,
      });
      continue;
    }
    // No static image: a responsive / search creative. Recover its copy from the preview overlay blob
    // so it shows as a TEXT ad (scored from copy, no vision cost) instead of being dropped. Asset-only
    // responsive display creatives carry no inline text and still get skipped (decodeGoogleOverlay -> null).
    const previewUrl = cr && cr['1'] && cr['1']['4'];
    const txt = (typeof previewUrl === 'string') ? decodeGoogleOverlay(previewUrl) : null;
    if (txt) {
      const sig = 'g-txt|' + (txt.head || '').toLowerCase() + '|' + (txt.body || '').toLowerCase();
      if (seen.has(sig)) continue;
      seen.add(sig);
      ads.push({
        plat: 'Google', head: txt.head, body: txt.body, img: null, format: 'search',
        cta: null, ctaUrl: null, dom,
        advertiser: c['12'] || null,
        detailUrl,
        adId: CR || null,
      });
    }
  }
  // Google's domain search returns creatives from EVERY advertiser whose ads point at this domain.
  // For a normal company that's just them (semgrep.dev -> one advertiser). But a shared site-host
  // domain (notion.so, carrd.co, framer.website, ...) returns unrelated small businesses that use
  // it to host their landing page (a stone-crusher factory, a Korean dev shop). Keep only the
  // company's OWN ads:
  //  - advertisers whose name matches the company/domain token (notion -> "Notion Labs Japan"), else
  //  - if a SINGLE advertiser owns the whole result the domain maps cleanly to one account, which can
  //    be a person/agency name that does not contain the brand (semgrep.dev -> "Pablo Estrada"), so
  //    keep all; else (several advertisers, none match) it is a shared host with no owned ads -> none.
  const kept = ownedByAdvertiser(ads, { domain: dom, company });
  // total = distinct creatives this advertiser is running (before we slice to `limit`), so the board
  // can say "showing 12 of N" instead of implying the 12 are all of them.
  return { ok: true, ads: kept.slice(0, limit), total: kept.length };
}

// ---- Meta via a public Ad Library scraper on Apify ------------------------------------------
// Meta's official Ad Library API needs an identity confirmation tied to residency in the chosen country
// (Marina is abroad, so every ID was refused) and even when granted only returns EU/UK commercial
// ads, which is near-empty for US B2B SaaS. The public Ad Library web view shows every ACTIVE ad in
// any country with no verification. sukhdipp/meta-ad-library-scraper reads it at $0.0006 per ad, and
// `advertiserDomains` filters by landing domain BEFORE billing, so other advertisers' ads cost nothing.
// Chosen 30 oct over lergassy's ($0.00015): that one has no preview image on video ads.
// Meta runs INLINE in fetchAllAds, alongside LinkedIn and Google -- no button, no sign-in. The only
// thing between a board and an Apify charge is the FREE pre-filter: fetchAllAds asks for a Meta pull
// only when the advertiser's OWN site (already read for the ICP, zero extra cost) carries a Meta
// footprint -- a Pixel, a Facebook page, or an Instagram handle (metaHasFootprint). So the pull is live
// whenever an Apify token exists and that footprint is present; APIFY_META=0 is a hard kill switch.
export const META_ON = !!process.env.APIFY_TOKEN && process.env.APIFY_META !== '0';
// Meta rides the board's own weekly cadence now (Layer A FRESH_MS, 7 days): it re-pulls only when the
// board is opened and its list is stale, exactly like Google and LinkedIn -- no Meta-only refresh. The
// ~4-day death of Facebook's signed creative links is handled by persisting our own copy of each image
// (persistMetaImgs below + the image proxy in icp.js), not by re-pulling, so an open board costs at most
// one Apify run a week, not one a day.
const META_HIT_TTL = 24 * 60 * 60;        // positive run cache: a pull that found ads is reused for 24h
const META_EMPTY_TTL = 7 * 24 * 60 * 60;  // empty run cache: a week, so a non-advertiser costs at most one run a week
const META_DAY_CAP = 100; // runs per day across all accounts, at most ~$0.84
const META_IMG_TTL = 30 * 24 * 60 * 60;   // our stored copy of a creative: 30 days (dead ads fall off via the 30-day window)
/* Pero solo cuando la copia vive en Vercel Blob (en Redis queda un puntero de ~120 bytes). Si los bytes
   van a Upstash, 7 dias: meta:img lleno el plan gratis el 27 nov (136 de 250 MB) y se borraron 882 a
   mano. Un ad que sigue en vivo renueva sus 7 dias en cada bajada de Meta; uno apagado se cae solo en
   una semana. Auditoria 30 nov, punto 40 (Marina: "40 ok"). */
const META_IMG_TTL_REDIS = 7 * 24 * 60 * 60;
const META_LIVE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000; // drop a Meta ad last delivered >30 days ago, same window as Google

// A creative's image lives on Facebook's CDN behind a signed URL that dies ~4 days after the pull. We
// store our own copy keyed by the STABLE part of that URL (the asset path; the signature/query is what
// rotates) so the board can still show it for the 30-day life of the copy. The image proxy in icp.js
// reads the same key, so a store written here is served there. Non-fbcdn hosts (Google, LinkedIn) are
// not stored -- their links don't expire -- so this returns null for them.
export function metaImgKey(url) {
  try {
    const u = new URL(String(url));
    if (!/(^|\.)fbcdn\.net$/i.test(u.hostname)) return null;
    return 'meta:img:' + crypto.createHash('sha1').update(u.pathname).digest('hex');
  } catch (e) { return null; }
}
// Persist each Meta creative's bytes once per pull, reusing the same server-side fetch + downscale the
// scorer uses (_fetchImgB64). Best-effort and bounded: it runs only on a real Apify run (not a cache
// hit), over the <=12 ads we're about to show, in parallel, and `nx` so a re-pull never re-writes a copy
// that's already there. No tokens, no Apify -- just the image bytes, which we'd fetch to render anyway.
// The stored copy is only DISPLAYED (a board card a few hundred px wide), never scored, so it does not
// need the scorer's 800px / q88. Measured 27 nov 2026: meta:img held 136 MB of the 250 MB Upstash
// free tier at ~98 KB a copy and filled the database in 12 days, which made every write fail (scores
// stopped caching, boards re-scored on every open). 640px WebP q78 lands around 30-40 KB and stays sharp on a retina card. Any sharp
// failure keeps the scorer-sized bytes: a larger copy beats a missing image.
const META_IMG_STORE_EDGE = 640; // a board card is ~360px wide, so 640 stays sharp on a 2x screen
async function _storeCopy(b) {
  try {
    if (_sharp === undefined) {
      try { _sharp = (await import('sharp')).default; } catch (e) { _sharp = null; }
    }
    if (!_sharp) return b;
    const out = await _sharp(Buffer.from(b.data, 'base64'), { animated: false, failOn: 'none' })
      .resize({ width: META_IMG_STORE_EDGE, height: META_IMG_STORE_EDGE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .webp({ quality: 78 })
      .toBuffer();
    if (!out || !out.length) return b;
    const data = out.toString('base64');
    return data.length < b.data.length ? { media_type: 'image/webp', data } : b;
  } catch (e) { return b; }
}
/* Where stored images live (Marina, 2 dic 2026, adroast-1202-almacen): Cloudflare R2 when the project has
   its keys (10 GB free, no charge for traffic, no cap that pauses the site), Vercel Blob as the fallback, and
   Redis only as the last resort for a pointer-less copy. Redis keeps a ~120-byte pointer either way, so
   images can never fill Upstash again (27 nov 2026). R2 needs R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
   R2_BUCKET and R2_PUBLIC_URL (the bucket's public address); the account id is CF_ACCOUNT_ID. */
// A stored image's public address: R2 first, Blob second, null when neither is set up.
// The path gets a month prefix so the R2 brake (api/_r2.js) can walk objects oldest first; pass redis so
// the brake's counters see the write.
export async function storeImgObject(path, st, redis = null) {
  const buf = Buffer.from(st.data, 'base64');
  const full = r2Path(path);
  return (await r2Put(full, buf, st.media_type, redis)) || (await _blobPut(full, st));
}
export function imgStoreReady() { return r2Ready() || !!process.env.BLOB_READ_WRITE_TOKEN; }
// Shrinks any creative to the board size (640px WebP), the same treatment the Meta copies get.
export async function shrinkImg(b) { return _storeCopy(b); }

let _blobMod; // undefined = not tried, null = unavailable
async function _blobPut(path, st) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    if (_blobMod === undefined) { try { _blobMod = await import('@vercel/blob'); } catch (e) { _blobMod = null; } }
    if (!_blobMod) return null;
    const r = await _blobMod.put(path, Buffer.from(st.data, 'base64'), {
      access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: st.media_type,
      cacheControlMaxAge: 60 * 60 * 24 * 30,
    });
    return (r && r.url) || null;
  } catch (e) { console.error('[meta-img] blob put failed, storing in Redis:', String(e && e.message || e).slice(0, 120)); return null; }
}
const _imgExt = (st) => st.media_type === 'image/webp' ? 'webp' : st.media_type === 'image/png' ? 'png' : 'jpg';
const _metaPath = (key, st) => 'meta-img/' + key.slice('meta:img:'.length) + '.' + _imgExt(st);
// Shared by the pull-time store and the image proxy's self-heal, so both keep the small copy and use
// Blob when there is one (the self-heal used to write the full-size bytes straight to Redis).
export async function storeMetaImgCopy(redis, key, b) {
  if (!redis || !key || !b || !b.data) return;
  const st = await _storeCopy(b);
  const url = await storeImgObject(_metaPath(key, st), st, redis);
  const val = url ? { ct: st.media_type, blob: url } : { ct: st.media_type, data: st.data };
  await redis.set(key, JSON.stringify(val), { ex: url ? META_IMG_TTL : META_IMG_TTL_REDIS, nx: true });
}
async function persistMetaImgs(redis, ads) {
  if (!redis || !Array.isArray(ads) || !ads.length) return;
  await Promise.all(ads.slice(0, 12).map(async (a) => {
    const key = metaImgKey(a && a.img);
    if (!key) return;
    try {
      // The ad is still live (it came back in this pull): keep the copy we already have for another
      // META_IMG_TTL instead of letting it lapse 30 days after it was first stored, and skip the
      // re-download. Only a creative we have no copy of is fetched and stored.
      // Renueva con el plazo corto: sirve igual para un puntero de Blob (se vuelve a renovar en la proxima
      // bajada) y nunca estira a 30 dias unos bytes que estan en Upstash.
      try { if (await redis.expire(key, META_IMG_TTL_REDIS)) return; } catch (e) {}
      const b = await _fetchImgB64(a.img);
      if (b && b.data) {
        const st = await _storeCopy(b);
        // Images live in Vercel Blob when the project has a store (BLOB_READ_WRITE_TOKEN): Redis keeps
        // only a ~120-byte pointer, so images can never fill the database again (27 nov 2026 they took
        // 136 of 250 MB and every write, login included, failed). Without a store, or if the Blob write
        // fails, the bytes go to Redis as before.
        const url = await storeImgObject(_metaPath(key, st), st, redis);
        const val = url ? { ct: st.media_type, blob: url } : { ct: st.media_type, data: st.data };
        await redis.set(key, JSON.stringify(val), { ex: url ? META_IMG_TTL : META_IMG_TTL_REDIS, nx: true });
      }
    } catch (e) {}
  }));
}
async function fetchMetaAdsViaApify({ company, domain, pageId = null, hintPageId = null, hintIg = '', hintFb = '', limit = 12, redis = null, refresh = false, debug = false } = {}) {
  // debug (admin-gated in icp.js): collect a trace of every actor call -- input, HTTP status, raw item
  // count, the error body on a non-2xx -- and how many items each filter kept, so one run pinpoints
  // whether an empty board is an actor input error, a transient failure, or our own filtering.
  const dbg = debug ? { calls: [], filters: [] } : null;
  const token = process.env.APIFY_TOKEN;
  if (!token) return { ok: false, reason: 'no_apify_token', ads: [] };
  const dom = String(domain || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/^www\./i, '').toLowerCase();
  // Pull one exact page's ads regardless of how the page is named. `pageId` forces this as the primary
  // (a pasted Ad Library link). Accept a bare numeric id or anything we can read a numeric id out of.
  const toPid = (v) => { const s = String(v || '').trim(); if (/^\d{5,}$/.test(s)) return s; const m = s.match(/(?:view_all_page_id|page_id|[?&]id)=(\d{5,})/i); return m ? m[1] : ''; };
  const pid = toPid(pageId);
  // A HINT page id (the Facebook page linked on the advertiser's own site). NOT the primary -- that is
  // exactly what broke Damani (their site links a dead profile). Used only as a last fallback signal on
  // an empty domain pull, to catch ads that run under the linked page but neither click to the domain
  // nor name the brand in copy. Numeric only (a vanity would cost a resolve on every click).
  const hintPid = toPid(hintPageId);
  if (!pid && !dom) return { ok: false, reason: 'no_domain', ads: [] };
  // Cache the Apify run per resolved target (this exact page, or this domain) for the life of the
  // image links. A re-view of the board, a second account opening it, or re-pasting the same link
  // reuses the dataset and spends NO Apify token and NO day-cap slot. We cache the empty result too,
  // so finding out an advertiser has no matchable ads is paid for once, not every open.
  // `refresh` (a manual Refresh on the board) SKIPS this read and forces a fresh run, exactly as it
  // already re-pulls the Layer A list -- so a stale empty (e.g. cached under old detection code) can be
  // corrected on demand instead of waiting out the 7-day empty TTL. The fresh result still overwrites
  // the cache below, so later normal opens reuse it. The day cap still applies (the global cost guard).
  const runKey = 'meta:apify:run:' + (pid ? 'p:' + pid : 'd:' + dom);
  if (redis && !refresh) {
    try {
      const hit = await redis.get(runKey);
      if (hit) {
        const parsed = typeof hit === 'string' ? JSON.parse(hit) : hit;
        if (parsed && Array.isArray(parsed.ads)) return { ...parsed, cached: true };
      }
    } catch (e) {}
  }
  // Day cap, counted per Apify RUN (a cache hit above never reaches here). Each actor call bumps it.
  const bumpDay = async () => {
    if (!redis) return true;
    try {
      const dayKey = 'meta:apify:day:' + new Date().toISOString().slice(0, 10);
      const n = await redis.incr(dayKey);
      if (n === 1) await redis.expire(dayKey, 60 * 60 * 48);
      return n <= META_DAY_CAP;
    } catch (e) { return true; }
  };
  // One actor run. Returns { ok:true, items } or { ok:false, reason }. countries 'ALL', never 'US':
  // advertisers run outside the US (Damani in IN) and a US filter returned nothing for them. On a non-2xx
  // we READ the body and fold a snippet into the reason (a bare 'apify_meta_400' hid WHY -- input error vs
  // billing vs block), and record it in the debug trace.
  let _metaCut = false;
  const runActor = async (input, label = '') => {
    const url = 'https://api.apify.com/v2/acts/sukhdipp~meta-ad-library-scraper/run-sync-get-dataset-items?timeout=45&maxTotalChargeUsd=0.02&clean=true&token=' + encodeURIComponent(token);
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 50000);
    const _t0 = Date.now();
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: c.signal });
      // A run that used up (nearly) its whole 45s timeout was CUT, even when Apify still answers 200
      // with whatever the dataset held (often nothing). Remember it so an empty result from a cut run
      // is never cached as "no Meta ads" (QA R09/D07: sanalabs TIMED-OUT, damani no_ads).
      if (Date.now() - _t0 >= 40000) _metaCut = true;
      if (!r.ok) {
        let errBody = '';
        try { errBody = (await r.text()).slice(0, 800); } catch (e) {}
        if (dbg) dbg.calls.push({ label, input, httpStatus: r.status, ok: false, errBody });
        const snip = errBody.replace(/\s+/g, ' ').trim().slice(0, 120);
        return { ok: false, reason: 'apify_meta_' + r.status + (snip ? ':' + snip : ''), httpStatus: r.status, errBody };
      }
      const items = await r.json();
      if (!Array.isArray(items)) {
        if (dbg) dbg.calls.push({ label, input, httpStatus: r.status, ok: false, errBody: 'non_array_response' });
        return { ok: false, reason: 'apify_meta_bad_response' };
      }
      if (dbg) dbg.calls.push({ label, input, httpStatus: r.status, ok: true, rawCount: items.length });
      return { ok: true, items };
    } catch (e) {
      const msg = String(e && e.message || e).slice(0, 60);
      if (dbg) dbg.calls.push({ label, input, ok: false, errBody: 'fetch_error: ' + msg });
      return { ok: false, reason: 'apify_meta_error:' + msg.slice(0, 40) };
    }
    finally { clearTimeout(t); }
  };
  // Catalog / dynamic ads carry template tokens ("{{product.name}}"): skip any value still a template.
  const firstTxt = (...vs) => { for (const v of vs) { const x = String(v || '').trim(); if (x && !/\{\{[^}]*\}\}/.test(x)) return x; } return ''; };
  const list = (v) => (Array.isArray(v) ? v : []);
  // 30-day live window, a SAFE backstop on top of the actor's own activeStatus:'active' (which already
  // excludes dead ads at the source, unlike Google's transparency search that returns full history and so
  // NEEDS our client-side window). The actor returns `endDate` (YYYY-MM-DD, null while an ad is running).
  // We only drop on an old endDate when the item is NOT explicitly active -- a confirmed-active ad is kept
  // even with a populated endDate, because second-guessing Meta's own active flag would wrongly drop a
  // live ad (Damani's ads could carry an old endDate artifact). No date, or isActive:true, => kept.
  const _winCutoff = Date.now() - META_LIVE_WINDOW_MS;
  const _toMs = (v) => {
    if (v == null) return 0;
    if (typeof v === 'number' && isFinite(v)) return v > 1e12 ? v : v * 1000; // epoch ms vs epoch seconds
    const s = String(v).trim(); if (!s) return 0;
    if (/^\d{13}$/.test(s)) return Number(s);
    if (/^\d{10}$/.test(s)) return Number(s) * 1000;
    const t = Date.parse(s); return isFinite(t) ? t : 0; // ISO / YYYY-MM-DD
  };
  // endDate is this actor's delivery-stop field; keep the other names as defensive fallbacks.
  const _lastDeliveryMs = (it) => _toMs(
    it.endDate ?? it.end_date ?? it.adDeliveryStopTime ?? it.ad_delivery_stop_time ?? it.stopDate ?? it.deliveryStopTime ?? null
  );
  const parseItems = (items, tag = '') => {
    const st = dbg ? { tag, raw: Array.isArray(items) ? items.length : 0, noName: 0, inactive: 0, dropped30: 0, dup: 0, kept: 0, firstKeys: null, sampleDates: [] } : null;
    if (st && Array.isArray(items) && items[0]) {
      st.firstKeys = Object.keys(items[0]).slice(0, 50);
      for (const s of items.slice(0, 3)) st.sampleDates.push({ isActive: s.isActive, startDate: s.startDate ?? null, endDate: s.endDate ?? null, totalActiveDays: s.totalActiveDays ?? null, pageName: s.pageName, adId: s.adId ?? s.id ?? null });
    }
    const seen = new Set();
    const out = [];
    for (const it of items) {
      if (!it || !it.pageName) { if (st) st.noName++; continue; }
      if (it.isActive === false) { if (st) st.inactive++; continue; }
      const lastMs = _lastDeliveryMs(it);
      // Drop as dead only when it is old AND the item is not flagged active -- trust Meta's active flag.
      if (lastMs && lastMs < _winCutoff && it.isActive !== true) { if (st) st.dropped30++; continue; }
      const i0 = list(it.images)[0] || {};
      const v0 = list(it.videos)[0] || {};
      const img = i0.originalUrl || i0.resizedUrl || v0.previewImageUrl || null;
      const body = firstTxt(it.body, ...list(it.creativeBodies));
      const title = firstTxt(it.title, ...list(it.creativeTitles), it.linkDescription);
      // Collapse duplicates. The SAME creative runs across many ad sets and placements (Facebook /
      // Instagram / Reels), each served under a DIFFERENT CDN image URL, so an image-keyed signature
      // misses them. Key on the TEXT (title + body) first, and fall back to the image only when there
      // is too little text to key on. (Damani: 6 of 8 cards were the same ad under IG/FB placements.)
      const _nrm = (x) => String(x || '').toLowerCase().replace(/[^\w ]+/g, ' ').replace(/\s+/g, ' ').trim();
      const _txt = (_nrm(title) + ' ' + _nrm(body)).trim();
      const sig = _txt.length >= 12 ? ('t:' + _txt.slice(0, 180)) : ('i:' + (img ? String(img).split('?')[0] : String(seen.size)));
      if (seen.has(sig)) { if (st) st.dup++; continue; }
      seen.add(sig);
      out.push({
        plat: 'Meta',
        head: title || (body ? body.slice(0, 80) : '(untitled ad)'),
        body,
        img,
        cta: it.ctaText || null,
        ctaUrl: it.linkUrl || null,
        caption: firstTxt(it.caption),                               // Meta's display-link / byline line
        linkDomain: String(it.linkDomain || '').toLowerCase() || null, // the ad's click-destination domain
        adPageId: String(it.pageId || '') || null,                   // the Facebook page actually running the ad
        dom: null,
        advertiser: it.pageName,
        region: null,
        detailUrl: it.adLibraryUrl || null,
        adId: String(it.adId || it.id || '') || null,
        lastDeliveredAt: lastMs || null,               // delivery stop time (ms); null = still delivering
      });
    }
    if (st) { st.kept = out.length; dbg.filters.push(st); }
    return out;
  };

  // PRIMARY run: by page id when we have one (one exact page), else by advertiser DOMAIN (the actor
  // keeps only ads whose click-destination is that domain, so other brands cost nothing before billing).
  if (!(await bumpDay())) return { ok: false, reason: 'meta_day_cap', ads: [], _debug: dbg };
  // Tracks whether any actor call ERRORED (vs genuinely returned zero). An error-tainted empty must NOT be
  // cached as a confirmed "no ads" -- that is what froze a transient 400 as "no Meta" for the empty TTL.
  let lastErr = null;
  const primary = await runActor(pid
    ? { pageIds: [pid], countries: ['ALL'], activeStatus: 'active', maxAds: 14 }
    : { advertiserDomains: [dom], countries: ['ALL'], activeStatus: 'active', maxAds: 14 }, 'primary');
  if (!primary.ok) return { ok: false, reason: primary.reason, ads: [], _debug: dbg };
  const out = parseItems(primary.items, 'primary');
  // A page-id pull is one exact page, so every ad is owned by definition: no name re-check (it would
  // wrongly drop a page whose name doesn't echo the brand). A domain pull already kept only ads whose
  // destination is this brand's domain (ownership proof), so fall back to that set when the name check
  // finds no match (the name guard still trims a stray homonym the search let through when it matches).
  let finalAds;
  if (pid) {
    finalAds = out;
  } else {
    const owned = ownedByAdvertiser(out, { domain: dom, company, strict: true });
    finalAds = owned.length ? owned : out;
  }

  // AUTO-FALLBACK (domain pull only, on a zero). An advertiser's ads can be found three independent
  // ways and each catches what the others miss, so we try them in order and stop at the first that
  // yields ads -- an advertiser is thus missed only if ALL of them fail. `advertiserDomains` (the
  // primary above) filters by CLICK DESTINATION, so it comes back empty for ads that point at an
  // Instagram profile or a lead form while naming the site only in the caption (Damani). Each extra
  // signal fires only while still empty, is capped and day-counted, and the merged result caches under
  // the domain key -- so the common advertiser stays one run, Damani two, and a re-view spends nothing.
  if (!pid && !finalAds.length) {
    // Signal 2: keyword search on the company NAME. Keeps the ads that are theirs -- the advertiser name
    // echoes the company, or their domain shows in the ad text / display link / destination.
    if (String(company || '').trim() && await bumpDay()) {
      const kw = await runActor({ searchTerms: [String(company).trim()], countries: ['ALL'], activeStatus: 'active', maxAds: 20 }, 'kw');
      if (!kw.ok) lastErr = kw.reason;
      if (kw.ok) {
        const kwOut = parseItems(kw.items, 'kw');
        const nn = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
        const coN = nn(company);
        const domStem = nn(String(dom).replace(/\.[a-z.]+$/i, ''));
        const hIg = String(hintIg || '').toLowerCase().replace(/[^a-z0-9._]/g, '');
        const hFb = String(hintFb || '').toLowerCase().replace(/[^a-z0-9._-]/g, '');
        // An ad is theirs if ANY independent signal matches -- none of these is brand-specific, every
        // value comes from this board's own ICP (name, domain, social handles read off the site):
        //  - the advertiser name echoes the company (looser than the shared guard, which rejects
        //    "<brand> Consulting" pages as agencies);
        //  - their domain shows in the ad text / display link / click destination;
        //  - the ad runs under the exact Facebook page linked on their site;
        //  - the ad's click destination is their own Instagram or Facebook account. This last one is
        //    what recognises ads that send clicks to Instagram with the domain nowhere in the copy.
        const looseName = (adv) => { const a = nn(adv); return coN.length >= 5 && !!a && (a.includes(coN) || coN.includes(a)); };
        const refsDomain = (a) => {
          if (a.linkDomain && dom && (a.linkDomain.includes(dom) || dom.includes(a.linkDomain))) return true;
          const hay = nn([a.body, a.head, a.cta, a.ctaUrl, a.caption].join(' '));
          return domStem.length >= 5 && hay.includes(domStem);
        };
        const pageMatch = (a) => hintPid && a.adPageId && String(a.adPageId) === String(hintPid);
        const normH = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const destHandle = (a, host) => { const m = String(a.ctaUrl || '').toLowerCase().match(new RegExp(host.replace('.', '\\.') + '\\/([a-z0-9._-]{1,30})')); return m ? m[1] : ''; };
        const handleMatch = (a) => (!!hIg && normH(destHandle(a, 'instagram.com')) === normH(hIg)) || (!!hFb && normH(destHandle(a, 'facebook.com')) === normH(hFb));
        finalAds = kwOut.filter(a => looseName(a.advertiser) || refsDomain(a) || pageMatch(a) || handleMatch(a));
        if (dbg) dbg.filters.push({ tag: 'kw_ownership', parsed: kwOut.length, kept: finalAds.length, hints: { company, dom, hintPid, hintIg, hintFb }, droppedSample: kwOut.filter(a => !(looseName(a.advertiser) || refsDomain(a) || pageMatch(a) || handleMatch(a))).slice(0, 5).map(a => ({ advertiser: a.advertiser, linkDomain: a.linkDomain, adPageId: a.adPageId, ctaUrl: a.ctaUrl })) });
      }
    }
    // Signal 3: the Facebook page linked on the advertiser's OWN site. Catches ads that run under that
    // exact page but neither click to the domain nor name the brand in copy. A page pull is one exact
    // page, so every ad is owned by definition -- no filter. Last resort, so it fires only when the
    // domain and name signals both found nothing.
    if (!finalAds.length && hintPid && hintPid !== pid && await bumpDay()) {
      const hp = await runActor({ pageIds: [hintPid], countries: ['ALL'], activeStatus: 'active', maxAds: 14 }, 'hintPid');
      if (!hp.ok) lastErr = hp.reason;
      if (hp.ok) finalAds = parseItems(hp.items, 'hintPid');
    }
  }

  // An empty result after a FALLBACK errored is not a confirmed "no ads" -- return the error (uncached) so
  // a retry/refresh re-runs, instead of freezing a transient Apify hiccup as "no Meta" for the empty TTL.
  if (!finalAds.length && lastErr) return { ok: false, reason: lastErr, ads: [], _debug: dbg };
  if (!finalAds.length && _metaCut) return { ok: false, reason: 'apify_meta_cut', ads: [], _debug: dbg };

  const result = { ok: true, empty: !finalAds.length, ads: finalAds.slice(0, limit), total: finalAds.length, reason: finalAds.length ? 'ok' : 'no_ads', via: 'apify', _debug: dbg };
  // A debug run is a diagnostic: never persist images or write the board cache from it (no side effects,
  // no overwriting the real board result). The normal pull path does the caching.
  if (!debug) {
    // Store our own copy of each creative's image NOW, while Facebook's signed link is still alive (it dies
    // ~4 days out). This is the one real Apify run for this board this week, so it's the right moment to
    // grab the bytes; the image proxy serves them for the 30-day life of the copy. Bounded + best-effort.
    if (redis && finalAds.length) { try { await persistMetaImgs(redis, result.ads); } catch (e) {} }
    // Cache a HIT 24h (lets a forced refresh pick up new ads next day) and an EMPTY result a WEEK, so a site
    // that passed the free footprint gate but runs no ads costs at most one Apify run a week, not one per
    // open. The board's weekly cadence (Layer A) re-pulls a live advertiser, so one run/board/week. Strip
    // the debug payload before caching (it is null here anyway, since debug never reaches this write).
    // The site links to a Facebook/Instagram page (a hint) yet the library came back empty: likely a
    // miss, not a non-advertiser. Re-check in 12h instead of freezing "no Meta" for a week.
    const _hinted = !!(hintPageId || hintIg || hintFb || pageId);
    const cacheSec = finalAds.length ? META_HIT_TTL : (_hinted ? 12 * 60 * 60 : META_EMPTY_TTL);
    const { _debug, ...toCache } = result;
    if (redis) { try { await redis.set(runKey, JSON.stringify(toCache), { ex: cacheSec }); } catch (e) {} }
  }
  return result;
}

export async function fetchMetaAds({ company, domain, pageId = null, hintPageId = null, hintIg = '', hintFb = '', limit = 12, redis = null, refresh = false, debug = false } = {}) {
  if (!META_ON) return { ok: false, reason: 'meta_off', ads: [], _debug: debug ? { calls: [], filters: [], note: 'meta_off' } : null };
  return fetchMetaAdsViaApify({ company, domain, pageId, hintPageId, hintIg, hintFb, limit, redis, refresh, debug });
}

// The FREE pre-filter: a Meta footprint on the advertiser's OWN site (read off their HTML during the ICP
// build, zero cost) is what earns a paid Apify lookup. Any one of three signals counts, strongest first:
//   - a Meta Pixel (connect.facebook.net/.../fbevents.js or an fbq() call) -- the clearest proof they
//     run Meta ads at all, since the Pixel exists to optimise and measure them;
//   - a Facebook PAGE link (pageId or vanity);
//   - an Instagram link / handle (Instagram ads are Meta ads; an IG-only advertiser has no FB page).
// No footprint at all -> we never spend an Apify credit and report 'no_meta_footprint'. `metaPage` comes
// from extractMetaPage (icp.js). Damani passes on its Facebook link.
export function metaHasFootprint(metaPage) {
  return !!(metaPage && (metaPage.pageId || metaPage.vanity || metaPage.igHandle || metaPage.hasPixel));
}

// Merge a company's real ads across sources (LinkedIn + Google + Meta), score the whole set in one
// pass, and return one list. Each source is best-effort: one failing never sinks the others. Meta runs
// here now (it used to be a separate on-demand button) but ONLY when the free pre-filter passes: the
// advertiser's own site has to carry a Meta footprint (`metaPage`: a Pixel, a Facebook page, or an
// Instagram handle), or we never spend an Apify credit and report 'no_meta_footprint'. Damani carries a
// Facebook link, so it passes and the domain/name pull finds its live page; a site with no Meta footprint
// at all is skipped for free.
// Same-creative dedupe, shared by the pull (fetchAllAds) and the board response in icp.js. The serve
// side matters because lists saved BEFORE this dedupe existed keep their dupes for up to a week (QA 27
// nov: Augury still showed one Meta ad 8 times). Keeps the first SCORED copy of each creative, else the
// first copy, in the original order.
export function dedupeBoardAds(list) {
  const nrm = (x) => String(x || '').toLowerCase().replace(/[^\w ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const keyOf = (a) => {
    const t = (nrm(a.head || a.headline) + ' ' + nrm(a.body)).trim();
    const base = t.length >= 12 ? ('t:' + t.slice(0, 180))
      : a.img ? ('i:' + String(a.img).split('?')[0])
      : a.adId ? ('a:' + a.adId)
      : a.detailUrl ? ('d:' + String(a.detailUrl).split('?')[0]) : null;
    return base ? (String(a.plat || '') + '|' + base) : null;
  };
  const arr = Array.isArray(list) ? list : [];
  const best = new Map();
  arr.forEach((a, i) => {
    const k = keyOf(a);
    if (!k) return;
    const cur = best.get(k);
    if (cur === undefined || (typeof arr[cur].score !== 'number' && typeof a.score === 'number')) best.set(k, i);
  });
  return arr.filter((a, i) => { const k = keyOf(a); return !k || best.get(k) === i; });
}
export async function fetchAllAds({ company, domain, icp, metaPage = null, limit = 80, redis = null, refresh = false } = {}) {
  // Pull MANY creatives (cheap): the board shows the most-urgent few in full and the rest greyed/locked
  // for upsell, and the "X of N" count needs the real volume. Only a bounded batch gets scored (icp.js).
  const metaFoot = metaHasFootprint(metaPage);
  const metaTried = META_ON && metaFoot; // true = we actually ran (or cache-served) a Meta pull
  const [li, gg, mt] = await Promise.all([
    fetchLinkedInAds({ company, domain, limit: 30 }).catch(() => ({ ok: false, ads: [] })),
    fetchGoogleAds({ domain, company, limit: 40 }).catch(() => ({ ok: false, ads: [] })),
    metaTried
      ? fetchMetaAds({ company, domain, hintPageId: (metaPage && metaPage.pageId) || '', hintIg: (metaPage && metaPage.igHandle) || '', hintFb: (metaPage && metaPage.vanity) || '', limit: 12, redis, refresh }).catch(() => ({ ok: false, reason: 'meta_fetch_failed', ads: [] }))
      : Promise.resolve({ ok: false, reason: metaFoot ? 'meta_off' : 'no_meta_footprint', ads: [] }),
  ]);
  const sources = { linkedin: (li.ads || []).length, google: (gg.ads || []).length, meta: (mt.ads || []).length };
  // Surface why a source came back empty (LinkedIn Jina rate-limit, no Facebook page, etc.) even when
  // another source succeeded, so the UI can tell "none running" from "we couldn't fetch it".
  const notes = {
    linkedin: (li.ads && li.ads.length) ? 'ok' : (li.reason || 'no_ads'),
    linkedin_apify: li._apify || null, // debug: why Apify was/wasn't used for LinkedIn
    google: (gg.ads && gg.ads.length) ? 'ok' : (gg.reason || 'no_ads'),
    // 'ok' = live Meta ads. 'no_ads' = we paid for a pull and it came back empty. 'no_meta_footprint' =
    // the free pre-filter skipped it (no Pixel / FB page / IG on their site). 'meta_off' = kill switch.
    meta: (mt.ads && mt.ads.length) ? 'ok' : (mt.reason || 'no_ads'),
    meta_tried: metaTried,
  };
  let ads = [...(li.ads || []), ...(gg.ads || []), ...(mt.ads || [])];
  // Collapse same-creative dupes that each platform's own image/id dedup misses: the SAME ad under
  // different placements (Meta Instagram vs Facebook) or re-rendered at different sizes (Google
  // responsive) arrives as distinct image URLs / ad ids but identical copy. Key WITHIN a platform by
  // normalized visible text; fall back to image/id/detail only when an ad carries no readable copy, so
  // genuinely image-only creatives stay distinct. Runs before scoring, so we never pay to score a dupe,
  // and before the slice, so uniques are never dropped in favour of a dupe. (Damani showed the same
  // reel 6x under IG/FB placements; SmartBear showed one Google creative 6x at different sizes.)
  const _nrmTxt = (x) => String(x || '').toLowerCase().replace(/[^\w ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const _dedupeKey = (a) => {
    const t = (_nrmTxt(a.head || a.headline) + ' ' + _nrmTxt(a.body)).trim();
    const base = t.length >= 12 ? ('t:' + t.slice(0, 180))
      : a.img ? ('i:' + String(a.img).split('?')[0])
      : a.adId ? ('a:' + a.adId)
      : a.detailUrl ? ('d:' + String(a.detailUrl).split('?')[0]) : null;
    return base ? (String(a.plat || '') + '|' + base) : null;
  };
  ads = dedupeBoardAds(ads);
  // Totals are the honest distinct-creative count PER PLATFORM, taken from the deduped list so the
  // board's "showing X of N" never counts the dupes we just collapsed.
  const _platCount = (p) => ads.filter((a) => String(a.plat || '').toLowerCase() === p).length;
  const totals = { linkedin: _platCount('linkedin'), google: _platCount('google'), meta: _platCount('meta') };
  ads = ads.slice(0, limit);
  if (!ads.length) return { ok: false, reason: (li.reason || gg.reason || mt.reason || 'no_ads'), ads: [], sources, notes };
  if (icp) ads = await scoreAds(ads, icp);
  return { ok: true, ads, count: ads.length, sources, notes, totals };
}

// Back-compat: LinkedIn-only fetch + score (kept for any caller still using it).
export async function fetchAdsViaJina({ company, icp, limit = 12 } = {}) {
  const li = await fetchLinkedInAds({ company, limit });
  if (!li.ok) return li;
  let ads = li.ads;
  if (icp && ads.length) ads = await scoreAds(ads, icp);
  return { ok: true, ads, count: ads.length };
}

# Teardown generator

Builds a redesigned `/teardowns/<slug>` page (two-window ad to landing,
expandable findings, animated 5-axis scorecard, FAQ + JSON-LD) and wires it into
the site. Self-contained: downloads the ad creative + a thum.io landing
screenshot + the logo and base64-inlines them, so the page ships with no
external image deps.

## The input (v2)

One JSON with three parts: `meta`, `voice`, `roast`. See `pipedrive.json`.

- `roast`: paste the output of a real `roast_ad` call (overall_score, issues
  with title/score/explanation, landing_page_score). The 5-axis scorecard and
  the ring score are built straight from this, no retyping, so the numbers on
  the page are the product's own.
- `voice`: the only part that needs judgment and Marina's tone, hook (two lines),
  lede, findings (punchy title + what + fix, Ad/Page tag), faq. If `voice` omits
  `findings`, they are auto-derived from the roast issues. If it omits
  `scorecard`, it comes from the roast issues in order.
- `meta`: slug, name, domain, platform, date, human_date, initial, badge_color,
  ad_img (creative URL from list_live_ads), roast_link (or roast_id), title,
  meta_desc, og_desc, keywords, card_desc, related. `logo_url` and `lp_url`
  default to DuckDuckGo favicon + the homepage via thum.io if omitted.

## Generate + wire it in, one command

```
python3 scripts/gen_teardown.py teardowns/clickup/index.html \
  scripts/teardown-data/<slug>.json teardowns/<slug>/index.html --integrate
```

- arg 1 is any existing page, used only to borrow the shared inline CSS.
- `--integrate` adds the page to `teardowns/index.html` (card, newest first, +
  JSON-LD ItemList renumbered), `sitemap.xml`, and the `/work-with-us` proof list
  in `api/_board-og.js`. Idempotent: re-running skips files that already have the
  slug. Drop `--integrate` to only write the page.

Then verify locally (`python3 -m http.server`, open the page) and commit + push.
The home "Full teardowns" grid in `index.html` is left alone on purpose (keep it
a balanced four); add there by hand if wanted.

## Before / After in the Ad Library format (24 Dec, built into the generator)

Add `meta.ad` (the live ad as the Ad Library shows it: `brand`, `promo`, `body`, `domain`,
`title`, `cta`, `detail_url`; leave `title`/`cta` empty when the real ad has none, never invent)
and `meta.fix` (`body` 130-180 chars, `title` <= 70, `cta`, `ad_img`, optional `lp_img`), and
`voice.lede` as `{works, leaks}` (one line each, <= 75 chars). With those the generator writes the
Before/After blocks (both sides complete, pills `Before · their ad` / `Suggested fix`), and refuses
to write the page when: the After body or title break the LinkedIn rules, the lede is a paragraph,
or an After image carries old copy (Apple Vision reads the image, `scripts/ocr_image.swift`; most
words must be in the After copy). Without `ad`/`fix` the legacy two-window page is built.

## Gotchas

- No em/en dashes anywhere (project rule): hyphen, comma, colon. Double quotes in
  body text go in as `“ ”`; straight apostrophes are curled for you.
- `logo.clearbit.com` is often blocked from the shell; the DuckDuckGo favicon
  (`icons.duckduckgo.com/ip3/<domain>.ico`, ~32x32 PNG) resolves reliably.
- thum.io sometimes returns a spinner on a cold fetch; the generator retries, and
  `/wait/8/` gives the page time to render.

## New embed page (no saved roast)

`{"embed": true, "new": true, "meta": {...}, "voice": {...}}` builds a page from the
LinkedIn post and wires it in with `--integrate`, like a redesigned one. `meta` takes
`score` when the post stated one, otherwise `verdict`, plus `sev` for the hub chip,
`card_desc` and an optional `source_extra` link. `"ad_img": "roast"` on a full page
uses the creative saved with the roast. Findings without `score` render without a chip.

## State

Every page in the hub uses the monday format. Findings need a `score` from the roast
so each row carries a chip. A rotated ad can still be found in the LinkedIn Ad Library:
search the advertiser with a keyword, the detail page gives the creative and destination.

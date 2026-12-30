#!/usr/bin/env python3
"""Builds the search pages from scripts/search_pages_data.py using the head, styles, header and
footer of tools/adspyder-alternative (one design, no copies to maintain). Also fills the FAQ schema
from the same questions shown on the page. Usage: python3 scripts/gen_search_pages.py"""
import html, json, os, re, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "scripts"))
from search_pages_data import PAGES
BASE = "https://www.adroast.in/"
TODAY = "2026-12-30"
tpl = open(os.path.join(R, "tools/adspyder-alternative/index.html")).read()
STYLE = re.search(r"<style>.*?</style>", tpl, re.S).group(0).replace("</style>", ".prose ul{padding-left:20px;margin:10px 0}.prose li{margin:7px 0;font-size:15px;color:var(--ink-2);line-height:1.6;max-width:66ch}\n</style>")
ORG = re.search(r'<script type="application/ld\+json">(?=\{"@context":"https://schema.org","@type":"Organization").*?</script>', tpl, re.S).group(0)
ORG = ORG.replace("live B2B LinkedIn and Google ads", "live B2B LinkedIn, Google and Meta ads")
FOOT = re.search(r"<footer.*?</footer>", tpl, re.S).group(0)
ld = lambda d: '<script type="application/ld+json">%s</script>' % json.dumps(d, ensure_ascii=False)
e = html.escape

def page(p):
    url = BASE + p["path"]
    guide = p.get("article")
    s = [ld({"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in p["faq"]]})]
    if guide:
        s.append(ld({"@context": "https://schema.org", "@type": "Article", "headline": p["title"], "description": p["desc"],
            "author": {"@type": "Person", "name": "Marina Kogan", "url": BASE + "about"},
            "publisher": {"@type": "Organization", "name": "AdRoast", "url": BASE},
            "datePublished": TODAY, "dateModified": TODAY, "mainEntityOfPage": url}))
    form = ""
    if p.get("form"):
        ph, btn, note = p["form"]
        form = ('<form class="audit-form" action="/board" method="get">\n<input type="text" name="site" placeholder="%s" aria-label="Website" autocomplete="url" inputmode="url" required>\n'
                '<button class="btn btn-primary" type="submit">%s</button>\n</form>\n<p class="audit-note">%s</p>\n') % (ph, btn, note)
    secs = "\n".join('<div class="wrap section">\n<h2 class="stitle">%s</h2>\n%s\n</div>\n' % (t, b) for t, b in p["sections"])
    faq = "\n".join("<p><strong>%s</strong> %s</p>" % (e(q, False), e(a, False)) for q, a in p["faq"])
    cards = "\n".join('<a class="tcard" href="%s"><div class="tcard-top"><div class="tcard-badge" style="background:#0a66c2">%s</div><div><div class="tcard-co">%s</div></div></div><h3>%s</h3><p>%s</p><div class="foot">Open<span class="go">&rarr;</span></div></a>' % (h, k[0], k, t, d) for h, k, t, d in p["related"])
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(p['title'])}</title>
<meta name="description" content="{e(p['desc'])}">
<link rel="canonical" href="{url}">
<meta name="author" content="Marina Kogan">
<meta property="og:type" content="{'article' if guide else 'website'}">
<meta property="og:site_name" content="AdRoast">
<meta property="og:title" content="{e(p['title'])}">
<meta property="og:description" content="{e(p['desc'])}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{BASE}apple-touch-icon.png">
<meta name="twitter:card" content="summary">
<link rel="icon" href="/favicon.ico">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/teardowns/roast.css">
{STYLE}
{chr(10).join(s)}
{ORG}
</head>
<body>
<header class="bar"><div class="bar-in"><a class="brand" href="/"><img src="/apple-touch-icon.png" alt="AdRoast" width="24" height="24">AdRoast<span class="slash">/</span><span class="sub">{p['sub']}</span></a><a class="btn btn-primary cta" href="/?library=1">Roast your ads free</a></div></header>
<main>
<div class="wrap hero">
<span class="eyebrow">{p['eyebrow']}</span>
<h1>{p['h1']}</h1>
<p class="lede">{p['lede']}</p>
{form}</div>

{secs}
<div class="wrap section">
<h2 class="stitle">Questions</h2>
<div class="prose">
{faq}
</div>
</div>

<div class="wrap"><div class="band"><h2>{p['band'][0]}</h2><p>{p['band'][1]}</p><a class="btn btn-red" href="/?library=1">Audit my ads free &rarr;</a></div></div>

<div class="wrap section">
<h2 class="stitle">Keep reading</h2>
<div class="grid">
{cards}
</div>
</div>
</main>
{FOOT}
</body>
</html>
"""

for p in PAGES:
    d = os.path.join(R, p["path"]); os.makedirs(d, exist_ok=True)
    out = page(p); assert "\u2014" not in out and "\u2013" not in out, p["path"]
    open(os.path.join(d, "index.html"), "w").write(out); print("ok", p["path"], len(out))

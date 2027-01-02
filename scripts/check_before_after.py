#!/usr/bin/env python3
"""Automatic test of every case study page (Marina, 2 Jan 2027 11:08). Fails unless each page has:
  ad before + after as a whole ad (copy, creative, title, CTA; Google: headline + description) or a note when the real ad never had that piece;
  landing before + after showing only the first screen (hero), same size, browser shaped; images on disk; the title from the data file; the same title on the hub card;
  no long dash in our own text.
With --render (needs playwright) it also opens each page at 1000 and 375 px: nothing clipped, every image loaded, the
landing window wider than tall, before/after blocks equally long, no sideways scroll.
Usage: python3 scripts/check_before_after.py [--render] [slug ...]   Exit 1 on any failure."""
import html, json, os, re, sys
from PIL import Image
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = json.load(open(os.path.join(R, "scripts/teardown-data/before-after.json"), encoding="utf-8"))
txt = lambda s: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()
n = lambda s: re.sub(r"\W+", "", txt(s)).lower()
hub = open(os.path.join(R, "teardowns/index.html"), encoding="utf-8").read()
pages = sorted(x for x in os.listdir(os.path.join(R, "teardowns")) if os.path.exists(os.path.join(R, "teardowns", x, "index.html")))
rd = lambda p: open(p, "rb").read()

def check(s):
    E = []
    if s not in D: return ["no entry in before-after.json: every case study needs the shared before/after block"]
    d = D[s]; T = os.path.join(R, "teardowns", s); h = open(os.path.join(T, "index.html"), encoding="utf-8").read()
    if h.count("<!--ba:start-->") != 1: return ["shared before/after block missing"]
    b = h[h.index("<!--ba:start-->"):h.index("<!--ba:end-->")]
    if re.search(r'<[^>]+class="(?:twostage|win (?:ad|lp) )', h.replace(b, "")): E.append("old ad/landing section still there")
    if n(re.search(r"<h1>(.*?)</h1>", h, re.S).group(1)) != n(d["title"]): E.append("h1 is not the title in the data file")
    c = re.search(r'href="/teardowns/%s">.*?<h3>(.*?)</h3>' % re.escape(s), hub, re.S)
    if c and n(c.group(1)) != n(d["title"]): E.append("hub card has another title")
    if re.search("[—–]", d["title"]): E.append("long dash in title")
    if d.get("ad"):
        cols = re.split(r'(?=<div class="col (?:today|fix)">)', b.split("The landing page")[0])[1:]
        if len(cols) != 2: E.append("ad before/after cards missing")
        for side, body in zip(("before", "after"), cols):
            a = d["ad"][side]; g = d["platform"] == "google"
            for f in ("copy", "title") + (() if g else ("cta",)):
                if a.get(f):
                    if n(a[f]) not in n(body): E.append("%s ad: %s not on the page" % (side, f))
                elif side == "after": E.append("after ad: no %s" % f)
                elif not (a["gaps"].get(f) or (f == "cta" and a["gaps"].get("title"))): E.append("before ad: %s missing and not declared" % f)
            if not g and "ba-ad-%s.webp" % side not in body: E.append("%s ad: no creative" % side)
            if side == "after" and re.search("[—–]", a["copy"] + a["title"]): E.append("long dash in the after copy")
        if d["ad"]["after"]["copy"] == d["ad"]["before"]["copy"]: E.append("after copy equals before")
        if not E and d["platform"] != "google" and rd(T + "/ba-ad-before.webp") == rd(T + "/ba-ad-after.webp"): E.append("ad image after equals before")
    else: E.append("no ad before/after: find the real ad (Ad Library); a page without it does not pass")
    for side in ("before", "after"):
        for k in (["ad"] if d.get("ad") and d["platform"] != "google" else []) + ["hero"]:
            p = os.path.join(T, "ba-%s-%s.webp" % (k, side))
            if not os.path.exists(p): E.append("missing " + p); continue
            w, hh = Image.open(p).size
            if k == "hero" and not .35 <= hh / w <= .8: E.append("landing %s is not just the first screen (%dx%d)" % (side, w, hh))
            if k == "hero" and [w, hh] != d["lp"]["size"]: E.append("landing %s size differs from the data" % side)
        if "ba-hero-%s.webp" % side not in b: E.append("landing %s not on the page" % side)
    if not E and rd(T + "/ba-hero-before.webp") == rd(T + "/ba-hero-after.webp"): E.append("landing after equals before")
    return E

JS = """async()=>{const E=[];for(const i of document.querySelectorAll('.ba2 img')){i.loading='eager';try{await i.decode()}catch(e){E.push('image not loaded '+(i.getAttribute('src')||'').slice(0,60))}}
for(const e of document.querySelectorAll('.ba2 .adcopy,.ba2 .adfoot,.ba2 .adtop,.ba2 .gh'))if(e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2)E.push('clipped '+e.className+' '+e.innerText.slice(0,30));
for(const e of document.querySelectorAll('.ba2 .win .shot')){const i=e.querySelector('img');if(i&&i.getBoundingClientRect().height>e.getBoundingClientRect().height+2)E.push('image cut by its window '+i.getAttribute('src'))}
for(const e of document.querySelectorAll('.ba2 .win.lp')){const r=e.getBoundingClientRect();const q=(r.height-28)/r.width;if(q>.85||q<.33)E.push('landing is not one browser-shaped screen '+q.toFixed(2))}
if(innerWidth>720)for(const g of document.querySelectorAll('.ba2 .bagrid')){const t=[...g.querySelectorAll('.win')].map(x=>x.getBoundingClientRect().height);if(Math.abs(t[0]-t[1])>2)E.push('before and after have different lengths '+t.map(Math.round))}
if(document.documentElement.scrollWidth>innerWidth+1)E.push('sideways scroll');return E}"""

def render(L):
    import functools, http.server, threading
    from playwright.sync_api import sync_playwright
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory=R)); threading.Thread(target=srv.serve_forever, daemon=True).start()
    out = {s: [] for s in L}
    with sync_playwright() as p:
        b = p.chromium.launch()
        for w in (1000, 375):
            pg = b.new_page(viewport={"width": w, "height": 900})
            for s in L:
                pg.goto("http://127.0.0.1:%d/teardowns/%s/" % (srv.server_port, s)); out[s] += ["%dpx: %s" % (w, x) for x in pg.evaluate(JS)]
        b.close()
    srv.shutdown(); return out

if __name__ == "__main__":
    bad = 0; args = sys.argv[1:]; L = [a for a in args if a != "--render"] or pages
    seen = render(L) if "--render" in args else {}
    for s in L:
        e = check(s) + seen.get(s, []); bad += bool(e); print(("FAIL " if e else "ok   ") + s + ("  " + "; ".join(e) if e else ""))
    print("%d pages, %d failing" % (len(L), bad)); sys.exit(1 if bad else 0)

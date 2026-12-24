#!/usr/bin/env python3
"""Checks every After ad in teardowns/*/index.html against the LinkedIn copy rules
(Marina 23-24 Dec 2026): body 130-180 chars, ONE paragraph, first sentence inside
125 chars, footer title <= 70; After has brand, copy, title and CTA; Before shows
the whole original ad (brand + creative; copy/title/CTA when the capture has them). Exit 1 on any failure.
Usage: python3 scripts/check_teardown_ads.py [page.html ...]"""
import sys, re, glob, html

def check_html(h, name="page"):
    errs = []
    m = re.search(r'<(?:a|div) class="win ad today"(.*?)(?=<(?:a|div) class="win ad fix"|</div>\s*<p class="stitle"|$)', h, re.S)
    if m and 'class="win ad fix"' in h and not re.search(r'class="adtop"', m.group(1)):
        errs.append("Before must show the whole original ad (brand missing)")
    lw = re.search(r'<p class="lede"><span class="lw"><b>What works</b>(.*?)</span><span class="ll"><b>Where it leaks</b>(.*?)</span></p>', h, re.S)
    if 'class="win ad fix"' in h:
        if not lw: errs.append("lede must be two lines: What works / Where it leaks")
        else:
            for g in lw.groups():
                if len(html.unescape(re.sub(r"<[^>]+>", "", g))) > 75: errs.append("lede line over 75 chars (one row)")
    f = re.search(r'class="win ad fix"(.*?)(?=<p class="stitle"|$)', h, re.S)
    if not f:
        return errs
    b = f.group(1)
    for k in ("adtop", "adcopy", "adfoot"):
        if 'class="%s"' % k not in b:
            errs.append("After missing " + k)
    c = re.search(r'class="adcopy"[^>]*>(.*?)</div>', b, re.S)
    if c:
        t = html.unescape(re.sub(r"<[^>]+>", "", c.group(1))).strip()
        if "\n" in t: errs.append("After body has line breaks")
        if not 130 <= len(t) <= 180: errs.append("After body %d chars, allowed 130-180" % len(t))
        s = re.search(r"[.!?](\s|$)", t)
        if (s.end() if s else len(t)) > 125 and len(t) > 125 and (s is None or s.start() + 1 > 125):
            errs.append("first sentence not inside 125 chars")
    ft = re.search(r'class="adfoot">.*?<b[^>]*>(.*?)</b>.*?<i>(.*?)</i>', b, re.S)
    if not ft: errs.append("After footer has no title or CTA")
    elif len(html.unescape(ft.group(1))) > 70: errs.append("After title over 70 chars")
    return errs

if __name__ == "__main__":
    bad = 0
    for p in (sys.argv[1:] or sorted(glob.glob("teardowns/*/index.html"))):
        e = check_html(open(p).read(), p)
        print(("FAIL " if e else "ok   ") + p + ("  " + "; ".join(e) if e else ""))
        bad += bool(e)
    sys.exit(1 if bad else 0)

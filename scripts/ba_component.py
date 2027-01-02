#!/usr/bin/env python3
"""The ONE before/after block of every case study (Marina, 2 Jan 2027 11:08: "the ad should show not only the
creative but the whole ad, with the copy, the title, the CTA, and then the landing page should be like a shape of a
landing page, which is not square. Apply that for all of the case studies").

  Row 1  the whole ad, before and after, as its platform shows it (LinkedIn, Meta or Google), narrow card.
  Row 2  the landing page, before and after, in a browser window: ONLY the first screen, the hero (Marina, 2 Jan 2027 19:47:
         "you should show just the first screen, like the hero, nothing else"). Before and after share one size, wider than tall.

Data: scripts/teardown-data/before-after.json, one entry per slug. Images: teardowns/<slug>/ba-{ad,hero}-{before,after}.webp
A piece that does not exist is declared in the data ("gaps") and shown as a grey note. Never fill it with invented copy.
Usage: python3 scripts/ba_component.py [slug ...]   rewrites the block, the title and the hub card of each page.
gen_teardown.build() calls render() for any slug that has an entry."""
import html as H, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "scripts/teardown-data/before-after.json")
START, END = "<!--ba:start-->", "<!--ba:end-->"
e = lambda t: H.escape((t or "").replace("'", "’"), quote=True)

CSS = """<style>
.ba2 .bagrid{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:start;margin:0}
.ba2 .col{min-width:0;display:flex;flex-direction:column;align-items:center}
.ba2 .pill{display:block;width:240px;max-width:100%;box-sizing:border-box;text-align:center;margin:0 0 10px;padding:8px 10px;border-radius:999px;font-size:12.5px;line-height:1;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#fff;white-space:nowrap}
.ba2 .today .pill{background:#dc2626}.ba2 .fix .pill{background:#0f6e56}
.ba2 .win{width:100%;box-sizing:border-box;display:block;border:1px solid #dfe3e8;background:#fff;box-shadow:none;overflow:hidden}
.ba2 .win.ad{max-width:340px;border-radius:8px;font-family:-apple-system,system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1c1e21}
.ba2 .adtop{display:flex;align-items:center;gap:8px;padding:12px 12px 8px;background:#fff}
.ba2 .adtop img,.ba2 .adtop .who{width:38px;height:38px;flex:none;object-fit:contain;border:1px solid #eceff2;box-sizing:border-box;border-radius:2px;background:#fff}
.ba2 .pf-meta .adtop img{border-radius:50%}.ba2 .adtop .who{border-radius:50%;background:#e4e7eb}
.ba2 .adtop b{display:block;font-size:14px;line-height:1.25;color:inherit}.ba2 .adtop small{display:block;font-size:11.5px;line-height:1.35;color:#65676b}
.ba2 .win.ad .adcopy{padding:0 12px 10px;font-size:13px;line-height:1.45;color:inherit;background:#fff;white-space:pre-line;display:block;height:auto;min-height:0;max-height:none;overflow:visible;-webkit-line-clamp:none}
.ba2 .win.ad .adfoot,.ba2 .win.ad .adtop{height:auto;min-height:0;max-height:none}h1{text-wrap:balance}
.ba2 .win.ad .shot{max-height:none;line-height:0;background:#f0f2f5;position:static}
.ba2 .win.ad .shot img{width:100%;height:auto;display:block}
.ba2 .win.ad .shot.tall{aspect-ratio:4/5}.ba2 .win.ad .shot.tall img{width:100%;height:100%;object-fit:contain}
.ba2 .adfoot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;background:#fff;border-top:1px solid #eceff2}
.ba2 .pf-linkedin .adfoot{background:#edf3f8}.ba2 .pf-meta .adfoot{background:#f0f2f5}
.ba2 .adfoot .d{display:block;font-size:11px;color:#65676b;line-height:1.3}.ba2 .pf-meta .adfoot .d{text-transform:uppercase}
.ba2 .adfoot b{display:block;font-size:13.5px;line-height:1.3;color:inherit}
.ba2 .adfoot i{flex:none;font-style:normal;font-weight:600;font-size:13px;padding:6px 14px;line-height:1.2;white-space:nowrap}
.ba2 .pf-linkedin .adfoot i{border:1px solid #0a66c2;color:#0a66c2;border-radius:999px;background:transparent}
.ba2 .pf-meta .adfoot i{background:#d8dadf;color:#050505;border-radius:6px}
.ba2 .miss{display:block;flex:none;max-width:100%;font-size:12px;line-height:1.4;color:#65676b;font-style:italic;font-weight:400}
.ba2 .pf-google{max-width:400px;padding:16px;font-family:arial,sans-serif}
.ba2 .pf-google .adtop{padding:6px 0 6px}.ba2 .pf-google .adtop img{width:28px;height:28px;border-radius:50%}
.ba2 .pf-google .sp{font-size:13px;font-weight:700;color:#202124}
.ba2 .pf-google .gh{font-size:19px;line-height:1.3;color:#1a0dab;margin:2px 0 4px;font-weight:400}
.ba2 .win.pf-google .adcopy{padding:0;font-size:14px;color:#4d5156}
.ba2 .win.lp{border-radius:10px}
.ba2 .win.lp .wh{margin:0;display:flex;align-items:center;gap:6px;height:28px;padding:0 12px;background:#f1f3f6;border:0;border-bottom:1px solid #e3e6ea}
.ba2 .win.lp .wh i{width:8px;height:8px;border-radius:50%;background:#cfd5dc}.ba2 .win.lp .wh span{margin-left:6px;font-size:11px;color:#64748b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ba2 .win.lp .shot{aspect-ratio:auto;max-height:none;overflow:hidden;line-height:0;position:static;background:#fff}
.ba2 .win.lp .shot img{width:100%;height:auto;display:block}
.ba2 .win.lp .shot.part{background:#eef1f5;aspect-ratio:10/13}.ba2 .win.lp .shot.part .miss{padding:22px 18px;text-align:center;line-height:1.5}
.ba2 .gapbox{border:1px dashed #cbd5e1;border-radius:10px;padding:18px;font-size:13.5px;line-height:1.5;color:#64748b;margin:0}
@media(min-width:721px){.ba2 .bagrid{align-items:stretch}.ba2 .win.ad{flex:1 0 auto;display:flex;flex-direction:column}.ba2 .win.ad>*{flex:none}.ba2 .win.ad>.adcopy{flex:1 0 auto}}
@media(max-width:720px){.ba2 .bagrid{grid-template-columns:1fr}}
</style>"""

def _ad(d, side):
    a, pf = d["ad"][side], d["platform"]
    cls = "today" if side == "before" else "fix"
    pill = "Before &middot; their ad" if side == "before" else "After &middot; suggested fix"
    who = '<span class="who"></span>' if d.get("person") else '<img data-adlogo alt="">'
    miss = lambda k: '<span class="miss">%s</span>' % e(a["gaps"][k])
    if pf == "google":
        inner = ('<div class="sp">Sponsored</div><div class="adtop">%s<div><b>%s</b><small>%s</small></div></div>'
                 '<div class="gh">%s</div><div class="adcopy">%s</div>') % (who, e(d["brand"]), e(d["domain"]), e(a["title"]), e(a["copy"]))
    else:
        promo = d.get("promo") or ("Sponsored" if pf == "meta" else "Promoted")
        copy = e(a["copy"]) if a.get("copy") else miss("copy")
        w, h = a["size"]
        foot = '<div><span class="d">%s</span>%s</div>%s' % (
            e(d["domain"]), "<b>%s</b>" % e(a["title"]) if a.get("title") else miss("title"),
            "<i>%s</i>" % e(a["cta"]) if a.get("cta") else ("" if not a.get("title") else miss("cta")))
        inner = ('<div class="adtop">%s<div><b>%s</b><small>%s</small></div></div><div class="adcopy">%s</div>'
                 '<div class="shot%s"><img src="/teardowns/%s/ba-ad-%s.webp" width="%d" height="%d" loading="lazy" alt="%s"></div><div class="adfoot">%s</div>') % (
                 who, e(d["brand"]), e(promo), copy, " tall" if h > w * 1.3 else "", d["slug"], side, w, h,
                 e("%s ad" % d["name"] if side == "before" else "Illustrative mockup, not a real %s ad" % d["name"]), foot)
    return '<div class="col %s"><span class="pill">%s</span><div class="win ad %s pf-%s">%s</div></div>' % (cls, pill, cls, pf, inner)

def _lp(d, side):
    l = d["lp"]; cls = "today" if side == "before" else "fix"
    pill = "Before &middot; their page" if side == "before" else "After &middot; suggested fix"
    w, h = l["size"]
    note = '<span class="miss">%s</span>' % e(l["partial"]) if l.get("partial") else ""
    return ('<div class="col %s"><span class="pill">%s</span><div class="win lp %s"><div class="wh"><i></i><i></i><i></i><span>%s</span></div>'
            '<div class="shot%s"><img src="/teardowns/%s/ba-hero-%s.webp" width="%d" height="%d" loading="lazy" alt="%s">%s</div></div></div>') % (
            cls, pill, cls, e(l["host"]) if side == "before" else "Mockup, not their real page", " part" if note else "", d["slug"], side, w, h,
            e("%s landing page" % d["name"] if side == "before" else "Illustrative mockup, not a real %s page" % d["name"]), note)

def render(slug, d=None):
    d = dict(d or json.load(open(DATA, encoding="utf-8"))[slug], slug=slug)
    ad = ('<div class="bagrid">%s%s</div>' % (_ad(d, "before"), _ad(d, "after"))) if d.get("ad") else '<p class="gapbox">%s</p>' % e(d["ad_gap"])
    notes = "".join('<p class="fixnote">%s</p>' % e(n) for n in d.get("notes", []))
    return (START + CSS + '<div class="sec ba2"><p class="stitle">The ad &middot; before and after</p>' + ad + "</div>"
            '<div class="sec ba2"><p class="stitle">The landing page &middot; before and after</p><div class="bagrid">' + _lp(d, "before") + _lp(d, "after") + "</div>" + notes +
            '<p class="fixnote">After versions are mockups made by AdRoast with the copy this roast suggested, set on %s’s own layout. %s did not make or approve them. Page captured %s.</p></div>' % (
                e(d["name"]), e(d["name"]), e(d["lp"]["captured"])) + END)

LOGO = "<script>/*adlogoinit*/(function(){var l=document.querySelector('.co-badge img');if(!l)return;document.querySelectorAll('img[data-adlogo]').forEach(function(i){i.src=l.src})})();</script>"

def _old_block(h):
    """Span of the previous before/after (or ad + landing) section, whatever generation the page is from."""
    if START in h: return h.index(START), h.index(END) + len(END)
    marks = [m.start() for m in re.finditer(r'<div class="sec[" ]', h)] + [h.index('<div class="band"')]
    secs = [(a, b) for a, b in zip(marks, marks[1:]) if re.search(r'class="(?:bagrid|twostage|win (?:ad|lp))', h[a:b])]
    assert secs, "no before/after section found"
    assert all(x[1] == y[0] for x, y in zip(secs, secs[1:])), "sections not contiguous"
    return secs[0][0], secs[-1][1]

def apply(slug):
    d = json.load(open(DATA, encoding="utf-8"))[slug]
    p = os.path.join(ROOT, "teardowns", slug, "index.html"); h = open(p, encoding="utf-8").read()
    a, b = _old_block(h); h = h[:a] + render(slug, d) + "\n\n  " * (START not in h) + h[b:]
    if "adlogoinit" not in h: h = h.replace("</body>", LOGO + "</body>")
    h = re.sub(r"<h1>.*?</h1>", lambda m: "<h1>%s</h1>" % e(d["title"]), h, count=1, flags=re.S)
    open(p, "w", encoding="utf-8").write(h)
    hub = os.path.join(ROOT, "teardowns/index.html"); t = open(hub, encoding="utf-8").read()
    t = re.sub(r'(<a class="tcard" href="/teardowns/%s">.*?<h3>).*?(</h3>)' % re.escape(slug), lambda m: m.group(1) + e(d["title"]) + m.group(2), t, count=1, flags=re.S)
    open(hub, "w", encoding="utf-8").write(t)

if __name__ == "__main__":
    for s in sys.argv[1:] or sorted(json.load(open(DATA, encoding="utf-8"))):
        apply(s); print("ok", s)

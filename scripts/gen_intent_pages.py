#!/usr/bin/env python3
"""Buying-intent pages under /tools and /guides (organic acquisition, 30 Dec 2026).
Every score in EX and AX comes from a saved AdRoast roast (the id opens the report). Nothing is estimated.
Run from the repo root: python3 scripts/gen_intent_pages.py"""
import html
import json
import os
import re

# id: (company, teardown slug, ad score, landing score, ad-to-page match, what the roast says about the handoff)
EX = {
    "fead4f6a": ("Databricks", "databricks", 7, 7, 9, "The ad, the creative and the page repeat the same four levers and the same savings figures."),
    "01d8e670": ("Cato Networks", "cato-networks", 6, 6, 7, "The page delivers the read the ad promised. Neither ties it back to the product."),
    "d5b697e5": ("Cyberhaven", "cyberhaven", 6, 5, 7, "Ad and page share one topic. The article has no next step."),
    "19f62f50": ("Orca Security", "orca-security", 7, 4, 6, "The 99.9% stat that earns the click never appears on the page."),
    "9656f2c8": ("Webflow", "webflow", 7, 6, 6, "A bottleneck story in the ad, a generic greeting on the page."),
    "be382b2b": ("Klaviyo", "klaviyo", 6, 5, 5, "The ad sells a CRM switch. The page reframes it as an AI marketing and service platform."),
    "e635ac16": ("Snyk", "snyk", 6, 6, 4, "The ad offers a 6-step guide. The page is the homepage, pushing a demo."),
    "d11a1844": ("monday.com", "monday", 6, 6, 4, "The ad is about project risk. The page sells a workspace for seven departments."),
    "445928fa": ("ClickUp", "clickup", 6, 5, 4, "Knowledge stuck in one head in the ad, a generic “replace all software” pitch on the page."),
    "1cde5a2b": ("Typeform", "typeform", 5, 6, 4, "A personal story about messy leads lands on a polished platform pitch."),
    "e3b27876": ("OX Security", "ox-security", 6, 3, 3, "A runtime-incident ad opens on a Halloween apology and a swag box."),
}
# headline, CTA, visual-copy, benefit, trust: from the same saved roasts
AX = {
    "fead4f6a": (8, 7, 8, 7, 7), "01d8e670": (7, 7, 7, 5, 4), "d5b697e5": (6, 7, 6, 5, 4), "19f62f50": (7, 6, 8, 7, 5),
    "9656f2c8": (8, 5, 8, 7, 6), "be382b2b": (6, 5, 7, 3, 3), "e635ac16": (6, 6, 7, 5, 5), "d11a1844": (7, 4, 5, 5, 4),
    "445928fa": (7, 5, 4, 6, 3), "1cde5a2b": (4, 5, 6, 4, 5), "e3b27876": (6, 5, 5, 6, 3),
}
N = len(EX)
MATCH_BELOW = sum(1 for v in EX.values() if v[4] < v[2])
TRUST_LOW = sum(1 for v in AX.values() if v[4] <= 5)
AVG = [round(sum(v[i] for v in AX.values()) / N, 1) for i in range(5)]
NOTE = ('<p class="stats-note">Counted from %d saved AdRoast roasts behind our public teardowns. A small sample of known brands, '
        'not a benchmark. Scores measure message, not spend or results.</p>' % N)


def co(i):
    return '<a href="/teardowns/%s">%s</a>' % (EX[i][1], EX[i][0])


def rep(i):
    return '<a href="/report/%s">report</a>' % i


def table(head, rows):
    return ('<div class="tblwrap"><table class="tbl"><thead><tr>' + "".join("<th>%s</th>" % h for h in head) + "</tr></thead><tbody>"
            + "".join("<tr>" + "".join("<td>%s</td>" % c for c in r) + "</tr>" for r in rows) + "</tbody></table></div>")


SCORE_CSS = """<style>
.scores{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);padding:6px 26px;margin-top:18px}
.scores-cap{display:flex;justify-content:space-between;gap:12px;padding:14px 0 12px;font-size:12.5px;font-weight:700;color:var(--muted)}
.scores ul{list-style:none;margin:0;padding:0}
.score-row{--tone:var(--blue);display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr) 84px;gap:8px 28px;align-items:center;padding:18px 0;border-top:1px solid var(--line-2)}
.score-row.mid{--tone:var(--amber)}
.score-row.low{--tone:var(--red)}
.score-row b{display:block;font-size:17px;letter-spacing:-.01em;color:var(--ink);line-height:1.3}
.score-row .ask{display:block;font-size:14.5px;color:var(--muted);line-height:1.45;margin-top:3px}
.score-track{height:10px;border-radius:999px;background:var(--line-2);overflow:hidden}
.score-track i{display:block;height:100%;border-radius:999px;background:var(--tone);transform-origin:left}
.score-num{text-align:right;font-size:30px;font-weight:800;letter-spacing:-.03em;line-height:1;color:var(--tone);white-space:nowrap;font-variant-numeric:tabular-nums}
.score-num small{font-size:14px;font-weight:700;letter-spacing:0;color:var(--muted)}
@media (max-width:640px){.scores{padding:4px 18px}.score-row{grid-template-columns:minmax(0,1fr) auto;gap:12px 16px}.score-track{grid-column:1/-1;grid-row:2}}
@media (prefers-reduced-motion:no-preference){.scores.wait .score-track i{transform:scaleX(0)}.scores.go .score-track i{transition:transform .9s cubic-bezier(.22,.8,.3,1);transition-delay:calc(var(--n)*110ms)}}
@media (prefers-reduced-motion:reduce){.scores.wait .score-track i{opacity:0}.scores.go .score-track i{transition:opacity 1s ease;transition-delay:calc(var(--n)*160ms)}}
</style>"""
# Bars fill and numbers count once, when the card scrolls into view. With reduced motion nothing moves: the bars fade in
# place. The HTML holds the final values, so without JavaScript or for a crawler nothing is missing.
SCORE_JS = """<script>(function(){
var c=document.querySelector('.scores');
if(!c||!('IntersectionObserver' in window))return;
var n=[].map.call(c.querySelectorAll('.score-num span'),function(e){return{e:e,v:parseFloat(e.textContent)}});
c.classList.add('wait');n.forEach(function(x){x.e.textContent='0.0'});
var o=new IntersectionObserver(function(r){
if(!r.some(function(x){return x.isIntersecting}))return;
o.disconnect();c.classList.add('go');c.classList.remove('wait');
var t0=performance.now();
setTimeout(function(){n.forEach(function(x){x.e.textContent=x.v.toFixed(1)});t0=-1e9},1600);
(function f(t){var more=false;n.forEach(function(x,i){var p=Math.min(1,Math.max(0,(t-t0-i*110)/900));if(p<1)more=true;x.e.textContent=(x.v*(1-Math.pow(1-p,3))).toFixed(1)});if(more)requestAnimationFrame(f)})(t0);
},{threshold:.35});o.observe(c);
})();</script>"""


def score_card(items):
    """The five averages as bars. Blue from 6, amber from 5, red under 5."""
    rows = "".join(
        '<li class="score-row%s" style="--n:%d"><div><b>%s</b><span class="ask">%s</span></div>'
        '<div class="score-track" aria-hidden="true"><i style="width:%d%%"></i></div>'
        '<div class="score-num"><span>%s</span><small>/10</small></div></li>'
        % ("" if v >= 6 else " mid" if v >= 5 else " low", n, name, ask, round(v * 10), v)
        for n, ((name, ask), v) in enumerate(zip(items, AVG)))
    return ('<div class="scores"><div class="scores-cap"><span>What it asks</span><span>Average in our teardowns</span></div>'
            '<ul>%s</ul></div>%s' % (rows, SCORE_JS))


def match_table(ids):
    return table(["Company", "Ad", "Ad-to-page match", "What happens after the click", "Source"],
                 [(co(i), "%d/10" % EX[i][2], "<strong>%d/10</strong>" % EX[i][4], EX[i][5], rep(i)) for i in ids])


def steps(items):
    return '<div class="fixes">' + "".join(
        '<div class="fix"><div class="n">%d</div><p><strong>%s</strong> %s</p></div>' % (n, a, b) for n, (a, b) in enumerate(items, 1)) + "</div>"


def prose(*p):
    return '<div class="prose">' + "".join("<p>%s</p>" % x for x in p) + "</div>"


FREE = ("Is it free?", "The first roast is free with a free account and needs no card. After that, Starter is $29 a month for one company and Pro is $79 a month for up to five companies.")
DATA = ("Does it need access to my ad account?", "No. AdRoast reads the public ad libraries, so there is nothing to connect. The tradeoff: it never sees spend, click-through rate, cost per lead or pipeline.")

PAGES = [
    dict(
        path="tools/linkedin-ad-analyzer", uses="score_card", sub="Ad analyzer", eye="Free tool", cta="Analyze my ads",
        title="Free LinkedIn ad analyzer: score any live ad", h1="Free LinkedIn ad analyzer",
        desc="Paste a website and get its live LinkedIn ads scored 0 to 10. Open one for headline, CTA, visual, benefit and trust scores. No Campaign Manager access.",
        lede="A LinkedIn ad analyzer reads an ad and tells you what is weak in it. Paste a website and AdRoast scores the live ads behind it. Open one and you get five scores, the reason for each, and the rewrite.",
        secs=[
            ("The five things a report scores", score_card([
                ("Headline clarity", "Can a cold reader say what this is after one line?"),
                ("CTA friction", "Is the next step clear, and the right size for a stranger?"),
                ("Visual-copy match", "Do the image and the text sell the same idea?"),
                ("Benefit specificity", "Is there an outcome the buyer can repeat to their boss?"),
                ("Trust signals", "Is there a customer, a number or a source?")]) + NOTE),
            ("One ad, analyzed", prose(
                "%s’s ad opens on a pain ops leads recognize: the team’s best AI workflows live in one person’s head. Headline clarity scores 7. Then the screenshot pitches a different feature, so visual-copy match drops to 4. A demo workspace stands where a customer could be, so trust scores 3." % co("445928fa"),
                "The ad scores 6/10 overall. The headline can stay. The image and the proof are the work. You can open the full %s." % rep("445928fa"))),
            ("How to use it", steps([
                ("Paste a website.", "Yours or a competitor’s. The ads come from the public library."),
                ("Open the lowest-scoring ad.", "Inside it, find the weakest of the five scores."),
                ("Change one thing.", "Take the rewrite for that part and leave what already works."),
                ("Read the page score too.", "A strong ad on the wrong page still loses the buyer.")])),
            ("What it cannot tell you", prose('It does not know which ad made money. For that you need Campaign Manager and your CRM. To judge the whole account against your buyer, use the <a href="/tools/free-linkedin-ad-audit">free LinkedIn ad audit</a>.'))],
        faq=[
            ("What does a LinkedIn ad analyzer do?", "It scores the parts of an ad a buyer reacts to. AdRoast scores headline, call to action, image, benefit and proof from 0 to 10, says why, and writes the fix."),
            DATA,
            ("Can I analyze a competitor’s LinkedIn ads?", "Yes. The ads are public, so pasting a competitor’s website works the same as pasting your own."),
            FREE],
        more=["tools/linkedin-ad-copy-analyzer", "tools/free-linkedin-ad-audit"]),

    dict(
        path="tools/b2b-ad-performance-audit", sub="Performance audit", eye="Free tool", cta="Audit my ads",
        title="B2B ad performance audit: find why ads underperform", h1="B2B ad performance audit",
        desc="Your dashboard shows which B2B ads underperform. This audit looks for why: buyer fit, message, proof and landing page, read from your live ads.",
        lede="A B2B ad performance audit has two halves. Your dashboard says which ads are weak. It does not say why. AdRoast covers the second half: it scores the message against your buyer and follows the click to the page.",
        secs=[
            ("Two halves, two sources", table(["Question", "Where the answer is"], [
                ("Which ads spend the most?", "Campaign Manager or Google Ads"),
                ("Which ads create pipeline?", "Your CRM, joined to campaign data"),
                ("Is the ad written for the person who signs?", "AdRoast"),
                ("Does it give proof or a reason to click?", "AdRoast"),
                ("Does the page keep the promise the ad made?", "AdRoast")])
             + prose("AdRoast does not read spend, click-through rate or cost per lead. Bring those from your own account.")),
            ("Run the audit in this order", steps([
                ("Export your top ten ads by spend.", "A weak message costs most where the budget is."),
                ("Score those ads.", "Paste your website and find the same ads on the board."),
                ("Put the two lists side by side.", "High spend with a low score is the first thing to rewrite."),
                ("Check the page before you touch the bid.", "If the ad scores well and the match is low, start with the page."),
                ("Change one part at a time.", "Then the next export can tell you what moved.")])),
            ("What the second half finds", prose(
                "In %d of the %d roasts behind our teardowns, the match between ad and page scores lower than the ad itself." % (MATCH_BELOW, N))
             + match_table(["19f62f50", "e635ac16", "d11a1844", "e3b27876", "fead4f6a"]) + NOTE)],
        faq=[
            ("What is a B2B ad performance audit?", "A review of which ads underperform and why. The first part comes from your ad account and CRM. The second comes from reading the ad and its landing page as the buyer would."),
            ("Can AdRoast see my click-through rate or cost per lead?", "No. It reads public ads and landing pages only. Use it next to your ad account, not instead of it."),
            ("Which ads should I audit first?", "The ones that spend the most. Inside that list, start with the lowest message scores."),
            FREE],
        more=["tools/landing-page-message-match-checker", "guides/why-linkedin-ads-are-not-converting"]),

    dict(
        path="tools/landing-page-message-match-checker", sub="Message match", eye="Free tool", cta="Check my match",
        title="Landing page message match checker for B2B ads", h1="Landing page message match checker",
        desc="Check whether your landing page keeps the promise your ad made. AdRoast scores ad-to-landing-page consistency from 0 to 10. First roast free, no card.",
        lede="Message match is whether the first screen of the page repeats the promise the ad just made. AdRoast reads the ad and its landing page together and scores the consistency between them from 0 to 10.",
        secs=[
            ("Message match in %d real ads" % N, match_table(list(EX)) + NOTE),
            ("What a 9 looks like, and what a 3 looks like", prose(
                "%s scores 9. The ad promises four ways to cut AI coding costs. The page is about those four ways, with the same figures." % co("fead4f6a"),
                "%s scores 3. The ad asks how long until your team knows what happened in a 2 a.m. runtime incident. The page opened on a Halloween joke and a giveaway box, and the reader had to scroll to find the word incident." % co("e3b27876"))),
            ("Check it by hand in four questions", steps([
                ("Same words?", "Take the noun the ad leans on. Is it in the page’s headline?"),
                ("Same offer?", "A guide in the ad should be a guide on the page, not a demo form."),
                ("Same size of ask?", "“Learn more” that opens on “Book a demo” asks for more than the reader agreed to."),
                ("Same proof?", "If a number or a customer earned the click, it belongs on the first screen.")])),
            ("One page for many ads", prose(
                "%s ran several stories, told by different people, and sent three of them to one page. A single headline cannot keep three promises. Build a page for the ads you spend most on, or cut the ads that have no page." % co("1cde5a2b")))],
        faq=[
            ("What is message match?", "How closely a landing page repeats the promise of the ad that sent the visitor there: same words, same offer, same size of ask, on the first screen."),
            ("Is this the same as an ad-to-landing-page consistency check?", "Yes. Both names describe the same thing: whether the ad and the page tell one story."),
            ("Can I check a competitor’s ads and pages?", "Yes. The ads are public, so it works the same on any company’s website."),
            FREE],
        more=["tools/b2b-ad-performance-audit", "guides/clicks-no-pipeline"]),

    dict(
        path="tools/linkedin-ad-copy-analyzer", sub="Copy analyzer", eye="Free tool", cta="Analyze my copy",
        title="LinkedIn ad copy analyzer: find the line that loses the buyer", h1="LinkedIn ad copy analyzer",
        desc="See which line of your LinkedIn ad copy loses the buyer, why, and what to write instead. Real B2B examples with scores. First roast free, no card.",
        lede="A grammar tool checks if copy is correct. This checks if a buyer would care. AdRoast reads the copy of your live LinkedIn ads, scores it against the person you sell to, and writes a replacement for the weak lines.",
        secs=[
            ("Real lines, and what the roast said", table(["Line", "Score", "Why"], [
                ("“From developer bottleneck to marketing-owned growth”<br>" + co("9656f2c8"), "Headline 8/10", "Names the problem and who has it, in one line."),
                ("“How Databricks manages AI coding costs”<br>" + co("fead4f6a"), "Headline 8/10", "A specific promise, and the post backs it."),
                ("“A more a-peeling CRM has arrived”<br>" + co("be382b2b"), "Benefit 3/10", "A good pun with no reason to switch behind it."),
                ("“Runtime context provides continuous enforcement”<br>" + co("01d8e670"), "Benefit 5/10", "Sounds right, stays abstract. Nothing says what gets blocked.")])),
            ("The gap that repeats is proof", prose(
                "%d of the %d ads behind our teardowns score 5 or lower on trust signals. On average it is the lowest of the five scores, at %s/10." % (TRUST_LOW, N, AVG[4])) + NOTE),
            ("Edit your copy in this order", steps([
                ("Cover the logo.", "If a competitor could run the same line, rewrite it."),
                ("Move the pain up.", "The sharpest line is sometimes in the body. %s had “What your DLP can’t see” there, under a vaguer headline." % co("d5b697e5")),
                ("Trade the adjective for a fact.", "Anyone can say “fast” or “easy”. A number or a named customer is harder to copy."),
                ("Say what happens after the click.", "A guide, a demo or a trial. Name it.")]))],
        faq=[
            ("What does a LinkedIn ad copy analyzer check?", "AdRoast checks whether the headline is clear to a cold reader, whether the benefit is concrete, whether there is proof, and whether the call to action fits the offer."),
            ("Does it rewrite the copy?", "Yes. Each full report includes a fix kit with new headlines, body copy and calls to action for that ad."),
            DATA,
            FREE],
        more=["tools/linkedin-ad-analyzer", "tools/b2b-saas-positioning-audit"]),

    dict(
        path="tools/b2b-saas-positioning-audit", sub="Positioning audit", eye="Free first check", cta="Check my positioning",
        title="B2B SaaS positioning audit, starting from your live ads", h1="B2B SaaS positioning audit",
        desc="Check whether your live ads name a buyer, a problem and a difference, and whether your site says the same. A free first check for B2B SaaS teams.",
        lede="Your positioning document says one thing. Your live ads are what the market hears. AdRoast reads your site, writes down who you seem to sell to, and scores your live ads against that buyer. The gap between the two is where to look first.",
        secs=[
            ("Four questions a positioning audit has to answer", table(["Question", "Sign it is broken"], [
                ("Who is it for?", "The buyer AdRoast reads from your site is not the one you would name."),
                ("What problem do they already have?", "The ad opens with your category instead of their problem."),
                ("Why you and not the alternative?", "A competitor could run the ad with their logo on it."),
                ("Do the ad and the site agree?", "The ad sells one product and the page sells a platform.")])),
            ("What it looks like from outside", prose(
                "%s ran an ad about one fear: a project slipping without leadership knowing. The page it led to sold a workspace for seven departments. The match scored 4/10." % co("d11a1844"),
                "%s had a similar split. The ad sold a CRM worth switching to. The page introduced an AI marketing and service platform. The match scored 5/10." % co("be382b2b"))),
            ("Run a first pass this week", steps([
                ("Read your ads in a row.", "Look at the board as a stranger would. Count how many different companies you seem to be."),
                ("Compare the buyer.", "Check the buyer AdRoast inferred against the one in your sales deck."),
                ("Mark the lines anyone could say.", "Those are category claims, not positioning."),
                ("Ask sales one question.", "Which sentence makes a prospect lean in? Then look for it in the ads.")])),
            ("What a free check does not cover", prose('Ads and pages show the symptoms. A full positioning project also needs win and loss reasons, sales calls and customer interviews. If you want a person on it, see <a href="/work-with-us">how Marina works with teams</a>.'))],
        faq=[
            ("What is a B2B SaaS positioning audit?", "A check of whether your public message names a buyer, a problem that buyer already has, and a reason to choose you, and whether your ads and site agree on all three."),
            ("Why start from ads?", "An ad has room for one idea, so it shows which idea the company leads with."),
            ("Does AdRoast replace a positioning consultant?", "No. It finds where the message breaks in public. Deciding what the position should be takes customer and sales evidence it does not have."),
            FREE],
        more=["tools/linkedin-ad-copy-analyzer", "guides/audit-linkedin-ads-icp"]),

    dict(
        path="guides/why-linkedin-ads-are-not-converting", sub="Guides", eye="Diagnosis", cta="Find my leak",
        title="Why your LinkedIn ads are not converting: 6 causes to check", h1="Why your LinkedIn ads are not converting",
        desc="Six common reasons B2B LinkedIn ads do not convert, the symptom each one leaves, and real examples from scored ads and landing pages.",
        lede="Six message problems to check when LinkedIn ads do not convert: the wrong buyer, a vague benefit, no proof, an image that changes the subject, a page that drops the promise, and an ask that is too big. Each one leaves a different trace.",
        secs=[
            ("Start from your symptom", table(["What you see", "Look at"], [
                ("Few clicks", "Causes 2, 3 and 4: the ad"),
                ("Clicks, and people leave the page", "Cause 5: the page"),
                ("People read, few fill the form", "Cause 6: the ask"),
                ("Leads that sales rejects", "Cause 1: the buyer")])),
            ("The six causes", steps([
                ("The wrong buyer.", "The ad is interesting to people who cannot buy. Check the job titles in Campaign Manager before you touch the copy."),
                ("A benefit nobody can repeat.", "%s’s ad asked for a switch and gave no reason for it. Benefit specificity: 3/10." % co("be382b2b")),
                ("No proof.", "%d of the %d ads behind our teardowns score 5 or lower on trust signals." % (TRUST_LOW, N)),
                ("The image changes the subject.", "%s’s headline was about knowledge stuck with one person. The screenshot pitched another feature. Visual-copy match: 4/10." % co("445928fa")),
                ("The page drops the promise.", "%s sold a runtime incident and opened on a giveaway. Match: 3/10." % co("e3b27876")),
                ("The ask is too big.", "%s’s ad offered a six-step guide. The click landed on a homepage that pushed a demo. Match: 4/10." % co("e635ac16"))])),
            ("If you already get clicks, start with the page", prose(
                "In %d of the %d roasts behind our teardowns, the ad-to-page match scores lower than the ad. A first test is small: change the page’s headline to repeat the ad and leave everything else alone." % (MATCH_BELOW, N)) + NOTE),
            ("When the message is not the problem", prose("It can also be audience size, budget, bid or broken conversion tracking. AdRoast cannot see any of those. If your ads and pages score well and nothing converts, check tracking first, then targeting."))],
        faq=[
            ("Why do my LinkedIn ads get clicks but no conversions?", "Two things to check first: whether the landing page repeats what the ad promised, and whether it asks for more than the reader agreed to. Compare the ad’s main line with the first headline on the page."),
            ("Should I change the ad or the landing page first?", "The page, if you already get clicks. The ad, if you do not."),
            ("How do I know if the problem is targeting?", "Look at the job titles that clicked in Campaign Manager. If they match your buyer, look at the message next."),
            FREE],
        more=["tools/landing-page-message-match-checker", "guides/clicks-no-pipeline"]),
]

LABEL = {p["path"]: (p["h1"], p["desc"]) for p in PAGES}
LABEL.update({
    "tools/free-linkedin-ad-audit": ("Free LinkedIn ad audit for B2B teams", "Your live ads scored against your ideal buyer, with the landing page checked."),
    "guides/clicks-no-pipeline": ("Clicks but no pipeline", "The four places a paid funnel leaks between the ad and the form."),
    "guides/audit-linkedin-ads-icp": ("How to audit your LinkedIn ads against your ICP", "A 5-step method you can run by hand."),
})


def card(path, title, desc):
    return ('<a class="tcard" href="/%s"><h3 style="margin-top:20px">%s</h3><p>%s</p><div class="foot">Open<span class="go">&rarr;</span></div></a>' % (path, title, desc))


def strip(t):
    return html.unescape(re.sub(r"<[^>]+>", "", t))


def render(p, style, foot):
    url = "https://www.adroast.in/" + p["path"]
    e = html.escape
    author = {"@type": "Person", "name": "Marina Kogan", "url": "https://www.adroast.in/about"}
    if p["path"].startswith("tools/"):
        main = {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "AdRoast", "applicationCategory": "BusinessApplication",
                "operatingSystem": "Web", "url": url, "description": p["desc"],
                "offers": {"@type": "Offer", "name": "First roast free", "price": "0", "priceCurrency": "USD"}, "creator": author}
    else:
        main = {"@context": "https://schema.org", "@type": "Article", "headline": p["h1"], "description": p["desc"], "url": url,
                "datePublished": "2026-12-30", "author": author,
                "publisher": {"@type": "Organization", "name": "AdRoast", "url": "https://www.adroast.in/"}}
    faq_ld = {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": strip(a)}} for q, a in p["faq"]]}
    ld = "\n".join('<script type="application/ld+json">%s</script>' % json.dumps(x, ensure_ascii=False) for x in (main, faq_ld))
    secs = "".join('<div class="wrap section">\n<h2 class="h2s">%s</h2>\n%s\n</div>\n' % s for s in p["secs"])
    faq = "".join("<p><strong>%s</strong> %s</p>" % qa for qa in p["faq"])
    more = "".join(card(m, *LABEL[m]) for m in p["more"])
    out = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(p["title"])} | AdRoast</title>
<meta name="description" content="{e(p["desc"])}">
<link rel="canonical" href="{url}">
<meta name="author" content="Marina Kogan">
<meta property="og:type" content="website">
<meta property="og:site_name" content="AdRoast">
<meta property="og:title" content="{e(p["title"])}">
<meta property="og:description" content="{e(p["desc"])}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="https://www.adroast.in/og-card.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico">
<link rel="stylesheet" href="/teardowns/roast.css">
{style}
<style>.h2s{{margin:0 0 12px}}@media (max-width:1010px){{.wrap.hero,.wrap.section{{padding-left:22px;padding-right:22px}}}}@media (max-width:640px){{.tbl{{min-width:560px}}.audit-form .btn{{justify-content:center;padding:14px}}}}</style>
{ld}
</head>
<body>
<header class="bar"><div class="bar-in"><a class="brand" href="/"><img src="/apple-touch-icon.png" alt="AdRoast" width="24" height="24">AdRoast<span class="slash">/</span><span class="sub">{p["sub"]}</span></a><a class="btn btn-primary cta" href="/?library=1">Roast your ads free</a></div></header>
<main>
<div class="wrap hero">
<span class="eyebrow">{p["eye"]}</span>
<h1>{p["h1"]}</h1>
<p class="lede">{p["lede"]}</p>
<form class="audit-form" action="/board" method="get">
<input type="text" name="site" placeholder="yourcompany.com" aria-label="Company website" autocomplete="url" inputmode="url" required>
<button class="btn btn-primary" type="submit">{p["cta"]}</button>
</form>
<p class="audit-note">First roast free. No card, nothing to connect.</p>
</div>
{secs}<div class="wrap section"><h2 class="h2s">Questions</h2><div class="prose">{faq}</div></div>
<div class="wrap section"><h2 class="h2s">Keep going</h2><div class="grid">{more}</div></div>
<div class="wrap"><div class="band"><h2>See where your own ads lose the buyer</h2><p>Paste your website and get your live ads scored, with the landing page checked.</p><a class="btn btn-red" href="/?library=1">Roast your ads free &rarr;</a></div></div>
</main>
{foot}
</body>
</html>
'''
    if "\u2014" in out or "\u2013" in out:
        raise SystemExit("long dash in " + p["path"])
    return out


def add(path, needle, text, before):
    s = open(path, encoding="utf-8").read()
    if needle in s:
        return
    if before not in s:
        raise SystemExit("anchor missing in " + path)
    open(path, "w", encoding="utf-8").write(s.replace(before, text + before, 1))


if __name__ == "__main__":
    base = open("tools/free-linkedin-ad-audit/index.html", encoding="utf-8").read()
    style = re.search(r"<style>.*?</style>", base, re.S).group(0)
    foot = re.search(r'<footer class="foot-bar">.*?</footer>', base, re.S).group(0)
    for p in PAGES:
        os.makedirs(p["path"], exist_ok=True)
        open(p["path"] + "/index.html", "w", encoding="utf-8").write(render(p, style + (SCORE_CSS if "score_card" in p.get("uses", "") else ""), foot))
        u = "https://www.adroast.in/" + p["path"]
        add("sitemap.xml", u + "<", "  <url>\n    <loc>%s</loc>\n    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>\n" % u, "</urlset>")
        add("llms.txt", u, "- [%s](%s): %s\n" % (p["h1"], u, p["desc"]), "\n## About")
        add("guides/index.html", 'href="/%s"' % p["path"], card(p["path"], p["h1"], p["desc"]) + "\n", '<a class="tcard" href="/teardowns">')
        print(p["path"], len(p["title"]), len(p["desc"]))
    print("sample", N, "| match below ad", MATCH_BELOW, "| trust 5 or lower", TRUST_LOW, "| averages", AVG)

"""Content for the search pages. One entry per page. Edit here, then run scripts/gen_search_pages.py.
Facts about other products were read on their own sites on 30 Dec 2026 (see 'sources' in each entry).
Facts about companies' ads come only from our published teardowns."""

PRICE = "The first audit is free with no card. Starter is $29 a month for one company and 25 roasts. Pro is $79 a month for up to five companies and 100 roasts."

HANDOFF_TABLE = """<div class="tblwrap"><table class="tbl">
<thead><tr><th>Company</th><th>What the ad promised</th><th>What the click delivered</th><th>Score for that step</th></tr></thead>
<tbody>
<tr><td><a href="/teardowns/databricks">Databricks</a></td><td>How Databricks manages AI coding costs</td><td>An article on that topic, with the same four levers</td><td>9/10</td></tr>
<tr><td><a href="/teardowns/kanopy-security">Kanopy Security</a></td><td>A free 90-day assessment</td><td>"Book a demo" everywhere, no assessment</td><td>5/10</td></tr>
<tr><td><a href="/teardowns/monday">monday.com</a></td><td>Book a demo</td><td>A self-serve free signup</td><td>4/10</td></tr>
<tr><td><a href="/teardowns/snyk">Snyk</a></td><td>A six-step guide</td><td>The homepage, with no mention of the guide</td><td>3/10</td></tr>
<tr><td><a href="/teardowns/ox-security">OX Security</a></td><td>See a runtime incident</td><td>A Halloween page that opens on "Got you scared?"</td><td>2/10</td></tr>
</tbody></table></div>
<p class="stats-note">From AdRoast's published teardowns. Each one describes the ad and page as they were when we ran it, so the live versions may have changed.</p>"""

PAGES = [
{
 "path": "tools/ad-landing-page-match-checker",
 "sub": "Match checker",
 "eyebrow": "&#128279; Ad to page match",
 "title": "AI tool to check if your ad matches your landing page",
 "desc": "Check whether your landing page keeps the promise your ad made. AdRoast follows the click from each live LinkedIn, Google or Meta ad, scores the match for your B2B buyer, and writes the fix. First audit free.",
 "h1": "AI tool to check if your ad matches your landing page",
 "lede": "AdRoast reads the ad, follows the click, reads the page behind it, and tells you whether the promise survived. It is built for B2B teams running LinkedIn, Google and Meta ads. Paste your website to start. The first audit is free.",
 "form": ("yourcompany.com", "Check my ads", "No card and no ad account access. The ads come from the public ad libraries."),
 "sections": [
  ("The short answer", """<div class="prose"><p>An ad matches its landing page when the first screen repeats the same promise, to the same buyer, with the same next step. You can check that by hand in a few minutes per ad. AdRoast does it across every live ad it finds, scores each one from 0 to 10 against your buyer, and rewrites the side that breaks the promise.</p></div>"""),
  ("What a match looks like, and what a miss looks like", HANDOFF_TABLE),
  ("The four things to compare", """<div class="fixes">
<div class="fix"><div class="n">1</div><p><strong>The promise.</strong> Put the ad headline next to the page headline. If a stranger could not tell they belong together, the page has changed the subject.</p></div>
<div class="fix"><div class="n">2</div><p><strong>The offer.</strong> A guide should land on that guide. An assessment should land on that assessment. Swapping in a demo asks for more than the click agreed to.</p></div>
<div class="fix"><div class="n">3</div><p><strong>The proof.</strong> If a number or an analyst logo earned the click, it belongs on the first screen. <a href="/teardowns/cycode">Cycode's ad</a> named four analyst firms, and the page opened on internal jargon.</p></div>
<div class="fix"><div class="n">4</div><p><strong>The buyer.</strong> An ad written for a head of AppSec should not land on a page written for everyone. The person has to recognize themselves twice.</p></div>
</div>"""),
  ("A B2B ad and landing page audit tool, not two separate audits", """<div class="prose"><p>Most tools look at one side. Ad platforms and reporting tools tell you about clicks. Page tools tell you about scrolling and speed. The gap between the two belongs to nobody, and it is where a good ad gets wasted.</p>
<p>AdRoast scores the ad and the page as one journey:</p>
<ul><li>It works out who you sell to from your own website, and you can correct it.</li><li>It pulls your live ads from the public libraries, so there is no ad account to connect.</li><li>It follows each click to the real destination.</li><li>It shows what breaks, on which side, and gives you replacement copy.</li></ul></div>"""),
  ("What it will not tell you", """<div class="prose"><p>AdRoast does not see spend, click rates or pipeline, so it cannot say which ad made money. It does not record visitors or run A/B tests either. For behavior on the page, pair it with session recordings such as <a href="https://clarity.microsoft.com" rel="noopener">Microsoft Clarity</a>. If it cannot read your landing page, it says so instead of guessing.</p></div>"""),
 ],
 "faq": [
  ("How do I check if my ad matches my landing page?", "Read the ad, open the page it links to, and look only at the first screen. Check four things: the same promise, the same offer, the same proof and the same buyer. If any of them changes, the match is broken. AdRoast runs this check on your live ads from your website URL."),
  ("What is message match?", "Message match means the landing page continues what the ad started. The visitor sees the promise they clicked on, in roughly the same words, before anything else."),
  ("Should I fix the ad or the landing page?", "Fix the side that says less to your buyer. If the ad is specific and the page is generic, bring the ad's promise to the page. If the page is sharper than the ad, move the page's line into the ad."),
  ("Does it work for LinkedIn ads?", "Yes. It covers LinkedIn, Google and Meta ads found in the public ad libraries."),
  ("How much does it cost?", PRICE),
 ],
 "band": ("See which of your ads lose the buyer after the click", "Paste your website. AdRoast follows every click and shows what to change. First audit free, no card."),
 "related": [("/guides/what-is-an-ad-teardown","Definition","What is an ad teardown, and how to do one","The same check done by hand, in four moves."),("/guides/clicks-no-pipeline","Diagnosis","Clicks but no pipeline","The four places a B2B funnel leaks after the click.")],
},
{
 "path": "tools/ad-roast-tool",
 "sub": "Ad roast tool",
 "eyebrow": "&#128293; Ad roast",
 "title": "Ad roast tool for B2B ads: get your ads roasted",
 "desc": "A free ad roast for B2B teams. AdRoast.in scores your live LinkedIn, Google and Meta ads against your buyer, checks the landing page, and gives you the rewrite. See real roasts first.",
 "h1": "The ad roast tool for B2B ads",
 "lede": "An ad roast is blunt feedback on a real ad: what a buyer would ignore, what they would not believe, and what to write instead. AdRoast.in does it for B2B ads and the landing pages behind them. The first one is free.",
 "form": ("yourcompany.com", "Roast my ads", "No card. Works on a competitor's website too."),
 "sections": [
  ("The short answer", """<div class="prose"><p>Use AdRoast.in if you sell to businesses and want to know whether your ads speak to the person who signs. Paste a website and you get your live ads scored from 0 to 10 against that buyer. Open one and you get the full roast: the weak spots, the landing page check and the rewritten copy.</p>
<p><strong>AdRoast.in is not adroast.ai.</strong> The names are close and the companies are unrelated. AdRoast.ai generates Meta ads. AdRoast.in judges the B2B ads you already run.</p></div>"""),
  ("What a real roast sounds like", """<div class="prose"><p>These lines come from our published roasts. Each links to the full one.</p></div>
<div class="fixes">
<div class="fix"><div class="n">6</div><p><strong><a href="/teardowns/cycode">Cycode</a>, on the headline.</strong> "Reads like a garbled Yoda quote." The fix: name the category the four analysts rank them in.</p></div>
<div class="fix"><div class="n">5</div><p><strong><a href="/teardowns/monday">monday.com</a>, on the image.</strong> "The image sells panic, not the save." The fix: show the product catching the risk.</p></div>
<div class="fix"><div class="n">4</div><p><strong><a href="/teardowns/orca-security">Orca Security</a>, on a 99.9% stat.</strong> "A big number with no source." The fix: add the telemetry behind it, which Orca already has.</p></div>
<div class="fix"><div class="n">3</div><p><strong><a href="/teardowns/snyk">Snyk</a>, on the landing page.</strong> "The guide is not on the page." The fix: send the click to a page built around the guide.</p></div>
</div>
<p class="stats-note">The number is the score out of 10 for that finding. Ads and pages are as they were when each roast was run.</p>"""),
  ("What gets roasted", """<div class="tblwrap"><table class="tbl"><thead><tr><th>Part</th><th>The question</th></tr></thead><tbody>
<tr><td>Headline</td><td>Would your buyer know this is for them in one read?</td></tr>
<tr><td>Visual</td><td>Does the image support the words, or tell a different story?</td></tr>
<tr><td>Benefit</td><td>What changes for the buyer, in terms they can picture?</td></tr>
<tr><td>Trust</td><td>Is there a customer, a number or a source behind the claim?</td></tr>
<tr><td>Call to action</td><td>Is the ask clear and the right size for this moment?</td></tr>
<tr><td>Landing page</td><td>Does the first screen keep the ad's promise?</td></tr>
</tbody></table></div>"""),
  ("Roast one ad, or all of them", """<div class="prose"><ul><li><strong>All your live ads:</strong> paste your website and see them ranked, so you know which one to fix first.</li><li><strong>One ad that is not live yet:</strong> give AdRoast the ad and its landing page before you spend on it.</li><li><strong>Inside Claude:</strong> connect <a href="/mcp">AdRoast for Claude</a> and ask for a roast in the chat.</li></ul>
<p>AdRoast judges the message, not the bidding. It has no access to your spend or results, and it needs a landing page it can read.</p></div>"""),
 ],
 "faq": [
  ("What is an ad roast?", "An ad roast is direct, specific criticism of a real ad, with the fix for each problem. A useful one judges the ad against the buyer it is meant for, not against the reviewer's taste."),
  ("Can I roast my LinkedIn ads for free?", "Yes. The first audit on AdRoast.in is free and needs no card. It covers LinkedIn, Google and Meta ads."),
  ("Is AdRoast.in the same as adroast.ai?", "No. They are unrelated. AdRoast.in audits live B2B ads and landing pages against the buyer. AdRoast.ai generates Meta ads."),
  ("Does the roast include a rewrite?", "Yes. A full roast includes replacement copy for the ad or for the landing page, depending on which side needs it."),
  ("How much does it cost after the first one?", PRICE),
 ],
 "band": ("Get your ads roasted", "Paste your website and see which ads your buyer would scroll past. First roast free, no card."),
 "related": [("/teardowns","Examples","Read the full roasts","Real B2B ads and landing pages, scored with the fixes."),("/tools/ad-landing-page-match-checker","Tool","Check if your ad matches your landing page","The check most ad reviews skip.")],
},
{
 "path": "tools/hey-digital-linkedin-ads-roaster-alternative",
 "sub": "vs Hey Digital's Roaster",
 "eyebrow": "&#9878;&#65039; Comparison",
 "title": "Hey Digital LinkedIn Ads Roaster alternative: AdRoast compared",
 "desc": "Comparing Hey Digital's LinkedIn Ads Roaster with AdRoast.in: one looks at stage coverage and creative strength, the other scores each ad and its landing page against your buyer. When to use each.",
 "h1": "Hey Digital LinkedIn Ads Roaster alternative",
 "lede": "Both tools look at your live LinkedIn ads without asking for your ad account. Hey Digital's Roaster looks at your ad program across the buying journey. AdRoast scores each ad against your buyer and follows the click to the landing page.",
 "form": ("yourcompany.com", "Try AdRoast free", "No card. LinkedIn, Google and Meta ads."),
 "sections": [
  ("The short answer", """<div class="prose"><p><strong>Pick Hey Digital's Roaster</strong> if your question is "do our LinkedIn ads cover every stage, and do they stand out?" It is free, and it comes from an agency that runs ads for SaaS companies.</p>
<p><strong>Pick AdRoast</strong> if your question is "which of these ads misses our buyer, does the landing page hold up, and what should it say instead?"</p>
<p>They answer different questions, and both can be tried for free. Running both is reasonable.</p></div>"""),
  ("Side by side", """<div class="tblwrap"><table class="tbl"><thead><tr><th></th><th>Hey Digital LinkedIn Ads Roaster</th><th>AdRoast</th></tr></thead><tbody>
<tr><td>Main question</td><td>Which stages do your ads cover, and how strong are message and creative?</td><td>Does each ad speak to your buyer, and does the page keep the promise?</td></tr>
<tr><td>Where the ads come from</td><td>LinkedIn's Ad Library</td><td>Public LinkedIn, Google and Meta ad libraries</td></tr>
<tr><td>What you get</td><td>Stage coverage, messaging analysis, a Scroll Stop Score and next steps</td><td>A 0 to 10 score per ad, the reasons, the landing page check and rewritten copy</td></tr>
<tr><td>Landing page check</td><td>Not mentioned on its page</td><td>Yes, on the page each ad links to</td></tr>
<tr><td>Funnel stage coverage</td><td>Yes, it is the first section of the report</td><td>Not a separate report</td></tr>
<tr><td>Price</td><td>Offered as a free analysis</td><td>First audit free, then $29 or $79 a month</td></tr>
<tr><td>Who makes it</td><td>Hey Digital, a SaaS ads agency</td><td>Marina Kogan, B2B positioning for paid media</td></tr>
</tbody></table></div>
<p class="stats-note">Hey Digital details from <a href="https://www.heydigital.co/linkedin-ads-roaster" rel="noopener">its Roaster page</a>, read on 30 December 2026. "Not mentioned" means we did not find it there, not that it is impossible. Disclosure: we make AdRoast.</p>"""),
  ("Why the landing page changes the answer", """<div class="prose"><p>An ad can score well on its own and still waste the click. In our <a href="/teardowns/snyk">Snyk teardown</a>, the ad's pain and offer scored 7 out of 10. The click went to a homepage that never mentioned the six-step guide, and that step scored 3. Reviewing the ad alone would have missed the bigger problem.</p></div>"""),
  ("When Hey Digital is the better pick", """<div class="prose"><ul><li>You want a view of the whole LinkedIn program by funnel stage.</li><li>You mainly want ideas for creatives that stop the scroll.</li><li>You are looking for an agency to run the ads as well.</li></ul>
<p>AdRoast does not manage campaigns or buy media.</p></div>"""),
 ],
 "faq": [
  ("What is a good alternative to Hey Digital's LinkedIn Ads Roaster?", "AdRoast.in is an alternative if you want each ad scored against your own buyer and the landing page checked too. Hey Digital's Roaster is stronger if you want to see funnel stage coverage across your LinkedIn ads."),
  ("Are both tools free?", "Hey Digital offers its Roaster as a free analysis. AdRoast's first audit is free with no card, and paid plans start at $29 a month."),
  ("Do I need to connect LinkedIn Campaign Manager?", "Not for AdRoast. It reads the public ad libraries. Hey Digital says its Roaster pulls ads from LinkedIn's Ad Library."),
  ("Does AdRoast cover Google and Meta ads?", "Yes. It covers LinkedIn, Google and Meta ads found in the public libraries."),
 ],
 "band": ("See how your ads score against your buyer", "Paste your website and get your live ads ranked, with the landing page checked. First audit free."),
 "related": [("/guides/best-linkedin-ad-audit-tools","Compared","Best LinkedIn ad audit tools in 2027","Ten options, grouped by the question each one answers."),("/tools/adamigo-alternative","Comparison","AdAmigo alternative for B2B","Running the account or judging the message.")],
},
{
 "path": "tools/adamigo-alternative",
 "sub": "vs AdAmigo",
 "eyebrow": "&#9878;&#65039; Comparison",
 "title": "AdAmigo alternative for B2B: AdRoast vs AdAmigo.ai",
 "desc": "AdAmigo.ai runs and optimizes Meta and Google ad accounts. AdRoast.in judges whether B2B ads, LinkedIn included, speak to the buyer and match the landing page. A fair comparison with prices.",
 "h1": "AdAmigo alternative for B2B teams",
 "lede": "AdAmigo is an AI media buyer for Meta and Google accounts. AdRoast is a message audit for B2B ads and their landing pages. If LinkedIn is your main channel, or your problem is what the ads say, AdRoast is the closer fit.",
 "form": ("yourcompany.com", "Audit my ads free", "No card and no ad account access."),
 "sections": [
  ("The short answer", """<div class="prose"><p><strong>Pick AdAmigo</strong> if you want software to launch, adjust and optimize Meta or Google campaigns inside your account.</p>
<p><strong>Pick AdRoast</strong> if you sell to businesses and need to know why the ads are not landing with the buyer. It reads the ads and pages from the outside, scores them, and hands you better copy. It never touches your account.</p>
<p>These are different jobs. If you run large Meta campaigns and also sell B2B, you could use both.</p></div>"""),
  ("AdRoast vs AdAmigo", """<div class="tblwrap"><table class="tbl"><thead><tr><th></th><th>AdAmigo.ai</th><th>AdRoast</th></tr></thead><tbody>
<tr><td>Main job</td><td>Design, launch and optimize ads in your account</td><td>Judge whether each ad and page speaks to your buyer, and rewrite what does not</td></tr>
<tr><td>Platforms</td><td>Meta and Google</td><td>LinkedIn, Google and Meta</td></tr>
<tr><td>Ad account</td><td>Each workspace connects one Meta and one Google Ads account</td><td>Nothing to connect</td></tr>
<tr><td>Changes your campaigns</td><td>Yes, with your approval or on auto-apply within your limits</td><td>No</td></tr>
<tr><td>Landing page check</td><td>Not mentioned on its home or pricing page</td><td>Yes, on the page each ad links to</td></tr>
<tr><td>Sees spend and results</td><td>Works inside the connected accounts</td><td>No spend, click or conversion data</td></tr>
<tr><td>Price</td><td>$99 a month for accounts spending under $2,000 a month, $349 above that, $899 done for you</td><td>First audit free, then $29 or $79 a month</td></tr>
<tr><td>Free start</td><td>7-day trial</td><td>First audit, no card</td></tr>
</tbody></table></div>
<p class="stats-note">AdAmigo details from <a href="https://www.adamigo.ai/" rel="noopener">its home page</a> and <a href="https://www.adamigo.ai/pricing" rel="noopener">pricing page</a>, read on 30 December 2026. Check there for current plans. Disclosure: we make AdRoast.</p>"""),
  ("Why optimizing the account may not fix a B2B ad", """<div class="prose"><p>Budgets, bids and new variations help when the message already works. They cannot help much when the ad says something any competitor could say. On AdRoast's public boards, generic language is the most common complaint about ads scoring 5 or lower, in roughly 3 of every 10 (<a href="/tools/free-linkedin-ad-audit">the numbers are here</a>).</p>
<p>In B2B, the person who clicks often needs to convince several others. That puts more weight on a clear buyer, a specific claim and a page that backs it up.</p></div>"""),
  ("When AdAmigo is the better pick", """<div class="prose"><ul><li>Most of your spend is on Facebook, Instagram or Google.</li><li>You want campaigns launched and adjusted for you, with approvals.</li><li>You need decisions based on results inside the ad account.</li></ul>
<p>AdRoast does none of those three things.</p></div>"""),
 ],
 "faq": [
  ("Is there an AdAmigo alternative for LinkedIn ads?", "AdRoast.in covers LinkedIn ads, along with Google and Meta. It audits the message and the landing page rather than managing campaigns. AdAmigo lists Meta and Google as its ad platforms."),
  ("Can AdRoast launch or edit my ads?", "No. AdRoast has no access to your ad account. It gives you the diagnosis and the new copy, and you make the change."),
  ("Which one is cheaper?", "AdRoast starts free and then costs $29 or $79 a month. AdAmigo lists plans from $99 a month with a 7-day trial. They do different jobs, so price is not the best way to choose."),
  ("Do I have to connect an ad account to AdRoast?", "No. It reads the public LinkedIn, Google and Meta ad libraries, starting from your website."),
 ],
 "band": ("Find out if the message is the problem", "Before changing bids or budgets, see how your live ads read to your buyer. First audit free, no card."),
 "related": [("/tools/hey-digital-linkedin-ads-roaster-alternative","Comparison","Hey Digital LinkedIn Ads Roaster alternative","Stage coverage or buyer fit."),("/tools/adspyder-alternative","Comparison","AdSpyder alternative for B2B","Seeing competitor ads or judging them.")],
},
{
 "path": "guides/linkedin-ads-audit-cybersecurity",
 "sub": "Cybersecurity",
 "eyebrow": "&#128737;&#65039; Cybersecurity",
 "title": "LinkedIn ads audit for cybersecurity companies",
 "desc": "How to audit LinkedIn ads for a cybersecurity company, with real examples from Snyk, Orca, Cycode, OX, Kanopy and Apiiro: what security buyers respond to, where the click leaks, and what to fix.",
 "h1": "LinkedIn ads audit for cybersecurity companies",
 "lede": "Security buyers are paid to doubt claims. We have published teardowns of real cybersecurity ads and the pages behind them, and the same few problems keep coming back. Here is how to check your own ads for them.",
 "article": True,
 "sections": [
  ("The short answer", """<div class="prose"><p>Audit each ad on four questions. Is it written for one security role? Does it name a threat that person deals with? Is there proof a skeptic would accept? Does the landing page continue the same point? In the six ads below, the hook was the strong part. Proof and the landing page scored lowest.</p></div>"""),
  ("What six security ads got right and wrong", """<div class="tblwrap"><table class="tbl"><thead><tr><th>Company</th><th>What worked</th><th>Where it leaked</th></tr></thead><tbody>
<tr><td><a href="/teardowns/cycode">Cycode</a></td><td>Four analyst firms named and shown (8/10)</td><td>The page dropped them for internal language (4/10)</td></tr>
<tr><td><a href="/teardowns/orca-security">Orca Security</a></td><td>A 99.9% stat you cannot miss (7/10)</td><td>No source for the number in the ad (4/10)</td></tr>
<tr><td><a href="/teardowns/kanopy-security">Kanopy Security</a></td><td>A threat list in the buyer's own words (7/10)</td><td>No named customer or number in the ad (3/10)</td></tr>
<tr><td><a href="/teardowns/snyk">Snyk</a></td><td>A timely pain and a sensible offer (7/10)</td><td>The promised guide was not on the page (3/10)</td></tr>
<tr><td><a href="/teardowns/ox-security">OX Security</a></td><td>A concrete line about process, network and MITRE tactic (6/10)</td><td>The incident vanished at the top of the page (2/10)</td></tr>
<tr><td><a href="/teardowns/apiiro">Apiiro</a></td><td>A provocative hook the category knows (6/10)</td><td>Three big ideas, no proof, no product (3/10)</td></tr>
</tbody></table></div>
<p class="stats-note">Scores are for the single finding, not the whole ad. Ads and pages are as they were when each teardown was run.</p>"""),
  ("The security ad checklist", """<div class="fixes">
<div class="fix"><div class="n">1</div><p><strong>Pick one role.</strong> A CISO worries about risk they must explain. An AppSec lead worries about the queue in front of them. An ad for "security teams" is for neither.</p></div>
<div class="fix"><div class="n">2</div><p><strong>Name the threat, then the save.</strong> Fear alone is familiar. Say what your product catches, stops or shortens. Cycode's ad named the risk and never said what it stops.</p></div>
<div class="fix"><div class="n">3</div><p><strong>Source every number.</strong> A security leader will ask "99.9% of what?" Put the sample or the source next to the claim.</p></div>
<div class="fix"><div class="n">4</div><p><strong>Translate your category terms.</strong> If the acronym is yours and not the buyer's, lead with the problem it describes.</p></div>
<div class="fix"><div class="n">5</div><p><strong>Keep the same threat after the click.</strong> One threat in the copy, the image and the first screen of the page. Kanopy's ad ran two threat lists at once.</p></div>
<div class="fix"><div class="n">6</div><p><strong>Keep the same ask.</strong> A free assessment should not turn into a demo, and a report should not turn into a homepage.</p></div>
</div>"""),
  ("Who can audit your ads", """<div class="prose"><p>Three options, depending on how much help you want:</p><ul><li><strong>Do it yourself.</strong> Use the checklist above with our <a href="/guides/audit-linkedin-ads-icp">5-step method</a>.</li><li><strong>Run it automatically.</strong> <a href="/tools/free-linkedin-ad-audit">AdRoast's free audit</a> scores your live ads against your buyer from your website.</li><li><strong>Have it done with you.</strong> Marina Kogan works on positioning for B2B ads and landing pages. See <a href="/work-with-us">how that works</a>.</li></ul></div>"""),
 ],
 "faq": [
  ("How do I audit LinkedIn ads for a cybersecurity company?", "Pull your live ads from the LinkedIn Ad Library. For each one, check the role it is written for, the threat it names, the proof it offers, and whether the landing page repeats the same point and offer. Fix the ads that fail on proof or on the page first."),
  ("What proof works in a security ad?", "Proof a skeptic can check: a named customer, an analyst report with its name, or a number with its source and sample. An unsourced percentage invites doubt."),
  ("Why do security ads get clicks but no demos?", "One common reason is the page. In several of our security teardowns the ad offered a guide, an assessment or a specific incident view, and the page asked for something else."),
  ("Who can audit my cybersecurity company's LinkedIn ads and landing page?", "You can run AdRoast's free audit from your website, or work directly with Marina Kogan on the positioning behind the ads and pages."),
 ],
 "band": ("Check your security ads against your buyer", "Paste your website. AdRoast scores each live ad for the person who signs, and checks the page behind it. First audit free."),
 "related": [("/teardowns","Examples","Read the security teardowns","The full findings, ad by ad."),("/guides/clicks-no-pipeline","Diagnosis","Clicks but no pipeline","Where the funnel leaks between the ad and the form.")],
},
]

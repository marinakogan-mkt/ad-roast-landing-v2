/* RB2B visitor identification, behind a human gate (30 Dec 2026, Marina: "avoid bots", 150 lookups a month are for people).
   The ID below is written by build.js (RB2B_ID env var, else her public script ID). Loads at most once per browser, only on adroast.in,
   only after a real interaction plus 5 visible seconds. Outside US time zones it needs "Accept" first; in the US it shows a
   notice with "Opt out". Global Privacy Control / Do Not Track = never. Test: test/rb2b-gate.test.js (run with jsc) */
(function () {
  try {
    var ID = '__RB2B_ID__';
    if (!/^[A-Za-z0-9]{6,32}$/.test(ID)) return;
    var w = window, d = document, n = navigator, ls = w.localStorage;
    if (!/^(www\.)?adroast\.in$/.test(location.hostname)) return;
    // RB2B's "Test script on website" button opens adroast.in?verifyge=true: load at once so it can verify.
    // The app tidies the address bar before this deferred script runs, so also read the URL the page was opened with.
    var opened = '';
    try { opened = w.performance.getEntriesByType('navigation')[0].name; } catch (e) {}
    if (/[?&]verifyge=true(&|#|$)/.test(location.search) || /[?&]verifyge=true(&|#|$)/.test(opened)) {
      if (n.webdriver || /bot|crawl|spider|headless|Claude\/|Electron\/|gtm-flywheel/i.test(n.userAgent || '')) return;
      // RB2B's script reads its test parameters from the address bar, so put them back.
      try { if (opened && location.search.indexOf('verifyge') < 0) { var o = new URL(opened); w.history.replaceState(w.history.state, '', o.pathname + o.search); } } catch (e) {}
      var v = d.createElement('script');
      v.async = true;
      v.src = 'https://ddwl4m2hdecbv.cloudfront.net/b/' + ID + '/' + ID + '.js.gz';
      w.reb2b = { loaded: true };
      d.head.appendChild(v);
      return;
    }
    // ?norb2b=1 marks this browser as ours, forever.
    if (/[?&]norb2b=1\b/.test(location.search)) ls.setItem('ar_rb2b', 'self');
    if (ls.getItem('ar_rb2b')) return; // loaded once already, said no, or ours
    if (/(?:^|;\s*)ar_notrack=1(?:;|$)/.test(d.cookie || '')) return; // admin browser
    // Same list as NOT_HUMAN_UA in api/icp.js, plus our own tools.
    var BOT = /bot|crawl|spider|slurp|headless|Claude\/|Electron\/|python|curl|wget|lighthouse|facebookexternalhit|embedly|preview|gtm-flywheel|playwright|puppeteer|selenium/i;
    var ua = n.userAgent || '';
    if (!ua || BOT.test(ua) || n.webdriver) return;
    if (n.globalPrivacyControl === true || n.doNotTrack === '1') return;
    var tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    if (/^Asia\/(Ho_Chi_Minh|Saigon)$/.test(tz)) return; // Marina and our own test traffic
    var US = /^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Juneau|Sitka|Nome|Adak|Metlakatla|Yakutat|Menominee|Indiana\/.+|Kentucky\/.+|North_Dakota\/.+)|Pacific\/Honolulu)$/.test(tz);

    var load = function () {
      if (ls.getItem('ar_rb2b')) return;
      ls.setItem('ar_rb2b', 'loaded');
      if (w.reb2b) return;
      w.reb2b = { loaded: true };
      var s = d.createElement('script');
      s.async = true;
      // Same URL and window.reb2b guard as the snippet in her RB2B account (30 Dec 2026).
      s.src = 'https://ddwl4m2hdecbv.cloudfront.net/b/' + ID + '/' + ID + '.js.gz';
      d.head.appendChild(s);
    };

    var notice = function () {
      var box = d.createElement('div');
      box.setAttribute('role', 'dialog');
      box.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;max-width:440px;z-index:99999;background:#fff;color:#111;border:1px solid #ddd;border-radius:12px;padding:12px 14px;font:13px/1.45 system-ui;box-shadow:0 6px 24px rgba(0,0,0,.15)';
      var t = d.createElement('div');
      t.innerHTML = 'We use RB2B to learn which companies visit AdRoast. <a href="/privacy.html#visitors">Details</a>';
      box.appendChild(t);
      var button = function (label, fn) {
        var b = d.createElement('button');
        b.textContent = label;
        b.style.cssText = 'margin:8px 8px 0 0;padding:6px 14px;border-radius:999px;border:1px solid #111;background:#fff;color:#111;cursor:pointer';
        b.onclick = function () { fn(); box.remove(); };
        box.appendChild(b);
      };
      var no = function () { ls.setItem('ar_rb2b', 'no'); };
      if (US) {
        var timer = setTimeout(function () { load(); box.remove(); }, 8000); // time to opt out first
        button('OK', function () { clearTimeout(timer); load(); });
        button('Opt out', function () { clearTimeout(timer); no(); });
      } else {
        button('Accept', load);
        button('No thanks', no);
      }
      d.body.appendChild(box);
    };

    var touched = false, shown = 0, done = false;
    var go = function () { if (!done && touched && shown >= 5) { done = true; notice(); } };
    ['scroll', 'pointermove', 'pointerdown', 'touchstart', 'keydown'].forEach(function (name) {
      w.addEventListener(name, function (e) { if (e && e.isTrusted === false) return; touched = true; go(); }, { capture: true, passive: true });
    });
    var tick = function () { if (d.visibilityState === 'visible') shown += 1; go(); if (!done && shown < 600) setTimeout(tick, 1000); };
    setTimeout(tick, 1000);
  } catch (e) {}
})();

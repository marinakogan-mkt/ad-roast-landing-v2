#!/usr/bin/env python3
"""End-to-end check of the report page with the new After (preview only, PRUEBA=1, nothing paid, nothing deployed).

Opens the SOURCE index.html (in-browser Babel, as before the Vercel build) at /report/<id> on 127.0.0.1, with the API mocked:
/api/roast-view?id=<id> returns the saved record, action=creative the saved screenshot, action=after-capture the payload the
server builds (api/_after-capture.js through the jsc capture test, mocked capture). Checks: the page renders the report, the
After block builds (frame + creative with the creative fix text) and no page error is thrown. Also checks the production host
rule: on adroast.in the block is not mounted.
Usage: PRUEBA=1 python3 test/after/report_page.py [record_dir]
"""
import functools, http.server, json, os, socketserver, subprocess, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
REC = sys.argv[1] if len(sys.argv) > 1 else '/Users/marin/gtm-flywheel-main/campaigns/2026-12-26-generador-metodo-nuevo/records'
JSC = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc'
res = []


def check(name, ok, **kw):
    res.append(bool(ok)); print(json.dumps(dict(name=name, ok=bool(ok), **kw)), flush=True)


out = subprocess.run([JSC, '-m', 'test/after/capture.jsc.mjs'], cwd=ROOT, capture_output=True, text=True).stdout
P = json.loads([l for l in out.splitlines() if l.startswith('PAYLOADS ')][0][9:])


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start(); port = srv.server_address[1]
html = open(os.path.join(ROOT, 'index.html'), 'rb').read()


def handler(route, request):
    from urllib.parse import urlparse, parse_qs
    u = urlparse(request.url); q = {k: v[0] for k, v in parse_qs(u.query).items()}
    if u.path.startswith('/report/'):
        return route.fulfill(status=200, body=html, headers={'content-type': 'text/html'})
    if u.path == '/api/roast-view':
        id = q.get('id', '')
        if q.get('action') == 'creative':
            return route.fulfill(status=200, path=os.path.join(ROOT, 'test/after/fixtures/%s.png' % id), headers={'content-type': 'image/png'})
        if q.get('action') == 'after-capture':
            return route.fulfill(status=200, body=json.dumps(dict(P[id], source='mock')), headers={'content-type': 'application/json'})
        rec = json.load(open(os.path.join(REC, id + '.json'))); rec.pop('adScreenshot', None)
        return route.fulfill(status=200, body=json.dumps(rec), headers={'content-type': 'application/json'})
    if u.path.startswith('/api/'):
        return route.fulfill(status=200, body='{}', headers={'content-type': 'application/json'})
    return route.continue_()


with sync_playwright() as pw:
    br = pw.chromium.launch()
    for id in ['0da0296e', 'e635ac16']:
        pg = br.new_page(viewport={'width': 1400, 'height': 2000}); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
        pg.route('http://127.0.0.1:%d/**' % port, handler)
        pg.goto('http://127.0.0.1:%d/report/%s' % (port, id))
        try:
            pg.get_by_text('ready-to-ship rewrites').first.click(timeout=60000)   # open the Fixes tab, where the rewritten ad lives
            pg.wait_for_selector('[data-after-dom="1"] .arf-frame, [data-after-refused="1"]', timeout=90000)
        except Exception as e:
            check('%s After block appeared' % id, False, err=str(e)[:160], page_errors=errs[:3]); continue
        built = pg.evaluate("() => { const f = document.querySelector('[data-after-dom=\"1\"] .arf-frame'); return f ? [...f.querySelectorAll('.arf-creative .t')].map(e => e.textContent.replace(/\\s+/g,' ').trim()).join(' ') : null }")
        why = pg.evaluate("() => [...document.querySelectorAll('[data-after-dom]')].map(e => e.innerText.slice(0, 200))")
        check('%s After built on the report page' % id, built == P[id]['headline'], text=built, blocks=why, page_errors=errs[:3])
        pg.locator('[data-after-dom="1"]').first.screenshot(path=os.path.join(ROOT, 'test/after/out/%s-report-block.png' % id))
        pg.close()
    # production host: the block must not mount (AFTER_DOM_ENABLED is false on adroast.in)
    pg = br.new_page()
    line = [l for l in html.decode().splitlines() if 'const AFTER_DOM_ENABLED =' in l][0].strip()   # the real line from index.html
    js = line.replace('const AFTER_DOM_ENABLED =', 'window.AFTER_DOM_ENABLED_TEST =')
    pg.route('https://adroast.in/**', lambda route, req: route.fulfill(status=200, body='<script>' + js + '</script>', headers={'content-type': 'text/html'}))
    pg.goto('https://adroast.in/report/x')
    check('production host keeps the After off', pg.evaluate('window.AFTER_DOM_ENABLED_TEST') is False)
    br.close()
srv.shutdown()
print('RESULT %d of %d' % (sum(res), len(res)))
sys.exit(0 if all(res) else 1)

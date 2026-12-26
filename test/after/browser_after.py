#!/usr/bin/env python3
"""ped-1226-generador-imagenes-dom-rerender-preview: browser test of after-dom.js (the new After-image method).

PRUEBA=1: no API, no Haiku (the capture is the mocked one from api/_after-capture.js, read through the jsc capture test),
nothing deployed, nothing sent. Headless Chromium (Playwright) serves this repo on 127.0.0.1 and runs the real renderer.

Checks per known case (Kanopy 0da0296e, Jira 9d0a5825, Figma Weave f5029eb7, Snyk e635ac16):
  - BUILT (no refusal), headline = the roast's creative fix, within the platform's character budget
  - INDEPENDENT pixel check on the share PNG (Python, not the renderer's own guard): outside the headline zone
    (capture swap + move boxes, plus the new text boxes) at most 0.2% of pixels differ by more than 24 levels,
    and every keep layer box is unchanged (same rule)
  - the frame PNG is painted from the DOM and the DOM text equals the headline
Refusal cases (must refuse, never show a weak image): text over photo/texture, low-res source, overflow (headline too long
for its column), font far from the library (script type), over the char budget, two-size headline with no natural split.
Usage: PRUEBA=1 python3 test/after/browser_after.py [--out DIR]
Prints one JSON line per check and "RESULT n of m".
"""
import base64, functools, http.server, io, json, os, socketserver, subprocess, sys, threading
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from playwright.sync_api import sync_playwright

os.environ.setdefault('PRUEBA', '1')
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FX = os.path.join(ROOT, 'test', 'after', 'fixtures')
OUT = sys.argv[sys.argv.index('--out') + 1] if '--out' in sys.argv else os.path.join(ROOT, 'test', 'after', 'out')
os.makedirs(OUT, exist_ok=True)
JSC = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc'
IDS = {'0da0296e': 'kanopy', '9d0a5825': 'jira', 'f5029eb7': 'figma-weave', 'e635ac16': 'snyk'}
results = []


def check(name, ok, **extra):
    results.append(bool(ok)); print(json.dumps(dict(name=name, ok=bool(ok), **extra)), flush=True)


def payloads():
    r = subprocess.run([JSC, '-m', 'test/after/capture.jsc.mjs'], cwd=ROOT, capture_output=True, text=True, env=dict(os.environ, PRUEBA='1'))
    line = [l for l in r.stdout.splitlines() if l.startswith('PAYLOADS ')]
    if not line: raise SystemExit('capture test gave no payloads:\n' + r.stdout + r.stderr)
    return json.loads(line[0][9:])


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start(); return srv


JS = """async (o) => {
  const r = await window.AdRoastAfter.build(o);
  if (!r.ok) return { ok: false, reason: r.reason, log: r.log };
  const fr = r.mount(document.getElementById('out'));
  const toUri = (b) => new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(b); });
  const creative = await toUri(await r.png('creative')); const native = await toUri(await r.png('native')); const frame = await toUri(await r.png('frame'));
  const domText = [...fr.querySelectorAll('.arf-creative .t')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim()).join(' ');
  return { ok: true, log: r.log, creative, native, frame, domText };
}"""


def uri_img(u):
    return Image.open(io.BytesIO(base64.b64decode(u.split(',', 1)[1]))).convert('RGB')


def boxes_px(cap, W, H, key):
    return [[round(b['box'][0] * W), round(b['box'][1] * H), round(b['box'][2] * W), round(b['box'][3] * H)] for b in cap[key]]


def mask(W, H, boxes, pad=0):
    m = np.zeros((H, W), bool)
    for x0, y0, x1, y1 in boxes:
        m[max(0, int(y0) - pad):int(np.ceil(y1)) + pad, max(0, int(x0) - pad):int(np.ceil(x1)) + pad] = True
    return m


def run(page, base, opts):
    page.goto(base + '/test/after/harness.html'); page.wait_for_function('window.AdRoastAfter')
    return page.evaluate(JS, opts)


def main():
    P = payloads(); srv = serve(); base = 'http://127.0.0.1:%d' % srv.server_address[1]; logs = []
    with sync_playwright() as pw:
        br = pw.chromium.launch(); page = br.new_page(device_scale_factor=1, viewport={'width': 1400, 'height': 1800})
        for id, short in IDS.items():
            p = P[id]
            opts = dict(imageUrl='/test/after/fixtures/%s.png' % id, capture=p['capture'], headline=p['headline'], limits=p['limits'], copy=p['copy'], platform=p['platform'])
            r = run(page, base, opts)
            log = r.get('log', {}); log['id'] = id; log['case'] = short; logs.append(log)
            check('%s built' % short, r['ok'], reason=r.get('reason'), trace=log.get('fit_trace'), fonts=log.get('fonts'), scale=log.get('scale'), lines=log.get('lines'), ms=log.get('ms'))
            if not r['ok']: continue
            orig = Image.open(os.path.join(FX, id + '.png')).convert('RGB'); W, H = orig.size
            after = uri_img(r['creative']); frame = uri_img(r['frame'])
            after.save(os.path.join(OUT, '%s-after.png' % short)); frame.save(os.path.join(OUT, '%s-after-framed.png' % short))
            nat = uri_img(r['native']); assert nat.size == (W, H)
            a = np.asarray(orig).astype(int); b = np.asarray(nat).astype(int)   # the 1:1 render of the same DOM (exact)
            share = np.abs(a - np.asarray(after.resize((W, H), Image.LANCZOS)).astype(int)).max(2)   # the shared PNG (upscaled when the source is small)
            d = np.abs(a - b).max(2)
            pad = int(log.get('pad', 4)) + 2
            zone = mask(W, H, boxes_px(p['capture'], W, H, 'swap') + boxes_px(p['capture'], W, H, 'move'), pad) | mask(W, H, log['text_rects'], pad)
            outside = d[~zone]; n = int((outside > 24).sum())
            check('%s pixels outside the headline zone unchanged' % short, n <= 0.002 * outside.size, changed_px=n, of=int(outside.size), mean=round(float(outside.mean()), 3))
            check('%s share PNG matches outside the zone (resampling only)' % short, float(share[~zone].mean()) < 2.0, mean=round(float(share[~zone].mean()), 3), scale=after.width / W)
            kb = boxes_px(p['capture'], W, H, 'keep'); km = mask(W, H, kb) & ~mask(W, H, log['text_rects'])
            nk = int((d[km] > 24).sum())
            check('%s keep layers unchanged' % short, nk <= 0.002 * max(1, km.sum()), changed_px=nk, of=int(km.sum()), layers=[k['name'] for k in p['capture']['keep']])
            inzone = d[mask(W, H, boxes_px(p['capture'], W, H, 'swap'))]
            check('%s headline zone did change' % short, (inzone > 24).mean() > 0.01, share=round(float((inzone > 24).mean()), 3))
            check('%s DOM text is the creative fix, within budget' % short, r['domText'] == p['headline'] and len(p['headline']) <= p['limits']['creative_headline'],
                  chars='%d/%d' % (len(p['headline']), p['limits']['creative_headline']))
            check('%s frame PNG painted from the DOM' % short, frame.width >= 900 and frame.height > after.height * 0.5 / max(1, after.width / 1000), size=frame.size)
            cmp_ = Image.new('RGB', (W * 2 + 30, H), (255, 255, 255)); cmp_.paste(orig, (0, 0)); cmp_.paste(after.resize((W, H), Image.LANCZOS), (W + 30, 0)); cmp_.save(os.path.join(OUT, '%s-before-after.png' % short))

        # ---- refusals: never a weak image ----
        def refused(name, opts, want):
            r = run(page, base, opts)
            check('refuses ' + name, not r['ok'] and want in (r.get('reason') or ''), reason=r.get('reason'))
        k = P['0da0296e']; j = P['9d0a5825']
        ko = dict(capture=k['capture'], headline=k['headline'], limits=k['limits'], copy=k['copy'], platform=k['platform'])
        # text over a photo / texture (the capture wrongly says gradient: the plate fit must catch it)
        im = np.asarray(Image.open(os.path.join(FX, '0da0296e.png')).convert('RGB')).astype(int)
        rng = np.random.default_rng(1); tex = 128 + np.asarray(Image.fromarray(np.clip(128 + rng.normal(0, 40, (320, 320, 3)), 0, 255).astype(np.uint8)).resize((1280, 1280), Image.BICUBIC)).astype(int) - 128
        m = mask(1280, 1280, [[40, 285, 1240, 645]], 50)
        ph = im.copy(); ph[m] = np.clip(im[m] + (tex[m] - 128) * 0.5, 0, 255)
        Image.fromarray(ph.astype(np.uint8)).save(os.path.join(OUT, '_photo.png'))
        refused('text over photo/texture (fit guard)', dict(ko, imageUrl='/' + os.path.relpath(os.path.join(OUT, '_photo.png'), ROOT)), 'not a smooth surface')
        refused('capture says photo', dict(ko, imageUrl='/test/after/fixtures/0da0296e.png', capture=dict(k['capture'], background='photo')), 'over a photo')
        Image.open(os.path.join(FX, '0da0296e.png')).convert('RGB').resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, '_lowres.png'))
        refused('low-res source', dict(ko, imageUrl='/' + os.path.relpath(os.path.join(OUT, '_lowres.png'), ROOT)), 'too low-res')
        refused('overflow (headline too long for its column)', dict(imageUrl='/test/after/fixtures/9d0a5825.png', capture=j['capture'], limits=j['limits'], copy=j['copy'], platform='meta',
                headline='Plan every sprint, assign every agent and ship every release from one board'), 'does not fit')
        refused('over the image char budget', dict(ko, imageUrl='/test/after/fixtures/0da0296e.png', headline='x' * 40 + ' ' + 'y' * 40), 'over the 76 image budget')
        s = P['e635ac16']
        refused('two-size headline with no natural split', dict(imageUrl='/test/after/fixtures/e635ac16.png', capture=s['capture'], limits=s['limits'], copy=s['copy'], platform='linkedin',
                headline='Govern what your coding agents produce in six steps'), 'no natural split')
        # font far from the library: a script headline on a flat card (capture claims grotesque)
        cv = Image.new('RGB', (800, 800), (250, 247, 240)); dr = ImageDraw.Draw(cv)
        fnt = ImageFont.truetype('/System/Library/Fonts/Supplemental/Brush Script.ttf', 96)
        dr.text((70, 180), 'Every audit,', font=fnt, fill=(30, 30, 30)); dr.text((70, 300), 'one calm week', font=fnt, fill=(30, 30, 30))
        dr.rectangle([70, 600, 360, 680], fill=(20, 90, 200)); cv.save(os.path.join(OUT, '_script.png'))
        sc = dict(background='flat', fit_x=[0.08, 0.92], move=[], keep=[{'name': 'CTA', 'box': [0.08, 0.74, 0.46, 0.86]}], logo_box=None,
                  font={'class': 'grotesque', 'weight': 400, 'italic': False},
                  swap=[{'tier': 'headline', 'box': [0.06, 0.2, 0.9, 0.5], 'lines': ['Every audit,', 'one calm week'], 'ink': 'dark', 'align': 'left'}])
        refused('font far from the library (script type)', dict(imageUrl='/' + os.path.relpath(os.path.join(OUT, '_script.png'), ROOT), capture=sc, headline='Pass every audit in one calm week',
                limits=k['limits'], copy=k['copy'], platform='linkedin'), 'no library font matches')
        refused('capture line count differs from the ink', dict(ko, imageUrl='/test/after/fixtures/0da0296e.png',
                capture=dict(k['capture'], swap=[dict(k['capture']['swap'][0], lines=['Hardcoded Secrets.', 'Overprivileged Agents.'])])), 'capture says 2 lines')
        br.close()
    srv.shutdown()
    json.dump(logs, open(os.path.join(OUT, 'log.json'), 'w'), indent=1)
    print('RESULT %d of %d' % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == '__main__':
    sys.exit(main())

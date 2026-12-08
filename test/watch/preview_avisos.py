#!/usr/bin/env python3
"""Preview local de la franja de avisos del board, sin servidor real ni base (9 dic 2026).

    python3 test/watch/preview_avisos.py            # http://127.0.0.1:4417/b/avoma
    python3 test/watch/preview_avisos.py --port 5000

Sirve el index.html del worktree tal cual (JSX compilado en el navegador por Babel standalone, como
en desarrollo) con un script de preview inyectado en <head> que intercepta fetch a /api/*:
- /api/icp {url} y ads-fetch contestan con test/watch/avoma-board.json (datos armados, no reales);
- /api/lead watch-optin contesta {ok:true} (la franja misma tampoco sale a la red en localhost:
  WATCH_MOCK en index.html);
- cualquier otro /api/* contesta {}.
Ningun pedido sale a adroast.in, Anthropic, Upstash ni R2. El servidor solo sirve archivos estaticos
del worktree y loguea cualquier /api/* que llegue igual (por ejemplo un sendBeacon) con 204.
Vive en test/, que .vercelignore deja fuera del deploy.
"""
import argparse
import http.server
import json
import os
import socketserver

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'avoma-board.json')

MOCK_JS = r"""<script>
/* PREVIEW LOCAL (test/watch/preview_avisos.py): nunca va al deploy. */
(function () {
  var FX = __FIXTURE__;
  var realFetch = window.fetch.bind(window);
  var json = function (o, st) { return Promise.resolve(new Response(JSON.stringify(o), { status: st || 200, headers: { 'Content-Type': 'application/json' } })); };
  window.__previewLog = [];
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var u; try { u = new URL(url, location.href); } catch (e) { return realFetch(input, init); }
    if (u.origin !== location.origin || u.pathname.indexOf('/api/') !== 0) return realFetch(input, init);
    var body = {}; try { body = init && init.body ? JSON.parse(init.body) : {}; } catch (e) {}
    var action = body.action || u.searchParams.get('action') || '';
    window.__previewLog.push({ path: u.pathname, action: action, method: (init && init.method) || 'GET' });
    if (u.pathname === '/api/icp' && action === 'ads-fetch') return json(FX.ads);
    if (u.pathname === '/api/icp' && body.url) return json(FX.icp);
    if (u.pathname === '/api/lead' && action === 'watch-optin') return json({ ok: true, mock: true });
    return json({});
  };
  try { sessionStorage.removeItem('adroast_board_cache'); } catch (e) {}
})();
</script>"""


def build_html():
    with open(os.path.join(ROOT, 'index.html'), encoding='utf-8') as f:
        html = f.read()
    with open(FIXTURE, encoding='utf-8') as f:
        fx = json.load(f)
    js = MOCK_JS.replace('__FIXTURE__', json.dumps(fx).replace('</', '<\\/'))
    i = html.find('<head>')
    if i == -1:
        raise SystemExit('index.html sin <head>')
    return html[:i + 6] + '\n' + js + html[i + 6:]


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def _send_board(self):
        body = build_html().encode('utf-8')  # se rearma en cada pedido: editar index.html y recargar
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        p = self.path.split('?', 1)[0]
        if p == '/' or p.startswith('/b/') or p.startswith('/board/'):
            if p == '/':
                self.send_response(302)
                self.send_header('Location', '/b/avoma')
                self.end_headers()
                return
            return self._send_board()
        if p.startswith('/api/'):
            return self._api()
        return super().do_GET()

    def do_POST(self):
        return self._api()

    def _api(self):
        self.log_message('API interceptada en el servidor (no deberia pasar salvo beacons): %s %s', self.command, self.path)
        self.send_response(204)
        self.end_headers()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=4417)
    a = ap.parse_args()
    socketserver.TCPServer.allow_reuse_address = True
    with http.server.ThreadingHTTPServer(('127.0.0.1', a.port), Handler) as srv:
        print('Preview de avisos: http://127.0.0.1:%d/b/avoma  (Ctrl+C para cortar)' % a.port, flush=True)
        srv.serve_forever()


if __name__ == '__main__':
    main()

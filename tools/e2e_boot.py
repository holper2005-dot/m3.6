#!/usr/bin/env python3
"""Start-up checks: the loading text, the visible boot guard (syntax error, runtime error, silent hang, no WebGL2)
and dismissing the start overlay by touch. Chromium can parse modern syntax, so an old WebView's parse failure is
simulated with a bundle that is genuinely invalid JavaScript."""
import subprocess, sys, time, os
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT = 8769; results = []
UA = 'Mozilla/5.0 (Linux; Android 8.0; SM-G950F Build/R16NW; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/74.0.3729.136 Mobile Safari/537.36'
def check(name, ok, info=''):
    results.append((name, bool(ok), info)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if info else ''), flush=True)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', os.path.join(ROOT, 'web')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
URL = f'http://localhost:{PORT}/index.html?nosound'
def ctx_page(b, bundle=None):
    c = b.new_context(viewport={'width': 800, 'height': 360}, device_scale_factor=2, is_mobile=True, has_touch=True, user_agent=UA); pg = c.new_page()
    if bundle is not None: pg.route('**/dist/app.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=bundle))
    return c, pg
try:
    with sync_playwright() as p:
        gl = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        b = p.chromium.launch(args=gl)
        c, pg = ctx_page(b); pg.goto(URL); pg.wait_for_function("document.getElementById('boot').textContent.includes('Нажмите')", timeout=60000)
        check('normal start: "Загрузка…" turns into "Нажмите, чтобы начать"', True)
        pg.touchscreen.tap(400, 180); pg.wait_for_function("getComputedStyle(document.getElementById('start')).display==='none'", timeout=10000)
        check('a single tap on the start screen starts the game (overlay hidden, Android 8 / Chrome 74 UA)', True); c.close()

        for label, body, want in [('syntax error in the bundle (what an old WebView does with newer syntax)', 'var x = (;', 'Ошибка запуска'),
                                  ('runtime error while starting', "throw new Error('boom at start');", 'boom at start')]:
            c, pg = ctx_page(b, body); pg.goto(URL); pg.wait_for_function(f"document.getElementById('boot').textContent.includes({want!r})", timeout=8000)
            t = pg.inner_text('#boot'); check(f'{label}: the reason is shown on the start screen', want in t and 'Chrome/74' in t, t[:140]); c.close()
        c, pg = ctx_page(b, '/* loads but never starts */'); pg.goto(URL); pg.wait_for_function("document.getElementById('boot').textContent.includes('не запустилась')", timeout=9000)
        t = pg.inner_text('#boot'); check('silent hang: after 5 s the screen explains it and names the WebView version', 'WebView' in t and 'Chrome/74' in t, t[:140]); c.close()
        b.close()

        b = p.chromium.launch(args=['--disable-3d-apis', '--disable-gpu'])
        c, pg = ctx_page(b); pg.goto(URL); pg.wait_for_function("getComputedStyle(document.getElementById('err')).display==='flex'", timeout=20000)
        t = pg.inner_text('#err'); check('no WebGL2 on the device: a clear error is shown instead of a dead screen', 'WebGL2' in t, t[:100]); c.close(); b.close()
finally:
    srv.terminate()
failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} passed'); sys.exit(1 if failed else 0)

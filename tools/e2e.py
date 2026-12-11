#!/usr/bin/env python3
"""Headless-Chromium end-to-end test (software WebGL2 via SwiftShader).
Checks: WebGL2 render, keyboard + real multi-touch input (CDP), collision in the
browser, flashlight shadows. FPS here is NOT representative of phones.
Usage: python3 tools/e2e.py   (needs: pip install playwright pillow numpy; playwright install chromium)"""
import subprocess, sys, time, os, io, math, json
from playwright.sync_api import sync_playwright
from PIL import Image
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, 'docs', 'screenshots'); os.makedirs(SHOTS, exist_ok=True)
PORT = 8765
results = []
def check(name, ok, info=''):
    results.append((name, bool(ok), info)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if info else ''))

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', os.path.join(ROOT, 'web')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = b.new_context(viewport={'width': 844, 'height': 390}, has_touch=True, is_mobile=False)
        pg = ctx.new_page(); errors = []
        pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(f'http://localhost:{PORT}/index.html?test=1&level=test&scale=0.6'); pg.wait_for_function('window.__game && window.__game.renderer.frames > 5', timeout=30000)
        cdp = ctx.new_cdp_session(pg)
        G = lambda js: pg.evaluate('(()=>{const g=window.__game;const p=g.sim.players.get(1);return ' + js + '})()')
        ticks = lambda: G('g.sim.tick')
        def wait_ticks(n): t0 = ticks(); pg.wait_for_function(f'window.__game.sim.tick >= {t0 + n}', timeout=60000)
        def teleport(x, z, yaw, light=None):
            pg.evaluate(f'(()=>{{const p=__game.sim.players.get(1);p.x={x};p.z={z};p.yaw={yaw};p.pitch=0;p.vx=p.vz=0;'
                        + ('' if light is None else f'p.flashlightOn={str(light).lower()};') + '})()')
        def shot(name):
            png = pg.screenshot(path=os.path.join(SHOTS, name)); im = np.asarray(Image.open(io.BytesIO(png)).convert('L'), dtype=float); return im

        check('WebGL2 context', pg.evaluate('__game.renderer.gl.getParameter(__game.renderer.gl.VERSION)').startswith('WebGL 2'))
        im = shot('m1_spawn.png'); check('scene renders (not black, has contrast)', im.mean() > 6 and im.std() > 8, f'mean={im.mean():.1f} std={im.std():.1f}')

        # keyboard: forward 1 s of sim time along +X
        x0 = G('p.x'); t0 = ticks(); pg.keyboard.down('w'); wait_ticks(60); pg.keyboard.up('w'); dt_ = ticks() - t0
        dx = G('p.x') - x0; check('keyboard W moves forward (+X), no drift', dx > 1.0 and abs(G('p.z')) < 0.05, f'dx={dx:.2f} over {dt_} ticks')

        # keyboard sprint drains stamina
        teleport(-5, 0, -math.pi / 2); pg.keyboard.down('w'); pg.keyboard.down('Shift'); wait_ticks(60)
        s = G('p.stamina'); sp = G('p.sprinting'); pg.keyboard.up('Shift'); pg.keyboard.up('w')
        check('sprint drains stamina', sp and s < 0.85, f'stamina={s:.2f}')

        # crouch key toggles
        pg.keyboard.press('c'); wait_ticks(30); crouch_t = G('p.crouchT'); pg.keyboard.press('c')
        check('C key crouches', crouch_t > 0.9, f'crouchT={crouch_t:.2f}'); wait_ticks(30)

        # real multi-touch via CDP: stick (left) + look drag (right) at once
        teleport(-5, 0, -math.pi / 2)
        tp = lambda i, x, y: {'x': x, 'y': y, 'id': i}
        yaw0 = G('p.yaw'); x0 = G('p.x')
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [tp(1, 100, 280), tp(2, 600, 200)]})
        for k in range(1, 11):
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [tp(1, 100, 280 - 8 * k), tp(2, 600 + 10 * k, 200)]})
            time.sleep(0.02)
        wait_ticks(45)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        yaw1 = G('p.yaw'); x1 = G('p.x')
        check('touch look: dragging right turns right (yaw decreases ~0.42 rad)', abs((yaw0 - yaw1) - 0.42) < 0.12, f'dyaw={yaw0 - yaw1:.3f}')
        moved = math.hypot(x1 - x0, G('p.z')); check('touch stick moves player while looking (simultaneous multi-touch)', moved > 0.5, f'moved={moved:.2f} m')
        wait_ticks(20); check('releasing the stick stops the player', math.hypot(G('p.vx'), G('p.vz')) < 0.05)

        # touch buttons
        pg.touchscreen.tap(*[pg.evaluate(f'(()=>{{const r=document.getElementById("btn-light").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()')[i] for i in (0, 1)])
        wait_ticks(5); check('Light button toggles flashlight (touch tap)', G('p.flashlightOn') is True)
        bx, by = pg.evaluate('(()=>{const r=document.getElementById("btn-crouch").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')
        pg.touchscreen.tap(bx, by); wait_ticks(30); check('Crouch button toggles crouch (touch tap)', G('p.crouchT') > 0.9)
        pg.touchscreen.tap(bx, by); wait_ticks(30)

        # collision in the browser: sprint into east wall
        teleport(-2, 0, -math.pi / 2, light=False); pg.keyboard.down('w'); pg.keyboard.down('Shift'); wait_ticks(150); pg.keyboard.up('Shift'); pg.keyboard.up('w')
        check('walked through doorway and stopped at east wall', 5.0 < G('p.x') <= 5.7001, f"x={G('p.x'):.3f}")

        # visuals: flashlight + shadows
        teleport(-1.6, -1.7, math.pi / 2, light=True); wait_ticks(3); im1 = shot('m1_flashlight_table.png')
        teleport(-1.5, 0.2, -math.pi / 2, light=True); wait_ticks(3); im2 = shot('m1_flashlight_room_b.png')
        teleport(-1.5, 0.2, -math.pi / 2, light=False); wait_ticks(3); im3 = shot('m1_no_flashlight_room_b.png')
        check('flashlight visibly lights the scene', im2.mean() > im3.mean() + 3, f'on={im2.mean():.1f} off={im3.mean():.1f}')
        fps = pg.evaluate('(()=>{const t=document.getElementById("debug").textContent;return t})()'); print('debug HUD:', fps)
        check('no console / page errors', not errors, '; '.join(errors)[:300])
        b.close()
finally:
    srv.terminate()
failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} passed'); sys.exit(1 if failed else 0)

#!/usr/bin/env python3
"""Touch-control checks in EMULATED Android Chromium (WebView-like UA, DPR 2-3, real start overlay, CDP multi-touch).
This is NOT a real device: it cannot reproduce OEM WebView builds, gesture navigation, thermal throttling or real finger input."""
import subprocess, sys, time, os, math
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT = 8768; results = []
UA = 'Mozilla/5.0 (Linux; Android 12; Pixel 6 Build/SP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36'
def check(name, ok, info=''):
    results.append((name, bool(ok), info)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if info else ''), flush=True)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', os.path.join(ROOT, 'web')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)

CONFIGS = [('phone landscape 800x360 @3x', dict(width=800, height=360), 3, False), ('phone portrait 360x800 @3x', dict(width=360, height=800), 3, False),
           ('tablet 1280x800 @2x', dict(width=1280, height=800), 2, False), ('landscape, Pointer Events unavailable (Touch Events fallback)', dict(width=800, height=360), 3, True)]
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        only = [int(a) for a in sys.argv[1:]]            # optional: run just these configurations (0-3)
        for n_cfg, (label, vp, dpr, notouchapi) in enumerate(CONFIGS):
            if only and n_cfg not in only: continue
            print(f'\n== {label} ==', flush=True); tag = label.split(' ')[0] + ' ' + label.split(' ')[1]
            ctx = b.new_context(viewport=vp, device_scale_factor=dpr, is_mobile=True, has_touch=True, user_agent=UA, reduced_motion='no-preference'); pg = ctx.new_page(); errs = []
            if notouchapi: pg.add_init_script('window.PointerEvent = undefined;')
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None); pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(f'http://localhost:{PORT}/index.html?debug&ghost=off&nosound&q=low&scale=0.3'); pg.wait_for_function('window.__game && window.__game.renderer.frames > 3', timeout=90000)
            cdp = ctx.new_cdp_session(pg); W, H = vp['width'], vp['height']
            G = lambda js: pg.evaluate('(()=>{const g=window.__game;const p=g.sim.players.get(1);return ' + js + '})()')
            def wait_ticks(n): t0 = G('g.sim.tick'); pg.wait_for_function(f'window.__game.sim.tick >= {t0 + n}', timeout=120000)
            def center(sel): return pg.evaluate(f"(()=>{{const r=document.querySelector({sel!r}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
            pt = lambda i, x, y: {'x': x, 'y': y, 'id': i}
            ev = lambda t, pts: cdp.send('Input.dispatchTouchEvent', {'type': t, 'touchPoints': pts})
            def tele(x=0.25, z=0.0, yaw=0.0, pitch=0.0):
                pg.evaluate(f'(()=>{{const p=__game.sim.players.get(1);p.x={x};p.z={z};p.yaw={yaw};p.pitch={pitch};p.vx=p.vz=0;p.crouchT=0;p.flashlightOn=false}})()'); wait_ticks(2)
            vec = lambda: pg.evaluate('[__game.input.touch.x,__game.input.touch.z]'); speed = lambda: G('Math.hypot(p.vx,p.vz)')
            stuck = lambda: pg.evaluate('[__game.input.touch.x,__game.input.touch.z]') == [0, 0] and speed() < 0.05

            # ---- start overlay (real flow) ----
            check(f'[{tag}] start overlay is shown and a tap dismisses it', pg.evaluate("getComputedStyle(document.getElementById('start')).display") == 'flex' and (pg.touchscreen.tap(W / 2, H / 2) or True) and pg.wait_for_function("getComputedStyle(document.getElementById('start')).display==='none'") is not None)
            cols = [0.05, 0.15, 0.25, 0.35, 0.40, 0.60, 0.70, 0.80, 0.90]; rows = [0.15, 0.3, 0.5, 0.7, 0.85]; stray = []
            for cx in cols:
                for ry in rows:
                    i = pg.evaluate(f'(()=>{{const e=document.elementFromPoint({W * cx},{H * ry});return e?e.id||e.tagName:"none"}})()')
                    want = 'zone-move' if cx < 0.45 else 'zone-look'
                    if i != want and not i.startswith(('btn-', 'stamina', 'hud')): stray.append((cx, ry, i))
            check(f'[{tag}] nothing blocks the touch zones (hit-test grid)', not stray, str(stray[:4]))

            # ---- all stick directions ----
            sx, sy = W * 0.2, H * 0.7; R = int(max(48, min(90, min(W, H) * 0.18))) + 10      # full deflection on any screen size
            dirs = {'forward': (0, -R, (0, -1)), 'backward': (0, R, (0, 1)), 'left': (-R, 0, (-1, 0)), 'right': (R, 0, (1, 0)),
                    'forward-right': (R * .7, -R * .7, (1, -1)), 'forward-left': (-R * .7, -R * .7, (-1, -1)), 'back-right': (R * .7, R * .7, (1, 1)), 'back-left': (-R * .7, R * .7, (-1, 1))}
            for name, (dx, dy, (ex, ez)) in dirs.items():
                tele(); ev('touchStart', [pt(1, sx, sy)])
                for k in range(1, 7): ev('touchMove', [pt(1, sx + dx * k / 6, sy + dy * k / 6)])
                wait_ticks(15); mx, mz = G('p.x') - 0.25, G('p.z'); sp = speed(); ev('touchEnd', [])
                ok = math.hypot(mx, mz) > 0.15 and (ex == 0 or mx * ex > 0.05) and (ez == 0 or mz * ez > 0.05) and (ex != 0 or abs(mx) < 0.08) and (ez != 0 or abs(mz) < 0.08) and sp <= 1.71
                check(f'[{tag}] stick {name}: player moves that way (smooth, <= walk speed)', ok, f'dx={mx:.2f} dz={mz:.2f} speed={sp:.2f}')
                wait_ticks(40); 
                if not stuck(): check(f'[{tag}] release after {name} stops the player', False, f'vec={vec()} speed={speed():.2f}')
            check(f'[{tag}] releasing the finger always stops movement (no stuck stick)', stuck(), f'vec={vec()} speed={speed():.2f}')

            # ---- 4 fingers: move + look + flashlight + Use ----
            pg.evaluate("(()=>{const s=__game.sim,o=s.step.bind(s);window.__ev=[];s.step=c=>{o(c);for(const e of s.events)__ev.push(e.type);};})()")
            tele(); lx, ly = W * 0.7, H * 0.4; fl = center('#btn-light'); us = center('#btn-interact'); yaw0 = G('p.yaw'); x0z0 = (G('p.x'), G('p.z'))
            ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); ev('touchStart', [pt(1, sx, sy - R), pt(2, lx, ly)])
            for k in range(1, 9): ev('touchMove', [pt(1, sx, sy - R), pt(2, lx + 10 * k, ly)])
            ev('touchStart', [pt(1, sx, sy - R), pt(2, lx + 80, ly), pt(3, *fl)]); ev('touchStart', [pt(1, sx, sy - R), pt(2, lx + 80, ly), pt(3, *fl), pt(4, *us)])
            wait_ticks(25); mid = (G('p.yaw'), G('p.z'), G('p.flashlightOn'), pg.evaluate('__ev.filter(t=>t==="interact").length'), vec())
            ev('touchEnd', [pt(3, *fl), pt(4, *us)]); wait_ticks(3); still = vec(); ev('touchEnd', [])      # CDP: touchEnd lists the fingers that LIFT
            check(f'[{tag}] four fingers at once: move + look + flashlight + Use all register', mid[1] < x0z0[1] - 0.2 and abs((yaw0 - mid[0]) - 0.336) < 0.12 and mid[2] is True and mid[3] == 1 and mid[4][1] > 0.9, f'z moved {x0z0[1] - mid[1]:.2f}, yaw {yaw0 - mid[0]:.3f}, light {mid[2]}, use x{mid[3]}, vec {mid[4]}')
            check(f'[{tag}] lifting the flashlight/Use fingers does not interrupt the stick', still[1] > 0.9, f'vec={still}')
            wait_ticks(30); check(f'[{tag}] stick stops after the last finger leaves', stuck())

            # ---- cancel / lost focus / rotation / spam ----
            ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); wait_ticks(5); ev('touchCancel', []); wait_ticks(30)
            check(f'[{tag}] system touch-cancel (e.g. gesture takeover) releases the stick', stuck(), f'vec={vec()} speed={speed():.2f}')
            ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); wait_ticks(5); pg.evaluate("window.dispatchEvent(new Event('blur'))"); wait_ticks(30); stale = vec(); ev('touchEnd', [])
            check(f'[{tag}] window blur releases the stick', stale == [0, 0], f'vec={stale}')
            ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); wait_ticks(5)
            cdp.send('Emulation.setDeviceMetricsOverride', dict(width=H, height=W, deviceScaleFactor=dpr, mobile=True)); time.sleep(0.6); rot = vec(); ev('touchEnd', []); cdp.send('Emulation.setDeviceMetricsOverride', dict(width=W, height=H, deviceScaleFactor=dpr, mobile=True)); time.sleep(0.6)
            check(f'[{tag}] rotating the screen while holding releases the stick', rot == [0, 0], f'vec={rot}')
            for i in range(30):
                ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); ev('touchEnd' if i % 3 else 'touchCancel', [])
            wait_ticks(20); check(f'[{tag}] 30 rapid taps leave nothing stuck', stuck(), f'vec={vec()}')
            tele(); ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); wait_ticks(15); moved = G('p.z') < -0.1; ev('touchEnd', [])
            check(f'[{tag}] the stick still works after the spam', moved)

            # ---- buttons ----
            tele(); ev('touchStart', [pt(1, sx, sy), pt(2, *center('#btn-sprint'))]); ev('touchMove', [pt(1, sx, sy - R), pt(2, *center('#btn-sprint'))]); wait_ticks(25)
            spr = (G('p.sprinting'), speed(), G('p.stamina')); ev('touchEnd', [pt(2, *center('#btn-sprint'))]); wait_ticks(5); after = G('p.sprinting'); keep = vec()[1] > 0.9; ev('touchEnd', [])
            check(f'[{tag}] Sprint button (held) speeds up and stops when released', spr[0] and spr[1] > 2.0 and spr[2] < 1 and after is False and keep, f'sprinting={spr[0]} speed={spr[1]:.2f} stamina={spr[2]:.2f}, after release {after}')
            pg.touchscreen.tap(*center('#btn-crouch')); wait_ticks(30); c1 = G('p.crouchT'); pg.touchscreen.tap(*center('#btn-crouch')); wait_ticks(30)
            check(f'[{tag}] Crouch button toggles crouch', c1 > 0.9 and G('p.crouchT') < 0.1)
            pg.touchscreen.tap(*center('#btn-light')); wait_ticks(4); l1 = G('p.flashlightOn'); pg.touchscreen.tap(*center('#btn-light')); wait_ticks(4)
            check(f'[{tag}] Light button toggles the flashlight', l1 is True and G('p.flashlightOn') is False)
            tele(0.2, 2.5, math.pi / 2, -0.48); pg.wait_for_function("document.getElementById('prompt').textContent.includes('Дверь в гостиную')", timeout=60000); pg.touchscreen.tap(*center('#btn-interact'))
            pg.wait_for_function("__game.sim.state.get('door.living').target===1"); check(f'[{tag}] Use button opens the door the player is looking at', True)
            pg.touchscreen.tap(*center('#btn-bag')); pg.wait_for_function("document.getElementById('bag').classList.contains('open')")
            tele(); pg.evaluate('__game.input.kb.z=1'); wait_ticks(15); blocked = abs(G('p.z')) < 0.02; pg.evaluate('__game.input.kb.z=0')          # a touch on the dim backdrop would close the bag, so inject input
            pg.touchscreen.tap(*center('#btn-bag')); pg.wait_for_function("!document.getElementById('bag').classList.contains('open')")
            tele(); ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); wait_ticks(15); free = G('p.z') < -0.1; ev('touchEnd', [])
            check(f'[{tag}] Bag button opens/closes; movement is paused only while it is open', blocked and free)

            # ---- on-device diagnostics + loop resilience ----
            pg.touchscreen.tap(*center('#btn-gear')); pg.wait_for_function("document.getElementById('settings').classList.contains('open')"); pg.touchscreen.tap(*center('#set-touchdbg'))
            pg.touchscreen.tap(*center('#set-close')); pg.wait_for_function("!document.getElementById('settings').classList.contains('open')")
            ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); wait_ticks(15); time.sleep(0.5); dbg = pg.inner_text('#touchdbg'); ev('touchEnd', [])
            check(f'[{tag}] input diagnostics overlay shows live touch stats', ('input: touch' if notouchapi else 'input: pointer') in dbg and ('vec 0.00,0.9' in dbg or 'vec 0.00,1.00' in dbg), dbg.replace('\n', ' | ')[:230])
            pg.evaluate("__game.director.update = () => { throw new Error('boom') }; 0"); t0 = G('g.sim.tick'); tele(); ev('touchStart', [pt(1, sx, sy)]); ev('touchMove', [pt(1, sx, sy - R)]); wait_ticks(20); alive = G('p.z') < -0.1; ev('touchEnd', [])
            check(f'[{tag}] a crashing audio module cannot freeze the game or the controls', alive and 'audio: boom' in pg.evaluate('(window.__errors||[]).join("|")'))
            check(f'[{tag}] no console/page errors', not [e for e in errs if 'boom' not in e], '; '.join(errs)[:160]); ctx.close()
        b.close()
finally:
    srv.terminate()
failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} passed'); sys.exit(1 if failed else 0)

#!/usr/bin/env python3
"""M2 end-to-end test in headless Chromium (software WebGL2).
Plays the whole key/door chain through the real UI: keyboard E, real touch taps on the Use
button (CDP), prompts, toasts, inventory, notes, locked doors, collisions, light switches,
frustum culling. FPS here is NOT representative of phones."""
import subprocess, sys, time, os, io, math
from playwright.sync_api import sync_playwright
from PIL import Image
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, 'docs', 'screenshots'); os.makedirs(SHOTS, exist_ok=True)
PORT = 8766; results = []
def check(name, ok, info=''):
    results.append((name, bool(ok), info)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if info else ''), flush=True)

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', os.path.join(ROOT, 'web')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = b.new_context(viewport={'width': 844, 'height': 390}, has_touch=True)
        pg = ctx.new_page(); errors = []
        pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(f'http://localhost:{PORT}/index.html?test=1&scale=0.6&ghost=off')
        pg.wait_for_function('window.__game && window.__game.renderer.frames > 5', timeout=40000)
        cdp = ctx.new_cdp_session(pg)
        G = lambda js: pg.evaluate('(()=>{const g=window.__game;const p=g.sim.players.get(1);return ' + js + '})()')
        ST = lambda oid, f: G(f"g.sim.state.get('{oid}').{f}")
        ticks = lambda: G('g.sim.tick')
        def wait_ticks(n): t0 = ticks(); pg.wait_for_function(f'window.__game.sim.tick >= {t0 + n}', timeout=90000)
        def wait_js(js, to=60000): pg.wait_for_function(f'(()=>{{const g=window.__game;const p=g.sim.players.get(1);return {js}}})()', timeout=to)
        def ip(oid): return pg.evaluate(f"(async()=>{{const m=await import('/src/sim/objects.js');return m.interactionPoint(__game.sim,'{oid}')}})()")
        def stand(x, z, tx, ty, tz):
            dx, dz = tx - x, tz - z; yaw = math.atan2(-dx, -dz); pitch = math.atan2(ty - 1.62, math.hypot(dx, dz))
            pg.evaluate(f'(()=>{{const p=__game.sim.players.get(1);p.x={x};p.z={z};p.yaw={yaw};p.pitch={pitch};p.vx=p.vz=0;p.crouchT=0;}})()')
        def aim(x, z, oid): stand(x, z, *ip(oid)); wait_ticks(2)
        def prompt(): return pg.inner_text('#prompt')
        def wait_prompt(sub): pg.wait_for_function(f"document.getElementById('prompt').textContent.includes({sub!r})", timeout=60000)
        def e_key(): pg.keyboard.press('e')
        def tap(sel):
            x, y = pg.evaluate(f"(()=>{{const r=document.querySelector({sel!r}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
            pg.touchscreen.tap(x, y)
        def shot(name):
            png = pg.screenshot(path=os.path.join(SHOTS, name)); return np.asarray(Image.open(io.BytesIO(png)).convert('L'), dtype=float)
        inv = lambda: G('[...p.inv]')

        # ---------- boot / render ----------
        check('WebGL2 + house level boots', pg.evaluate('__game.renderer.gl.getParameter(__game.renderer.gl.VERSION)').startswith('WebGL 2') and G('g.sim.world.rooms.length') == 6)
        im = shot('m2_01_hall_spawn.png'); check('hallway renders (lit, has contrast)', im.mean() > 8 and im.std() > 6, f'mean={im.mean():.1f} std={im.std():.1f}')
        st = pg.evaluate('__game.renderer.stats'); check('frustum culling skips chunks', st['culledChunks'] > 0 and st['draws'] > 0, f"culled {st['culledChunks']}/{st['chunks']}, draws {st['draws']}")

        # ---------- doors, prompts, E key ----------
        aim(0.2, 2.5, 'door.living'); wait_prompt('Дверь в гостиную')
        check('prompt shows action + object name', 'Открыть' in prompt() and 'Дверь в гостиную' in prompt(), prompt())
        shot('m2_02_prompt_door.png')
        pg.evaluate("(()=>{const s=__game.sim,o=s.step.bind(s);window.__dt=[];s.step=c=>{o(c);__dt.push(s.state.get('door.living').t);};})()")
        e_key(); wait_js("g.sim.state.get('door.living').target===1")
        wait_js("g.sim.state.get('door.living').t===1"); check('E key opens the door fully', True)
        tr = pg.evaluate('__dt'); mid = [v for v in tr if 0.05 < v < 0.95]
        check('door animates smoothly (many intermediate poses, monotonic)', len(mid) >= 20 and all(b >= a for a, b in zip(tr, tr[1:])), f'{len(mid)} intermediate ticks')
        stand(-0.4, 2.6, -2.5, 1.2, 3.2); wait_ticks(2); shot('m2_03_door_open_living.png')
        stand(0.2, 2.5, -4, 1.0, 2.5)
        pg.evaluate('(()=>{const g=__game;g.input.kb.z=1})()'); wait_ticks(150); pg.evaluate('__game.input.kb.z=0')
        check('walked through the open door into the living room', G('p.x') < -1.5, f"x={G('p.x'):.2f}")

        # ---------- locked door feedback ----------
        aim(0.3, 2.0, 'door.bedroom'); wait_prompt('Заперто')
        check('locked door prompt', 'Дверь в спальню' in prompt(), prompt())
        tap('#btn-interact'); pg.wait_for_function("document.getElementById('toast').classList.contains('show')")
        toast = pg.inner_text('#toast'); check('Use button (touch) on locked door -> toast names the key', 'Заперто' in toast and 'Ключ от спальни' in toast, toast)
        shot('m2_04_locked_toast.png'); check('locked door stays closed and locked', ST('door.bedroom', 'locked') is True and ST('door.bedroom', 't') == 0)
        stand(0.6, 2.0, 3, 1.62, 2.0); pg.evaluate('__game.input.kb.z=1'); wait_ticks(90); pg.evaluate('__game.input.kb.z=0')
        check('cannot walk through the locked door', G('p.x') < 1.5 - 0.3 + 0.02, f"x={G('p.x'):.2f}")

        # ---------- note ----------
        aim(-4.6, 0.9, 'item.note.living'); wait_prompt('Взять'); e_key()
        pg.wait_for_function("document.getElementById('note').classList.contains('open')")
        txt = pg.inner_text('#note-text'); check('note pickup opens the reader with its text', 'кухн' in txt.lower(), txt[:40]); shot('m2_05_note.png')
        n = len(inv()); e_key(); pg.wait_for_function("!document.getElementById('note').classList.contains('open')")
        wait_ticks(3); check('E closes the note and does not trigger another interaction', len(inv()) == n == 1 and 'item.note.living' in inv())

        # ---------- drawer + key ----------
        aim(-5.0, -5.2, 'cont.kitchen_drawer'); wait_prompt('Открыть'); e_key()
        wait_js("g.sim.state.get('cont.kitchen_drawer').t===1")
        aim(-5.0, -5.2, 'item.key.bedroom'); wait_prompt('Ключ от спальни'); shot('m2_06_drawer_open_key.png')
        check('key is takeable once the drawer is open', 'Взять' in prompt(), prompt()); e_key()
        wait_js("p.inv.includes('item.key.bedroom')")
        keys_text = pg.inner_text('#keys'); check('found key appears in the keys row', 'Ключ от спальни' in keys_text, keys_text)
        # ---------- inventory ----------
        pg.keyboard.press('i'); pg.wait_for_function("document.getElementById('bag').classList.contains('open')")
        bag = pg.inner_text('#bag'); check('inventory (I key) lists the key and the note', 'Ключ от спальни' in bag and 'Записка из гостиной' in bag); shot('m2_07_inventory.png')
        x0 = G('p.x'); pg.evaluate('__game.input.kb.z=1'); wait_ticks(30); pg.evaluate('__game.input.kb.z=0')
        check('player input is blocked while the inventory is open', abs(G('p.x') - x0) < 0.01)
        tap('#btn-bag'); pg.wait_for_function("!document.getElementById('bag').classList.contains('open')"); check('Bag button (touch) closes the inventory', True)

        # ---------- key unlocks the door (touch Use) ----------
        aim(0.3, 2.0, 'door.bedroom'); wait_prompt('ключом'); check('prompt switches to "open with key"', 'Открыть ключом' in prompt(), prompt())
        tap('#btn-interact'); wait_js("g.sim.state.get('door.bedroom').locked===false && g.sim.state.get('door.bedroom').target===1")
        pg.wait_for_function("document.querySelector('#keys .key.used')"); check('Use button unlocks + opens; key shows as used', True)
        wait_js("g.sim.state.get('door.bedroom').t===1"); stand(0.6, 2.0, 3, 1.62, 2.0)
        pg.evaluate('__game.input.kb.z=1'); wait_ticks(120); pg.evaluate('__game.input.kb.z=0'); check('entered the bedroom through the unlocked door', G('p.x') > 2.0, f"x={G('p.x'):.2f}")
        stand(3.0, 2.4, 6.5, 0.9, 0.5); wait_ticks(3); shot('m2_08_bedroom.png')

        # ---------- nightstand: key + note, storage door ----------
        aim(6.0, 0.5, 'cont.nightstand'); wait_prompt('Открыть'); e_key(); wait_js("g.sim.state.get('cont.nightstand').t===1")
        aim(6.0, 0.5, 'item.key.storage'); wait_prompt('Ключ от кладовой'); e_key(); wait_js("p.inv.includes('item.key.storage')")
        aim(6.0, 0.5, 'item.note.bedroom'); wait_prompt('Записка'); e_key(); pg.wait_for_function("document.getElementById('note').classList.contains('open')")
        x, y = 422, 195; pg.touchscreen.tap(x, y); pg.wait_for_function("!document.getElementById('note').classList.contains('open')")
        check('nightstand yields key + note; tapping the note closes it', 'item.key.storage' in inv() and 'item.note.bedroom' in inv())
        aim(6.75, -0.5, 'door.storage'); wait_prompt('ключом'); tap('#btn-interact'); wait_js("g.sim.state.get('door.storage').t===1")
        check('second key unlocks the storage door', ST('door.storage', 'locked') is False)
        stand(6.75, -1.0, 6.75, 1.62, -4); pg.evaluate('__game.input.kb.z=1'); wait_ticks(110); pg.evaluate('__game.input.kb.z=0')
        check('walked into the storage room', G('p.z') < -2.5, f"z={G('p.z'):.2f}")
        aim(6.55, -4.9, 'cont.storage_crate'); wait_prompt('Открыть'); e_key(); wait_js("g.sim.state.get('cont.storage_crate').t===1")
        aim(6.55, -4.9, 'item.note.storage'); wait_prompt('Записка'); shot('m2_09_storage_crate.png'); e_key(); wait_js("p.inv.includes('item.note.storage')")
        pg.wait_for_function("document.getElementById('note').classList.contains('open')"); e_key()
        aim(4.8, -5.4, 'item.note.bath'); wait_prompt('Записка'); e_key(); pg.wait_for_function("document.getElementById('note').classList.contains('open')"); e_key()
        check('full chain completed: 2 keys + 4 notes collected', len(inv()) == 6, str(inv()))

        # ---------- front door ----------
        aim(0.25, 3.9, 'door.front'); wait_prompt('Заперто'); e_key(); pg.wait_for_function("document.getElementById('toast').textContent.includes('снаружи')")
        check('front door refuses to open with an explanation', ST('door.front', 't') == 0)

        # ---------- switches / lights ----------
        stand(0.3, 3.6, -0.89, 1.3, 3.6); wait_ticks(3); lit = shot('m2_10_hall_light_on.png')
        wait_prompt('Выключить свет'); e_key(); wait_js("g.sim.state.get('sw.hall').on===false"); wait_ticks(5); dark = shot('m2_11_hall_light_off.png')
        check('light switch toggles the room light (screen gets darker)', lit.mean() > dark.mean() + 5, f'on={lit.mean():.1f} off={dark.mean():.1f}')
        stand(-4.5, -4.5, -4.5, 1.0, -6.5); G('p.flashlightOn=true'); wait_ticks(5); fk = shot('m2_12_kitchen_flashlight.png')

        # ---------- simultaneous multi-touch: stick + Use ----------
        pg.evaluate('(()=>{const g=__game;const s=g.sim.state.get("door.living");s.t=0;s.target=0;})()')
        stand(0.9, 2.5, -1, 1.0, 2.5); wait_ticks(2)
        bx, by = pg.evaluate("(()=>{const r=document.getElementById('btn-interact').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
        x0 = G('p.x'); tp = lambda i, x, y: {'x': x, 'y': y, 'id': i}
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [tp(1, 100, 280)]})
        for k in range(1, 8): cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [tp(1, 100, 280 - 9 * k)]})
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [tp(1, 100, 217), tp(2, bx, by)]})
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': [tp(1, 100, 217)]}); wait_ticks(25)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        check('multi-touch: holding the stick while pressing Use still opens the door', ST('door.living', 'target') == 1 and G('p.x') < x0 - 0.2, f"target={ST('door.living','target')} dx={G('p.x') - x0:.2f}")

        fps = pg.inner_text('#debug'); print('debug HUD:', fps)
        check('no console / page errors', not errors, '; '.join(errors)[:300])
        b.close()
finally:
    srv.terminate()
failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} passed'); sys.exit(1 if failed else 0)

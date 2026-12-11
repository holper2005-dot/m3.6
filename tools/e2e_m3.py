#!/usr/bin/env python3
"""M3 end-to-end checks in headless Chromium (software WebGL2): texture/material audit, fallback materials,
quality presets, settings UI, ghost visuals + audio events, hunt flow, render budget.
Frame times here come from a SOFTWARE renderer and say nothing about Android hardware."""
import subprocess, sys, time, os, io, math, json
from playwright.sync_api import sync_playwright
from PIL import Image
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, 'docs', 'screenshots'); os.makedirs(SHOTS, exist_ok=True)
PORT = 8767; results = []
def check(name, ok, info=''):
    results.append((name, bool(ok), info)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if info else ''), flush=True)

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', os.path.join(ROOT, 'web')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
def px(png):
    return np.asarray(Image.open(io.BytesIO(png)).convert('RGB'), dtype=float)
def bad_fractions(a):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    return ((r > 200) & (g < 60) & (b > 200)).mean(), ((r > 250) & (g > 250) & (b > 250)).mean(), a.mean(), a.std()
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        def page(q):
            ctx = b.new_context(viewport={'width': 844, 'height': 390}, has_touch=True); pg = ctx.new_page(); errs = []
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None); pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(f'http://localhost:{PORT}/index.html?test=1&scale=0.6&{q}'); pg.wait_for_function('window.__game && window.__game.renderer.frames > 5', timeout=60000)
            return pg, errs
        pg, errs = page('ghost=off')
        ev = lambda js: pg.evaluate(js)
        def wait_ticks(n): t0 = ev('__game.sim.tick'); pg.wait_for_function(f'window.__game.sim.tick >= {t0 + n}', timeout=90000)
        def stand(x, z, yaw, pitch=0, light=False):
            pg.evaluate(f'(()=>{{const p=__game.sim.players.get(1);p.x={x};p.z={z};p.yaw={yaw};p.pitch={pitch};p.vx=p.vz=0;p.crouchT=0;p.flashlightOn={str(light).lower()}}})()'); wait_ticks(2); time.sleep(0.25)
        shot = lambda name=None: pg.screenshot(path=os.path.join(SHOTS, name)) if name else pg.screenshot()

        # ---------- resources ----------
        rep = ev('__game.renderer.report'); check('all textures loaded, no fallback textures, no unknown materials', not rep['fallbackTextures'] and not rep['fallbackMaterials'] and len(rep['textures']) >= 9, json.dumps(rep['textures'])[:120])
        pg.wait_for_function('__game.audio.ready', timeout=30000); ar = ev('__game.audio.report()'); check('audio: all sound files load in the browser', ar['loaded'] == ar['total'] == 29 and not ar['missing'], str(ar))
        stats = ev("""(async()=>{const t=await import('/src/engine/textures.js');const out={};for(const n of new Set(Object.values(t.MATERIALS).map(m=>m.tex))){const c=t.paintTexture(n);const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
          let s=0,s2=0,mg=0,wh=0,N=d.length/4;for(let i=0;i<d.length;i+=4){const l=(d[i]+d[i+1]+d[i+2])/3;s+=l;s2+=l*l;if(d[i]>200&&d[i+1]<60&&d[i+2]>200)mg++;if(d[i]>250&&d[i+1]>250&&d[i+2]>250)wh++;}
          out[n]={mean:s/N,sd:Math.sqrt(s2/N-(s/N)**2),magenta:mg/N,white:wh/N,w:c.width};}return out;})()""")
        badtex = {n: s for n, s in stats.items() if not (25 < s['mean'] < 235 and s['sd'] > 4 and s['magenta'] < 0.001 and s['white'] < 0.01)}
        check('texture audit: every texture has contrast, is not black/white/pink', not badtex, f'{len(stats)} textures checked; bad={list(badtex)}')

        # ---------- room sweep: no pink / blown-out / black surfaces ----------
        ev("(()=>{for(const [id,s] of __game.sim.state) if(id.startsWith('sw.')) s.on=true; for(const id of ['door.kitchen','door.living','door.bath']){const d=__game.sim.state.get(id);d.t=1;d.target=1;}})()")
        worst = {'magenta': 0, 'white': 0, 'minmean': 999, 'minsd': 999}; draws = 0; passes = 0; bad_rooms = []
        for room in json.loads(ev('JSON.stringify(__game.sim.world.rooms)')):
            x0, z0, x1, z1 = room['rect']; cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
            for k in range(4):
                stand(cx, cz, k * math.pi / 2 + 0.3, -0.1, light=(k % 2 == 0)); m, w, mean, sd = bad_fractions(px(shot()))
                st = ev('__game.renderer.stats'); draws = max(draws, st['draws']); passes = max(passes, st['passes'])
                worst['magenta'] = max(worst['magenta'], m); worst['white'] = max(worst['white'], w); worst['minmean'] = min(worst['minmean'], mean); worst['minsd'] = min(worst['minsd'], sd)
                if m > 0.002 or w > 0.03 or mean < 5 or sd < 4: bad_rooms.append((room['id'], k, round(m, 4), round(w, 4), round(mean, 1), round(sd, 1)))
        check('room sweep (6 rooms x 4 views): no pink, no blown-out white, no black/flat screens', not bad_rooms, f"worst pink={worst['magenta']:.4f} white={worst['white']:.4f} min mean={worst['minmean']:.1f} min sd={worst['minsd']:.1f}; bad={bad_rooms}")
        check('render budget: <= 90 draw calls and <= 8 GPU passes in every view', draws <= 90 and passes <= 8, f'max draws={draws}, passes={passes}')

        # ---------- graphics presets change real parameters ----------
        res = {}; ev('__game.renderer.scaleOverride = undefined')       # let the preset decide the render scale
        for name in ['low', 'med', 'high']:
            ev(f"(()=>{{const q=window.__q||(window.__q={{}});}})()"); ev(f"__game.applySettings(Object.assign({{}},__game.settings,{json.dumps({'low': dict(shadows=0, viewDist=0, effects=0, lighting=0, scale=0.6), 'med': dict(shadows=1, viewDist=1, effects=1, lighting=1, scale=0.85), 'high': dict(shadows=2, viewDist=2, effects=2, lighting=2, scale=1)}[name])}, {{preset:'{name}', auto:false}}))")
            stand(0.25, 3.0, 0, -0.05, light=True); time.sleep(0.4); res[name] = ev('(()=>{const r=__game.renderer;return {cfg:r.cfg,passes:r.stats.passes,draws:r.stats.draws,post:r.postActive,w:r.canvas.width,cpu:r.cpuMs}})()')
            shot(f'm3_quality_{name}.png')
        L, M, H = res['low'], res['med'], res['high']
        check('presets: shadow map 512 / 1024 / 2048 and PCF 1 / 4 / 8', [x['cfg']['shadowSize'] for x in (L, M, H)] == [512, 1024, 2048] and [x['cfg']['pcf'] for x in (L, M, H)] == [1, 4, 8])
        check('presets: post-processing off on Low, on for Medium/High (more GPU passes)', not L['post'] and M['post'] and H['post'] and L['passes'] < M['passes'], f"passes {L['passes']}/{M['passes']}/{H['passes']}")
        check('presets: view distance and lights differ', L['cfg']['far'] < M['cfg']['far'] < H['cfg']['far'] and [L['cfg']['maxLights'], M['cfg']['maxLights'], H['cfg']['maxLights']] == [2, 3, 4])
        check('presets: render resolution scales with quality', L['w'] < M['w'] < H['w'], f"canvas widths {L['w']}/{M['w']}/{H['w']}")
        check('every preset renders a lit picture', all(bad_fractions(px(open(os.path.join(SHOTS, f'm3_quality_{n}.png'), 'rb').read()))[2] > 8 for n in res))
        print('INFO software-renderer CPU submit time per frame (ms): ' + ', '.join(f"{n}={res[n]['cpu']:.1f}" for n in res), flush=True)

        # ---------- settings UI ----------
        ev("__game.applySettings(Object.assign({},__game.settings,{preset:'med',auto:false,shadows:1,viewDist:1,effects:1,lighting:1,scale:0.6}))")
        pg.touchscreen.tap(*ev("(()=>{const r=document.getElementById('btn-gear').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"))
        pg.wait_for_function("document.getElementById('settings').classList.contains('open')"); diag = pg.inner_text('#set-diag'); check('settings panel opens (touch) and shows resource diagnostics', 'Звуки: 29/29' in diag and 'нет' in diag, diag.replace('\n', ' | ')[:120])
        shot('m3_settings_panel.png')
        pg.touchscreen.tap(*ev("(()=>{const r=document.querySelector('[data-preset=low]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"))
        pg.wait_for_function("__game.settings.preset==='low'"); check('tapping "Низкие" applies the Low preset to the renderer', ev('__game.renderer.cfg.shadowSize') == 512 and not ev('__game.renderer.postActive'))
        pg.touchscreen.tap(*ev("(()=>{const r=document.querySelector('[data-key=shadows][data-level=\"2\"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"))
        pg.wait_for_function("__game.settings.shadows===2"); check('single category change (shadows -> high) keeps the others', ev('__game.renderer.cfg.shadowSize') == 2048 and ev('__game.settings.effects') == 0 and ev('__game.settings.preset') == 'custom')
        pg.touchscreen.tap(*ev("(()=>{const r=document.getElementById('set-close').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")); pg.wait_for_function("!document.getElementById('settings').classList.contains('open')")
        check('no console errors (ghost-free page)', not errs, '; '.join(errs)[:200])
        pg.context.close()

        # ---------- forced texture failure -> fallback materials ----------
        pgb, errb = page('ghost=off&nosound&breaktex=wood,tile')
        r = pgb.evaluate('__game.renderer.report'); check('forced texture failures are detected and replaced by fallback textures', set(r['fallbackTextures']) == {'wood', 'tile'} and any('forced' in w for w in r['warnings']), json.dumps(r['fallbackTextures']))
        pgb.evaluate("(()=>{const p=__game.sim.players.get(1);p.x=-5;p.z=-4.5;p.yaw=0.5;p.pitch=-0.5;p.vx=p.vz=0;__game.sim.state.get('sw.kitchen').on=true})()"); time.sleep(1.0)
        a = px(pgb.screenshot(path=os.path.join(SHOTS, 'm3_fallback_materials.png'))); m, w, mean, sd = bad_fractions(a)
        check('geometry with a failed texture is still visible (lit, not pink/black/white)', m < 0.002 and w < 0.03 and mean > 8 and sd > 4, f'pink={m:.4f} white={w:.4f} mean={mean:.1f} sd={sd:.1f}')
        check('no console errors with forced failures', not errb, '; '.join(errb)[:200]); pgb.context.close()

        # ---------- ghost: visuals, audio, hunt ----------
        pg, errs = page('q=high'); ev = lambda js: pg.evaluate(js)
        def wait_ticks(n): t0 = ev('__game.sim.tick'); pg.wait_for_function(f'window.__game.sim.tick >= {t0 + n}', timeout=120000)
        pg.wait_for_function('__game.audio.ready', timeout=30000)
        ev("""(()=>{const s=__game.sim,o=s.step.bind(s);window.__ev=[];s.step=c=>{o(c);for(const e of s.events)__ev.push(e.type+(e.kind?':'+e.kind:''));};
            const a=__game.audio,op=a.play.bind(a);window.__snd=[];a.play=(id,x)=>{const v=op(id,x);__snd.push(id+(v?'':'!'));return v;};})()""")
        ev("(()=>{const g=__game.sim.ghost;g.age=30;g.eventTimer=1e9;g.huntTimer=1e9;const p=__game.sim.players.get(1);p.x=0.25;p.z=3.5;p.yaw=0;p.pitch=0;p.vx=p.vz=0;g.x=0.25;g.z=-0.5;g.room='hall';g.path=[];g.planned=false})()")
        wait_ticks(5); time.sleep(0.5); empty = px(pg.screenshot())
        ev("(()=>{const g=__game.sim.ghost;g.state='manifesting';g.t=1;g.dur=40;g.visible=true;g.face=0})()"); wait_ticks(10); time.sleep(0.6); seen = px(pg.screenshot(path=os.path.join(SHOTS, 'm3_ghost_apparition.png')))
        diff = np.abs(seen - empty).mean(axis=2); region = diff[100:330, 330:520]
        check('ghost model is rendered (translucent figure appears down the corridor)', (region > 18).mean() > 0.02, f'changed pixels in ghost area: {(region > 18).mean():.3f}')
        ev("(()=>{const g=__game.sim.ghost;g.state='idle';g.visible=false;g.t=0;g.dur=60})()"); wait_ticks(10); time.sleep(0.4)
        ev("(()=>{const g=__game.sim.ghost;g.age=30;g.huntTimer=0;g.x=-5;g.z=-4.5;g.room='kitchen';g.path=[];g.planned=false;const p=__game.sim.players.get(1);p.x=0.25;p.z=3.0})()")
        pg.wait_for_function("__ev.includes('hunt_start')", timeout=60000); wait_ticks(3)
        loops = ev("__game.audio.voices.filter(v=>v.loop).map(v=>v.id)"); check('hunt start: stinger plays and the hunt loop starts (separate hunt sound system)', 'hunt_loop' in loops and any(s.startswith('hunt_start') and not s.endswith('!') for s in ev('__snd')), str(loops))
        shot('m3_hunt_start.png')
        pg.wait_for_function("__ev.includes('hunt_end')", timeout=180000); wait_ticks(5)
        loops = ev("__game.audio.voices.filter(v=>v.loop&&!v.stopping).map(v=>v.id)"); check('hunt end: loop fades out and the end sound plays', 'hunt_loop' not in loops and 'hunt_end' in ' '.join(ev('__snd')))
        time.sleep(3.2); check('faded hunt loop voice is released afterwards', 'hunt_loop' not in ev("__game.audio.voices.map(v=>v.id)"))
        evs = ev('__ev'); check('hunt flow observed: start -> (door opened by ghost) -> end', 'hunt_start' in evs and 'hunt_end' in evs and 'ghost_door' in evs, ' '.join(sorted(set(evs))))
        snd = set(s.rstrip('!') for s in ev('__snd')); print('INFO distinct sounds triggered in this run:', sorted(snd), flush=True)
        check('ghost footsteps and other event sounds actually triggered', 'ghost_step' in snd and len(snd) >= 4, str(sorted(snd)))
        check('no console errors on the ghost page', not errs, '; '.join(errs)[:200])
        b.close()
finally:
    srv.terminate()
failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} passed'); sys.exit(1 if failed else 0)

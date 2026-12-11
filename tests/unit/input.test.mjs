import test from 'node:test';
import assert from 'node:assert/strict';
import { Input } from '../../web/src/input/input.js';
import { bindKeyboard } from '../../web/src/input/keyboard.js';
import { bindTouch } from '../../web/src/input/touch.js';

// ---- minimal DOM shims (the real DOM is exercised in tools/e2e*.py) ----
const winHandlers = {};
globalThis.addEventListener = (t, f) => (winHandlers[t] ||= []).push(f);
globalThis.winHandlersFor = t => winHandlers[t] || [];
globalThis.PointerEvent = class {};
globalThis.innerWidth = 800; globalThis.innerHeight = 360;
globalThis.document = { pointerLockElement: null, hidden: false, elements: {}, handlers: {}, addEventListener(t, f) { (this.handlers[t] ||= []).push(f); }, getElementById(id) { return this.elements[id] ||= makeEl(); } };
function makeEl() {
  const h = {}, cls = new Set(), cap = new Set();
  return { h, style: {}, classList: { add: c => cls.add(c), remove: c => cls.delete(c), toggle: (c, on) => (on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c), has: c => cls.has(c) },
    addEventListener(t, f) { (h[t] ||= []).push(f); }, cap,
    setPointerCapture(id) { cap.add(id); }, hasPointerCapture(id) { return cap.has(id); },
    fire(t, e = {}) { const ev = { preventDefault() {}, cancelable: true, pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0, ...e }; for (const f of h[t] || []) f(ev); if ((t === 'pointerup' || t === 'pointercancel') && cap.delete(ev.pointerId)) for (const f of h.lostpointercapture || []) f(ev); } };
}
const fireWin = (t, e = {}) => (winHandlers[t] || []).forEach(f => f({ repeat: false, ...e }));
const key = (code, extra) => { fireWin('keydown', { code, ...extra }); };
const up = code => fireWin('keyup', { code });

const kbInput = new Input(), calls = { use: 0, bag: 0, esc: 0 }; let consume = false;
bindKeyboard(kbInput, makeEl(), () => {}, { onUse: () => { calls.use++; return consume; }, onBag: () => calls.bag++, onEscape: () => calls.esc++ });

test('E key sends exactly one Use pulse', () => {
  key('KeyE'); assert.equal(kbInput.sample().interact, true); assert.equal(kbInput.sample().interact, false);
});
test('E key held down (auto-repeat) does not spam Use', () => {
  key('KeyE'); kbInput.sample(); fireWin('keydown', { code: 'KeyE', repeat: true }); assert.equal(kbInput.sample().interact, false); up('KeyE');
});
test('E key is swallowed when a menu consumes it (note/inventory open)', () => {
  consume = true; key('KeyE'); assert.equal(kbInput.sample().interact, false); consume = false; up('KeyE');
});
test('I toggles the bag hook, Escape calls the close hook', () => {
  const b = calls.bag, e = calls.esc; key('KeyI'); key('Escape'); assert.equal(calls.bag, b + 1); assert.equal(calls.esc, e + 1);
});
test('WASD + Shift map to movement and sprint; releasing clears them; blur clears all', () => {
  key('KeyW'); key('ShiftLeft'); let c = kbInput.sample(); assert.equal(c.moveZ, 1); assert.equal(c.sprint, true);
  key('KeyD'); c = kbInput.sample(); assert.equal(c.moveX, 1); up('KeyW'); up('KeyD'); up('ShiftLeft');
  c = kbInput.sample(); assert.deepEqual([c.moveX, c.moveZ, c.sprint], [0, 0, false]);
  key('KeyW'); fireWin('blur'); assert.equal(kbInput.sample().moveZ, 0);
});
test('C toggles crouch; F sends one flashlight pulse', () => {
  key('KeyC'); assert.equal(kbInput.sample().crouch, true); key('KeyC'); assert.equal(kbInput.sample().crouch, false);
  key('KeyF'); assert.equal(kbInput.sample().flashlight, true); assert.equal(kbInput.sample().flashlight, false);
});
test('while a menu is open sample(true) is neutral and discards pending pulses and look', () => {
  key('KeyE'); kbInput.addLook(50, 50, 0.01); const c = kbInput.sample(true);
  assert.deepEqual([c.interact, c.lookYaw, c.lookPitch, c.moveX, c.moveZ], [false, 0, 0, 0, 0]);
  const d = kbInput.sample(); assert.equal(d.interact, false); assert.equal(d.lookYaw, 0); up('KeyE');
});

// ---- touch ----
const tInput = new Input(), tCalls = { use: 0, bag: 0 }; let tConsume = false;
const tCtl = bindTouch(tInput, { onUse: () => { tCalls.use++; return tConsume; }, onBag: () => tCalls.bag++ });
const E = id => document.elements[id];

test('mobile Use button sends exactly one Use pulse per tap', () => {
  E('btn-interact').fire('pointerdown'); assert.equal(tInput.sample().interact, true); assert.equal(tInput.sample().interact, false);
});
test('mobile Use button closes menus instead of interacting when one is open', () => {
  tConsume = true; E('btn-interact').fire('pointerdown'); assert.equal(tInput.sample().interact, false); tConsume = false;
});
test('Bag button calls the bag hook; Light sends one pulse; Crouch toggles; Sprint is hold-to-run', () => {
  E('btn-bag').fire('pointerdown'); assert.equal(tCalls.bag, 1);
  E('btn-light').fire('pointerdown'); assert.equal(tInput.sample().flashlight, true); assert.equal(tInput.sample().flashlight, false);
  E('btn-crouch').fire('pointerdown'); assert.equal(tInput.sample().crouch, true); E('btn-crouch').fire('pointerdown'); assert.equal(tInput.sample().crouch, false);
  E('btn-sprint').fire('pointerdown'); assert.equal(tInput.sample().sprint, true); E('btn-sprint').fire('pointerup'); assert.equal(tInput.sample().sprint, false);
});
test('multi-touch: stick + look + Use pressed at the same time all register', () => {
  const m = E('zone-move'), l = E('zone-look');
  m.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 300 }); m.fire('pointermove', { pointerId: 1, clientX: 100, clientY: 160 });
  l.fire('pointerdown', { pointerId: 2, clientX: 600, clientY: 200 }); l.fire('pointermove', { pointerId: 2, clientX: 700, clientY: 200 });
  E('btn-interact').fire('pointerdown', { pointerId: 3 });
  const c = tInput.sample();
  assert.ok(c.moveZ > 0.99, 'stick forward: ' + c.moveZ); assert.ok(Math.abs(c.lookYaw + 0.42) < 0.01, 'look: ' + c.lookYaw); assert.equal(c.interact, true);
  m.fire('pointerup', { pointerId: 1 }); assert.equal(tInput.sample().moveZ, 0);
  l.fire('pointerup', { pointerId: 2 });
});
test('a second finger cannot hijack the stick; a mouse pointer is ignored by touch zones', () => {
  const m = E('zone-move');
  m.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 300 }); m.fire('pointerdown', { pointerId: 9, clientX: 150, clientY: 100 });
  m.fire('pointermove', { pointerId: 9, clientX: 150, clientY: 0 }); assert.equal(tInput.sample().moveZ, 0);
  m.fire('pointerup', { pointerId: 1 });
  m.fire('pointerdown', { pointerId: 5, pointerType: 'mouse', clientX: 100, clientY: 300 }); m.fire('pointermove', { pointerId: 5, pointerType: 'mouse', clientX: 100, clientY: 200 });
  assert.equal(tInput.sample().moveZ, 0);
});

// ---- robustness: stale fingers, window-level release, rotation, Touch-Events fallback, screen sizes ----
const stick = (x, y) => { const m = E('zone-move'); m.fire('pointermove', { pointerId: 1, clientX: x, clientY: y }); return tInput.sample(); };
test('finger lifted outside the zone (event only reaches the window) still releases the stick', () => {
  const m = E('zone-move'); m.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 300 }); assert.ok(stick(100, 230).moveZ > 0.9);
  for (const f of globalThis.winHandlersFor('pointerup')) f({ pointerId: 1 }); assert.equal(tInput.sample().moveZ, 0); assert.equal(E('stick-base').style.display, 'none');
});
test('a stale stick (capture lost, no pointerup) is replaced by the next touch instead of blocking forever', () => {
  const m = E('zone-move'), before = tCtl.stats.takeover;
  m.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 300 }); m.cap.delete(1);          // browser dropped the pointer silently
  m.fire('pointerdown', { pointerId: 7, clientX: 120, clientY: 300 }); m.fire('pointermove', { pointerId: 7, clientX: 120, clientY: 230 });
  assert.equal(tCtl.stats.takeover, before + 1); assert.ok(tInput.sample().moveZ > 0.9); m.fire('pointerup', { pointerId: 7 }); assert.equal(tInput.sample().moveZ, 0);
});
test('window blur, page hidden and rotation release stick, look drag and held Sprint', () => {
  for (const trigger of [() => globalThis.winHandlersFor('blur').forEach(f => f({})), () => { document.hidden = true; document.handlers.visibilitychange.forEach(f => f({})); document.hidden = false; }, () => globalThis.winHandlersFor('orientationchange').forEach(f => f({}))]) {
    E('zone-move').fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 300 }); stick(100, 240); E('btn-sprint').fire('pointerdown', { pointerId: 2 });
    assert.ok(tInput.sample().moveZ > 0.5); trigger(); const c = tInput.sample(); assert.deepEqual([c.moveZ, c.sprint], [0, false]);
  }
});
test('rapid tap spam never leaves the stick stuck', () => {
  const m = E('zone-move'); for (let i = 0; i < 200; i++) { m.fire('pointerdown', { pointerId: 10 + i, clientX: 100, clientY: 300 }); m.fire('pointermove', { pointerId: 10 + i, clientX: 100, clientY: 250 }); m.fire(i % 3 ? 'pointerup' : 'pointercancel', { pointerId: 10 + i }); }
  assert.equal(tInput.sample().moveZ, 0); m.fire('pointerdown', { pointerId: 999, clientX: 100, clientY: 300 }); m.fire('pointermove', { pointerId: 999, clientX: 100, clientY: 240 }); assert.ok(tInput.sample().moveZ > 0.8); m.fire('pointerup', { pointerId: 999 });
});
test('stick radius adapts to the screen (phone vs tablet, portrait vs landscape)', () => {
  const full = (w, h) => { globalThis.innerWidth = w; globalThis.innerHeight = h; const m = E('zone-move'); m.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 300 }); const r = parseFloat(E('stick-base').style.cssText.match(/width:([\d.]+)px/)[1]) / 2; m.fire('pointerup', { pointerId: 1 }); return r; };
  const phone = full(800, 360), tablet = full(1280, 800), portrait = full(360, 800); globalThis.innerWidth = 800; globalThis.innerHeight = 360;
  assert.ok(phone >= 48 && phone <= 90 && tablet === 90 && portrait === phone, `radii ${phone} ${tablet} ${portrait}`);
});
test('Touch Events fallback (WebView without Pointer Events): move, look, buttons and multi-touch', () => {
  const winH = {}, env = { addEventListener: (t, f) => (winH[t] ||= []).push(f), document: { hidden: false, addEventListener() {}, getElementById: id => fresh[id] ||= makeEl() }, innerWidth: 800, innerHeight: 360 };
  const fresh = {}; const realDoc = globalThis.document; globalThis.document = env.document;
  const inp = new Input(); const ctl = bindTouch(inp, {}, env); globalThis.document = realDoc;
  assert.equal(ctl.stats.mode, 'touch');
  const T = (id, x, y) => ({ identifier: id, clientX: x, clientY: y });
  fresh['zone-move'].fire('touchstart', { changedTouches: [T(1, 100, 300)] }); fresh['zone-move'].fire('touchmove', { changedTouches: [T(1, 100, 160)] });
  fresh['zone-look'].fire('touchstart', { changedTouches: [T(2, 600, 200)] }); fresh['zone-look'].fire('touchmove', { changedTouches: [T(2, 700, 200)] });
  fresh['btn-light'].fire('touchstart', { changedTouches: [T(3, 700, 300)] }); fresh['btn-interact'].fire('touchstart', { changedTouches: [T(4, 600, 300)] });
  const c = inp.sample(); assert.ok(c.moveZ > 0.99); assert.ok(Math.abs(c.lookYaw + 0.42) < 0.01); assert.equal(c.flashlight, true); assert.equal(c.interact, true);
  fresh['zone-move'].fire('touchend', { changedTouches: [T(1, 100, 236)] }); assert.equal(inp.sample().moveZ, 0);
  fresh['zone-move'].fire('touchstart', { changedTouches: [T(5, 100, 300)] }); (winH.touchcancel || []).forEach(f => f({ changedTouches: [T(5, 0, 0)] })); assert.equal(inp.sample().moveZ, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { SOUNDS, BASE, uniqueFiles, BUS_GAIN } from '../../web/src/audio/manifest.js';
import { AudioEngine, attenuation } from '../../web/src/audio/engine.js';
import { AudioDirector } from '../../web/src/game/audioDirector.js';
import { LocalSession } from '../../web/src/game/session.js';
import { makeHouse, cmd, place } from './helpers2.mjs';

const peakOf = a => { let m = 0; for (const v of a) m = Math.max(m, Math.abs(v)); return m; };
const DIR = new URL('../../web/' + BASE, import.meta.url);
const wav = f => { const b = fs.readFileSync(new URL(f + '.wav', DIR)), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const s = new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.byteLength));
  return { riff: b.toString('ascii', 0, 4), fmt: v.getUint16(20, true), ch: v.getUint16(22, true), sr: v.getUint32(24, true), bits: v.getUint16(34, true), s, bytes: b };
};

// ---------- files on disk ----------
test('every file referenced by the manifest exists and is a valid 22.05 kHz mono 16-bit WAV', () => {
  for (const f of uniqueFiles()) {
    assert.ok(fs.existsSync(new URL(f + '.wav', DIR)), 'missing file ' + f);
    const w = wav(f); assert.equal(w.riff, 'RIFF'); assert.deepEqual([w.fmt, w.ch, w.sr, w.bits], [1, 1, 22050, 16], f);
    const dur = w.s.length / w.sr, peak = peakOf(w.s) / 32768;
    assert.ok(dur >= 0.09 && dur <= 10, `${f} duration ${dur}`); assert.ok(peak > 0.3 && peak < 0.99, `${f} peak ${peak}`);
  }
});
test('sounds are distinct (no two files share content) and every bus exists', () => {
  const hashes = uniqueFiles().map(f => crypto.createHash('md5').update(wav(f).bytes).digest('hex')); assert.equal(new Set(hashes).size, hashes.length);
  for (const [id, d] of Object.entries(SOUNDS)) { assert.ok(BUS_GAIN[d.bus] !== undefined, id + ' bus'); assert.ok(d.files.length > 0); }
  assert.ok(uniqueFiles().length >= 25, 'sound count ' + uniqueFiles().length);
});
test('loop files are seamless (start and end sample are close)', () => {
  for (const id of Object.keys(SOUNDS).filter(i => SOUNDS[i].loop)) {
    const s = wav(SOUNDS[id].files[0]).s, peak = peakOf(s);
    assert.ok(Math.abs(s[0] - s[s.length - 1]) / peak < 0.25, `${id} loop seam ${(Math.abs(s[0] - s[s.length - 1]) / peak).toFixed(3)}`);
  }
});

// ---------- fake Web Audio ----------
function makeCtx() {
  class P { constructor(v = 0) { this.value = v; this.targets = []; } setTargetAtTime(v, t, tc) { this.value = v; this.targets.push({ v, t, tc }); } }
  class Node { connect(n) { (this.out ||= []).push(n); return n; } disconnect() { this.out = []; } }
  class Ctx {
    constructor() { this.currentTime = 0; this.state = 'suspended'; this.destination = new Node(); this.sources = [];
      this.listener = { positionX: new P(), positionY: new P(), positionZ: new P(), forwardX: new P(), forwardY: new P(), forwardZ: new P(), upX: new P(), upY: new P(), upZ: new P() }; Ctx.last = this; }
    createGain() { const n = new Node(); n.gain = new P(1); return n; }
    createPanner() { const n = new Node(); n.positionX = new P(); n.positionY = new P(); n.positionZ = new P(); return n; }
    createBiquadFilter() { const n = new Node(); n.frequency = new P(); return n; }
    createBufferSource() { const n = new Node(); n.playbackRate = new P(1); n.start = () => { n.started = true; }; n.stop = () => { n.stopped = true; }; this.sources.push(n); return n; }
    async decodeAudioData(ab) { if (ab.byteLength < 10) throw new Error('bad data'); return { duration: 1 }; }
    resume() { this.state = 'running'; return Promise.resolve(); }
  }
  return Ctx;
}
const okFetch = bad => async url => { const f = url.split('/').pop().replace('.wav', ''); return bad.includes(f) ? { ok: false, status: 404 } : { ok: true, arrayBuffer: async () => new ArrayBuffer(100) }; };
async function engine({ bad = [], rand = () => 0.5, decodeFail = false } = {}) {
  const Ctx = makeCtx(); if (decodeFail) Ctx.prototype.decodeAudioData = async () => { throw new Error('decode'); };
  const e = new AudioEngine({ Ctx, fetchFn: okFetch(bad), rand }); await e.init(); return e;
}

test('loading: all sounds load; missing files and decode errors are reported, never thrown', async () => {
  let e = await engine(); assert.deepEqual(e.report().missing, []); assert.equal(e.report().loaded, uniqueFiles().length);
  e = await engine({ bad: ['whisper_1', 'hunt_loop'] }); assert.deepEqual(e.report().missing.sort(), ['hunt_loop', 'whisper_1']);
  assert.equal(e.report().loaded, uniqueFiles().length - 2);
  e = await engine({ decodeFail: true }); assert.equal(e.report().missing.length, uniqueFiles().length); assert.equal(e.play('step_wood'), null);
  e = new AudioEngine({ Ctx: undefined }); assert.equal(await e.init(), false); assert.equal(e.play('step_wood'), null); assert.equal(e.startLoop('wind'), null);
});
test('a missing sound is skipped silently; a variant group falls back to the files that exist', async () => {
  const e = await engine({ bad: ['hunt_loop', 'door_slam', 'footstep_wood_1', 'footstep_wood_2'] });
  assert.equal(e.play('door_slam'), null); assert.equal(e.startLoop('hunt_loop'), null);
  e.ctx.currentTime = 1; const v = e.play('step_wood'); assert.ok(v); assert.equal(v.src.buffer, e.buffers.get('footstep_wood_3'));
});
test('3D: gain falls with distance, source is panned by position, listener follows yaw', async () => {
  assert.equal(attenuation(1), 1); assert.equal(attenuation(40), 0);
  let prev = 1; for (let d = 2; d < 22; d += 1) { const g = attenuation(d); assert.ok(g < prev, 'monotonic ' + d); prev = g; }
  const e = await engine(); e.setListener([0, 1.6, 0], 0, 0); e.ctx.currentTime = 1;
  const near = e.play('knock', { pos: [0, 1, -3] }); e.ctx.currentTime = 10; const far = e.play('knock', { pos: [0, 1, -14] });
  const gn = near.g.gain.targets.at(-1).v, gf = far.g.gain.targets.at(-1).v; assert.ok(gn > gf * 2 && gf > 0, `near ${gn} far ${gf}`);
  assert.deepEqual([near.panner.positionX.value, near.panner.positionZ.value], [0, -3]);
  e.setListener([1, 1.6, 2], Math.PI / 2, 0); const l = e.ctx.listener; assert.ok(Math.abs(l.forwardX.value + 1) < 1e-9 && Math.abs(l.forwardZ.value) < 1e-9); assert.equal(l.positionX.value, 1);
  e.ctx.currentTime = 20; assert.equal(e.play('door_slam', { pos: [0, 1, -40] }).g.gain.targets.at(-1).v, 0, 'out of range is silent');
});
test('walls muffle sound (low-pass + quieter)', async () => {
  const e = await engine(); e.setListener([0, 1.6, 0], 0, 0); e.ctx.currentTime = 1;
  const a = e.play('door_open', { pos: [0, 1, -3] }); e.ctx.currentTime = 5; const b = e.play('door_open', { pos: [0, 1, -3], occluded: true });
  assert.equal(a.filter, null); assert.equal(b.filter.type, 'lowpass'); assert.ok(b.g.gain.targets.at(-1).v < a.g.gain.targets.at(-1).v);
});
test('voice limits: per-sound max, minimum gap, global cap with priority stealing', async () => {
  const e = await engine(); e.ctx.currentTime = 1;
  assert.ok(e.play('whisper')); e.ctx.currentTime = 1.5; assert.equal(e.play('whisper'), null, 'max 1 + gap');
  e.ctx.currentTime = 100; assert.equal(e.play('whisper'), null, 'still playing (max 1)'); e.voices.forEach(v => v.src.onended && v.src.onended());
  assert.ok(e.play('whisper'), 'free again after it ended');
  let ok = 0; for (let i = 0; i < 10; i++) { e.ctx.currentTime = 200 + i; if (e.play('step_wood')) ok++; } assert.ok(ok <= 3, 'step_wood max 3 concurrent: ' + ok);
  // flood the mixer
  const e2 = await engine(); const ids = Object.keys(SOUNDS).filter(i => !SOUNDS[i].loop && SOUNDS[i].max > 1);
  for (let i = 0; i < 200; i++) { e2.ctx.currentTime = i * 0.3; e2.play(ids[i % ids.length]); assert.ok(e2.voices.length <= 18); }
  const loop = e2.startLoop('wind'); assert.ok(loop); for (let i = 0; i < 30; i++) { e2.ctx.currentTime += 1; e2.play('sting'); e2.play('hunt_start'); } assert.ok(e2.voices.includes(loop.voice), 'loops are never stolen');
  assert.ok(e2.report().dropped > 0);
});
test('variants alternate; fades are smooth (non-zero time constants)', async () => {
  const e = await engine({ rand: () => 0 }); const files = [];
  for (let i = 0; i < 4; i++) { e.ctx.currentTime = i * 3; files.push(e.play('creak').src.buffer); e.voices.forEach(v => v.src.onended()); }
  assert.ok(files.every((f, i) => i === 0 || f !== files[i - 1]), 'no immediate repeat');
  const h = e.startLoop('hunt_loop', { pos: [0, 1, -5], fade: 1.5 }); assert.ok(h.voice.g.gain.targets[0].tc > 0.1);
  h.set({ gain: 0.2 }); assert.ok(h.voice.g.gain.targets.at(-1).tc > 0); h.stop(2); assert.equal(h.voice.g.gain.targets.at(-1).v, 0); assert.ok(h.voice.g.gain.targets.at(-1).tc > 0.5);
});

// ---------- director: sounds for sim events, no influence on the simulation ----------
function fakeEngine() {
  const calls = []; return { ready: true, calls, play: (id, o = {}) => { calls.push({ id, ...o }); return {}; }, setListener() {},
    startLoop: (id, o) => { const h = { id, stopped: false, sets: 0, set() { h.sets++; }, stop() { h.stopped = true; } }; calls.push({ id: 'loop:' + id, h }); return h; } };
}
const rig = () => { const sim = makeHouse(1, 1, { ghost: true }), eng = fakeEngine(), d = new AudioDirector(eng, { rand: () => 0.5 }), ses = new LocalSession(sim, 1);
  const view = () => ({ eye: [ses.local.x, 1.6, ses.local.z] }); return { sim, eng, d, ses, view }; };
test('events -> distinct sounds (doors, keys, hunt start/end loop, every paranormal kind)', () => {
  const { sim, eng, d, ses, view } = rig(); place(sim, 0.25, 3);
  const ev = [{ type: 'open', objType: 'door', id: 'door.living' }, { type: 'close', objType: 'door', id: 'door.living' }, { type: 'open', objType: 'container', id: 'cont.nightstand' },
    { type: 'fail', reason: 'locked', id: 'door.bedroom' }, { type: 'unlock', id: 'door.bedroom' }, { type: 'pickup', kind: 'note', id: 'x' }, { type: 'switch', id: 'sw.hall' },
    { type: 'ghost_door', id: 'door.kitchen' }, { type: 'ghost_appear', x: -3, z: 1 }, { type: 'hunt_start', x: -3, z: 1 },
    ...['door_slam', 'light_flicker', 'object_throw', 'footsteps', 'knock', 'whisper'].map(kind => ({ type: 'paranormal', kind, id: 'door.living', x: -3, z: 1, count: 3 }))];
  d.update(0.016, sim, ses, ev, view()); d.update(5, sim, ses, [], view());
  const ids = new Set(eng.calls.map(c => c.id)); for (const s of ['door_open', 'door_close', 'drawer', 'door_locked', 'key', 'note', 'switch', 'door_creak', 'sting', 'hunt_start', 'loop:hunt_loop', 'door_slam', 'ghost_step', 'knock', 'whisper', 'loop:wind', 'loop:drone']) assert.ok(ids.has(s), 'no sound for ' + s);
  const loop = eng.calls.find(c => c.id === 'loop:hunt_loop').h; d.update(0.016, sim, ses, [{ type: 'hunt_end' }], view()); assert.ok(loop.stopped); assert.ok(eng.calls.some(c => c.id === 'hunt_end'));
  assert.ok(ids.size >= 15);
});
test('player footsteps follow the floor type, speed and crouch', () => {
  const { sim, eng, d, ses, view } = rig(); const walk = (x, z, c, secs) => { place(sim, x, z, Math.PI / 2 * 0); for (let i = 0; i < secs * 60; i++) { ses.tick(cmd(c)); d.update(1 / 60, sim, ses, [], view()); } };
  walk(0.25, 4, { moveZ: 1 }, 3); const wood = eng.calls.filter(c => c.id === 'step_wood').length; assert.ok(wood >= 3, 'wood steps ' + wood);
  eng.calls.length = 0; place(sim, -5, -3.2); d.last = null; for (let i = 0; i < 120; i++) { ses.tick(cmd({ moveZ: 1 })); d.update(1 / 60, sim, ses, [], view()); }
  assert.ok(eng.calls.some(c => c.id === 'step_tile'), 'tile in the kitchen');
  eng.calls.length = 0; place(sim, 0.25, 4); d.last = null; for (let i = 0; i < 120; i++) { ses.tick(cmd({ moveZ: 1, crouch: true })); d.update(1 / 60, sim, ses, [], view()); }
  const crouched = eng.calls.filter(c => c.id === 'step_wood'); assert.ok(crouched.every(c => c.gain <= 0.35));
});
test('audio never changes the simulation: hash is identical with and without the director', () => {
  const run = withAudio => {
    const { sim, eng, d, ses, view } = rig(); const r = [0.3, 0.9, 0.1, 0.7];
    for (let i = 0; i < 3000; i++) { ses.tick(cmd({ moveZ: 1, lookYaw: (r[i % 4] - 0.5) * 0.03, sprint: i % 200 < 80, interact: i % 97 === 0 })); if (withAudio) d.update(1 / 60, sim, ses, sim.events, view()); }
    return sim.hash();
  };
  assert.equal(run(true), run(false));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { deepEqual as looseDeepEqual } from 'node:assert';
import { makeHouse, cmd, place, run } from './helpers2.mjs';
import { Sim } from '../../web/src/sim/sim.js';
import { LEVEL_TEST } from '../../web/src/game/levelTest.js';
import { GHOST } from '../../web/src/sim/ghost.js';
import { Rng } from '../../web/src/sim/rng.js';
import { interactionPoint } from '../../web/src/sim/objects.js';

const house = (seed = 1) => makeHouse(seed, 1, { ghost: true });
const calm = g => { g.huntTimer = 1e9; g.eventTimer = 1e9; g.age = Math.max(g.age, 20); };
const idleSteps = (s, sec) => { const ev = []; for (let i = 0; i < sec * 60; i++) { s.step(new Map()); ev.push(...s.events); } return ev; };
const at = (s, x, z) => { const g = s.ghost; g.x = x; g.z = z; g.room = s.world.roomAt(x, z); g.path = []; g.planned = false; };
const ALLOWED = { idle: ['roaming', 'investigating', 'manifesting', 'hunting'], roaming: ['idle', 'investigating', 'manifesting', 'hunting'],
  investigating: ['roaming', 'idle', 'manifesting', 'hunting'], manifesting: ['idle'], hunting: ['cooldown'], cooldown: ['roaming'] };

test('ghost exists only in levels with a room graph; starts idle, hidden, outside the spawn room', () => {
  assert.equal(new Sim({ level: LEVEL_TEST }).ghost, null);
  const g = house().ghost; assert.equal(g.state, 'idle'); assert.equal(g.visible, false); assert.notEqual(g.room, 'hall');
  assert.ok(['living', 'kitchen', 'bathroom'].includes(g.favorite), 'favourite must be reachable while doors are locked: ' + g.favorite);
});
test('state machine: only legal transitions, visibility matches state, position always valid (10 simulated minutes, 4 seeds)', () => {
  for (const seed of [1, 2, 3, 4]) {
    const s = house(seed), r = new Rng(seed + 100); let prev = s.ghost.state; const seen = new Set();
    for (let i = 0; i < 60 * 600; i++) {
      if (i % 600 === 0) { const p = s.players.get(1); p.x = r.range(-7, 7); p.z = r.range(-6, 4.5); }
      s.step(new Map([[1, cmd({ sprint: r.next() > 0.5, moveZ: 1 })]])); const g = s.ghost;
      assert.ok(Number.isFinite(g.x) && Number.isFinite(g.z), 'finite'); assert.ok(s.world.roomAt(g.x, g.z), `ghost outside the house at ${g.x},${g.z}`);
      assert.equal(g.visible, g.state === 'manifesting' || g.state === 'hunting');
      if (g.state !== prev) { assert.ok(ALLOWED[prev].includes(g.state), `${prev} -> ${g.state}`); seen.add(g.state); prev = g.state; }
    }
    for (const st of ['idle', 'roaming', 'investigating', 'manifesting', 'hunting', 'cooldown']) assert.ok(seen.has(st), `seed ${seed} never reached ${st}`);
  }
});
test('movement: speed never exceeds the state limit; ghost walks to another room and opens the door itself', () => {
  const s = house(), g = s.ghost; calm(g); at(s, 0.25, 0); place(s, -5, -4.5);          // ghost in hall, player in the kitchen
  g.state = 'investigating'; g.planned = false; g.arrived = false; g.target = { x: -5, z: -4.5 }; g.visible = false;
  let px = g.x, pz = g.z, maxStep = 0, opened = false; const rooms = new Set();
  for (let i = 0; i < 60 * 40; i++) {
    s.step(new Map()); maxStep = Math.max(maxStep, Math.hypot(g.x - px, g.z - pz)); px = g.x; pz = g.z; rooms.add(g.room);
    if (s.events.some(e => e.type === 'ghost_door' && e.id === 'door.kitchen')) opened = true;
  }
  assert.ok(maxStep <= GHOST.hunt / 60 + 1e-9, 'max step ' + maxStep); assert.ok(opened, 'ghost opened door.kitchen');
  assert.ok(rooms.has('kitchen'), 'reached the kitchen'); assert.ok(maxStep > 0.01);
});
test('locked doors stop the ghost; after unlocking it can enter', () => {
  const s = house(); calm(s.ghost); s.ghost.favorite = 'bedroom'; const rooms = new Set();
  for (let i = 0; i < 60 * 150; i++) { s.step(new Map()); rooms.add(s.ghost.room); }
  assert.ok(!rooms.has('bedroom') && !rooms.has('storage'), 'entered a locked room: ' + [...rooms]);
  s.state.get('door.bedroom').locked = false; let got = false;
  for (let i = 0; i < 60 * 400 && !got; i++) { s.step(new Map()); got = s.ghost.room === 'bedroom'; }
  assert.ok(got, 'never entered the unlocked bedroom');
});
test('detection: sight range, walls block sight, noise is heard through walls', () => {
  const probe = (gx, gz, px, pz) => { const s = house(); calm(s.ghost); at(s, gx, gz); place(s, px, pz); idleSteps(s, 0.4); return s.ghost; };
  assert.equal(probe(0.25, -3, 0.25, 4.0).sees, true, '7 m in a clear corridor');
  assert.equal(probe(0.25, -6, 0.25, 4.0).sees, false, '10 m is beyond sight range');
  assert.equal(probe(-6, 1, 0.25, 1).sees, false, 'wall between');
  assert.equal(probe(-6, 1, 0.25, 1).hears, false, '6 m through a wall, walking: not heard');
});
test('sprinting is heard through walls and makes the ghost investigate; sight in the same room can make it manifest', () => {
  let s = house(); calm(s.ghost); at(s, -6, 1); s.ghost.state = 'roaming'; place(s, 0.25, 1, 0);
  for (let i = 0; i < 30; i++) s.step(new Map([[1, cmd({ moveZ: 1, sprint: true })]]));
  assert.equal(s.ghost.state, 'investigating'); assert.ok(Math.abs(s.ghost.target.x - 0.25) < 1.5);
  s = house(); calm(s.ghost); at(s, -6, 1); s.ghost.state = 'roaming'; place(s, -2, 3.5); idleSteps(s, 0.5);
  assert.ok(['investigating', 'manifesting'].includes(s.ghost.state), 'reacted to a visible player: ' + s.ghost.state);
});
test('hunt: starts on its timer, chases through doors, catches a visible player and ends in cooldown', () => {
  const s = house(); const g = s.ghost; g.age = 20; g.eventTimer = 1e9; at(s, -5, -4.5); place(s, 0.25, 3.0); g.huntTimer = 0;
  const ev = []; let started = -1, ended = -1;
  for (let i = 0; i < 60 * 80 && ended < 0; i++) {
    s.step(new Map()); ev.push(...s.events);
    if (started < 0 && g.state === 'hunting') { started = i; assert.equal(g.visible, true); }
    if (ev.some(e => e.type === 'hunt_end')) ended = i;
  }
  const t = ty => ev.filter(e => e.type === ty).length;
  assert.equal(t('hunt_start'), 1); assert.equal(t('hunt_end'), 1); assert.equal(t('player_caught'), 1); assert.ok(t('ghost_door') >= 1, 'opened the kitchen door');
  assert.ok(ended - started > 60 * 3, 'chase took time'); assert.equal(g.state, 'cooldown'); assert.equal(g.visible, false);
  assert.ok(g.huntTimer >= GHOST.huntEvery[0], 'next hunt is far away: ' + g.huntTimer);
  const before = ev.length; idleSteps(s, 20); assert.equal(g.state, 'cooldown'); assert.ok(s.events.length >= 0 && before > 0);
});
test('hunt: a player behind a locked door cannot be caught; hunt ends on its own, then roaming resumes', () => {
  const s = house(); const g = s.ghost; g.age = 20; g.eventTimer = 1e9; at(s, -5, -4.5); place(s, 4, 2); g.huntTimer = 0; const ev = []; const rooms = new Set();
  for (let i = 0; i < 60 * 200; i++) { s.step(new Map()); ev.push(...s.events); rooms.add(g.room); if (g.state === 'roaming' && ev.some(e => e.type === 'hunt_end')) break; }
  assert.ok(ev.some(e => e.type === 'hunt_end')); assert.ok(!ev.some(e => e.type === 'player_caught')); assert.ok(!rooms.has('bedroom')); assert.equal(g.state, 'roaming');
});

// ---------- paranormal events ----------
function longRun(seed, seconds) {
  const s = house(seed); const r = new Rng(seed + 7), ev = [];
  for (let i = 0; i < 60 * seconds; i++) {
    if (i % 900 === 0) { const p = s.players.get(1); p.x = r.range(-7, 7); p.z = r.range(-6, 4.5); }
    s.step(new Map()); for (const e of s.events) ev.push({ ...e, t: i / 60 });
  }
  return { s, ev };
}
test('paranormal events: variety, spacing and no immediate repeats', () => {
  const kinds = new Set(); let total = 0;
  for (const seed of [1, 2, 3]) {
    const { ev } = longRun(seed, 1800), pe = ev.filter(e => e.type === 'paranormal' || e.type === 'ghost_appear');
    let last = null; const lastOf = {};
    for (const e of ev.filter(e => e.type === 'paranormal')) {
      kinds.add(e.kind); total++;
      if (last) { assert.ok(e.t - last.t >= 17.9, `events ${e.kind} too close: ${(e.t - last.t).toFixed(1)} s`); assert.notEqual(e.kind, last.kind); }
      if (lastOf[e.kind] !== undefined) assert.ok(e.t - lastOf[e.kind] >= GHOST.kindCooldown[e.kind] - 0.1, `${e.kind} repeated after ${(e.t - lastOf[e.kind]).toFixed(1)} s`);
      lastOf[e.kind] = e.t; last = e;
    }
    assert.ok(pe.length > 10, 'some events happen: ' + pe.length);
  }
  for (const k of ['door_slam', 'light_flicker', 'footsteps', 'knock', 'whisper']) assert.ok(kinds.has(k), 'never produced ' + k);
  assert.ok(total > 30);
});
test('paranormal effects change the world: doors move, lights flicker then recover, thrown items land on free floor', () => {
  const s = house(2); const g = s.ghost; g.age = 100; place(s, -5, 1.5);
  g.last = {}; g.lastKind = ''; g.eventTimer = 0; let n = 0, door = false, light = false, thrown = false;
  for (let i = 0; i < 60 * 1500 && !(door && light && thrown); i++) {
    g.eventTimer = Math.min(g.eventTimer, i % 1200 === 0 ? 0 : g.eventTimer); s.step(new Map());
    for (const e of s.events) {
      if (e.kind === 'door_slam') { door = true; assert.equal(s.state.get(e.id).target, e.open ? 1 : 0); }
      if (e.kind === 'light_flicker') { light = true; assert.ok(s.state.get(e.id).flick > 1.4); assert.ok(s.activeLights().find(l => l.id === e.id)?.flickNow !== false); }
      if (e.kind === 'object_throw') { thrown = true; const st = s.state.get(e.id), d = s.world.defs.get(e.id); assert.ok(st.fell); assert.ok(s.world.isFree(d.pos[0] + st.dx, d.pos[2] + st.dz, 0.12)); assert.ok(interactionPoint(s, e.id).every(Number.isFinite)); }
    }
    if (g.eventTimer > 25) g.eventTimer = 0;
  }
  assert.ok(door && light && thrown, `door=${door} light=${light} thrown=${thrown}`);
  idleSteps(s, 5); assert.ok(s.world.lights.every(l => !l.id || s.state.get(l.id).flick === 0), 'flicker timers recover');
});
test('hunt start flickers every light', () => {
  const s = house(); s.ghost.age = 20; s.ghost.huntTimer = 0; place(s, 0.25, 3); idleSteps(s, 0.2);
  assert.ok(s.world.lights.every(l => s.state.get(l.id).flick > 2));
});

// ---------- determinism, snapshots, cost ----------
const scripted = (seed, sim, ticks = 3000) => {
  const r = new Rng(seed);
  for (let i = 0; i < ticks; i++) sim.step(new Map([[1, cmd({ moveX: r.range(-1, 1), moveZ: r.range(-1, 1), lookYaw: r.range(-.05, .05), sprint: r.next() > .6, interact: r.next() > .95 })]]));
  return sim;
};
test('deterministic: same seed + inputs -> identical ghost, events and hash; other seed differs', () => {
  const a = scripted(9, house(5)), b = scripted(9, house(5)), c = scripted(9, house(6));
  assert.equal(a.hash(), b.hash()); assert.deepEqual(a.ghost, b.ghost); assert.notEqual(a.hash(), c.hash());
});
test('ghost state is in the snapshot, survives JSON, and restore() continues identically', () => {
  const a = scripted(4, house(8), 4000), snap = JSON.parse(JSON.stringify(a.snapshot()));
  assert.ok(snap.ghost && snap.ghost.state && Array.isArray(snap.ghost.path)); looseDeepEqual(snap.ghost, a.snapshot().ghost);
  const b = house(8); b.restore(snap); assert.equal(b.hash(), a.hash());
  scripted(21, a, 2500); scripted(21, b, 2500); assert.equal(a.hash(), b.hash()); assert.deepEqual(a.ghost, b.ghost);
});
test('changing the ghost state changes the hash', () => {
  const a = house(), b = house(); assert.equal(a.hash(), b.hash()); b.ghost.state = 'hunting'; assert.notEqual(a.hash(), b.hash());
});
test('CPU budget: a simulation tick with ghost + objects stays far below the 16.7 ms frame budget', () => {
  const s = house(3), N = 6000; const t0 = performance.now(); scripted(2, s, N); const per = (performance.now() - t0) / N;
  console.log(`# sim tick cost: ${per.toFixed(3)} ms (this machine, not an Android device)`);
  assert.ok(per < 0.5, 'tick cost ' + per);
});

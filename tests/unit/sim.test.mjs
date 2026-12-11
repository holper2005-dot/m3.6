import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSim, cmd, run } from './helpers.mjs';
import { Sim } from '../../web/src/sim/sim.js';
import { LEVEL_TEST } from '../../web/src/game/levelTest.js';
import { Rng } from '../../web/src/sim/rng.js';

function scripted(seed, ticks = 600) {
  const s = makeSim(); const r = new Rng(seed);
  for (let i = 0; i < ticks; i++) {
    s.step(new Map([[1, cmd({ moveX: r.range(-1, 1), moveZ: r.range(-1, 1), lookYaw: r.range(-.05, .05),
      lookPitch: r.range(-.02, .02), sprint: r.next() > .5, crouch: r.next() > .8, flashlight: r.next() > .98 })]]));
  }
  return s;
}
test('same inputs -> identical state hash (deterministic)', () => {
  assert.equal(scripted(5).hash(), scripted(5).hash());
  assert.notEqual(scripted(5).hash(), scripted(6).hash());
});
test('player insertion order does not change the result', () => {
  const run2 = order => {
    const s = new Sim({ level: LEVEL_TEST, seed: 1 }); order.forEach(id => s.addPlayer(id));
    for (let i = 0; i < 120; i++) s.step(new Map([[1, cmd({ moveZ: 1 })], [2, cmd({ moveZ: -1, lookYaw: .01 })]]));
    return s.hash();
  };
  assert.equal(run2([1, 2]), run2([2, 1]));
});
test('players are independent (no cross effects)', () => {
  const s = new Sim({ level: LEVEL_TEST, seed: 1 }); s.addPlayer(1); s.addPlayer(2);
  for (let i = 0; i < 60; i++) s.step(new Map([[1, cmd({ moveZ: 1 })]]));
  assert.ok(s.players.get(1).x > s.players.get(2).x + 0.5);
  assert.equal(s.players.get(2).x, LEVEL_TEST.spawn.x);
});
test('flashlight toggles once per pulse and emits events; interact emits event', () => {
  const s = makeSim();
  s.step(new Map([[1, cmd({ flashlight: true, interact: true })]]));
  assert.equal(s.players.get(1).flashlightOn, true);
  assert.deepEqual(s.events.map(e => e.type).sort(), ['flashlight', 'interact']);
  s.step(new Map([[1, cmd()]])); assert.equal(s.players.get(1).flashlightOn, true); assert.equal(s.events.length, 0);
  s.step(new Map([[1, cmd({ flashlight: true })]])); assert.equal(s.players.get(1).flashlightOn, false);
});
test('snapshot survives a JSON round trip (network-ready)', () => {
  const s = scripted(9, 100); const snap = s.snapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
});
test('duplicate player ids are rejected', () => { const s = makeSim(); assert.throws(() => s.addPlayer(1)); });

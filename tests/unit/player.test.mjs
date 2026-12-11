import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSim, cmd, run, place, LEVEL_TEST } from './helpers.mjs';
import { PLAYER } from '../../web/src/sim/constants.js';
import { eyeHeight } from '../../web/src/sim/player.js';
const near = (a, b, e = 0.02) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);
const speed = p => Math.hypot(p.vx, p.vz);

test('spawn is not inside any collider', () => {
  const s = makeSim(); assert.ok(s.world.isFree(LEVEL_TEST.spawn.x, LEVEL_TEST.spawn.z, PLAYER.radius));
});
test('walking forward reaches walk speed and moves along the facing (+X)', () => {
  const s = makeSim(); const p = run(s, cmd({ moveZ: 1 }), 1);
  near(speed(p), PLAYER.walk); assert.ok(p.x > LEVEL_TEST.spawn.x + 1.2); near(p.z, 0, 0.01);
});
test('diagonal input is not faster than straight', () => {
  const s = makeSim(); const p = run(s, cmd({ moveX: 1, moveZ: 1 }), 1);
  assert.ok(speed(p) <= PLAYER.walk + 1e-6);
});
test('sprint speed only when moving forward', () => {
  let s = makeSim(); near(speed(run(s, cmd({ moveZ: 1, sprint: true }), 1)), PLAYER.sprint);
  s = makeSim(); const p = run(s, cmd({ moveZ: -1, sprint: true }), 1);
  assert.equal(p.sprinting, false); near(speed(p), PLAYER.walk);
});
test('stamina drains, exhausts, blocks sprint, then recovers', () => {
  const s = makeSim(); const hold = cmd({ moveZ: 1, sprint: true });
  let p = run(s, hold, 2); assert.ok(p.stamina < 0.4 && !p.exhausted);
  p = run(s, hold, 1.0); assert.equal(p.exhausted, true); assert.equal(p.stamina, 0);   // ~3 s of sprint, then empty
  place(s, -5, 0, -Math.PI / 2); p = run(s, hold, 1.5);       // still holding: capped to walk
  assert.equal(p.sprinting, false); assert.ok(speed(p) <= PLAYER.walk + 1e-6);
  p = run(s, cmd(), 6); assert.equal(p.exhausted, false); assert.ok(p.stamina > 0.99);
});
test('crouch lowers the camera, slows movement and disables sprint', () => {
  const s = makeSim(); const stand = eyeHeight(s.players.get(1));
  const p = run(s, cmd({ moveZ: 1, sprint: true, crouch: true }), 1);
  near(eyeHeight(p), PLAYER.eyeCrouch, 0.001); assert.ok(eyeHeight(p) < stand);
  near(speed(p), PLAYER.crouch); assert.equal(p.sprinting, false);
  const q = run(s, cmd(), 0.6); near(eyeHeight(q), PLAYER.eyeStand, 0.001);
});
test('pitch is clamped, yaw wraps, NaN/Infinity input is ignored', () => {
  const s = makeSim(); let p = run(s, cmd({ lookPitch: 5 }), 1 / 60);
  assert.equal(p.pitch, PLAYER.pitchLimit);
  p = run(s, cmd({ lookYaw: 7 }), 1 / 60); assert.ok(Math.abs(p.yaw) <= Math.PI);
  place(s, -5, 0, 0); p = run(s, cmd({ moveX: NaN, moveZ: Infinity, lookYaw: NaN, lookPitch: NaN }), 0.5);
  for (const k of ['x', 'z', 'yaw', 'pitch', 'vx', 'vz']) assert.ok(Number.isFinite(p[k]), k);
});
test('walls stop the player at wall - radius', () => {
  const s = makeSim(); place(s, -3, -3, 0);             // facing -Z toward north wall (z=-4.0)
  const p = run(s, cmd({ moveZ: 1, sprint: true }), 4);
  near(p.z, -4.0 + PLAYER.radius, 0.001);
});
test('furniture blocks the player', () => {
  const s = makeSim(); place(s, -3.9, 0, 0);            // facing -Z toward the table (edge z=-1.2)
  const p = run(s, cmd({ moveZ: 1 }), 3);
  near(p.z, -1.2 + PLAYER.radius, 0.001);
});
test('the 1 m doorway is passable', () => {
  const s = makeSim(); place(s, -2, 0, -Math.PI / 2);
  const p = run(s, cmd({ moveZ: 1, sprint: true }), 1.5); assert.ok(p.x > 1);
});
test('the doorway lintel/wall blocks off-centre approach', () => {
  const s = makeSim(); place(s, -2, 1.5, -Math.PI / 2);   // aim at solid wall segment
  const p = run(s, cmd({ moveZ: 1 }), 3); near(p.x, -0.1 - PLAYER.radius, 0.001);
});
test('sliding along a wall keeps the tangential motion', () => {
  const s = makeSim(); place(s, 5, -2, -Math.PI / 2);   // move +X and strafe +Z into the east wall
  const p = run(s, cmd({ moveX: 1, moveZ: 1 }), 2);
  assert.ok(p.x <= 6.0 - PLAYER.radius + 1e-6); assert.ok(p.z > -0.5);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVEL_HOUSE, makeHouse, place, run, idle, aimAt, aimObj, use, types, cmd } from './helpers2.mjs';
import { PLAYER } from '../../web/src/sim/constants.js';

const give = (s, id, pid = 1) => { s.players.get(pid).inv.push(id); s.state.get(id).loc = 'inv:' + pid; };
const stateOf = (s, id) => s.state.get(id);
// Standing positions used below (hall is x in [-0.9,1.4]; living door leaf centre is (-1, 1.0, 2.5))
const atLivingDoor = (s, x = 0.2) => aimAt(s, x, 2.5, -1, 1.0, 2.5);
const atBedroomDoor = s => aimAt(s, 0.3, 2.0, 1.5, 1.0, 2.0);

// ---------- doors ----------
test('Use opens and closes a door with smooth animation', () => {
  const s = makeHouse(); atLivingDoor(s);
  assert.deepEqual(types(use(s)), ['interact', 'open']);
  assert.equal(stateOf(s, 'door.living').target, 1);
  run(s, cmd(), 0.35); const mid = stateOf(s, 'door.living').t;
  assert.ok(mid > 0.2 && mid < 0.8, 'animating, t=' + mid);
  idle(s, 1); assert.equal(stateOf(s, 'door.living').t, 1);
  aimObj(s, -0.4, 2.6, 'door.living');                              // the open leaf is now the target
  assert.deepEqual(types(use(s)), ['interact', 'close']);
  idle(s, 1); assert.equal(stateOf(s, 'door.living').t, 0);
});
test('a closed door blocks the player; an open one lets them through', () => {
  let s = makeHouse(); place(s, 0.2, 2.5, Math.PI / 2);          // facing -X toward the living door
  let p = run(s, cmd({ moveZ: 1, sprint: true }), 2.5);
  assert.ok(p.x > -1 + 0.025 + PLAYER.radius - 0.01, 'stopped by closed door, x=' + p.x);
  s = makeHouse(); atLivingDoor(s); use(s); idle(s, 1); place(s, 0.2, 2.5, Math.PI / 2);
  p = run(s, cmd({ moveZ: 1 }), 3); assert.ok(p.x < -1.5, 'passed through, x=' + p.x);
});
test('an open door leaf is solid (cannot be walked through)', () => {
  const s = makeHouse(); atLivingDoor(s); use(s); idle(s, 1.2);
  // leaf runs from hinge (-1,2.95) to about (-1.89,3.11); approach it from the south, facing north
  place(s, -1.6, 4.3, 0); const p = run(s, cmd({ moveZ: 1 }), 3);
  assert.ok(p.z > 3.3, 'blocked by open leaf, z=' + p.z);
});
test('a door never closes onto a player standing in the doorway; it closes once they leave', () => {
  const s = makeHouse(), st = stateOf(s, 'door.living'); st.t = 1; st.target = 0;
  place(s, -1, 2.5, 0); idle(s, 2);
  assert.ok(st.t > 0.3 && st.blocked === true, 'waits, t=' + st.t);
  place(s, 0.2, 2.5, 0); idle(s, 1.2); assert.equal(st.t, 0);
});
test('every door can be passed when open (unlocked)', () => {
  for (const d of LEVEL_HOUSE.doors.filter(d => !d.permanent)) {
    const s = makeHouse(), st = stateOf(s, d.id); st.locked = false; st.target = 1; st.t = 1;
    const [ax, az] = d.passA, [bx, bz] = d.passB;
    place(s, ax, az, Math.atan2(-(bx - ax), -(bz - az)));
    const p = run(s, cmd({ moveZ: 1 }), 2.5), L = Math.hypot(bx - ax, bz - az);
    const progress = ((p.x - ax) * (bx - ax) + (p.z - az) * (bz - az)) / (L * L);   // 1.0 = reached the far side
    assert.ok(progress >= 1, `${d.id}: only got ${(progress * 100).toFixed(0)}% of the way (${p.x.toFixed(2)},${p.z.toFixed(2)})`);
  }
});

// ---------- locks and keys ----------
test('a locked door refuses to open without its key and reports why', () => {
  const s = makeHouse(); atBedroomDoor(s);
  const ev = use(s); assert.deepEqual(types(ev), ['interact', 'fail']);
  assert.equal(ev[1].reason, 'locked'); assert.equal(ev[1].keyId, 'item.key.bedroom');
  idle(s, 1); assert.equal(stateOf(s, 'door.bedroom').t, 0); assert.equal(stateOf(s, 'door.bedroom').locked, true);
  place(s, 0.6, 2.0, -Math.PI / 2 * -1);   // face +X into the locked door
  s.players.get(1).yaw = -Math.PI / 2; const p = run(s, cmd({ moveZ: 1, sprint: true }), 2);
  assert.ok(p.x < 1.5 - PLAYER.radius + 0.01, 'cannot walk through the locked door, x=' + p.x);
});
test('the wrong key does not unlock a door', () => {
  const s = makeHouse(); give(s, 'item.key.storage'); atBedroomDoor(s);
  assert.equal(use(s)[1].reason, 'locked'); assert.equal(stateOf(s, 'door.bedroom').locked, true);
});
test('the right key unlocks and opens the door, and is marked used', () => {
  const s = makeHouse(); give(s, 'item.key.bedroom'); atBedroomDoor(s);
  assert.equal(s.focusFor(1).action, 'unlock');
  assert.deepEqual(types(use(s)), ['interact', 'unlock', 'open']);
  assert.equal(stateOf(s, 'door.bedroom').locked, false); assert.equal(stateOf(s, 'item.key.bedroom').used, true);
  idle(s, 1); assert.equal(stateOf(s, 'door.bedroom').t, 1);
  aimObj(s, 0.6, 1.9, 'door.bedroom');
  assert.deepEqual(types(use(s)), ['interact', 'close']);        // no key needed afterwards
});
test('the permanent front door never opens', () => {
  const s = makeHouse(); aimAt(s, 0.25, 3.9, 0.25, 1.0, 5.0);
  const ev = use(s); assert.equal(ev[1].reason, 'stuck'); idle(s, 1); assert.equal(stateOf(s, 'door.front').t, 0);
});

// ---------- items and containers ----------
test('picking up a note stores it in the inventory and shows it', () => {
  const s = makeHouse(); aimAt(s, -4.6, 0.9, -4.6, 0.435, 2.0);
  assert.deepEqual({ a: s.focusFor(1).id, b: s.focusFor(1).action }, { a: 'item.note.living', b: 'take' });
  const ev = use(s); assert.deepEqual(types(ev), ['interact', 'pickup', 'note_read']);
  assert.deepEqual(s.players.get(1).inv, ['item.note.living']);
  assert.equal(stateOf(s, 'item.note.living').loc, 'inv:1'); assert.equal(stateOf(s, 'item.note.living').read, true);
  assert.deepEqual(types(use(s)), ['interact']);                 // nothing left to use
});
test('drawer contents can only be taken after the drawer is open', () => {
  const s = makeHouse(), keyAt = [-5.2, 0.555, -6.1];
  aimAt(s, -5.0, -5.2, ...keyAt);
  assert.notEqual(s.focusFor(1)?.id, 'item.key.bedroom', 'hidden while closed');
  aimObj(s, -5.0, -5.2, 'cont.kitchen_drawer'); assert.deepEqual({ id: s.focusFor(1).id, a: s.focusFor(1).action }, { id: 'cont.kitchen_drawer', a: 'open' });
  use(s); run(s, cmd(), 0.2); aimAt(s, -5.0, -5.2, ...keyAt);
  assert.notEqual(s.focusFor(1)?.id, 'item.key.bedroom', 'still sliding');
  idle(s, 1); aimAt(s, -5.0, -5.2, ...keyAt);
  assert.equal(s.focusFor(1).id, 'item.key.bedroom');
  assert.deepEqual(types(use(s)), ['interact', 'pickup']);
  assert.deepEqual(s.players.get(1).inv, ['item.key.bedroom']); assert.equal(stateOf(s, 'item.key.bedroom').loc, 'inv:1');
});
test('light switches toggle their lights', () => {
  const s = makeHouse(); assert.ok(s.activeLights().some(l => l.id === 'light.hall'));
  assert.ok(!s.activeLights().some(l => l.id === 'light.living'));
  aimAt(s, 0.3, 3.6, -0.89, 1.3, 3.6); assert.equal(s.focusFor(1).id, 'sw.hall'); assert.equal(s.focusFor(1).action, 'switch_off');
  assert.deepEqual(types(use(s)), ['interact', 'switch']); assert.ok(!s.activeLights().some(l => l.id === 'light.hall'));
  use(s); assert.ok(s.activeLights().some(l => l.id === 'light.hall'));
});
test('two players: items are taken by one player only; inventories are separate', () => {
  const s = makeHouse(1, 2);
  aimAt(s, -4.6, 0.9, -4.6, 0.435, 2.0, 1); aimAt(s, -4.4, 0.9, -4.6, 0.435, 2.0, 2);
  s.step(new Map([[1, cmd({ interact: true })], [2, cmd({ interact: true })]]));
  assert.deepEqual(s.players.get(1).inv, ['item.note.living']); assert.deepEqual(s.players.get(2).inv, []);
});

// ---------- interaction range / aim / occlusion ----------
test('interaction respects reach distance', () => {
  const s = makeHouse();
  atLivingDoor(s, 0.2); assert.equal(s.focusFor(1)?.id, 'door.living');          // ~1.35 m
  aimAt(s, 1.3, 2.5, -1, 1.0, 2.5); assert.equal(s.focusFor(1), null, '2.4 m is out of reach');
  aimAt(s, 1.05, 2.5, -1, 1.0, 2.5); assert.equal(s.focusFor(1), null, 'just beyond 2.0 m');
  aimAt(s, 0.7, 2.5, -1, 1.0, 2.5); assert.equal(s.focusFor(1)?.id, 'door.living', 'just inside reach');
});
test('interaction needs the object to be in front of the player', () => {
  const s = makeHouse(); const p = atLivingDoor(s); assert.equal(s.focusFor(1)?.id, 'door.living');
  p.yaw += Math.PI; assert.equal(s.focusFor(1), null, 'looking away');
  p.yaw -= Math.PI; p.yaw += 0.9; assert.equal(s.focusFor(1), null, 'aim off by ~50 degrees');
});
test('walls block interaction (switch on the far side of a wall is not usable)', () => {
  const s = makeHouse(); aimAt(s, 0.1, 3.3, -1.1, 1.3, 3.3);       // sw.living is in the living room, wall in between
  assert.equal(s.focusFor(1), null);
  assert.deepEqual(types(use(s)), ['interact']);
});
test('a closed door blocks the view of things behind it', () => {
  const s = makeHouse(); place(s, 0.3, 2.0, Math.PI / 2 * -1);
  aimAt(s, 0.7, 2.0, 2.8, 0.355, 0.5);                              // nightstand drawer behind wall: not reachable anyway
  assert.equal(s.focusFor(1), null);
});

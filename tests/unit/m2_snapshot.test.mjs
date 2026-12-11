import test from 'node:test';
import assert from 'node:assert/strict';
import { deepEqual as looseDeepEqual } from 'node:assert';   // JSON turns -0 into 0
import { makeHouse, cmd, run, aimAt, use } from './helpers2.mjs';
import { Rng } from '../../web/src/sim/rng.js';

function scripted(seed, ticks = 1500) {
  const s = makeHouse(5), r = new Rng(seed);
  for (let i = 0; i < ticks; i++) {
    if (i % 200 === 0) { const p = s.players.get(1); p.x = r.range(-7, 7); p.z = r.range(-6, 4.5); p.vx = p.vz = 0; }
    s.step(new Map([[1, cmd({ moveX: r.range(-1, 1), moveZ: r.range(-1, 1), lookYaw: r.range(-.08, .08), lookPitch: r.range(-.03, .03),
      sprint: r.next() > .5, crouch: r.next() > .85, interact: r.next() > .85, flashlight: r.next() > .98 })]]));
  }
  return s;
}
test('deterministic with interactions: same inputs -> same hash', () => {
  assert.equal(scripted(3).hash(), scripted(3).hash()); assert.notEqual(scripted(3).hash(), scripted(4).hash());
});
test('object ids are unique and snapshots list every object, sorted', () => {
  const snap = makeHouse().snapshot(), ids = snap.objects.map(o => o.id);
  assert.equal(new Set(ids).size, ids.length); assert.deepEqual(ids, [...ids].sort());
  for (const id of ['door.bedroom', 'cont.nightstand', 'item.key.storage', 'sw.hall']) assert.ok(ids.includes(id), id);
});
test('object state is part of the snapshot and survives a JSON round trip', () => {
  const s = makeHouse(); aimAt(s, 0.2, 2.5, -1, 1.0, 2.5); use(s); run(s, cmd(), 0.3);
  const snap = s.snapshot(); const o = snap.objects.find(x => x.id === 'door.living');
  assert.ok(o.t > 0 && o.t < 1 && o.target === 1);
  looseDeepEqual(JSON.parse(JSON.stringify(snap)), snap);
});
test('state changes alter the hash (doors, locks, inventory)', () => {
  const a = makeHouse(), b = makeHouse(); assert.equal(a.hash(), b.hash());
  b.state.get('door.bedroom').locked = false; assert.notEqual(a.hash(), b.hash());
  const c = makeHouse(); c.players.get(1).inv.push('item.note.bath'); assert.notEqual(a.hash(), c.hash());
});
test('restore() rebuilds an identical simulation that continues identically', () => {
  const a = scripted(8, 600), snap = JSON.parse(JSON.stringify(a.snapshot()));
  const b = makeHouse(5); b.restore(snap); assert.equal(b.hash(), a.hash());
  const r1 = new Rng(77), r2 = new Rng(77);
  for (let i = 0; i < 300; i++) {
    const mk = r => cmd({ moveX: r.range(-1, 1), moveZ: r.range(-1, 1), lookYaw: r.range(-.05, .05), interact: r.next() > .8 });
    a.step(new Map([[1, mk(r1)]])); b.step(new Map([[1, mk(r2)]]));
  }
  assert.equal(a.hash(), b.hash());
});
test('item locations in the snapshot reflect pickups', () => {
  const s = makeHouse(); aimAt(s, -4.6, 0.9, -4.6, 0.435, 2.0); use(s);
  const o = s.snapshot().objects.find(x => x.id === 'item.note.living'); assert.equal(o.loc, 'inv:1');
  assert.deepEqual(s.snapshot().players[0].inv, ['item.note.living']);
});

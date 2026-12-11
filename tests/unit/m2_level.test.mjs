import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVEL_HOUSE, makeHouse, place, run, cmd, DT } from './helpers2.mjs';
import { validateLevel } from '../../web/src/game/validate.js';
import { doorPose } from '../../web/src/sim/objects.js';
import { PLAYER } from '../../web/src/sim/constants.js';
import { Sim } from '../../web/src/sim/sim.js';

test('house level data is structurally valid (unique ids, key/door links, containers)', () => {
  assert.deepEqual(validateLevel(LEVEL_HOUSE), []);
});
test('validator detects duplicate ids and broken links', () => {
  const bad = { ...LEVEL_HOUSE, items: [...LEVEL_HOUSE.items, { ...LEVEL_HOUSE.items[0] }] };
  assert.ok(validateLevel(bad).some(e => e.includes('duplicate id')));
  const bad2 = { ...LEVEL_HOUSE, items: LEVEL_HOUSE.items.filter(i => i.id !== 'item.key.bedroom') };
  assert.ok(validateLevel(bad2).length > 0);
  assert.throws(() => new Sim({ level: { ...LEVEL_HOUSE, items: [...LEVEL_HOUSE.items, { ...LEVEL_HOUSE.items[0] }] } }), /duplicate object id/);
});
test('the five requested rooms exist and the spawn point is free', () => {
  const ids = LEVEL_HOUSE.rooms.map(r => r.id);
  for (const r of ['living', 'kitchen', 'bedroom', 'bathroom', 'hall']) assert.ok(ids.includes(r), r);
  const s = makeHouse(); assert.ok(s.world.isFree(LEVEL_HOUSE.spawn.x, LEVEL_HOUSE.spawn.z, PLAYER.radius));
});
test('every room (and every door side) is geometrically reachable from the spawn', () => {
  const s = makeHouse(), step = 0.1, r = PLAYER.radius;
  const key = (i, j) => i + ',' + j, x0 = -8, z0 = -7;
  const start = [Math.round((LEVEL_HOUSE.spawn.x - x0) / step), Math.round((LEVEL_HOUSE.spawn.z - z0) / step)];
  const seen = new Set([key(...start)]), q = [start];
  while (q.length) {
    const [i, j] = q.pop();
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj, k = key(ni, nj); if (seen.has(k)) continue;
      const x = x0 + ni * step, z = z0 + nj * step; if (x < -8 || x > 8 || z < -7 || z > 5) continue;
      if (s.world.isFree(x, z, r)) { seen.add(k); q.push([ni, nj]); }
    }
  }
  const reach = (x, z) => seen.has(key(Math.round((x - x0) / step), Math.round((z - z0) / step)));
  for (const room of LEVEL_HOUSE.rooms) {
    const [a, b, c, d] = room.rect; let ok = false;
    for (let x = a + 0.4; x < c && !ok; x += 0.2) for (let z = b + 0.4; z < d && !ok; z += 0.2) ok = reach(x, z) && s.world.isFree(x, z, r);
    assert.ok(ok, 'room ' + room.id + ' has no reachable floor');
  }
  for (const d of LEVEL_HOUSE.doors.filter(d => !d.permanent)) { assert.ok(reach(...d.passA), d.id + ' A'); assert.ok(reach(...d.passB), d.id + ' B'); }
});
test('door pose: closed leaf fills the opening, open leaf swings clear of it', () => {
  for (const d of LEVEL_HOUSE.doors) {
    const c = doorPose(d, 0), o = doorPose(d, 1);
    assert.ok(Math.abs(Math.hypot(c.ux, c.uz) - 1) < 1e-9);
    assert.ok(Math.abs(c.cx - (d.hinge[0] + d.dir[0] * d.width / 2)) < 1e-9);
    // fully open: the latch end must be well away from the doorway centre line
    const latch = [d.hinge[0] + o.ux * d.width, d.hinge[1] + o.uz * d.width];
    const closedLatch = [d.hinge[0] + d.dir[0] * d.width, d.hinge[1] + d.dir[1] * d.width];
    assert.ok(Math.hypot(latch[0] - closedLatch[0], latch[1] - closedLatch[1]) > 0.8, d.id);
  }
});
test('random full-speed walking never ends inside walls, furniture or door leaves', () => {
  const s = makeHouse(7); let seed = 99;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let k = 0; k < 20; k++) {                       // 20 bursts, every door state random
    for (const [id, st] of s.state) if (id.startsWith('door.') && !s.world.defs.get(id).permanent) { st.locked = false; st.target = rnd() > 0.5 ? 1 : 0; }
    const c = cmd({ moveX: rnd() * 2 - 1, moveZ: rnd() * 2 - 1, sprint: true, lookYaw: (rnd() - 0.5) * 0.3 });
    for (let t = 0; t < 120; t++) {
      s.step(new Map([[1, c]])); const p = s.players.get(1);
      assert.ok(s.world.isFree(p.x, p.z, PLAYER.radius - 1e-6), `inside static geometry at tick ${s.tick}`);
      for (const o of s.obbs) {
        const rx = p.x - o.cx, rz = p.z - o.cz, lx = rx * o.ux + rz * o.uz, lz = -rx * o.uz + rz * o.ux;
        const dx = Math.max(Math.abs(lx) - o.hl, 0), dz = Math.max(Math.abs(lz) - o.ht, 0);
        assert.ok(Math.hypot(dx, dz) >= PLAYER.radius - 1e-3, 'inside a door leaf at tick ' + s.tick);
      }
    }
  }
});

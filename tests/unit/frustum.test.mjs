import test from 'node:test';
import assert from 'node:assert/strict';
import { mat4 } from '../../web/src/engine/math.js';
import { extractPlanes, aabbVisible, sphereVisible } from '../../web/src/engine/frustum.js';
import { buildChunks } from '../../web/src/engine/geometry.js';
import { LEVEL_HOUSE } from '../../web/src/game/levelHouse.js';
import { MATERIALS } from '../../web/src/engine/textures.js';

const cam = (ex, ey, ez, tx, ty, tz) => {
  const p = mat4.perspective(mat4.create(), 1.1, 1.8, 0.05, 60), v = mat4.lookAt(mat4.create(), ex, ey, ez, tx, ty, tz, 0, 1, 0);
  return extractPlanes(mat4.multiply(mat4.create(), p, v));
};
test('frustum culling: in front visible, behind / far to the side / beyond far plane hidden', () => {
  const pl = cam(0, 1.6, 0, 0, 1.6, -1);
  assert.ok(aabbVisible(pl, [-0.5, 1, -6], [0.5, 2, -5]));
  assert.ok(!aabbVisible(pl, [-0.5, 1, 5], [0.5, 2, 6]), 'behind');
  assert.ok(!aabbVisible(pl, [20, 1, -6], [21, 2, -5]), 'far right');
  assert.ok(!aabbVisible(pl, [-0.5, 1, -80], [0.5, 2, -70]), 'beyond far plane');
  assert.ok(aabbVisible(pl, [-30, 0, -10], [30, 3, -2]), 'a big box straddling the view is visible');
  assert.ok(sphereVisible(pl, [0, 1.6, -3], 0.5)); assert.ok(!sphereVisible(pl, [0, 1.6, 8], 0.5));
});
test('every material used by the house level exists', () => {
  for (const b of LEVEL_HOUSE.boxes) assert.ok(MATERIALS[b.mat], b.mat);
  for (const c of LEVEL_HOUSE.containers) for (const p of c.parts) assert.ok(MATERIALS[p.mat], p.mat);
});
test('level is split into several chunks and each chunk AABB contains its vertices', () => {
  const chunks = buildChunks(LEVEL_HOUSE.boxes, m => MATERIALS[m].uv);
  assert.ok(chunks.length > 12, 'chunks=' + chunks.length);
  for (const c of chunks) for (let i = 0; i < c.v.length; i += 8) for (let a = 0; a < 3; a++) {
    assert.ok(c.v[i + a] >= c.min[a] - 1e-4 && c.v[i + a] <= c.max[a] + 1e-4);
  }
});

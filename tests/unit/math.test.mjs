import test from 'node:test';
import assert from 'node:assert/strict';
import { mat4 } from '../../web/src/engine/math.js';
const near = (a, b, e = 1e-5) => assert.ok(Math.abs(a - b) < e, `${a} !~ ${b}`);

test('identity multiply keeps matrix', () => {
  const a = mat4.perspective(mat4.create(), 1, 1.5, 0.1, 50);
  const out = mat4.multiply(mat4.create(), mat4.create(), a);
  for (let i = 0; i < 16; i++) near(out[i], a[i]);
});
test('perspective maps near/far planes to NDC -1/+1', () => {
  const p = mat4.perspective(mat4.create(), 1, 1, 0.1, 50);
  const n = mat4.transformPoint(p, [0, 0, -0.1]); near(n[2] / n[3], -1);
  const f = mat4.transformPoint(p, [0, 0, -50]); near(f[2] / f[3], 1, 1e-4);
});
test('lookAt puts the eye at the origin and the target on -Z', () => {
  const v = mat4.lookAt(mat4.create(), 3, 2, 1, 3, 2, -4, 0, 1, 0);
  const e = mat4.transformPoint(v, [3, 2, 1]); near(e[0], 0); near(e[1], 0); near(e[2], 0);
  const t = mat4.transformPoint(v, [3, 2, -4]); near(t[0], 0); near(t[1], 0); near(t[2], -5);
});
test('view-projection composes in the right order', () => {
  const p = mat4.perspective(mat4.create(), 1, 1, 0.1, 50);
  const v = mat4.lookAt(mat4.create(), 0, 0, 0, 0, 0, -1, 0, 1, 0);
  const vp = mat4.multiply(mat4.create(), p, v);
  const c = mat4.transformPoint(vp, [0, 0, -10]);
  near(c[0], 0); near(c[1], 0); assert.ok(c[3] > 0);
});

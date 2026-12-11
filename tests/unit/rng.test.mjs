import test from 'node:test';
import assert from 'node:assert/strict';
import { Rng } from '../../web/src/sim/rng.js';

test('same seed -> same sequence; different seed -> different', () => {
  const a = new Rng(42), b = new Rng(42), c = new Rng(43);
  const sa = Array.from({ length: 20 }, () => a.next());
  assert.deepEqual(sa, Array.from({ length: 20 }, () => b.next()));
  assert.notDeepEqual(sa, Array.from({ length: 20 }, () => c.next()));
});
test('range/int stay within bounds and cover the interval', () => {
  const r = new Rng(7); const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const v = r.range(2, 5); assert.ok(v >= 2 && v < 5);
    const k = r.int(1, 6); assert.ok(k >= 1 && k <= 6); seen.add(k);
  }
  assert.equal(seen.size, 6);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'acorn';
import { sourceHash } from '../../tools/build.mjs';

const root = new URL('../../', import.meta.url).pathname;
const bundle = fs.readFileSync(path.join(root, 'web/dist/app.js'), 'utf8');
const walk = d => fs.readdirSync(d).flatMap(f => { const p = path.join(d, f); return fs.statSync(p).isDirectory() ? walk(p) : [p]; });

test('the shipped bundle is up to date with web/src (run `npm run build` after editing sources)', () => {
  assert.match(bundle, /src-hash: ([0-9a-f]{16})/); assert.equal(bundle.match(/src-hash: ([0-9a-f]{16})/)[1], sourceHash());
});
test('the bundle is plain ES2017 script code (parses with ecmaVersion 2017: no ??, ?., ||=, class fields, optional catch)', () => {
  assert.doesNotThrow(() => parse(bundle, { ecmaVersion: 2017, sourceType: 'script' }));
  assert.ok(!/\bimport\s*\(/.test(bundle) && !/^\s*(import|export)\s/m.test(bundle), 'no module syntax left');
});
test('the detector is meaningful: the un-bundled sources DO use syntax that old WebViews cannot parse', () => {
  assert.throws(() => parse(fs.readFileSync(path.join(root, 'web/src/sim/ghost.js'), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, ''), { ecmaVersion: 2017, sourceType: 'script' }));
});
test('sources avoid runtime APIs missing from older WebViews (replaceChildren, flatMap, fromEntries, .at(), structuredClone, hasOwn, replaceAll, matchAll)', () => {
  const bad = [];
  for (const f of walk(path.join(root, 'web/src'))) fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (/replaceChildren|\.flatMap\(|fromEntries|\.at\(-?\d|structuredClone|Object\.hasOwn|replaceAll|matchAll/.test(l)) bad.push(`${path.basename(f)}:${i + 1}`); });
  assert.deepEqual(bad, []);
});
test('index.html loads the classic bundle (not a module) behind a visible boot guard', () => {
  const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  assert.ok(html.includes('<script src="dist/app.js"></script>') && !html.includes('type="module"'));
  assert.ok(html.includes('id="boot"') && html.includes('window.__boot') && html.includes('Ошибка запуска') && html.includes('unhandledrejection'));
  parse(html.match(/<script>([\s\S]*?)<\/script>/)[1], { ecmaVersion: 5 });        // the guard itself is ES5
});

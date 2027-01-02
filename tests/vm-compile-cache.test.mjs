// Read-only unit tests for experiments/vm-compile-cache.mjs (no game module, no build).
// Verifies: cache reuse on identical (source,opts); distinct entries for different source /
// different options; function-valued options bypass; and context isolation when a Script is
// reused across independent contexts. Run: node tests/vm-compile-cache.test.mjs
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { compileScript, vmCacheStats } from '../experiments/vm-compile-cache.mjs';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

ok('VC1 identical source+opts reuses the compiled Script', () => {
  const a = compileScript('1+1', { filename: 'a.js' });
  const b = compileScript('1+1', { filename: 'a.js' });
  assert.equal(a, b);
});

ok('VC2 different source -> different entry', () => {
  const a = compileScript('1+1', { filename: 'a.js' });
  const c = compileScript('2+2', { filename: 'a.js' });
  assert.notEqual(a, c);
});

ok('VC3 same source, different option -> different entry', () => {
  const a = compileScript('1+1', { filename: 'a.js' });
  const b = compileScript('1+1', { filename: 'b.js' });
  assert.notEqual(a, b);
});

ok('VC4 function-valued option bypasses cache (no reuse)', () => {
  const f = () => {};
  const a = compileScript('3+3', { filename: 'c.js', importModuleDynamically: f });
  const b = compileScript('3+3', { filename: 'c.js', importModuleDynamically: f });
  assert.notEqual(a, b);
});

ok('VC5 reused Script keeps independent contexts isolated', () => {
  const src = 'globalThis.n = (globalThis.n||0)+1;';
  const s = compileScript(src, { filename: 'iso.js' });
  const A = vm.createContext({});
  const B = vm.createContext({});
  s.runInContext(A); s.runInContext(A); s.runInContext(B);
  assert.equal(vm.runInContext('globalThis.n', A), 2);
  assert.equal(vm.runInContext('globalThis.n', B), 1);
});

const st = vmCacheStats();
ok('VC6 cache stats are observable (size>=4, hits>0, no wrong bypass)', () => {
  assert.ok(st.size >= 4, 'size=' + st.size);
  assert.ok(st.hits >= 1, 'hits=' + st.hits);
  assert.equal(st.disabled, false);
});

console.log('VM-COMPILE-CACHE-STATS ' + JSON.stringify(st));
console.log('VM-COMPILE-CACHE ' + n + '/6');

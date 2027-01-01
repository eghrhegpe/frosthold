// Phase-3 evidence experiment: small real property + differential checks for selector/cache contracts.
// fast-check is installed OUTSIDE the repo (no project dependency is added):
//   mkdir -p /tmp/fc-probe && (cd /tmp/fc-probe && npm init -y && npm i fast-check)
//   FAST_CHECK_MODULE=/tmp/fc-probe/node_modules/fast-check/lib/fast-check.js node docs/evidence-quality/fast-check-properties.mjs
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const repo = process.env.FROSTHOLD_REPO || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
if(!process.env.FAST_CHECK_MODULE) throw Error('FAST_CHECK_MODULE is required (absolute path to fast-check/lib/fast-check.js)');
const fc = await import(pathToFileURL(process.env.FAST_CHECK_MODULE).href);
const tp = await import(pathToFileURL(path.join(repo,'tools/test-plan.mjs')).href);
const sc = await import(pathToFileURL(path.join(repo,'tools/shared-cache.mjs')).href);
const {matrix, select, fingerprint, checkReuse, resultOK} = tp;
const {sha256} = sc;
const RUNS = Number(process.env.FC_RUNS || 300), SEED = 20270101;
let ran = 0;
function prop(name, arb, pred){
  fc.assert(fc.property(arb, pred), {numRuns: RUNS, seed: SEED});
  ran++; console.log('PROPERTY OK', name);
}
const ids = r => r.selected.map(g => g.id).sort();
const pool = [
  'src/17-causal-ledger.js','src/33-build-advice.js','src/70-pages.js','src/00-header.js','src/99-unknown.js',
  'tests/core.mjs','tests/ui-copy-contract.mjs','tests/scenarios/s45_build.py','tests/scenarios/s99_other.py',
  'docs/note.md','README.md','tools/test-plan.mjs','package.json','package-lock.json',
  '/abs/path.js','../escape.js','a/../b.js','',
];
const pathsArb = fc.array(fc.oneof(fc.constantFrom(...pool), fc.string({maxLength: 12})), {maxLength: 10});
const validPath = p => typeof p === 'string' && p.length > 0 && !path.isAbsolute(p) && !p.split('/').includes('..');

// 1. Determinism, uniqueness, matrix order, all ids valid.
prop('select: deterministic/unique/ordered/known', pathsArb, files => {
  const a = select(files, 'changed'), b = select(files, 'changed');
  const got = a.selected.map(g => g.id);
  const expectedOrder = matrix.groups.map(g => g.id).filter(id => got.includes(id));
  return JSON.stringify(ids(a)) === JSON.stringify(ids(b))
    && new Set(got).size === got.length
    && JSON.stringify(got) === JSON.stringify(expectedOrder)
    && got.every(id => matrix.groups.some(g => g.id === id));
});

// 2. Monotonicity: adding changed files can only add selected groups, never drop one.
prop('select: monotonic over file sets', fc.tuple(pathsArb, pathsArb), ([a, b]) => {
  const sa = new Set(ids(select(a, 'changed')));
  const sb = new Set(ids(select([...a, ...b], 'changed')));
  for (const id of sa) if (!sb.has(id)) return false;
  return true;
});

// 3. Differential vs an independent oracle written straight from the matrix manifest.
function oracle(files, m){
  const sel = new Set(), unknown = [];
  for (const p of files){
    if (!validPath(p) || (/^src\/[^/]+\.js$/.test(p) && !m.knownTopLevelSource.includes(p))){ unknown.push(String(p)); continue; }
    const ms = m.rules.filter(r => new RegExp(r.match).test(p));
    if (!ms.length){ unknown.push(p); continue; }
    for (const r of ms){ r.groups.forEach(g => sel.add(g)); if (r.scope === 'full') m.full.forEach(g => sel.add(g)); }
  }
  if (unknown.length){ m.full.forEach(g => sel.add(g)); sel.add('browser'); }
  return {selected: m.groups.filter(g => sel.has(g.id)).map(g => g.id).sort(), unknown};
}
prop('select: parity with independent manifest oracle', pathsArb, files => {
  const got = select(files, 'changed'), exp = oracle(files, matrix);
  return JSON.stringify(ids(got)) === JSON.stringify(exp.selected)
    && JSON.stringify(got.unknown) === JSON.stringify(exp.unknown);
});

// 4. Invalid/escaping paths are always unmapped: reported in unknown and force full+browser.
prop('select: invalid paths force conservative full+browser', fc.string({maxLength: 24}), p => {
  fc.pre(!validPath(p));
  const r = select([p], 'changed');
  const sel = new Set(ids(r));
  return r.unknown.includes(p) && matrix.full.every(id => sel.has(id)) && sel.has('browser');
});

// 5. quick mode equals the manifest quick list exactly.
prop('select: quick list exact', fc.constant(null), () => {
  const got = ids(select([], 'quick'));
  return JSON.stringify(got) === JSON.stringify([...matrix.quick].sort());
});

// 6. Fingerprint determinism and sensitivity to inputs/commands.
const fpGroup = fc.constantFrom(
  {id: 'g1', commands: [['node', 'a.mjs']], coverage: ['x']},
  {id: 'g2', commands: [['node', 'b.mjs'], ['node', 'c.mjs']], coverage: ['y'], cacheInputs: ['src/a.js', 'tests/*.mjs']},
);
const dictArb = fc.dictionary(fc.string({minLength: 1, maxLength: 8}).filter(k => k !== '!'), fc.string({maxLength: 12}), {maxKeys: 6});
prop('fingerprint: deterministic, input/command sensitive', fc.tuple(fpGroup, dictArb, fc.string({maxLength: 12}), fc.string({maxLength: 12})), ([g, inputs, k, v]) => {
  const ctx = {node: 'v22', platform: 'linux'};
  const base = fingerprint(g, inputs, ctx);
  if (base !== fingerprint(g, { ...inputs }, ctx)) return false;
  const kk = k || 'fallback';
  const changed = { ...inputs, [kk]: v === inputs[kk] ? v + '!' : v };
  if (fingerprint(g, changed, ctx) === base) return false;
  const g2 = { ...g, commands: [...g.commands, ['node', 'z.mjs']] };
  return fingerprint(g2, inputs, ctx) !== base;
});

// 7. Receipt reuse: pristine synthetic receipt accepted, every enumerated tamper rejected.
const text = 'PASS ok\n';
const group = {id: 'g', commands: [['node', 'tests/budget.mjs']]};
const inputs = {a: 'h1'};
const ctx = {node: 'v22', platform: 'linux'};
const key = fingerprint(group, inputs, ctx);
function pristine(){
  return {
    schema: 1, status: 'passed', group: 'g', inputs: {...inputs}, context: {...ctx},
    fingerprint: key, inputAfter: key,
    results: [{argv: group.commands[0], status: 0, passed: true, log: 'r.log', logSha256: sha256(text)}],
    origin: {head: 'abc123'}, elapsedMs: 12, ended: '2027-01-01T00:00:00.000Z',
  };
}
prop('checkReuse: pristine receipt accepted', fc.constant(null), () => {
  const r = checkReuse(pristine(), group, key, () => text, inputs);
  return r.ok === true && r.reason === 'reused';
});
const tampers = [
  'schema','status-failed','status-other','group-mismatch','fingerprint','inputAfter','results-short',
  'result-status','result-passed-false','argv','log-invalid-name','log-missing','log-hash','log-text-FAIL',
  'origin-missing','ended-bad','elapsed-NaN','inputs-extra-on-receipt','current-inputs-extra','current-inputs-changed',
];
prop('checkReuse: every tamper rejected', fc.constantFrom(...tampers), kind => {
  const r = pristine(); let readLog = () => text, cur = inputs, g = group, k = key;
  if (kind === 'schema') r.schema = 2;
  else if (kind === 'status-failed') r.status = 'failed';
  else if (kind === 'status-other') r.status = 'cached';
  else if (kind === 'group-mismatch') r.group = 'other';
  else if (kind === 'fingerprint') r.fingerprint = 'deadbeef';
  else if (kind === 'inputAfter') r.inputAfter = 'deadbeef';
  else if (kind === 'results-short') r.results = [];
  else if (kind === 'result-status') r.results[0].status = 1;
  else if (kind === 'result-passed-false') r.results[0].passed = false;
  else if (kind === 'argv') r.results[0].argv = ['node', 'tests/other.mjs'];
  else if (kind === 'log-invalid-name') r.results[0].log = 'nested/r.log';
  else if (kind === 'log-missing') readLog = () => { throw Error('ENOENT'); };
  else if (kind === 'log-hash') r.results[0].logSha256 = 'deadbeef';
  else if (kind === 'log-text-FAIL') readLog = () => 'PASS ok\nFAIL injected\n';
  else if (kind === 'origin-missing') delete r.origin;
  else if (kind === 'ended-bad') r.ended = 'not-a-date';
  else if (kind === 'elapsed-NaN') r.elapsedMs = NaN;
  else if (kind === 'inputs-extra-on-receipt') r.inputs = {...r.inputs, b: 'h2'};
  else if (kind === 'current-inputs-extra') cur = {...inputs, b: 'h2'};
  else if (kind === 'current-inputs-changed') cur = {a: 'h2'};
  return checkReuse(r, g, k, readLog, cur).ok === false;
});
prop('checkReuse: external/noReuse never reused', fc.constantFrom('external', 'noReuse', 'both'), kind => {
  const r = pristine(), g = {...group};
  if (kind === 'external' || kind === 'both') g.external = true;
  if (kind === 'noReuse' || kind === 'both') g.noReuse = true;
  return checkReuse(r, g, key, () => text, inputs).ok === false;
});

// 8. resultOK: injected FAIL/SKIP/ERROR lines and non-zero statuses can never be cached as pass.
const lineArb = fc.array(fc.oneof(fc.constantFrom('FAIL x','SKIP y','ERROR z',' PASS ok','note'), fc.string({maxLength: 10})), {maxLength: 5});
prop('resultOK: injected failure tokens rejected', fc.tuple(lineArb, fc.boolean()), ([lines, okStatus]) => {
  const out = ['PASS ok', ...lines].join('\n');
  const hasBad = /^\s*(?:FAIL|SKIP|ERROR)(?:\s|:)/m.test(out);
  const got = resultOK(['node', 'tests/x.mjs'], 0, out);
  return got === !hasBad && resultOK(['node', 'tests/x.mjs'], okStatus ? 1 : 2, 'PASS ok') === false;
});
prop('resultOK: empty/blank output rejected', fc.constantFrom('', '   ', '\n\n'), out => resultOK(['node', 'tests/x.mjs'], 0, out) === false);

console.log(`FAST-CHECK PROPERTIES OK: ${ran} properties x ${RUNS} runs (seed ${SEED})`);

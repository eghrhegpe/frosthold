// 缓存与指纹契约测试：相同输入命中、参数/快照变化失效、强制刷新、显式数学契约依赖。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {computeFingerprint, defaultCacheDir, stableStringify} from './fingerprint.mjs';
import {runExperiment} from './runner.mjs';
import {scenarioPath} from './scenarios.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const job = path.join(ROOT, 'experiments/smithy/refill-harness-demo.mjs');
const snap = scenarioPath('P30-industry', 37);

const baseArgs = {
  category: 'industry-baseline',
  jobFile: job,
  snapshotFile: snap,
  params: {alpha: 1},
  seed: 37,
  duration: 5,
  variant: 'base',
  extra: {scenario: 'P30-industry'},
};
const f1 = computeFingerprint(baseArgs);
const f2 = computeFingerprint({...baseArgs});
assert.equal(f1.key, f2.key, '相同输入必须得到相同指纹');
assert.equal(f1.category, 'industry-baseline');

const fParam = computeFingerprint({...baseArgs, params: {alpha: 2}});
assert.notEqual(fParam.key, f1.key, '参数变化必须失效');
const fSeed = computeFingerprint({...baseArgs, seed: 11});
assert.notEqual(fSeed.key, f1.key, '种子变化必须失效');
const fVar = computeFingerprint({...baseArgs, variant: 'logistics'});
assert.notEqual(fVar.key, f1.key, '变体变化必须失效');
const fDur = computeFingerprint({...baseArgs, duration: 6});
assert.notEqual(fDur.key, f1.key, '观察时长变化必须失效');

// 快照内容变化必须失效（临时复制一份修改 gameTime 的快照，不改仓库文件）
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frosthold-fp-'));
const fakeSnap = path.join(tmpDir, 'fake.snapshot.json');
const snapObj = JSON.parse(fs.readFileSync(snap, 'utf8'));
snapObj.time = (snapObj.time || 0) + 1;
fs.writeFileSync(fakeSnap, JSON.stringify(snapObj));
const fSnap2 = computeFingerprint({...baseArgs, snapshotFile: fakeSnap});
assert.notEqual(fSnap2.key, f1.key, '快照内容变化必须失效');

// 数学契约：显式依赖列表只哈希这些文件；依赖集合不同必须失效
const m1 = computeFingerprint({
  category: 'math-contract', jobFile: job, dependencies: ['src/18-tailor.js'], params: {k: 0.3},
});
const m2 = computeFingerprint({
  category: 'math-contract', jobFile: job, dependencies: ['src/18-tailor.js'], params: {k: 0.3},
});
const m3 = computeFingerprint({
  category: 'math-contract', jobFile: job, dependencies: ['src/12-p2-tools.js'], params: {k: 0.3},
});
assert.equal(m1.key, m2.key);
assert.notEqual(m1.key, m3.key);
assert.ok(m1.dependencySet.startsWith('declared:'), '数学契约应走显式依赖');
assert.equal(m1.fileCount, 2, '显式数学依赖只应包含脚本+1个依赖文件');

// 未声明依赖的数学契约保守回退全引擎指纹
const mNoDeps = computeFingerprint({category: 'math-contract', jobFile: job, params: {k: 0.3}});
assert.ok(mNoDeps.dependencySet.startsWith('conservative:'));
assert.ok(mNoDeps.fileCount > m1.fileCount);

// runner 缓存命中/刷新（5s 小窗，独立临时缓存目录）
const cacheDir = path.join(tmpDir, 'cache');
const common = {
  job: path.relative(ROOT, job), scenario: 'P30-industry', duration: 5, variants: ['base'], seeds: [37],
  jobs: 1, cacheDir,
};
const first = await runExperiment({...common, cache: true});
assert.equal(first.cache.hits, 0);
assert.equal(first.cache.misses, 1);
const second = await runExperiment({...common, cache: true});
assert.equal(second.cache.hits, 1, '相同指纹第二次应命中缓存');
assert.equal(second.cache.misses, 0);
assert.equal(stableStringify(second.results[0].result), stableStringify(first.results[0].result), '缓存结果应与首次一致');
assert.equal(second.results[0].cache.hit, true);
const refreshed = await runExperiment({...common, cache: true, refresh: true});
assert.equal(refreshed.cache.misses, 1, 'refresh 应强制重跑');
const changed = await runExperiment({...common, cache: true, params: {alpha: 2}});
assert.equal(changed.cache.misses, 1, '参数变化应绕过旧缓存');

fs.rmSync(tmpDir, {recursive: true, force: true});
console.log(JSON.stringify({
  ok: true,
  fingerprint: {same: f1.key.slice(0, 12), fileCount: f1.fileCount, cacheDirDefault: path.relative(ROOT, defaultCacheDir())},
  cache: {firstHits: first.cache.hits, secondHits: second.cache.hits, secondWallMs: second.wallMs, refreshMisses: refreshed.cache.misses},
}, null, 2));
console.log('experiment cache contracts passed');

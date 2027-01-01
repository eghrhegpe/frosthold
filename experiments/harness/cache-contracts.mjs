// 缓存与指纹契约测试：相同输入命中、参数/快照变化失效、强制刷新、显式数学契约依赖。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {computeFingerprint, defaultCacheDir, stableStringify, assertBuildFresh, harnessFiles, BUILD_ARTIFACT} from './fingerprint.mjs';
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
assertBuildFresh({force: true});
assert.ok(fs.existsSync(BUILD_ARTIFACT), '构建产物应存在');
const f1 = computeFingerprint(baseArgs);
const f2 = computeFingerprint({...baseArgs});
assert.equal(f1.key, f2.key, '相同输入必须得到相同指纹');
assert.equal(f1.category, 'industry-baseline');
assert.ok(f1.artifactHash, '保守指纹应包含构建产物哈希');
assert.ok(harnessFiles().some(f => f.endsWith(`${path.sep}runner.mjs`)), 'runner.mjs 必须进入运行时指纹');
assert.equal(f1.environment.node, process.version, '指纹应记录运行环境');

// 实际执行的构建产物内容变化必须失效（模拟旧产物/换产物，不触碰仓库构建文件）
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frosthold-fp-'));
const fakeArtifact = path.join(tmpDir, 'fake-build.html');
fs.writeFileSync(fakeArtifact, '<html>old artifact</html>');
const fArtifact = computeFingerprint({...baseArgs, artifactFile: fakeArtifact, checkBuildFresh: false});
assert.notEqual(fArtifact.key, f1.key, '构建产物内容变化必须失效');
assert.ok(fArtifact.artifactHash && fArtifact.artifactHash !== f1.artifactHash);
assert.throws(() => computeFingerprint({...baseArgs, artifactFile: path.join(tmpDir, 'missing.html'), checkBuildFresh: false}),
  /构建产物不存在/, '构建产物缺失应失败而不是产生不可信缓存');

const fParam = computeFingerprint({...baseArgs, params: {alpha: 2}});
assert.notEqual(fParam.key, f1.key, '参数变化必须失效');
const fSeed = computeFingerprint({...baseArgs, seed: 11});
assert.notEqual(fSeed.key, f1.key, '种子变化必须失效');
const fVar = computeFingerprint({...baseArgs, variant: 'logistics'});
assert.notEqual(fVar.key, f1.key, '变体变化必须失效');
const fDur = computeFingerprint({...baseArgs, duration: 6});
assert.notEqual(fDur.key, f1.key, '观察时长变化必须失效');

// 快照内容变化必须失效（临时复制一份修改 gameTime 的快照，不改仓库文件）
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

// 声明依赖缺失/通配符：不再抛错，回退全引擎保守指纹
const mMissing = computeFingerprint({category: 'math-contract', jobFile: job, dependencies: ['src/not-exist.js'], params: {k: 0.3}});
assert.ok(mMissing.dependencySet.startsWith('conservative:'), '缺失依赖应回退保守指纹');
assert.match(mMissing.fallbackReason || '', /不存在/);
assert.ok(mMissing.artifactHash, '保守回退应包含构建产物哈希');
assert.ok(mMissing.fileCount > m1.fileCount);
const mWildcard = computeFingerprint({category: 'math-contract', jobFile: job, dependencies: ['src/*.js'], params: {k: 0.3}});
assert.ok(mWildcard.dependencySet.startsWith('conservative:'), '通配符依赖应回退保守指纹');

// import 识别：副作用 import / export-from / 字面量动态 import / require 都应进入依赖
const depJob = path.join(tmpDir, 'import-job.mjs');
const depA = path.join(tmpDir, 'side.mjs');
const depB = path.join(tmpDir, 'reexport.mjs');
const depC = path.join(tmpDir, 'dynamic.mjs');
const depD = path.join(tmpDir, 'req.cjs');
fs.writeFileSync(depJob, "import './side.mjs';\nexport {x} from './reexport.mjs';\nconst c = await import('./dynamic.mjs');\nconst d = require('./req.cjs');\n");
for (const [f, text] of [[depA, 'export const a = 1;'], [depB, 'export const x = 1;'], [depC, 'export const c = 1;'], [depD, 'module.exports = {};']]) fs.writeFileSync(f, text);
const imp1 = computeFingerprint({category: 'industry-baseline', jobFile: depJob, checkBuildFresh: false, artifactFile: BUILD_ARTIFACT, params: {k: 1}});
fs.writeFileSync(depC, 'export const c = 2;');
const imp2 = computeFingerprint({category: 'industry-baseline', jobFile: depJob, checkBuildFresh: false, artifactFile: BUILD_ARTIFACT, params: {k: 1}});
assert.notEqual(imp2.key, imp1.key, '字面量动态 import 依赖内容变化必须失效');
fs.writeFileSync(depA, 'export const a = 2;');
const imp3 = computeFingerprint({category: 'industry-baseline', jobFile: depJob, checkBuildFresh: false, artifactFile: BUILD_ARTIFACT, params: {k: 1}});
assert.notEqual(imp3.key, imp2.key, '副作用 import 依赖内容变化必须失效');

// 无法静态解析的动态导入/文件读取：扩大哈希范围并标记原因
const dynJob = path.join(tmpDir, 'uncertain-job.mjs');
fs.writeFileSync(dynJob, "const p = './dynamic.mjs'; await import(p);\nconst fs = await import('node:fs'); fs.readFileSync(p);\n");
const uncertain = computeFingerprint({category: 'industry-baseline', jobFile: dynJob, checkBuildFresh: false, artifactFile: BUILD_ARTIFACT});
assert.match(uncertain.dependencySet, /broad-experiments\(uncertain-imports\)/);
assert.match(uncertain.fallbackReason || '', /动态导入或文件读取/);
assert.ok(uncertain.fileCount > f1.fileCount, '不确定依赖应扩大哈希范围');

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
assert.equal(second.results[0].timingSource, 'cache');
assert.ok(second.results[0].cache.readMs >= 0, '命中应记录本次缓存读取耗时');
assert.equal(second.results[0].cache.cachedTiming.runMs, first.results[0].runMs, '应保留历史计算耗时作为独立字段');
assert.equal(second.results[0].runMs, first.results[0].runMs);
assert.ok(first.results[0].timingSource === 'executed' && second.cache.readMs >= 0);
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

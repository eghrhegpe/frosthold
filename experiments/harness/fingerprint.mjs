// 实验依赖指纹：只对影响实验结果的输入做内容哈希，相同指纹复用历史结果，不明确时保守重跑。
// 三类结果：
//   math-contract      数学契约（公式/常量/配方）——只哈希声明的依赖文件 + 实验脚本自身及其本地 import；
//   industry-baseline  产业基准（净产出/运输工时）——引擎源码 + 构建产物 + harness/runner + 实验脚本 + 初始快照 + 参数；
//   economy-experiment 经营实验（多年人口/粮食/库存）——在产业基准基础上再包含策略/场景与参数。
// 如果 job 没有声明 category/dependencies、声明依赖无效或出现无法静态解析的动态导入/文件读取，一律保守回退。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const CACHE_SCHEMA = 2;
export const BUILD_ARTIFACT = path.join(REPO_ROOT, 'frosthold-threejs.html');

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sha256Text(s) { return sha256(Buffer.from(String(s), 'utf8')); }

function listFilesRecursive(dir, skipDirs = new Set()) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      out.push(...listFilesRecursive(p, skipDirs));
    } else if (entry.isFile()) out.push(p);
  }
  return out;
}

function rel(p) { return path.relative(REPO_ROOT, p).split(path.sep).join('/'); }

function hashFile(p) {
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error(`依赖文件不存在：${rel(p)}`);
  return sha256(fs.readFileSync(p));
}

export function engineFiles() {
  const files = [...listFilesRecursive(path.join(REPO_ROOT, 'src'))];
  const build = path.join(REPO_ROOT, 'build.mjs');
  if (fs.existsSync(build)) files.push(build);
  return files.sort();
}

// runner.mjs 决定执行语义（如何恢复快照、调用 setup/run/collect、传递参数），必须进入指纹。
export function harnessFiles() {
  const files = ['world.mjs', 'metrics.mjs', 'scenarios.mjs', 'fingerprint.mjs', 'runner.mjs']
    .map(f => path.join(HERE, f)).filter(f => fs.existsSync(f));
  const policy = path.join(REPO_ROOT, 'experiments', 'policy.mjs');
  if (fs.existsSync(policy)) files.push(policy);
  return files.sort();
}

// 保守范围：任何 experiments 下的代码/数据（除缓存和快照），用于动态导入/文件读取无法解析时。
function broadExperimentFiles() {
  return listFilesRecursive(path.join(REPO_ROOT, 'experiments'), new Set(['.experiment-cache', 'snapshots']))
    .filter(f => /\.(?:mjs|js|cjs|json|txt|csv)$/.test(f)).sort();
}

let _buildFresh = null;
// 确认磁盘上的构建产物存在且与 src/ 一致（调用 `node build.mjs --check`，不改写文件）。
export function assertBuildFresh({force = false} = {}) {
  if (!force && _buildFresh) return _buildFresh;
  if (!fs.existsSync(BUILD_ARTIFACT)) {
    throw new Error('构建产物 frosthold-threejs.html 不存在；请先运行 node build.mjs');
  }
  const r = spawnSync(process.execPath, ['build.mjs', '--check'], {cwd: REPO_ROOT, encoding: 'utf8'});
  if (r.status !== 0) {
    throw new Error('构建产物与 src/ 不一致，拒绝计算实验指纹（避免源码 B + 旧产物 A 的错误缓存）：' +
      (r.stderr || r.stdout || 'node build.mjs --check 失败').trim());
  }
  _buildFresh = {ok: true, artifact: BUILD_ARTIFACT};
  return _buildFresh;
}

// 递归收集 job（及其本地模块）的静态 import/export-from/副作用 import/字面量动态 import/require。
// 不自行实现完整 JS 分析器：遇到非字面量动态导入、require 或文件读取 API 时标记 uncertain，
// 由调用方扩大哈希范围（保守重跑），宁可多失效也不错误命中。
function localImportsOf(file, seen = new Set(), state = {uncertain: false, reasons: []}) {
  const abs = path.resolve(file);
  if (seen.has(abs) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return [];
  seen.add(abs);
  const text = fs.readFileSync(abs, 'utf8');
  const out = [];
  const specs = [];
  for (const re of [
    /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]) {
    for (const m of text.matchAll(re)) specs.push(m[1]);
  }
  const unresolvedDynamic = /\bimport\s*\(\s*(?!['"])|\brequire\s*\(\s*(?!['"])|\.readFile(?:Sync)?\s*\(|\bcreateReadStream\s*\(/.test(text);
  if (unresolvedDynamic) {
    state.uncertain = true;
    state.reasons.push(`动态导入或文件读取无法静态解析：${rel(abs)}`);
  }
  for (const spec of specs) {
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(abs), spec);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      state.uncertain = true;
      state.reasons.push(`本地依赖无法解析：${spec}（来自 ${rel(abs)}）`);
      continue;
    }
    if (target.startsWith(HERE)) continue; // harness 运行时已由 harnessFiles 覆盖
    if (target.endsWith(`${path.sep}policy.mjs`)) continue;
    out.push(target, ...localImportsOf(target, seen, state));
  }
  return out;
}

function resolveDeclaredDependencies(dependencies) {
  if (!Array.isArray(dependencies) || !dependencies.length) return {ok: false, reason: '未声明依赖，回退全引擎保守指纹'};
  const files = [];
  for (const d of dependencies) {
    if (typeof d !== 'string' || !d.trim() || d.includes('*')) {
      return {ok: false, reason: `依赖声明无效或不支持通配符：${String(d)}，回退全引擎保守指纹`};
    }
    const abs = path.resolve(REPO_ROOT, d);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return {ok: false, reason: `声明依赖不存在：${d}，回退全引擎保守指纹`};
    }
    files.push(abs);
  }
  return {ok: true, files};
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

export function normalizeCategory(category = 'economy-experiment') {
  if (!['math-contract', 'industry-baseline', 'economy-experiment'].includes(category)) {
    throw new Error(`未知实验分类 ${category}`);
  }
  return category;
}

export function computeFingerprint({
  category = 'economy-experiment',
  jobFile,
  dependencies = null,
  snapshotFile = null,
  params = {},
  seed = null,
  duration = null,
  variant = null,
  extra = {},
  artifactFile = null,
  checkBuildFresh = true,
} = {}) {
  const cat = normalizeCategory(category);
  const jobAbs = path.resolve(jobFile);
  if (!fs.existsSync(jobAbs)) throw new Error(`实验脚本不存在：${rel(jobAbs)}`);
  if (checkBuildFresh && !artifactFile) assertBuildFresh();
  const artifactAbs = artifactFile ? path.resolve(artifactFile) : BUILD_ARTIFACT;
  if (!fs.existsSync(artifactAbs)) throw new Error(`构建产物不存在：${rel(artifactAbs)}`);
  const environment = {node: process.version, platform: process.platform, arch: process.arch};
  const hashes = {};

  const importState = {uncertain: false, reasons: []};
  const jobImports = localImportsOf(jobAbs, new Set(), importState);

  const declared = resolveDeclaredDependencies(dependencies);
  let mode = 'conservative';
  let dependencySet = 'conservative:engine+artifact+harness+job+imports+snapshot';
  let fallbackReason = null;
  let artifactHash = null;

  if (cat === 'math-contract' && declared.ok && !importState.uncertain) {
    mode = 'declared';
    dependencySet = 'declared:' + [...dependencies].sort().join('|');
    for (const f of declared.files) hashes[rel(f)] = hashFile(f);
    hashes[rel(jobAbs)] = hashFile(jobAbs);
    for (const f of jobImports) hashes[rel(f)] = hashFile(f);
  } else {
    if (cat === 'math-contract' && !declared.ok) fallbackReason = declared.reason;
    if (cat === 'math-contract' && importState.uncertain) fallbackReason = importState.reasons.join('; ');
    for (const f of engineFiles()) hashes[rel(f)] = hashFile(f);
    for (const f of harnessFiles()) hashes[rel(f)] = hashFile(f);
    hashes[rel(jobAbs)] = hashFile(jobAbs);
    for (const f of jobImports) hashes[rel(f)] = hashFile(f);
    artifactHash = hashFile(artifactAbs);
    hashes['artifact:' + rel(artifactAbs)] = artifactHash;
    if (importState.uncertain) {
      for (const f of broadExperimentFiles()) if (!hashes[rel(f)]) hashes[rel(f)] = hashFile(f);
      dependencySet += '+broad-experiments(uncertain-imports)';
      fallbackReason = (fallbackReason ? fallbackReason + '; ' : '') + importState.reasons.join('; ');
    }
  }
  if (!hashes[rel(jobAbs)]) hashes[rel(jobAbs)] = hashFile(jobAbs);

  let snapshotHash = null;
  if (snapshotFile) {
    const abs = path.resolve(snapshotFile);
    if (!fs.existsSync(abs)) throw new Error(`快照文件不存在：${rel(abs)}`);
    snapshotHash = hashFile(abs);
    hashes['snapshot:' + rel(abs)] = snapshotHash;
  }

  const payload = {
    schema: CACHE_SCHEMA,
    category: cat,
    variant,
    seed,
    duration,
    params,
    extra,
    snapshotHash,
    environment,
    dependencySet,
    hashes,
  };
  const key = sha256Text(stableStringify(payload));
  return {
    key,
    schema: CACHE_SCHEMA,
    category: cat,
    dependencySet,
    fallbackReason,
    snapshotHash,
    artifactHash,
    environment,
    fileCount: Object.keys(hashes).length,
    params: {variant, seed, duration, params, extra},
  };
}

export function defaultCacheDir() {
  return process.env.FROSTHOLD_EXPERIMENT_CACHE || path.join(REPO_ROOT, 'experiments', '.experiment-cache');
}

export function cacheFilePath(key, cacheDir = defaultCacheDir()) {
  return path.join(cacheDir, key.slice(0, 2), key + '.json');
}

export function readCache(key, cacheDir = defaultCacheDir()) {
  const file = cacheFilePath(key, cacheDir);
  if (!fs.existsSync(file)) return null;
  try {
    const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (entry?.schema !== CACHE_SCHEMA || entry?.key !== key || !entry.result) return null;
    return entry;
  } catch { return null; }
}

export function writeCache(key, fingerprint, result, cacheDir = defaultCacheDir()) {
  const file = cacheFilePath(key, cacheDir);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = file + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({schema: CACHE_SCHEMA, key, fingerprint, result}, null, 2) + '\n');
  fs.renameSync(tmp, file); // 原子替换，避免并发读到半截文件
  return file;
}

export function jobCacheOptions(jobMod) {
  const c = jobMod?.cache || {};
  return {category: c.category || 'economy-experiment', dependencies: Array.isArray(c.dependencies) ? c.dependencies : null};
}

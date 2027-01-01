// 实验依赖指纹：只对影响实验结果的输入做内容哈希，相同指纹复用历史结果，不明确时保守重跑。
// 三类结果：
//   math-contract      数学契约（公式/常量/配方）——只哈希声明的依赖文件 + 实验脚本自身；
//   industry-baseline  产业基准（净产出/运输工时）——引擎相关源码 + 模拟脚本 + 初始快照 + 参数；
//   economy-experiment 经营实验（多年人口/粮食/库存）——在上述基础上再包含策略/场景与运行器。
// 如果 job 没有声明 category/dependencies，一律按 engine + 实验脚本 + harness + 快照 + 参数 + 种子做保守指纹。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const CACHE_SCHEMA = 1;

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sha256Text(s) { return sha256(Buffer.from(String(s), 'utf8')); }

function listFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(p));
    else if (entry.isFile()) out.push(p);
  }
  return out;
}

function rel(p) { return path.relative(REPO_ROOT, p).split(path.sep).join('/'); }

function hashFile(p) {
  if (!fs.existsSync(p)) throw new Error(`依赖文件不存在：${rel(p)}`);
  return sha256(fs.readFileSync(p));
}

function engineFiles() {
  const files = [...listFilesRecursive(path.join(REPO_ROOT, 'src'))];
  const build = path.join(REPO_ROOT, 'build.mjs');
  if (fs.existsSync(build)) files.push(build);
  return files.sort();
}

function harnessFiles() {
  // 只哈希真正影响模拟结果/场景恢复的运行时文件；runner/benchmark/report 改动不应让业务结果失效。
  const files = ['world.mjs', 'metrics.mjs', 'scenarios.mjs', 'fingerprint.mjs']
    .map(f => path.join(HERE, f)).filter(f => fs.existsSync(f));
  const policy = path.join(REPO_ROOT, 'experiments', 'policy.mjs');
  if (fs.existsSync(policy)) files.push(policy);
  return files.sort();
}

// 递归收集 job 自己 import 的本地模块（不追进 harness / policy，它们已被 harnessFiles 覆盖）。
function localImportsOf(file, seen = new Set()) {
  if (seen.has(file) || !fs.existsSync(file)) return [];
  seen.add(file);
  const text = fs.readFileSync(file, 'utf8');
  const out = [];
  for (const m of text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(target)) continue;
    if (target.startsWith(HERE)) continue;
    if (target.endsWith(`${path.sep}policy.mjs`)) continue;
    out.push(target, ...localImportsOf(target, seen));
  }
  return out;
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
} = {}) {
  const cat = normalizeCategory(category);
  const jobAbs = path.resolve(jobFile);
  if (!fs.existsSync(jobAbs)) throw new Error(`实验脚本不存在：${rel(jobAbs)}`);
  const hashes = {};

  if (cat === 'math-contract' && Array.isArray(dependencies) && dependencies.length) {
    // 只对声明依赖的公式/常量/脚本哈希；未声明则回退到全引擎保守指纹。
    for (const d of dependencies) {
      const abs = path.resolve(REPO_ROOT, d);
      if (abs.includes('*')) throw new Error('math-contract dependencies 不支持通配符，请列具体文件路径');
      hashes[rel(abs)] = hashFile(abs);
    }
  } else {
    for (const f of engineFiles()) hashes[rel(f)] = hashFile(f);
    for (const f of harnessFiles()) hashes[rel(f)] = hashFile(f);
    hashes[rel(jobAbs)] = hashFile(jobAbs);
    for (const f of localImportsOf(jobAbs)) hashes[rel(f)] = hashFile(f);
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
    dependencySet: cat === 'math-contract' && Array.isArray(dependencies) && dependencies.length
      ? 'declared:' + [...dependencies].sort().join('|') : 'conservative:engine+harness+job+imports+snapshot',
    hashes,
  };
  const key = sha256Text(stableStringify(payload));
  return {
    key,
    schema: CACHE_SCHEMA,
    category: cat,
    dependencySet: payload.dependencySet,
    snapshotHash,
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

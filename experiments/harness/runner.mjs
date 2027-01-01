// 统一经济实验运行器：读取 job 模块声明，按场景快照分叉参数变体，并支持多进程并行。
// 用法：
//   node experiments/harness/runner.mjs --job=experiments/smithy/refill-harness-demo.mjs \
//     --scenario=P30-industry --duration=120 --seeds=37 --jobs=2 --out=result.json
// job 模块导出：
//   export const defaults = {scenario, duration, seeds}
//   export function variants() -> [{name, boot?:{...}, setup?(world, ctx), run?(world, ctx)}]
//   export function collect(world, ctx) -> 对象（默认返回 world.metrics()）
// 每个 (variant, seed) 在独立进程内启动真实构建产物、恢复同一快照、再执行同一时长。
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createWorld} from './world.mjs';
import {loadScenario, scenarioPath} from './scenarios.mjs';
import {computeFingerprint, jobCacheOptions, readCache, writeCache, defaultCacheDir, assertBuildFresh} from './fingerprint.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_PREFIX = '__HARNESS_RESULT__';

function argsOf(argv) {
  const out = {};
  for (const a of argv) if (a.startsWith('--')) {
    const i = a.indexOf('=');
    out[a.slice(2, i < 0 ? undefined : i)] = i < 0 ? true : a.slice(i + 1);
  }
  return out;
}

async function runSingle(args) {
  const jobFile = path.resolve(ROOT, args.job);
  const job = await import(pathToFileURL(jobFile).href);
  const variants = typeof job.variants === 'function' ? job.variants() : job.variants;
  const variant = variants.find(v => v.name === args.variant);
  if (!variant) throw new Error(`未知变体 ${args.variant}`);
  const seed = Number(args.seed || job.defaults?.seeds?.[0] || 37);
  const scenario = args.scenario || job.defaults?.scenario || 'P30-industry';
  const duration = Number(args.duration ?? job.defaults?.duration ?? 120);
  const params = args.params ? JSON.parse(args.params) : {};
  assertBuildFresh();
  const t0 = performance.now();
  const world = createWorld({seed, ...(job.boot || {}), ...(variant.boot || {})});
  const snapshot = loadScenario(scenario, seed).snapshot;
  const tRestore = performance.now();
  world.restore(snapshot);
  const restoreMs = performance.now() - tRestore;
  if (variant.setup) await variant.setup(world, {params, scenario, duration, seed});
  const tRun = performance.now();
  if (variant.run) await variant.run(world, {params, scenario, duration, seed});
  else world.advance(duration, {onStep: job.onStep ? (i, t) => job.onStep(world, t, {params}) : null});
  const runMs = performance.now() - tRun;
  const result = job.collect ? await job.collect(world, {params, scenario, duration, seed, variant: variant.name})
    : world.metrics();
  return {
    variant: variant.name, seed, scenario, duration, params,
    restoreMs: Math.round(restoreMs * 10) / 10,
    runMs: Math.round(runMs * 10) / 10,
    wallMs: Math.round((performance.now() - t0) * 10) / 10,
    result,
  };
}

function spawnJob(jobArgs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', ...jobArgs], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', d => out += d);
    child.stderr.on('data', d => err += d);
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) return reject(new Error(`worker exit ${code}: ${err.slice(-2000)}`));
      const line = out.split('\n').find(l => l.startsWith(RESULT_PREFIX));
      if (!line) return reject(new Error(`worker 未返回结果：${out.slice(-500)} ${err.slice(-500)}`));
      resolve(JSON.parse(line.slice(RESULT_PREFIX.length)));
    });
  });
}

export async function runExperiment({
  job, scenario, duration, variants = null, seeds = null, jobs = 4, params = {}, out = null,
  cache = true, refresh = false, cacheDir = defaultCacheDir(),
}) {
  const jobFile = path.resolve(ROOT, job);
  const jobMod = await import(pathToFileURL(jobFile).href);
  const allVariants = typeof jobMod.variants === 'function' ? jobMod.variants() : jobMod.variants;
  const chosenVariants = variants?.length ? variants : allVariants.map(v => v.name);
  for (const name of chosenVariants) if (!allVariants.some(v => v.name === name)) throw new Error(`未知变体 ${name}`);
  const chosenSeeds = seeds?.length ? seeds : (jobMod.defaults?.seeds || [37]);
  const chosenScenario = scenario || jobMod.defaults?.scenario || 'P30-industry';
  const chosenDuration = duration ?? jobMod.defaults?.duration ?? 120;
  const cacheOpts = jobCacheOptions(jobMod);
  const tasks = [];
  for (const seed of chosenSeeds) for (const variant of chosenVariants) {
    const jobRel = path.relative(ROOT, jobFile);
    const snapFile = fs.existsSync(scenarioPath(chosenScenario, seed)) ? scenarioPath(chosenScenario, seed) : null;
    const fingerprint = computeFingerprint({
      category: cacheOpts.category,
      jobFile,
      dependencies: cacheOpts.dependencies,
      snapshotFile: snapFile,
      params,
      seed,
      duration: chosenDuration,
      variant,
      extra: {scenario: chosenScenario},
    });
    const args = ['--job=' + jobRel, '--scenario=' + chosenScenario,
      '--duration=' + chosenDuration, '--seed=' + seed, '--variant=' + variant,
      '--params=' + JSON.stringify(params)];
    tasks.push({args, fingerprint});
  }
  const started = performance.now();
  const results = [];
  let cacheHits = 0, cacheMisses = 0, cacheReadMs = 0;
  let cursor = 0;
  const round1 = v => Math.round(v * 10) / 10;
  async function worker() {
    while (cursor < tasks.length) {
      const i = cursor++;
      const {args, fingerprint} = tasks[i];
      if (cache && !refresh) {
        const readStart = performance.now();
        const hit = readCache(fingerprint.key, cacheDir);
        const readMs = round1(performance.now() - readStart);
        if (hit) {
          cacheHits++;
          cacheReadMs += readMs;
          results[i] = {
            ...hit.result,
            timingSource: 'cache',
            cache: {
              hit: true, key: fingerprint.key, readMs,
              cachedTiming: {restoreMs: hit.result.restoreMs, runMs: hit.result.runMs, wallMs: hit.result.wallMs},
            },
          };
          continue;
        }
      }
      const fresh = await spawnJob(args);
      if (cache) {
        writeCache(fingerprint.key, fingerprint, fresh, cacheDir);
        cacheMisses++;
      }
      results[i] = {...fresh, timingSource: 'executed', cache: cache ? {hit: false, key: fingerprint.key} : {enabled: false}};
    }
  }
  await Promise.all(Array.from({length: Math.max(1, Math.min(jobs, tasks.length))}, worker));
  const payload = {
    scenario: chosenScenario, duration: chosenDuration, variants: chosenVariants, seeds: chosenSeeds,
    jobs, cache: {enabled: cache, refresh: !!refresh, hits: cacheHits, misses: cacheMisses, readMs: round1(cacheReadMs), dir: cache ? path.relative(ROOT, cacheDir) : null},
    wallMs: Math.round((performance.now() - started) * 10) / 10, results,
  };
  if (out) {
    const abs = path.resolve(out);
    fs.mkdirSync(path.dirname(abs), {recursive: true});
    fs.writeFileSync(abs, JSON.stringify(payload, null, 2) + '\n');
  }
  return payload;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = argsOf(process.argv.slice(2));
  if (args.worker) {
    const res = await runSingle(args);
    console.log(RESULT_PREFIX + JSON.stringify(res));
  } else {
    if (!args.job) throw new Error('需要 --job=<模块路径>');
    const payload = await runExperiment({
      job: args.job, scenario: args.scenario, duration: args.duration == null ? undefined : Number(args.duration),
      variants: args.variants ? String(args.variants).split(',') : null,
      seeds: args.seeds ? String(args.seeds).split(',').map(Number) : null,
      jobs: args.jobs ? Number(args.jobs) : 4,
      params: args.params ? JSON.parse(args.params) : {},
      out: args.out || null,
      cache: !args['no-cache'],
      refresh: !!args.refresh,
      cacheDir: args.cacheDir ? path.resolve(ROOT, args.cacheDir) : defaultCacheDir(),
    });
    console.log(JSON.stringify(payload, null, 2));
  }
}

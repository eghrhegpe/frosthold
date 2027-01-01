// 标准经济场景快照：一次真实经营史建立基线，之后再从快照分叉参数实验。
// 场景由历史日程策略（experiments/policy.mjs）在 seed37 / 历史前沿夹具上合法经营得到；
// 不注入资源、不修改规则。快照文件可直接加载，也可用 `node experiments/harness/scenarios.mjs --build` 重建。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createWorld, loadSnapshotFile, saveSnapshotFile} from './world.mjs';
import {createHistoricalSchedulePolicy} from '../policy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SNAPSHOT_DIR = path.join(HERE, 'snapshots');
export const DEFAULT_SEED = 37;

export const SCENARIOS = Object.freeze({
  'P5-opening': {
    id: 'P5-opening', label: '初期生存（尚未建立矿冶）', seed: DEFAULT_SEED,
    build: ({sim, time}) => time >= 360,
    note: '第 1 年末/第 2 年初：有口粮、住宅与护林，尚无矿场/铁匠铺。',
  },
  'P10-smithy': {
    id: 'P10-smithy', label: '铁匠铺刚产出首件工具', seed: DEFAULT_SEED,
    build: ({sim, time}) => time >= 360 && sim.deliveries.tools >= 1
      && sim.buildings.some(b => b.type === 'blacksmith' && b.progress >= 1),
    note: '铁匠铺已完工且至少产出 1 件工具，用于锻造/补料/磨损的稳定产业分叉。',
  },
  'P30-industry': {
    id: 'P30-industry', label: '矿冶-工具产业链稳定运行', seed: DEFAULT_SEED,
    build: ({sim, time}) => time >= 1080 && sim.villagers.length >= 11
      && sim.deliveries.tools >= 6
      && sim.buildings.some(b => b.type === 'mine' && b.progress >= 1)
      && sim.buildings.some(b => b.type === 'blacksmith' && b.progress >= 1),
    note: '人口>=11、矿场与铁匠铺完工、累计工具>=6；按实际人口记录，不假定恰好 30 人。',
  },
  'P50-pressure': {
    id: 'P50-pressure', label: '运输与原料供应承压（待补）', seed: DEFAULT_SEED,
    build: null,
    note: '需能把聚落带到 30+ 人口的后期控制器；当前历史日程策略在 7 年内达不到，先保留接口不伪造快照。',
  },
});

export function scenarioPath(id, seed = SCENARIOS[id]?.seed ?? DEFAULT_SEED) {
  return path.join(SNAPSHOT_DIR, `${id}.seed${seed}.snapshot.json`);
}

export function loadScenario(id, seed = SCENARIOS[id]?.seed ?? DEFAULT_SEED) {
  const file = scenarioPath(id, seed);
  if (!fs.existsSync(file)) throw new Error(`缺少场景快照 ${file}；先运行 node experiments/harness/scenarios.mjs --build`);
  return {snapshot: loadSnapshotFile(file), metaFile: file.replace(/\.snapshot\.json$/, '.meta.json')};
}

export function listScenarioMeta() {
  return Object.values(SCENARIOS).map(s => {
    const metaFile = scenarioPath(s.id, s.seed).replace(/\.snapshot\.json$/, '.meta.json');
    return {
      id: s.id, label: s.label, seed: s.seed, note: s.note, available: fs.existsSync(scenarioPath(s.id, s.seed)),
      ...(fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {}),
    };
  });
}

export function buildScenarios({seed = DEFAULT_SEED, maxSeconds = 2520, outDir = SNAPSHOT_DIR} = {}) {
  const world = createWorld({seed, historicalFrontierFixture: true, tutorial: false});
  const {sim, api} = world;
  const policy = createHistoricalSchedulePolicy('base');
  const met = new Map();
  let lastLog = -999;
  const start = performance.now();
  const results = [];
  for (let tick = 0; tick < Math.round(maxSeconds / 0.05); tick++) {
    if (tick % 20 === 0) policy.step(api);
    sim.stepWorld(0.05);
    const time = sim.gameTime;
    for (const s of Object.values(SCENARIOS)) {
      if (!s.build || met.has(s.id)) continue;
      if (s.build({sim, api, time})) {
        const snapshot = world.capture();
        const meta = {
          id: s.id, label: s.label, seed, time: Math.round(time * 100) / 100,
          digest: world.digest(snapshot), pop: sim.villagers.length,
          policy: 'historicalSchedulePolicy:base',
          builtAt: new Date().toISOString(),
        };
        saveSnapshotFile(path.join(outDir, `${s.id}.seed${seed}.snapshot.json`), snapshot);
        fs.writeFileSync(path.join(outDir, `${s.id}.seed${seed}.meta.json`), JSON.stringify(meta, null, 2) + '\n');
        met.set(s.id, meta);
        results.push(meta);
      }
    }
    if (met.has('P5-opening') && met.has('P10-smithy') && met.has('P30-industry')) break;
    if (time - lastLog >= 360) {
      lastLog = time;
      console.error(`[scenarios] t=${time.toFixed(0)}s pop=${sim.villagers.length} wood=${sim.resources.wood.toFixed(1)} tools=${sim.deliveries.tools} (${((performance.now() - start) / 1000).toFixed(1)}s wall)`);
    }
  }
  if (!met.has('P30-industry')) {
    throw new Error(`P30-industry 在 ${maxSeconds}s 内未达成；已达成 ${[...met.keys()].join(',')}`);
  }
  return {seed, builtRuntimeSec: Math.round((performance.now() - start) / 100) / 10, built: results};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--build')) {
    const r = buildScenarios();
    console.log(JSON.stringify(r, null, 2));
  } else {
    console.log(JSON.stringify(listScenarioMeta(), null, 2));
  }
}

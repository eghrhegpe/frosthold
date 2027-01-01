// 解析 Node --cpu-prof 产物：按源码模块映射自耗时，并输出关键函数 inclusive 时间。
// 用法：node experiments/perf/summarize-cpu-profile.mjs --profile=/path/x.cpuprofile --out=/path/summary.json
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {listSourceModules, readSourceModule} from '../../tools/src-modules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const args = process.argv.slice(2);
const arg = (k) => args.find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
const profilePath = arg('profile');
if (!profilePath) throw new Error('missing --profile=');

function moduleRanges() {
  let ln = 0; const ranges = [];
  for (const f of listSourceModules(path.join(ROOT, 'src'))) {
    let t = readSourceModule(path.join(ROOT, 'src'), f).replace(/\r\n/g, '\n');
    if (!t.endsWith('\n')) t += '\n';
    const n = t.split('\n').length - 1;
    ranges.push({file: f, start: ln, end: ln + n});
    ln += n;
  }
  return {ranges, total: ln};
}

const RENDER_FNS = new Set(['syncVillagerInstance', 'commitVillagerInstances', 'syncBeds', 'syncDrops']);
const KEY_INCLUSIVE = ['stepWorld', 'stepVillagers', 'findPath', 'reachableApproach', 'gameApiObserve', 'gameApiExecute',
  'productionQueue', 'productionTargets', 'offerBuildingInputSupply', 'offerBuildingInputLot', 'buildingInputTotal',
  'buildingInputIncoming', 'firewoodHousingStock', 'firewoodProcessingReserve', 'oreSupplyState', 'forestRange',
  'p2ToolPosts', 'gameSnapshotClone', 'collectSaveData', 'syncVillagerInstance', 'commitVillagerInstances'];

export function summarizeProfile(profilePath) {
  const p = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
  const {ranges, total} = moduleRanges();
  const modAt = (line) => {
    const i = line - 1; // profile callFrame.lineNumber is 0-based
    if (i < 0 || i >= total) return '__appended_patch_or_hook__';
    for (const r of ranges) if (i >= r.start && i < r.end) return r.file;
    return '__unknown__';
  };
  function categoryOf(node) {
    const f = node.callFrame;
    const name = f.functionName || '(anonymous)';
    const url = f.url || '';
    if (name === '(garbage collector)') return 'gc';
    if (name === '(idle)') return 'idle';
    if (name === '(program)') return 'program_or_native';
    if (RENDER_FNS.has(name)) return 'render_sync';
    if (url.startsWith('file://')) {
      if (url.includes('/experiments/labor-ledger.mjs') || url.includes('/experiments/building-labor-ledger.mjs')) return 'ledger_observer';
      if (url.includes('/experiments/game-api.mjs')) return 'headless_stub';
      if (url.includes('/experiments/warehouse-experiment.mjs')) return 'experiment_probe';
      if (url.includes('/experiments/warehouse-prototype')) return 'warehouse_prototype';
      return 'other_external';
    }
    if (url.includes('tianyuan-game-module.js') || (!url && f.lineNumber >= 0)) {
      const mod = modAt(f.lineNumber + 1);
      if (mod === '40-pathfinding.js') return 'pathfinding';
      if (mod === '45-villager-ai.js') return 'villager_ai';
      if (mod === '50-world-step.js') return 'world_step';
      if (mod === '12c-building-buffers.js') return 'inventory_buffers';
      if (mod === '47-production-targets.js') return 'production_targets';
      if (mod === '61-game-api.js') return 'game_api';
      if (mod === '20-villagers.js') return 'villagers_core';
      if (mod === '12-p2-tools.js' || mod === '17-causal-ledger.js') return 'tools_ledger';
      if (mod === '16-fields.js') return 'farm_fields';
      if (mod === '00-scene.js' || mod === '10-defs-buildings.js') return 'scene_defs';
      if (mod === '62-game-snapshot.js') return 'game_snapshot';
      return 'mod:' + mod;
    }
    return 'node_internal_or_other';
  }
  const byId = new Map(p.nodes.map(n => [n.id, n]));
  const parent = new Map();
  for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const self = new Map(), byCat = new Map(), byMod = new Map();
  const inclusive = new Map();
  const dt = p.timeDeltas || [];
  let totalMs = 0;
  for (let i = 0; i < p.samples.length; i++) {
    const node = byId.get(p.samples[i]);
    if (!node) continue;
    const ms = (dt[i] || 0) / 1000;
    totalMs += ms;
    const f = node.callFrame;
    const name = f.functionName || '(anonymous)';
    self.set(name, (self.get(name) || 0) + ms);
    const cat = categoryOf(node);
    byCat.set(cat, (byCat.get(cat) || 0) + ms);
    const mod = (f.url || '').includes('tianyuan-game-module.js') || !f.url ? modAt(f.lineNumber + 1) : path.basename(f.url || '');
    byMod.set(mod, (byMod.get(mod) || 0) + ms);
    const seen = new Set();
    let cur = node.id;
    while (cur != null) {
      const n = byId.get(cur);
      const nm = n?.callFrame?.functionName || '(anonymous)';
      if (KEY_INCLUSIVE.includes(nm) && !seen.has(nm)) {
        seen.add(nm);
        inclusive.set(nm, (inclusive.get(nm) || 0) + ms);
      }
      cur = parent.get(cur);
    }
  }
  const sorted = (map, limit = 40) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([name, ms]) => ({name, ms: r1(ms), pct: r1(ms / totalMs * 100)}));
  function r1(v) { return Math.round(v * 10) / 10; }
  return {
    profile: path.basename(profilePath),
    nodes: p.nodes.length, samples: p.samples.length, sampledTotalMs: r1(totalMs),
    categories: sorted(byCat, 60),
    modules: sorted(byMod, 35),
    topSelf: sorted(self, 45),
    keyInclusive: Object.fromEntries(KEY_INCLUSIVE.map(k => [k, r1(inclusive.get(k) || 0)]).sort((a, b) => b[1] - a[1])),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = summarizeProfile(profilePath);
  const outFile = arg('out');
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify({file: outFile || null, samples: out.samples, sampledTotalMs: out.sampledTotalMs,
    categories: out.categories.slice(0, 14), keyInclusive: out.keyInclusive}, null, 2));
}

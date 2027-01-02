// 解析 Node --cpu-prof / Inspector Profiler 产物：
// 按源码模块映射自耗时、函数 self/inclusive、立即调用方 self、热点栈和 P1 派工阶段归因。
// 用法：
//   node experiments/perf/summarize-cpu-profile.mjs --profile=/path/x.cpuprofile \
//     --out=/path/summary.json [--analysis-out=/path/p1-analysis.json]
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
  let ln = 0;
  const ranges = [];
  const lines = [];
  for (const f of listSourceModules(path.join(ROOT, 'src'))) {
    let t = readSourceModule(path.join(ROOT, 'src'), f).replace(/\r\n/g, '\n');
    if (!t.endsWith('\n')) t += '\n';
    const moduleLines = t.split('\n').slice(0, -1);
    const n = moduleLines.length;
    ranges.push({file: f, start: ln, end: ln + n});
    lines.push(...moduleLines);
    ln += n;
  }
  return {ranges, total: ln, lines};
}

const RENDER_FNS = new Set(['syncVillagerInstance', 'commitVillagerInstances', 'syncBeds', 'syncDrops']);
const KEY_INCLUSIVE = [
  'stepWorld', 'stepVillagers', 'stepVillagersImpl', 'assignIdle', 'chooseIdleTask',
  'productionQueue', 'productionQueueImpl', 'productionCandidates', 'loadCounts',
  'productionTargets', 'offerBuildingInputSupply', 'offerBuildingInputLot', 'buildingInputTotal',
  'buildingInputIncoming', 'firewoodHousingStock', 'firewoodProcessingReserve', 'oreSupplyState',
  'forestRange', 'p2ToolPosts', 'gameSnapshotClone', 'collectSaveData',
  'syncVillagerInstance', 'commitVillagerInstances',
  'reachableApproach', 'reachableApproachPruned', 'reachableApproachLegacy', 'findPath',
  'buildingWorkerApproachPruned', 'buildingApproach', 'buildingLegacyApproach',
  'buildingAccessChoose', 'buildingAccessCells', 'buildingAccessRawCells',
  'workSpots', 'stationFreeFor', 'dispatchStationFree', 'freeStation',
  'assignProduction', 'sendVillager', 'markDispatchDirty', 'memoDispatchRead',
  'withTickDispatchCache', 'withDispatchReadCache',
  'lumberApproach', 'forestryCandidates', 'forestryPlan', 'forestTreeAllowed',
  'forestRange', 'forestTarget', 'forestLand', 'forestMatureIn', 'forestReservedIds',
  'ensureWorkStationIndex', 'resetWorkStationIndex', 'invalidateDispatchRoleCounts',
  'jobPriority', 'Array.sort'
];

const TASK_OFFER_NAMES = new Set([
  'food', 'mill', 'refill', 'supply', 'grain', 'field', 'urgent', 'haul',
  'construction', 'heating', 'production', 'road'
]);

// 最近边界归因：从叶子向根遇到的第一个具体阶段。各阶段仍可在 inclusive 中重叠，
// 因此这个分区只表示“最内层识别边界”，不是严格的互斥调用树成本拆分。
const NEAREST_PHASE_RULES = [
  {id: 'gc', test: f => f.name === '(garbage collector)'},
  {id: 'program_or_native', test: f => f.name === '(program)'},
  {id: 'queue_sort', test: (f, chain) => f.name === 'sort' && chain.some(x => ['productionQueueImpl', 'productionQueue'].includes(x.name))},
  {id: 'production_role_counts', names: ['loadCounts']},
  {id: 'production_candidates', names: ['productionCandidates']},
  {id: 'forestry_scan', names: ['forestryCandidates', 'forestryPlan', 'forestTreeAllowed', 'forestRange', 'forestTarget', 'forestLand', 'forestMatureIn', 'forestReservedIds', 'forestCandidateIndex']},
  {id: 'lumber_approach', names: ['lumberApproach']},
  {id: 'workstation_index', names: ['ensureWorkStationIndex', 'resetWorkStationIndex']},
  {id: 'reachable_dijkstra', names: ['reachableApproachPruned', 'reachableApproachLegacy', 'reachableApproach']},
  {id: 'find_path', names: ['findPath']},
  {id: 'entry_geometry', names: ['buildingAccessCells', 'buildingAccessRawCells', 'buildingAccessBoundaryCells']},
  {id: 'station_free', names: ['stationFreeFor', 'dispatchStationFree', 'freeStation']},
  {id: 'work_spots', names: ['workSpots']},
  {id: 'building_worker_pruned', names: ['buildingWorkerApproachPruned']},
  {id: 'building_approach', names: ['buildingApproach', 'buildingLegacyApproach', 'buildingAccessChoose', 'siteApproach']},
  {id: 'send_villager', names: ['sendVillager']},
  {id: 'assign_production', names: ['assignProduction']},
  {id: 'idle_task_offer', test: (f, chain) => chain.some(x => ['chooseIdleTask', 'assignIdle'].includes(x.name)) && TASK_OFFER_NAMES.has(f.name)},
  {id: 'assign_idle', names: ['assignIdle', 'chooseIdleTask']},
  {id: 'production_queue', names: ['productionQueueImpl', 'productionQueue']},
  {id: 'cache_dirty', names: ['markDispatchDirty']},
  // 不把整个 tick 缓存包装层当作最近边界：它的 inclusive 几乎覆盖整个 stepVillagers。
  // 缓存真实 self/inclusive 见 requestedSelf/keyInclusive。
  {id: 'step_villagers', names: ['stepVillagers', 'stepVillagersImpl']},
  {id: 'step_world_without_villagers', test: (f, chain) => chain.some(x => x.name === 'stepWorld') && !chain.some(x => ['stepVillagers', 'stepVillagersImpl'].includes(x.name))}
];

function r1(v) { return Math.round(v * 10) / 10; }
function pct(ms, total) { return total > 0 ? r1(ms / total * 100) : 0; }

export function summarizeProfile(profilePath, options = {}) {
  const p = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
  const {ranges, total, lines} = moduleRanges();
  const modAt = (line) => {
    const i = line - 1; // profile callFrame.lineNumber is 0-based
    if (i < 0 || i >= total) return '__appended_patch_or_hook__';
    for (const r of ranges) if (i >= r.start && i < r.end) return r.file;
    return '__unknown__';
  };
  function moduleOf(frame) {
    const url = frame.url || '';
    if (url.includes('tianyuan-game-module.js') || !url) return modAt(frame.lineNumber + 1);
    return path.basename(url);
  }
  function sourceSnippet(frame) {
    const url = frame.url || '';
    if (!(url.includes('tianyuan-game-module.js') || !url)) return null;
    const line = frame.lineNumber;
    if (!Number.isInteger(line) || line < 0 || line >= lines.length) return null;
    return lines[line].trim().slice(0, 180);
  }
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
      if (mod === '10b-building-access.js') return 'building_access';
      return 'mod:' + mod;
    }
    return 'node_internal_or_other';
  }

  const byId = new Map(p.nodes.map(n => [n.id, n]));
  const parent = new Map();
  for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);

  const self = new Map();
  const selfDetailed = new Map();
  const byCat = new Map();
  const byMod = new Map();
  const inclusive = new Map();
  const phaseInclusive = new Map();
  const nearestPhase = new Map();
  const callerSelf = new Map();
  const stackMap = new Map();
  const dt = p.timeDeltas || [];
  let totalMs = 0;
  let gcMs = 0, programMs = 0, idleMs = 0;

  function bump(map, key, ms) { map.set(key, (map.get(key) || 0) + ms); }
  function phaseMatch(rule, frame, chain) {
    const name = frame.functionName || frame.name || '(anonymous)';
    if (rule.names) return rule.names.includes(name);
    if (rule.test) return rule.test({...frame, name}, chain);
    return false;
  }

  for (let i = 0; i < p.samples.length; i++) {
    const node = byId.get(p.samples[i]);
    if (!node) continue;
    const ms = (dt[i] || 0) / 1000;
    totalMs += ms;

    const frame = node.callFrame;
    const name = frame.functionName || '(anonymous)';
    const mod = moduleOf(frame);
    const cat = categoryOf(node);
    bump(self, name, ms);
    bump(selfDetailed, `${mod}|${name}`, ms);
    bump(byCat, cat, ms);
    bump(byMod, mod, ms);
    if (cat === 'gc') gcMs += ms;
    if (cat === 'program_or_native') programMs += ms;
    if (cat === 'idle') idleMs += ms;

    // 根 -> 叶的完整节点链。
    const chain = [];
    let cur = node.id;
    while (cur != null) {
      const n = byId.get(cur);
      if (!n) break;
      chain.unshift({node: n, frame: n.callFrame, name: n.callFrame.functionName || '(anonymous)', mod: moduleOf(n.callFrame)});
      cur = parent.get(cur);
    }

    // inclusive：同一函数在递归栈中只计一次（与原实现一致）。
    const seen = new Set();
    const seenPhases = new Set();
    for (const item of chain) {
      if (KEY_INCLUSIVE.includes(item.name) && !seen.has(item.name)) {
        seen.add(item.name);
        bump(inclusive, item.name, ms);
      }
      for (const rule of NEAREST_PHASE_RULES) {
        if (phaseMatch(rule, item.frame, chain) && !seenPhases.has(rule.id)) {
          seenPhases.add(rule.id);
          bump(phaseInclusive, rule.id, ms);
        }
      }
    }

    // 最近边界：从叶子向上找第一个具体阶段。
    let nearestId = 'unmatched';
    for (let j = chain.length - 1; j >= 0; j--) {
      for (const rule of NEAREST_PHASE_RULES) {
        if (phaseMatch(rule, chain[j].frame, chain)) { nearestId = rule.id; break; }
      }
      if (nearestId !== 'unmatched') break;
    }
    bump(nearestPhase, nearestId, ms);

    // 立即调用方 -> 叶子函数的 self 时间。
    const leaf = chain.at(-1);
    const parentItem = chain.at(-2);
    const callerKey = `${parentItem?.name || '<root>'} -> ${leaf.name}`;
    bump(callerSelf, callerKey, ms);

    // 热点完整栈。只保留前 14 帧，避免采样里的深递归把 JSON 撑得过大。
    const stackKey = chain.slice(-14).map(x => x.name).join(' > ');
    let entry = stackMap.get(stackKey);
    if (!entry) {
      entry = {ms: 0, samples: 0, frames: chain.slice(-14).map(x => ({name: x.name, module: x.mod, line: x.frame.lineNumber + 1}))};
      stackMap.set(stackKey, entry);
    }
    entry.ms += ms;
    entry.samples++;
  }

  const sortedMap = (map, limit = 40, mapValue = () => ({})) => [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, ms]) => ({name, ms: r1(ms), pct: pct(ms, totalMs), ...mapValue(name, ms)}));

  const topSelf = sortedMap(self, 45);
  const topSelfDetailed = sortedMap(selfDetailed, 60, key => {
    const [module, ...rest] = key.split('|');
    return {module, functionName: rest.join('|')};
  });
  const topCallers = sortedMap(callerSelf, 40);
  const hotStacks = [...stackMap.values()].sort((a, b) => b.ms - a.ms).slice(0, 25)
    .map(x => ({ms: r1(x.ms), pct: pct(x.ms, totalMs), samples: x.samples, frames: x.frames}));

  const requestedSelf = {};
  for (const name of KEY_INCLUSIVE) requestedSelf[name] = r1(self.get(name) || 0);
  const requestedInclusive = Object.fromEntries(KEY_INCLUSIVE.map(k => [k, r1(inclusive.get(k) || 0)]).sort((a, b) => b[1] - a[1]));
  const phaseInclusiveOut = [...phaseInclusive.entries()].sort((a, b) => b[1] - a[1])
    .map(([id, ms]) => ({id, ms: r1(ms), pct: pct(ms, totalMs), note: 'any-stack inclusive coverage; overlaps with other phases'}));
  const nearestPhaseOut = [...nearestPhase.entries()].sort((a, b) => b[1] - a[1])
    .map(([id, ms]) => ({id, ms: r1(ms), pct: pct(ms, totalMs), note: id === 'unmatched' ? 'leaf samples without a requested boundary' : 'nearest recognized boundary; nested phases take precedence'}));

  return {
    profile: path.basename(profilePath),
    nodes: p.nodes.length,
    samples: p.samples.length,
    sampledTotalMs: r1(totalMs),
    sampling: {
      intervalUs: p.timeDeltas?.length ? Math.round((p.endTime - p.startTime) / p.samples.length) : null,
      startTime: p.startTime,
      endTime: p.endTime,
    },
    categories: sortedMap(byCat, 60),
    modules: sortedMap(byMod, 35),
    topSelf,
    topSelfDetailed,
    topCallers,
    hotStacks,
    requestedSelf,
    keyInclusive: requestedInclusive,
    phaseInclusive: phaseInclusiveOut,
    nearestPhase: nearestPhaseOut,
    gcMs: r1(gcMs),
    programMs: r1(programMs),
    idleMs: r1(idleMs),
    sourceSnippet,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const summary = summarizeProfile(profilePath);
  const outFile = arg('out');
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n');
  const analysisOut = arg('analysis-out');
  if (analysisOut) fs.writeFileSync(analysisOut, JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify({
    file: outFile || analysisOut || null,
    samples: summary.samples,
    sampledTotalMs: summary.sampledTotalMs,
    categories: summary.categories.slice(0, 14),
    modules: summary.modules.slice(0, 12),
    nearestPhase: summary.nearestPhase.slice(0, 18),
    keyInclusive: summary.keyInclusive,
  }, null, 2));
}

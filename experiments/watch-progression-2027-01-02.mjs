#!/usr/bin/env node
// 渐进式防御研究（2027-01-02）：只读源码审计 + 22×22 最小防御夹具单次狼袭配对实验 + 升级链原型。
// 不修改正式规则：纯木/高层哨塔参数只通过 bootGame 的 sourcePatch/experimentPatch 在沙箱里试验。
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bootGame } from './game-api.mjs';

const outArg = process.argv.find(a => a.startsWith('--out='));
const OUT = outArg ? outArg.slice(6) : null;

const TIERS = {
  none:  { label: '无塔',     range: 0,  dps: 0 },
  wood:  { label: '木质哨塔', range: 6,  dps: 1.5 },
  stone: { label: '石基哨塔', range: 9,  dps: 3 },
  high:  { label: '高层石塔', range: 12, dps: 3 },
};
const HP = 16, SPEED = 0.35, SPAWN_X = -10, BREACH_X = -1.2, SPAWN_Z = 0;
const PATH_SECONDS = Math.abs(SPAWN_X - BREACH_X) / SPEED;

// ---------- A. 源码事实核对（对构建产物做字符串断言，防止报告引用过期） ----------
function auditSource() {
  const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
  const facts = [
    ['wolf_spawn_fixed_target_center', 'const dx=0-raid.x,dz=0-raid.z'],
    ['wolf_speed', 'raid.x+=dx/d*dt*.35'],
    ['wolf_breach_distance', 'if(d<1.2){p2.food.consume(12,\'raid\')'],
    ['wolf_hp', 'raid={x:rx,z:0,hp:16,maxHp:16'],
    ['wolf_spawn_edge', 'const rx=-(HALF_W-1)'],
    ['raid_timer_150', 'raidTimer=150'],
    ['raid_interval_190', 'raidTimer=190'],
    ['watch_default_range_9', 'WATCH_RANGE_CELLS=9'],
    ['watch_default_dps_3', 'WATCH_DAMAGE_PER_SEC=3'],
    ['watch_has_no_upgrade_entry', 'watchUpgrade'],
  ];
  const res = {};
  for (const [key, needle] of facts) res[key] = key === 'watch_has_no_upgrade_entry' ? !html.includes(needle) : html.includes(needle);
  return res;
}

// ---------- B. 解析模型 ----------
function coverage(tier, tx, tz) {
  const { range: R, dps } = TIERS[tier];
  if (!R || !dps) return { range: R, dps, uptime: 0, damage: 0, killed: false, killTime: null, breach: true };
  const q = Math.sqrt(Math.max(0, R * R - tz * tz));
  const a = Math.max(SPAWN_X, tx - q), b = Math.min(BREACH_X, tx + q);
  const len = Math.max(0, b - a);
  const uptime = len / SPEED;
  const damage = uptime * dps;
  const killed = damage >= HP;
  const enterDelay = len > 0 ? Math.abs((tx - q) - SPAWN_X) / SPEED : null; // 相对出生；若出生即在射程则 0
  const startDelay = len > 0 ? Math.max(0, (a - SPAWN_X) / SPEED) : null;
  return {
    range: R, dps, coveredFromX: a, coveredToX: b, coveredUnits: r2(len),
    uptime: r2(uptime), damage: r2(damage), killed,
    killTimeFromSpawn: killed ? r2(startDelay + HP / dps) : null,
    breachTime: r2(PATH_SECONDS), marginHp: r2(HP - damage),
  };
}
function r2(v) { return Math.round(v * 100) / 100; }

function analytical() {
  const sites = [
    { id: 'west-approach', label: '西侧来路 (-4,0)', x: -4, z: 0 },
    { id: 'west-off5',     label: '来路北侧 (-4,5)', x: -4, z: 5 },
    { id: 'hall-off4',     label: '近议事厅侧翼 (0,4)', x: 0, z: 4 },
    { id: 'hall-off6',     label: '近议事厅外围 (0,6)', x: 0, z: 6 },
  ];
  const table = sites.map(s => ({
    ...s,
    tiers: Object.fromEntries(['none', 'wood', 'stone', 'high'].map(t => [t, coverage(t, s.x, s.z)])),
  }));
  // 每档的“击杀所需最短覆盖长度 / 最优站位下的最大离轴距离 / 部分伤害带宽度”
  const bounds = {};
  for (const tier of ['wood', 'stone', 'high']) {
    const { range: R, dps } = TIERS[tier];
    const needUnits = (HP / dps) * SPEED; // 需要覆盖的路径长度
    const halfNeed = needUnits / 2;
    const maxOffset = Math.sqrt(Math.max(0, R * R - halfNeed * halfNeed));
    bounds[tier] = {
      range: R, dps, killSeconds: r2(HP / dps), neededCoveredUnits: r2(needUnits),
      maxOffAxisForKill: r2(maxOffset),
      killBandWidth: r2(R - maxOffset),
      coverageArea: r2(Math.PI * R * R),
      coverageAreaRelative: tier === 'wood' ? 1 : r2((R / 6) ** 2),
    };
  }
  return {
    path: { spawnX: SPAWN_X, spawnZ: SPAWN_Z, breachX: BREACH_X, speed: SPEED, hp: HP, pathSeconds: r2(PATH_SECONDS) },
    sites: table,
    bounds,
  };
}

// ---------- C. 最小防御夹具 + 单次狼袭实际模拟 ----------
function placeWatchFixture(sim, x, z) {
  if (!sim.canPlace('watch', x, z, 0)) throw new Error(`watch site illegal: ${x},${z} (${sim.placeBlockReason?.('watch', x, z, 0)})`);
  if (!sim.placeBuilding('watch', x, z, 0, true, true)) throw new Error('placeBuilding failed');
  const b = sim.buildings[sim.buildings.length - 1];
  b.progress = 1; b.obstacles = []; b.stage = 'complete';
  return b;
}
function bootFixture({ tier = 'stone', towers = [{ tier: 'stone', x: -4, z: 0 }], upgradePatch = null, seed = 11 } = {}) {
  const opts = {};
  const upgradeSourcePatch = upgradePatch ? (src => {
    const anchor = 'const persistenceBootOK=load();';
    if (!src.includes(anchor)) throw new Error('persistence boot anchor missing');
    return src.replace(anchor, upgradePatch + '\n' + anchor);
  }) : null;
  if (upgradePatch) opts.sourcePatch = upgradeSourcePatch;
  // 仅对木塔/高层候选在沙箱内替换两个常量；石基塔直接使用当前生产常量 9/3。
  if (!upgradePatch) {
    const single = tier === 'wood' || tier === 'high' ? TIERS[tier] : null;
    if (single) {
      opts.sourcePatch = src => {
        const a = 'const WATCH_RANGE_CELLS=9,WATCH_DAMAGE_PER_SEC=3';
        if (!src.includes(a)) throw new Error('watch constant anchor missing');
        return src.replace(a, `const WATCH_RANGE_CELLS=${single.range},WATCH_DAMAGE_PER_SEC=${single.dps}`);
      };
    }
  }
  const g = bootGame(seed, opts);
  const sim = g.sim, api = g.api;
  // 最小夹具：清掉开局在建议事厅，仅保留可测试的哨塔/资源；资源仅用于夹具测量，不作为经济证据。
  for (const b of sim.buildings) { b.progress = 1; b.obstacles = []; b.stage = 'complete'; }
  sim.resources.food = 100;
  if (upgradePatch) {
    sim.resources.wood = 9; sim.resources.stone = 11;
  } else if (tier !== 'none') {
    for (const t of towers) placeWatchFixture(sim, t.x, t.z);
  }
  return { sim, api };
}
function runSingleRaid(sim, api) {
  sim.raidTimer = 0.1;
  const foodStart = sim.resources.food;
  let t = 0, spawnT = null, firstHit = null, minHp = HP, clearedByTower = false;
  const trace = [];
  while (t < 70) {
    sim.stepWorld(0.05); t += 0.05;
    if (sim.raid) {
      spawnT ??= t;
      if (sim.raid.hp < minHp) { minHp = sim.raid.hp; firstHit ??= t; }
    } else if (spawnT !== null) {
      const elapsed = t - spawnT;
      clearedByTower = elapsed < PATH_SECONDS - 0.5;
      if (trace.length < 4) trace.push({ t: r2(t), elapsed: r2(elapsed), minHp: r2(minHp) });
      return {
        outcome: clearedByTower ? 'killed' : 'breached',
        spawnT: r2(spawnT), endT: r2(t), elapsed: r2(elapsed),
        firstHitAfterSpawn: firstHit === null ? null : r2(firstHit - spawnT),
        minWolfHp: r2(minHp), foodStart: r2(foodStart), foodEnd: r2(sim.resources.food),
        foodLoss: r2(foodStart - sim.resources.food),
      };
    }
  }
  throw new Error('raid did not resolve in 70s');
}

const UPGRADE_PROTOTYPE_PATCH = `
// 研究原型：仅在实验沙箱中把哨塔接入既有 buildingUpgrades / 原址施工 / 变体注册表。
registerBuildingVariant('watch','stone',{label:'石基哨塔',upgradeOnly:true});
registerBuildingVariant('watch','high',{label:'高层石塔',upgradeOnly:true});
buildingDefs.watch.cost={wood:9};
buildingUpgrades.watch={action:'upgradeWatch',variant:'stone',label:'石基哨塔',stone:5,workLabel:'石基改造',duringWork:'施工期间维持木塔能力'};
buildingUpgrades.watchHigh={action:'upgradeWatchHigh',variant:'high',label:'高层石塔',stone:6,workLabel:'高层加建',duringWork:'施工期间维持石塔能力'};
buildingUpgradeActions.push('upgradeWatch','upgradeWatchHigh');
const __origBuildingUpgrade=buildingUpgrade;
buildingUpgrade=function(b){
 if(!b||b.removed||b.frontierCamp||!(b.progress>=1))return null;
 if(b.type==='watch')return !b.variant?buildingUpgrades.watch:b.variant==='stone'?buildingUpgrades.watchHigh:null;
 return __origBuildingUpgrade(b);
};
const __origUpgradeEffect=buildingUpgradeEffect;
buildingUpgradeEffect=function(up){
 if(up===buildingUpgrades.watch)return '射程 6 → 9 格，每秒伤害 1.5 → 3';
 if(up===buildingUpgrades.watchHigh)return '射程 9 → 12 格';
 return __origUpgradeEffect(up);
};
const __origUpgradeRows=buildingUpgradeRows;
buildingUpgradeRows=function(up){
 if(up===buildingUpgrades.watch)return [{label:'射程',from:'6',to:'9',unit:'格'},{label:'每秒伤害',from:'1.5',to:'3',unit:''}];
 if(up===buildingUpgrades.watchHigh)return [{label:'射程',from:'9',to:'12',unit:'格'}];
 return __origUpgradeRows(up);
};
watchTowersFire=function(dt){
 if(!raid)return;
 let dps=0;
 for(const tw of buildings){
  if(tw.type!=='watch'||tw.progress<1||tw.active===false)continue;
  const range=tw.variant==='high'?12:tw.variant==='stone'?9:6;
  const dmg=tw.variant==='stone'||tw.variant==='high'?3:1.5;
  if(Math.hypot(tw.x-raid.x,tw.z-raid.z)>range)continue;
  dps+=dmg;
  if(!raid.nextBolt||gameTime>=raid.nextBolt){raid.nextBolt=gameTime+.45;const line=acquireBoltLine(tw.x,heightAt(tw.x,tw.z)+2.6,tw.z,raid.x,heightAt(raid.x,raid.z)+.45,raid.z);effects.push({line,ttl:.18});}
 }
 if(dps>0){raid.hp-=dps*dt;if(raid.hp<=0){clearRaid();message('哨塔击退了狼群，聚落安全了！');}}
};
`;

function simulations() {
  const cases = [
    { id: 'none', label: '无塔', tier: 'none', towers: [] },
    { id: 'wood-west', label: '木塔·西侧来路', tier: 'wood', towers: [{ tier: 'wood', x: -4, z: 0 }] },
    { id: 'stone-west', label: '石基·西侧来路', tier: 'stone', towers: [{ tier: 'stone', x: -4, z: 0 }] },
    { id: 'high-west', label: '高层·西侧来路', tier: 'high', towers: [{ tier: 'high', x: -4, z: 0 }] },
    { id: 'wood-hall4', label: '木塔·近议事厅侧翼', tier: 'wood', towers: [{ tier: 'wood', x: 0, z: 4 }] },
    { id: 'stone-hall4', label: '石基·近议事厅侧翼', tier: 'stone', towers: [{ tier: 'stone', x: 0, z: 4 }] },
    { id: 'wood-hall6', label: '木塔·近议事厅外围', tier: 'wood', towers: [{ tier: 'wood', x: 0, z: 6 }] },
    { id: 'stone-hall6', label: '石基·近议事厅外围', tier: 'stone', towers: [{ tier: 'stone', x: 0, z: 6 }] },
    { id: 'high-hall6', label: '高层·近议事厅外围', tier: 'high', towers: [{ tier: 'high', x: 0, z: 6 }] },
    { id: 'wood-west-off5', label: '木塔·来路北侧5格', tier: 'wood', towers: [{ tier: 'wood', x: -4, z: 5 }] },
    { id: 'two-wood-hall4', label: '两座木塔·侧翼夹击', tier: 'wood', towers: [{ tier: 'wood', x: 0, z: 4 }, { tier: 'wood', x: 0, z: -4 }] },
  ];
  return cases.map(c => {
    const { sim } = bootFixture({ tier: c.tier, towers: c.towers });
    const r = runSingleRaid(sim);
    return { ...c, ...r };
  });
}

function upgradePrototype() {
  const upgradeSourcePatch = src => {
    const anchor = 'const persistenceBootOK=load();';
    if (!src.includes(anchor)) throw new Error('persistence boot anchor missing');
    return src.replace(anchor, UPGRADE_PROTOTYPE_PATCH + '\n' + anchor);
  };
  const { sim, api } = bootFixture({ upgradePatch: UPGRADE_PROTOTYPE_PATCH });
  const build = api.execute({ type: 'build', building: 'watch', x: 0, z: 6 });
  if (!build.ok) throw new Error('prototype build failed: ' + JSON.stringify(build));
  const w = sim.buildings.find(b => b.type === 'watch');
  let t = 0; while (t < 90 && w.progress < 1) { sim.stepWorld(0.05); t += 0.05; }
  const buildSeconds = r2(t);
  const stoneBefore = sim.resources.stone;
  const up1 = api.execute({ type: 'upgradeWatch', buildingId: w.id });
  let t1 = 0; while (t1 < 90 && w.upgradeProgress != null) { sim.stepWorld(0.05); t1 += 0.05; }
  const variantAfter1 = w.variant;
  const up2 = api.execute({ type: 'upgradeWatchHigh', buildingId: w.id });
  let t2 = 0; while (t2 < 90 && w.upgradeProgress != null) { sim.stepWorld(0.05); t2 += 0.05; }
  const variantAfter2 = w.variant;
  const foodBefore = sim.resources.food;
  const raid = runSingleRaid(sim, api);
  sim.save();
  const restored = bootGame(11, { nativeRaw: sim.savedRaw, sourcePatch: upgradeSourcePatch });
  const rw = restored.sim.buildings.find(b => b.type === 'watch');
  const maxed = restored.api.execute({ type: 'upgradeWatchHigh', buildingId: rw.id });
  return {
    buildOk: build.ok, buildResult: build.result,
    buildSeconds,
    tier1: { action: 'upgradeWatch', ok: up1.ok, stoneCost: up1.result?.stone ?? null, seconds: r2(t1), variantAfter: variantAfter1 },
    tier2: { action: 'upgradeWatchHigh', ok: up2.ok, stoneCost: up2.result?.stone ?? null, seconds: r2(t2), variantAfter: variantAfter2 },
    stoneBefore, stoneAfter: sim.resources.stone,
    highTowerAtHall6Raid: raid,
    persistedVariant: rw?.variant ?? null,
    maxedBlocked: maxed.code || maxed.reason || (maxed.ok ? 'ok' : 'blocked'),
  };
}

function copyCheck() {
  const g = bootGame(11);
  const row = g.sim.p2.pages.newBuild.find(r => r[0] === 'stonePit');
  const def = g.sim.buildingDefs.stonePit;
  return { rowCostText: row?.[2] ?? null, defWood: def.cost.wood, expectedText: `${def.cost.wood} 木材`, matches: row?.[2] === `${def.cost.wood} 木材` };
}

// ---------- 运行 ----------
const sourceFacts = auditSource();
const model = analytical();
const sims = simulations();
const upgrade = upgradePrototype();
const copy = copyCheck();
const result = {
  kind: 'watch-progression-study', base: '12bf47c', generatedAt: new Date().toISOString(),
  sourceFacts, model, simulations: sims, upgradePrototype: upgrade, copyCheck: copy,
  notes: [
    '最小防御夹具：22×22 seed=11，清掉在建议事厅并把口粮设为 100 仅用于测量狼袭结果，不代表经济可负担性。',
    '木塔/高层参数只通过实验沙箱 sourcePatch 替换 WATCH_RANGE_CELLS/WATCH_DAMAGE_PER_SEC；生产文件未改。',
    '升级链原型只在实验沙箱 experimentPatch 内接入 buildingUpgrades/变体注册表/原版施工，未写入生产代码。',
  ],
};
if (OUT) fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
console.log(JSON.stringify({
  sourceFacts,
  bounds: model.bounds,
  simulations: sims.map(s => ({ id: s.id, outcome: s.outcome, elapsed: s.elapsed, firstHitAfterSpawn: s.firstHitAfterSpawn, minWolfHp: s.minWolfHp, foodLoss: s.foodLoss })),
  upgrade: { buildOk: upgrade.buildOk, tier1: upgrade.tier1, tier2: upgrade.tier2, stoneBefore: upgrade.stoneBefore, stoneAfter: upgrade.stoneAfter, persistedVariant: upgrade.persistedVariant, maxedBlocked: upgrade.maxedBlocked, highRaidOutcome: upgrade.highTowerAtHall6Raid.outcome, highRaidElapsed: upgrade.highTowerAtHall6Raid.elapsed },
  copy,
}, null, 1));

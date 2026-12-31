// Phase 6 长期运行验证：同一 S/P/E 下自由经营与五年挑战入口成对跑 1/5/10 年，
// 逐 tick 检查资源与引用不变量，按季比较规范化投影，并在每年末做存读循环。
import { applyCommonConfig, makeCanonicalFixture, loadCanonicalFixture, projectSimulation, diffSnapshots } from './equivalence.mjs';

const YEAR_SECONDS = 360;
const DT = 0.05;
const TICKS_PER_YEAR = Math.round(YEAR_SECONDS / DT);
const PRODUCTION_TYPES = new Set(['lumber', 'woodcutter', 'gather', 'hunter', 'mill', 'mine', 'blacksmith', 'stonePit', 'tailor', 'bakery', 'market', 'tradingPost', 'school']);
const RES_KEYS = ['food', 'flour', 'wood', 'stone', 'firewood', 'ore', 'tools', 'rawGrain', 'leather', 'clothes'];

function findSpot(sim, type, rot = 0) {
  for (let r = 0; r <= 11; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
    if (sim.canPlace(type, dx, dz, rot) === true) return [dx, dz];
  }
  return null;
}

function placePair(free, chal, type, rot = 0) {
  const spot = findSpot(free, type, rot);
  if (!spot) return { ok: false, type, reason: 'no-spot' };
  if (!free.canPlace(type, spot[0], spot[1], rot) || !chal.canPlace(type, spot[0], spot[1], rot)) return { ok: false, type, reason: 'place-block' };
  const a = free.placeBuilding(type, spot[0], spot[1], rot, false, true);
  const b = chal.placeBuilding(type, spot[0], spot[1], rot, false, true);
  return { ok: !!a && !!b, type, x: spot[0], z: spot[1] };
}

function makeLongRunChecker(sim) {
  const seen = {
    deliveriesDown: 0, badState: null, stuck: null, jobOnRemoved: null, badPos: null,
    outOfRange: null, capBust: 0, ledger: null, refs: null, foodTypes: null,
    winterEmpty: null, idleTooLong: null, unfilledTooLong: null,
  };
  const stuck = new Map(), idleSince = new Map(), idleMax = new Map(), unfilledSince = new Map(), unfilledMax = new Map();
  let prevDeliv = null;
  const maxStuck = { idle: 1e9, toPickup: 90, toWork: 90, working: 1e9, toBuild: 90, building: 1e9, clearingSite: 1e9, toSupply: 90, toSite: 90, return: 90, toRock: 90, workingRock: 1e9 };
  const valid = new Set(['idle', 'toPickup', 'toWork', 'working', 'toBuild', 'building', 'clearingSite', 'toSupply', 'toSite', 'return', 'toRock', 'workingRock']);
  const inBuildings = (list, b) => !!b && list.includes(b) && !b.removed;

  function tick() {
    const now = sim.gameTime;
    for (const k of RES_KEYS) {
      const v = sim.resources[k];
      if (typeof v === 'number' && (!Number.isFinite(v) || v < -1e-9)) seen.outOfRange = `${k}=${v} @${now.toFixed(2)}`;
    }
    // 面粉总账 = 全村库存 + 建筑本地缓存；在途补料批次另加（从库存扣出但尚未入缓存）。
    const flourInLots = sim.groundLots.reduce((n, l) => n + ((l.kind === 'flour' || l.foodKind === 'flour') ? (Number(l.amount) || 0) : 0), 0);
    const totalFlour = (sim.p2?.flour?.total ? sim.p2.flour.total() : (Number(sim.resources.flour) || 0)) + flourInLots;
    if (sim.resources.food + totalFlour > sim.foodCap() + 1e-6) seen.capBust++;
    if (sim.villagers.length > sim.popCap()) seen.outOfRange = `pop ${sim.villagers.length}>${sim.popCap()}`;
    if (sim.resources.foodTypes) {
      const t = sim.resources.foodTypes, sum = Object.values(t).reduce((s, v) => s + (Number(v) || 0), 0);
      if (Object.values(t).some(v => !Number.isFinite(v) || v < -1e-9) || Math.abs(sum - sim.resources.food) > 0.02)
        seen.foodTypes = `sum=${sum.toFixed(3)} food=${sim.resources.food.toFixed(3)} @${now.toFixed(2)}`;
    }
    const d = sim.deliveries;
    if (prevDeliv) for (const k of new Set([...Object.keys(prevDeliv), ...Object.keys(d)]))
      if ((d[k] || 0) < (prevDeliv[k] || 0) - 1e-9) seen.deliveriesDown++;
    prevDeliv = { ...d };
    if (sim.p2?.woodPolicy?.available && sim.p2?.reservedWood) {
      const avail = sim.p2.woodPolicy.available(), committed = sim.p2.reservedWood(), reserve = sim.p2.woodPolicy.playerReserve?.() ?? 0;
      if (![avail, committed, reserve].every(Number.isFinite) || avail < -1e-7 || committed < -1e-7 || reserve < -1e-7 || committed + reserve > sim.resources.wood + 1e-6)
        seen.ledger = `wood avail=${avail} committed=${committed} reserve=${reserve} wood=${sim.resources.wood} @${now.toFixed(2)}`;
    }
    const lotSet = new Set(sim.groundLots), vSet = new Set(sim.villagers), bSet = new Set(sim.buildings);
    for (const l of sim.groundLots) {
      if (!Number.isFinite(l.amount) || l.amount < -1e-9) seen.ledger = `lot amount ${l.amount} kind=${l.kind} @${now.toFixed(2)}`;
      if (l.reserved != null && (!Number.isFinite(l.reserved) || l.reserved < -1e-9 || l.reserved > l.amount + 1e-6)) seen.ledger = `lot reserved ${l.reserved}/${l.amount} @${now.toFixed(2)}`;
      if (l.worker && (!vSet.has(l.worker) || (l.worker.lot && l.worker.lot !== l))) seen.refs = `lot worker mismatch @${now.toFixed(2)}`;
      if (l.store && typeof l.store === 'object' && !bSet.has(l.store)) seen.refs = `lot store stale @${now.toFixed(2)}`;
      if (l.mill && !bSet.has(l.mill)) seen.refs = `lot mill stale @${now.toFixed(2)}`;
      if (l.dest && typeof l.dest === 'object' && !bSet.has(l.dest)) seen.refs = `lot dest stale @${now.toFixed(2)}`;
    }
    for (const b of sim.buildings) {
      if (!(b.progress >= 0 && b.progress <= 1)) seen.outOfRange = `progress ${b.progress}`;
      if (b.removed) seen.jobOnRemoved = `removed building still in list (${b.type})`;
      if (b.progress < 1 && (b.materialsDelivered != null || b.materialsInTransit != null)) {
        const req = b.materialsRequired || 0, del = b.materialsDelivered || 0, tr = b.materialsInTransit || 0;
        if (![req, del, tr].every(Number.isFinite) || del < -1e-7 || tr < -1e-7 || del + tr > req + 1e-6)
          seen.ledger = `site materials ${b.type} del=${del} tr=${tr} req=${req} @${now.toFixed(2)}`;
      }
      for (const w of b.workers || []) if (!vSet.has(w)) seen.refs = `building ${b.type} stale worker @${now.toFixed(2)}`;
      for (const w of b.deliveryWorkers || []) if (!vSet.has(w)) seen.refs = `building ${b.type} stale deliveryWorker @${now.toFixed(2)}`;
      // 建筑本地原料缓存：非负有限，且不超过该类建筑缓存容量规格；木材/矿石/皮革只能从全村库存搬入本地。
      if (b.inputs && typeof b.inputs === 'object') {
        const spec = sim.p2?.buildingBuffers?.[b.type];
        for (const [k, v] of Object.entries(b.inputs)) {
          if (!Number.isFinite(Number(v)) || Number(v) < -1e-9) seen.ledger = `inputs ${b.type}.${k}=${v} @${now.toFixed(2)}`;
          const cap = (k === 'firewood' && typeof sim.residentialFuelCapacity === 'function' && typeof sim.isResidentialHeatBuilding === 'function' && sim.isResidentialHeatBuilding(b))
            ? sim.residentialFuelCapacity(b) : (spec && spec.key === k ? spec.capacity : null);
          if (cap != null && Number(v) > cap + 1e-6) seen.ledger = `inputs ${b.type}.${k}=${v}>${cap} @${now.toFixed(2)}`;
        }
      }
      // 完工、启用且当前确实有岗位需求的生产建筑长期无工人，同时村里有可派工的空闲村民。
      // jobLimit 已吸收目标停产/原料不足/工位已满等合法停产（例如面粉缓冲满时水磨释放磨工）。
      const wantsStaff = typeof sim.jobLimit === 'function' ? sim.jobLimit(b) > 0 : (b.staffLimit || 0) > 0;
      if (PRODUCTION_TYPES.has(b.type) && b.progress >= 1 && b.active !== false && wantsStaff) {
        const working = sim.villagers.some(v => v.job === b && (v.state === 'working' || v.state === 'toWork'));
        const hasIdle = sim.villagers.some(v => v.state === 'idle' && (v.readyAt || 0) <= now);
        if (!working && hasIdle) {
          const s = unfilledSince.get(b) ?? now;
          unfilledSince.set(b, s);
          const dur = now - s; unfilledMax.set(b, Math.max(unfilledMax.get(b) || 0, dur));
          if (dur > 360 && !seen.unfilledTooLong) seen.unfilledTooLong = `${b.type}@${b.x},${b.z} empty ${dur.toFixed(0)}s @${now.toFixed(1)}`;
        } else unfilledSince.set(b, now);
      }
    }
    for (const v of sim.villagers) {
      if (!valid.has(v.state)) seen.badState = v.state;
      if (!Number.isFinite(v.x) || !Number.isFinite(v.z) || Math.abs(v.x) > 11.5 || Math.abs(v.z) > 11.5) seen.badPos = [v.x, v.z];
      if (v.carry && (!Number.isFinite(v.carryAmount) || v.carryAmount < -1e-9)) seen.ledger = `carry ${v.carry}=${v.carryAmount} @${now.toFixed(2)}`;
      const st = stuck.get(v);
      if (!st || st.state !== v.state) stuck.set(v, { state: v.state, since: now });
      else if (now - st.since > (maxStuck[v.state] ?? 90)) seen.stuck = `${v.state} for ${(now - st.since).toFixed(1)}s @${now.toFixed(1)}`;
      if (v.job && !inBuildings(sim.buildings, v.job)) seen.jobOnRemoved = `villager job stale ${v.job.type}`;
      if (v.post && !inBuildings(sim.buildings, v.post)) seen.refs = `villager post stale @${now.toFixed(2)}`;
      if (v.farmPost && !inBuildings(sim.buildings, v.farmPost)) seen.refs = `villager farmPost stale @${now.toFixed(2)}`;
      if (v.lot && (!lotSet.has(v.lot) || (v.lot.worker && v.lot.worker !== v))) seen.refs = `villager lot stale @${now.toFixed(2)}`;
      if (v.state === 'idle' && (v.readyAt || 0) <= now) {
        const s = idleSince.get(v) ?? now; idleSince.set(v, s);
        const dur = now - s; idleMax.set(v, Math.max(idleMax.get(v) || 0, dur));
        if (dur > 360 && !seen.idleTooLong) seen.idleTooLong = `idle ${dur.toFixed(0)}s @${now.toFixed(1)}`;
      } else idleSince.set(v, now);
    }
    const heatPool = typeof sim.firewoodHousingStock === 'function' ? sim.firewoodHousingStock() : sim.resources.firewood;
    if (sim.seasonIndex === 3 && sim.villagers.length > 0 && (sim.resources.food <= 1e-6 || heatPool <= 1e-6) && !seen.winterEmpty)
      seen.winterEmpty = `food=${sim.resources.food.toFixed(2)} firewoodPool=${heatPool.toFixed(2)} (全村 ${sim.resources.firewood.toFixed(2)}) @${now.toFixed(1)}`;
  }

  function refsOk() {
    const vSet = new Set(sim.villagers), bSet = new Set(sim.buildings), lotSet = new Set(sim.groundLots);
    for (const v of sim.villagers) {
      if (v.job && (!bSet.has(v.job) || v.job.removed)) return `v.job stale`;
      if (v.post && (!bSet.has(v.post) || v.post.removed)) return `v.post stale`;
      if (v.farmPost && (!bSet.has(v.farmPost) || v.farmPost.removed)) return `v.farmPost stale`;
      if (v.lot && (!lotSet.has(v.lot) || (v.lot.worker && v.lot.worker !== v))) return `v.lot stale`;
    }
    for (const b of sim.buildings) {
      for (const w of b.workers || []) if (!vSet.has(w)) return `b.workers stale`;
      for (const w of b.deliveryWorkers || []) if (!vSet.has(w)) return `b.deliveryWorkers stale`;
    }
    for (const l of sim.groundLots) {
      if (l.worker && !vSet.has(l.worker)) return `lot.worker stale`;
      if (l.store && typeof l.store === 'object' && !bSet.has(l.store)) return `lot.store stale`;
      if (l.mill && !bSet.has(l.mill)) return `lot.mill stale`;
      if (l.dest && typeof l.dest === 'object' && !bSet.has(l.dest)) return `lot.dest stale`;
    }
    return '';
  }

  return { tick, refsOk, seen, idleMax, unfilledMax };
}

function clean(seen) {
  return !seen.deliveriesDown && !seen.badState && !seen.stuck && !seen.jobOnRemoved && !seen.badPos
    && !seen.outOfRange && !seen.capBust && !seen.ledger && !seen.refs && !seen.foodTypes
    && !seen.winterEmpty && !seen.idleTooLong && !seen.unfilledTooLong;
}

function runScale(boot, years, seed) {
  const free = boot(seed), chal = boot(seed, true);
  applyCommonConfig(free); applyCommonConfig(chal);
  const fixture = makeCanonicalFixture(free);
  loadCanonicalFixture(free, fixture, seed ^ 0x9e3779b9);
  loadCanonicalFixture(chal, fixture, seed ^ 0x9e3779b9);
  const built = [];
  for (const type of ['gather', 'woodcutter', 'mill', 'bakery', 'house', 'house', 'granary']) {
    const r = placePair(free, chal, type, type === 'mill' ? 0 : 0);
    built.push(r);
  }
  const fCheck = makeLongRunChecker(free), cCheck = makeLongRunChecker(chal);
  const diffs = [], loadDiffs = [];
  let ticks = 0, appliedQuota = 0;
  const winterMin = { food: Infinity, firewood: Infinity };
  const totalTicks = years * TICKS_PER_YEAR;
  for (let i = 0; i < totalTicks; i++) {
    const t = free.gameTime;
    const yearIndex = Math.floor((t + 1e-9) / YEAR_SECONDS);
    // 每年春天给统一调度队列发 1 个名额；两入口同时收到同一事件。
    if (t >= yearIndex * YEAR_SECONDS + 2 - 1e-9 && (free.scenarioRun.quota || 0) === 0 && appliedQuota <= yearIndex && free.villagers.length < free.popCap()) {
      for (const s of [free, chal]) { s.scenarioRun.quota = 1; s.scenarioRun.quotaYear = s.year; }
      appliedQuota = yearIndex + 1;
    }
    free.stepWorld(DT); chal.stepWorld(DT); ticks++;
    fCheck.tick(); cCheck.tick();
    if (Math.abs(free.gameTime - chal.gameTime) > 1e-9) diffs.push({ label: 'time', a: free.gameTime, b: chal.gameTime });
    // 规范化投影每 10 秒（以及每年末存读时）比对一次；逐 tick 的不变量由上面的 checker 覆盖。
    if ((i + 1) % 200 === 0) {
      const d = diffSnapshots(projectSimulation(free), projectSimulation(chal));
      if (d.length && diffs.length < 12) diffs.push({ label: `LIVE@${free.gameTime.toFixed(2)}`, pairs: d.slice(0, 4) });
    }
    if (free.seasonIndex === 3 && free.villagers.length > 0) {
      winterMin.food = Math.min(winterMin.food, free.resources.food);
      winterMin.firewood = Math.min(winterMin.firewood, typeof free.firewoodHousingStock === 'function' ? free.firewoodHousingStock() : free.resources.firewood);
    }
    // 每年末做存档读档，检查引用重绑与读档后继续模拟一致。
    if ((i + 1) % TICKS_PER_YEAR === 0) {
      const savedRng = free.rngState;
      free.save(); chal.save();
      free.load(); chal.load();
      free.rngState = savedRng; chal.rngState = savedRng;
      const rf = fCheck.refsOk(), rc = cCheck.refsOk();
      if (rf || rc) loadDiffs.push({ label: `year${yearIndex + 1}-refs`, free: rf, chal: rc });
      // 存档会把在途批次的 reserved 规范为重算值，所以本轮只要求两入口读回后投影一致、
      // 引用全部重绑到当前对象，并继续后续年份保持等价；不把 reserved 归一化当成状态丢失。
      const after = projectSimulation(free), afterC = projectSimulation(chal);
      const pairDiff = diffSnapshots(after, afterC);
      if (pairDiff.length && loadDiffs.length < 12) loadDiffs.push({ label: `year${yearIndex + 1}-pair-after-load`, pairs: pairDiff.slice(0, 4) });
      fCheck.tick(); cCheck.tick();
    }
  }
  if (!free.villagers.length) diffs.push({ label: 'population-extinct' });
  const snapFree = projectSimulation(free), snapChal = projectSimulation(chal);
  const finalDiff = diffSnapshots(snapFree, snapChal);
  if (finalDiff.length) diffs.push({ label: 'final', pairs: finalDiff.slice(0, 6) });
  const idleMax = Math.max(0, ...[...fCheck.idleMax.values(), ...cCheck.idleMax.values()]);
  const unfilledMax = Math.max(0, ...[...fCheck.unfilledMax.values(), ...cCheck.unfilledMax.values()]);
  return {
    years, seed, ticks, built, diffs, loadDiffs,
    freeSeen: fCheck.seen, chalSeen: cCheck.seen,
    freeClean: clean(fCheck.seen), chalClean: clean(cCheck.seen),
    idleMax, unfilledMax, winterMin,
    final: {
      time: free.gameTime, year: free.year, season: free.seasonIndex + 1,
      pop: free.villagers.length, popCap: free.popCap(), food: +free.resources.food.toFixed(2),
      wood: +free.resources.wood.toFixed(2), firewood: +free.resources.firewood.toFixed(2),
      stone: +free.resources.stone.toFixed(2), rawGrain: +(free.resources.rawGrain || 0).toFixed(2),
      tools: +free.resources.tools.toFixed(2), buildings: free.buildings.length, lots: free.groundLots.length,
      deliveries: Object.fromEntries(Object.entries(free.deliveries).map(([k, v]) => [k, +v.toFixed(2)])),
    },
  };
}

export function run(boot, check, args) {
  const opt = k => { const a = args.find(x => x.startsWith(`--${k}=`)); return a ? a.split('=')[1] : null; };
  const yearsList = (opt('years') || '1,5,10').split(',').map(Number).filter(n => Number.isFinite(n) && n > 0);
  const seed = Number(opt('seed') || 12345) >>> 0;
  const only = opt('only');
  const names = { 1: 'short', 5: 'medium', 10: 'long' };
  const results = [];
  for (const years of yearsList) {
    if (only && !only.split(',').includes(String(years))) continue;
    const started = Date.now();
    const r = runScale(boot, years, seed);
    r.elapsedMs = Date.now() - started;
    results.push(r);
    const tag = names[years] || `${years}y`;
    const ok = r.freeClean && r.chalClean && r.diffs.length === 0 && r.loadDiffs.length === 0
      && r.final.pop > 0 && r.built.every(b => b.ok);
    check(`T62 ${tag}（${years}年）成对长期运行：逐tick资源/引用/状态不变量、逐季跨场景投影、每年末存读重绑均通过`,
      ok, {
        years, seed, ticks: r.ticks, elapsedMs: r.elapsedMs,
        built: r.built.map(b => b.ok ? `${b.type}@${b.x},${b.z}` : `${b.type}:${b.reason}`),
        freeClean: r.freeClean, chalClean: r.chalClean,
        freeSeen: r.freeSeen, chalSeen: r.chalSeen,
        diffs: r.diffs.slice(0, 3), loadDiffs: r.loadDiffs.slice(0, 3),
        idleMax: +r.idleMax.toFixed(1), unfilledMax: +r.unfilledMax.toFixed(1),
        winterMin: { food: +r.winterMin.food.toFixed(2), firewood: +r.winterMin.firewood.toFixed(2) },
        final: r.final,
      });
  }
  console.log('LONGRUN-SUMMARY', JSON.stringify(results.map(r => ({
    years: r.years, elapsedMs: r.elapsedMs, freeClean: r.freeClean, chalClean: r.chalClean,
    diffs: r.diffs.length, loadDiffs: r.loadDiffs.length, final: r.final,
  }))));
  return results.every(r => r.freeClean && r.chalClean && r.diffs.length === 0 && r.loadDiffs.length === 0 && r.final.pop > 0);
}

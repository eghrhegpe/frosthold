// 长期等价验证：直接启动自由经营与附加五年挑战任务的两个真实入口，成对跑 1/5/10 年，
// 不覆盖政策、不借存档、不用共享夹具；逐 tick 检查不变量，定期比较核心投影并在每年末各自存读循环。
import { projectSimulation, diffSnapshots, normalizePersistence } from './equivalence.mjs';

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
    // 面粉总账唯一口径：p2.flour.total() = 全村库存 + 建筑本地缓存 + 送往建筑的在途补料批次。
    // 这里只额外计入未绑定目的地的地面面粉批次（磨粉成品/掉落/拆除退回），不能把所有面粉批次
    // 再加一遍，否则 dest 在途批次会被重复统计，容量门禁失真。
    const looseFlourInLots = sim.groundLots.reduce((n, l) => n + (((l.kind === 'flour' || l.foodKind === 'flour') && !l.dest) ? (Number(l.amount) || 0) : 0), 0);
    const totalFlour = (sim.p2?.flour?.total ? sim.p2.flour.total() : (Number(sim.resources.flour) || 0)) + looseFlourInLots;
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

function* runScales(boot, yearsList, seed) {
  const started = Date.now();
  // 真入口：只依赖种子与默认世界创建，挑战入口只是多附着一个观察任务。
  const free = boot(seed), chal = boot(seed, true);
  // 真入口从默认聚落开局（28 木/28 石），按真实资源积累逐座放置；
  // 两入口每 tick 同步尝试同一待建队列，谁先攒够材料谁先开工，不注入任何资源或夹具。
  const built = ['gather', 'woodcutter', 'house', 'mill', 'granary', 'house', 'bakery'].map(type => ({ type, ok: false }));
  const tryPlace = () => {
    for (const item of built) {
      if (item.ok) continue;
      const r = placePair(free, chal, item.type, 0);
      if (r.ok) Object.assign(item, r);
      else if (r.reason) item.reason = r.reason;
    }
  };
  tryPlace();
  const fCheck = makeLongRunChecker(free), cCheck = makeLongRunChecker(chal);
  const diffs = [], loadDiffs = [];
  let ticks = 0;
  const winterMin = { food: Infinity, firewood: Infinity };
  const totalTicks = Math.ceil(yearsList.at(-1) * TICKS_PER_YEAR);
  let checkpoint = 0;
  for (let i = 0; i < totalTicks; i++) {
    const t = free.gameTime;
    const yearIndex = Math.floor((t + 1e-9) / YEAR_SECONDS);
    free.stepWorld(DT); chal.stepWorld(DT); ticks++;
    if (i % 20 === 0) tryPlace();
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
    // 每年末做存档读档：分别验证每个入口自身的 RNG 恢复与存前/读后状态守恒，再检查两入口读回后仍等价。
    // 读档前故意打乱内存 RNG，确保 load() 真的从存档恢复了 rngState，而不是因为变量没变而假通过。
    if ((i + 1) % TICKS_PER_YEAR === 0) {
      const beforeFree = projectSimulation(free), beforeC = projectSimulation(chal);
      const rngFree = free.rngState, rngC = chal.rngState;
      free.save(); chal.save();
      const rawFree = JSON.parse(free.savedRaw), rawC = JSON.parse(chal.savedRaw);
      if (rawFree.rngState !== rngFree || rawC.rngState !== rngC) {
        loadDiffs.push({ label: `year${yearIndex + 1}-rng-saved`, free: [rngFree, rawFree.rngState], chal: [rngC, rawC.rngState] });
      }
      const poison = v => ((v ^ 0x5bd1e995) >>> 0) === v ? (v + 1) >>> 0 : (v ^ 0x5bd1e995) >>> 0;
      free.rngState = poison(rngFree); chal.rngState = poison(rngC);
      free.load(); chal.load();
      if (free.rngState !== rngFree || chal.rngState !== rngC) {
        loadDiffs.push({ label: `year${yearIndex + 1}-rng-load`, free: [rngFree, free.rngState], chal: [rngC, chal.rngState] });
      }
      const rf = fCheck.refsOk(), rc = cCheck.refsOk();
      if (rf || rc) loadDiffs.push({ label: `year${yearIndex + 1}-refs`, free: rf, chal: rc });
      const selfFree = diffSnapshots(normalizePersistence(beforeFree), normalizePersistence(projectSimulation(free)));
      const selfC = diffSnapshots(normalizePersistence(beforeC), normalizePersistence(projectSimulation(chal)));
      if (selfFree.length && loadDiffs.length < 12) loadDiffs.push({ label: `year${yearIndex + 1}-self-free`, pairs: selfFree.slice(0, 4) });
      if (selfC.length && loadDiffs.length < 12) loadDiffs.push({ label: `year${yearIndex + 1}-self-chal`, pairs: selfC.slice(0, 4) });
      // 存档会把在途批次的 reserved 规范为重算值；normalizePersistence 只归一化该派生缓存与年鉴 UI 标记，
      // 其余字段必须逐项守恒。两入口读回后投影也仍需一致。
      const after = projectSimulation(free), afterC = projectSimulation(chal);
      const pairDiff = diffSnapshots(after, afterC);
      if (pairDiff.length && loadDiffs.length < 12) loadDiffs.push({ label: `year${yearIndex + 1}-pair-after-load`, pairs: pairDiff.slice(0, 4) });
      fCheck.tick(); cCheck.tick();
    }
    // Read-only final observations belong to this horizon only. The live
    // checker and earlier receipts must not be changed by later years.
    while (checkpoint < yearsList.length && ticks >= Math.ceil(yearsList[checkpoint] * TICKS_PER_YEAR)) {
      const years = yearsList[checkpoint++];
      const finalDiffs = structuredClone(diffs);
      if (!free.villagers.length) finalDiffs.push({ label: 'population-extinct' });
      const snapFree = projectSimulation(free), snapChal = projectSimulation(chal);
      const finalDiff = diffSnapshots(snapFree, snapChal);
      if (finalDiff.length) finalDiffs.push({ label: 'final', pairs: finalDiff.slice(0, 6) });
      const idleMax = Math.max(0, ...[...fCheck.idleMax.values(), ...cCheck.idleMax.values()]);
      const unfilledMax = Math.max(0, ...[...fCheck.unfilledMax.values(), ...cCheck.unfilledMax.values()]);
      const result = {
        years, seed, ticks,
        built: structuredClone(built), diffs: finalDiffs, loadDiffs: structuredClone(loadDiffs),
        freeSeen: structuredClone(fCheck.seen), chalSeen: structuredClone(cCheck.seen),
        freeClean: clean(fCheck.seen), chalClean: clean(cCheck.seen),
        idleMax, unfilledMax, winterMin: { ...winterMin },
        final: {
          time: free.gameTime, year: free.year, season: free.seasonIndex + 1,
          pop: free.villagers.length, popCap: free.popCap(), food: +free.resources.food.toFixed(2),
          wood: +free.resources.wood.toFixed(2), firewood: +free.resources.firewood.toFixed(2),
          stone: +free.resources.stone.toFixed(2), rawGrain: +(free.resources.rawGrain || 0).toFixed(2),
          tools: +free.resources.tools.toFixed(2), buildings: free.buildings.length, lots: free.groundLots.length,
          deliveries: Object.fromEntries(Object.entries(free.deliveries).map(([k, v]) => [k, +v.toFixed(2)])),
        },
      };
      result.elapsedMs = Date.now() - started;
      yield result;
    }
  }
}

export function run(boot, check, args) {
  const opt = k => { const a = args.find(x => x.startsWith(`--${k}=`)); return a ? a.split('=')[1] : null; };
  const yearsList = (opt('years') || '1,5,10').split(',').map(Number).filter(n => Number.isFinite(n) && n > 0);
  const seed = Number(opt('seed') || 12345) >>> 0;
  const only = opt('only');
  const names = { 1: 'short', 5: 'medium', 10: 'long' };
  const results = [];
  const chosen = yearsList.filter(years => !only || only.split(',').includes(String(years)));
  // A nonascending/custom list retains its original fresh-run semantics.
  // Ascending horizons share only the exact deterministic prefix, each still
  // receiving the original final checks and the cumulative elapsed time.
  const ascending = !only && chosen.every((years, i) => i === 0 || years > chosen[i - 1]);
  const batches = ascending ? [chosen] : chosen.map(years => [years]);
  for (const batch of batches.filter(b => b.length)) for (const r of runScales(boot, batch, seed)) {
    const years = r.years;
    results.push(r);
    const tag = names[years] || `${years}y`;
    // 默认聚落资源有限，允许后续建筑在观察窗口内继续攒材料（列表记录已建成尝试）；
    // 至少前两座（采集小屋、劈柴场）必须在开局建成，后续建筑能建则建，不强注入材料。
    const ok = r.freeClean && r.chalClean && r.diffs.length === 0 && r.loadDiffs.length === 0
      && r.final.pop > 0 && r.built.slice(0, 2).every(b => b.ok);
    check(`T62 ${tag}（${years}年）成对长期运行：逐tick资源/引用/状态不变量、逐季跨场景投影、每年末独立存读 RNG/状态守恒与重绑均通过`,
      ok, {
        years, seed, ticks: r.ticks, elapsedMs: r.elapsedMs,
        built: r.built.map(b => b.ok ? `${b.type}@${b.x},${b.z}` : `${b.type}:待建(${b.reason || '材料积累中'})`),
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

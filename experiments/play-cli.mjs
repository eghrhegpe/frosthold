// 给 CLI / AI 用的步进式游玩与决策工具：无头加载构建产物里的真实游戏模块，不依赖浏览器渲染。
// 用法：
//   node experiments/play-cli.mjs --file state.json init [--seed=11]
//   node experiments/play-cli.mjs --file state.json status
//   node experiments/play-cli.mjs --file state.json step 360
//   node experiments/play-cli.mjs --file state.json spots house
//   node experiments/play-cli.mjs --file state.json build gather
//   node experiments/play-cli.mjs --file state.json build house 4 -1
// 状态文件保存「种子 + 动作账本（build/step）+ 原生存档快照」；每条命令先按账本确定性重放到当前步，再执行新动作。
// 这样分段步进与连续运行逐位一致，不依赖原生存档中未保存的村民瞬态。
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');
const argv = process.argv.slice(2);
const fileIdx = argv.indexOf('--file');
const file = fileIdx >= 0 ? argv[fileIdx + 1] : null;
const rest = argv.filter((a, i) => i !== fileIdx && i !== fileIdx + 1);
const seedArg = rest.find(a => a.startsWith('--seed='));
const seed = seedArg ? Number(seedArg.slice(7)) : 11;
const cmd = rest.find(a => !a.startsWith('--'));
const cmdArgs = rest.filter((a, i) => a !== cmd && !a.startsWith('--'));
const dt = 0.05;

function makeStub() {
  const target = function () {};
  return new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
      if (p in t) return t[p];
      const v = makeStub(); t[p] = v; return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); }, construct() { return makeStub(); }, has() { return true; },
  });
}

const HOOK = `
globalThis.__sim = {
  get resources(){return resources}, get buildings(){return buildings}, get villagers(){return villagers},
  get grid(){return grid}, get deliveries(){return deliveries}, get gameTime(){return gameTime},
  get year(){return year}, get seasonIndex(){return seasonIndex}, get seasonTime(){return seasonTime},
  get p2(){return p2}, get groundLots(){return groundLots}, get popCap(){return popCap}, get foodCap(){return foodCap},
  get savedRaw(){return localStorage.getItem(saveSlot)}, set savedRaw(v){localStorage.setItem(saveSlot,v)},
  save, load, placeBuilding, canPlace, placeBlockReason, buildingShortage, footprintCells, stepWorld,
  totalGrain, totalFlour, readyWorker, roleWorkers, jobLimit, productionTargets,
};`;

function boot(randomSeed) {
  let rs = randomSeed >>> 0;
  const math = Object.create(Math);
  math.random = () => { rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0; return rs / 4294967296; };
  const els = new Map(), store = new Map();
  const location = { search: '', pathname: '/', hash: '', reload() {} };
  const doc = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; }, querySelector() { return null; },
    createElement() { return makeStub(); }, addEventListener() {}, body: makeStub(),
  };
  const sandbox = {
    console, Math: math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }), innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location, history: { replaceState(_s, _t, url) { const q = String(url).split('#')[0]; location.search = q.includes('?') ? q.slice(q.indexOf('?')) : ''; } },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document: doc, THREE: makeStub(), OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.__getRngState = () => rs;
  sandbox.__setRngState = v => { rs = v >>> 0; };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'frosthold-module.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

function firstLegal(sim, type) {
  for (const centralOnly of [true, false]) {
    for (const t of sim.grid) {
      if (t.type === 'water' || t.build) continue;
      if (centralOnly && (Math.abs(t.wx) > 4 || Math.abs(t.wz) > 4)) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (sim.canPlace(type, x, z, 0)) return [x, z];
    }
  }
  return null;
}

function allLegal(sim, type, n = 5) {
  const out = [];
  for (const centralOnly of [true, false]) {
    for (const t of sim.grid) {
      if (t.type === 'water' || t.build) continue;
      if (centralOnly && (Math.abs(t.wx) > 4 || Math.abs(t.wz) > 4)) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (sim.canPlace(type, x, z, 0)) out.push([x, z]);
      if (out.length >= n) return out;
    }
  }
  return out;
}

function readState() {
  if (!file || !fs.existsSync(file)) throw new Error('状态文件不存在；先执行 init（需要 --file <state.json>）');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeState(sim, state, cmdLine) {
  sim.save();
  state.snapshot = JSON.parse(sim.savedRaw);
  if (cmdLine) {
    state.history = state.history || [];
    state.history.push({ at: +sim.gameTime.toFixed(2), cmd: cmdLine });
    if (state.history.length > 200) state.history = state.history.slice(-200);
  }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}

function replay(sim, state) {
  for (const a of state.actions || []) {
    if (a.type === 'build') {
      if (!sim.placeBuilding(a.building, a.x, a.z, a.rot || 0)) return false;
    } else if (a.type === 'step') {
      const ticks = Math.round(a.seconds / dt);
      for (let i = 0; i < ticks; i++) sim.stepWorld(dt);
    }
  }
  return true;
}

function loadSim(state) {
  const sim = boot(state.seed ?? 11);
  if (!replay(sim, state)) throw new Error('动作账本回放失败');
  return sim;
}

function status(sim) {
  const r = sim.resources || {};
  const jobs = {};
  for (const v of sim.villagers) { const k = v.job?.type || '未派工'; jobs[k] = (jobs[k] || 0) + 1; }
  const blds = {};
  for (const b of sim.buildings) {
    const k = b.type;
    blds[k] = blds[k] || { total: 0, done: 0, building: 0 };
    blds[k].total++;
    if (b.progress >= 1) blds[k].done++; else blds[k].building++;
  }
  return {
    time: +sim.gameTime.toFixed(1), year: sim.year, season: ['春', '夏', '秋', '冬'][sim.seasonIndex], seasonTime: +sim.seasonTime.toFixed(1),
    pop: sim.villagers.length, popCap: sim.popCap(),
    resources: {
      food: +(r.food ?? 0).toFixed(1), grain: +sim.totalGrain().toFixed(1), flour: +sim.totalFlour().toFixed(1),
      wood: +(r.wood ?? 0).toFixed(1), stone: +(r.stone ?? 0).toFixed(1), firewood: +(r.firewood ?? 0).toFixed(1),
      tools: +(r.tools ?? 0).toFixed(1), ore: +(r.ore ?? 0).toFixed(1), health: Math.round(r.health ?? 85), happiness: Math.round(r.happiness ?? 85),
    },
    foodCap: sim.foodCap(), firewoodTarget: +(sim.p2.fuelCover?.target?.() ?? 0).toFixed(1),
    groundLots: sim.groundLots.length, buildings: blds, jobs,
  };
}

if (!cmd || cmd === 'help' || !file) {
  console.log(`用法: node experiments/play-cli.mjs --file <state.json> <command> [args]\n命令:\n  init [--seed=11]          新建真实游戏存档并写入状态文件\n  status                    查看当前真实状态（JSON）\n  step <秒>                 以 0.05s 步长推进游戏时间并自动存档\n  spots <type> [n]          列出 n 个当前合法选址\n  build <type> [x z [rot]]  下单建造；省略坐标时自动选第一个合法点\n  history                   查看操作历史\n  reset                     删除状态文件`);
  process.exit(cmd && file ? 0 : 1);
}

if (cmd === 'reset') {
  if (fs.existsSync(file)) fs.unlinkSync(file);
  console.log(JSON.stringify({ ok: true, removed: file }));
  process.exit(0);
}

if (cmd === 'init') {
  const sim = boot(seed);
  const state = { format: 'tianyuan-play-cli-v1', seed, actions: [], history: [] };
  writeState(sim, state, 'init');
  console.log(JSON.stringify({ ok: true, file, seed, status: status(sim) }, null, 2));
  process.exit(0);
}

const state = readState();
const sim = loadSim(state);

if (cmd === 'status') {
  console.log(JSON.stringify({ ok: true, status: status(sim) }, null, 2));
} else if (cmd === 'history') {
  console.log(JSON.stringify(state.history || [], null, 2));
} else if (cmd === 'spots') {
  const type = cmdArgs[0];
  if (!type) throw new Error('spots 需要建筑类型');
  console.log(JSON.stringify({ ok: true, type, spots: allLegal(sim, type, Number(cmdArgs[1] || 5)) }, null, 2));
} else if (cmd === 'build') {
  const type = cmdArgs[0];
  if (!type) throw new Error('build 需要建筑类型');
  let x = Number(cmdArgs[1]), z = Number(cmdArgs[2]), rot = Number(cmdArgs[3] || 0);
  if (!Number.isFinite(x) || !Number.isFinite(z) || cmdArgs.length < 3) {
    const spot = firstLegal(sim, type);
    if (!spot) throw new Error(`没有找到 ${type} 的合法空地`);
    [x, z] = spot; rot = 0;
  }
  const legal = sim.canPlace(type, x, z, rot);
  const reason = legal ? '' : (sim.placeBlockReason(type, x, z, rot) || '位置不可用');
  let shortage = '';
  let ok = false;
  if (legal) {
    // 让真实 placeBuilding 自己校验材料并扣费；失败时给出游戏返回的 shortage 原因。
    ok = !!sim.placeBuilding(type, x, z, rot);
    if (!ok) shortage = '材料不足或游戏拒绝下单';
  }
  if (ok) {
    state.actions.push({ type: 'build', building: type, x, z, rot });
    writeState(sim, state, `build ${type} ${x} ${z} ${rot}`);
  }
  console.log(JSON.stringify({ ok, type, x, z, rot, reason: reason || shortage, status: status(sim) }, null, 2));
  if (!ok) process.exitCode = 2;
} else if (cmd === 'step') {
  const seconds = Number(cmdArgs[0]);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('step 需要正数秒数');
  const ticks = Math.round(seconds / dt);
  for (let i = 0; i < ticks; i++) sim.stepWorld(dt);
  state.actions.push({ type: 'step', seconds: ticks * dt });
  writeState(sim, state, `step ${seconds}`);
  console.log(JSON.stringify({ ok: true, advanced: +(ticks * dt).toFixed(2), status: status(sim) }, null, 2));
} else {
  throw new Error('未知命令: ' + cmd);
}

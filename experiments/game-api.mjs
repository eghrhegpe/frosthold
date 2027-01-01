// Node 无头宿主：加载构建产物里的真实游戏模块，并暴露核心 GameAPI（observe/legalActions/execute/advance/explain）。
// 浏览器里同一个 GameAPI 由 src/61-game-api.js 挂到 globalThis；这里只负责提供 DOM/Three 的最小桩，不实现任何玩法规则。
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');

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
  get api(){return globalThis.GameAPI},
  get resources(){return resources}, get buildings(){return buildings}, get villagers(){return villagers},
  get grid(){return grid}, get deliveries(){return deliveries}, get gameTime(){return gameTime},
  get year(){return year}, get seasonIndex(){return seasonIndex}, get seasonTime(){return seasonTime},
  get p2(){return p2}, get groundLots(){return groundLots}, get popCap(){return popCap}, get foodCap(){return foodCap},
  get savedRaw(){return localStorage.getItem(saveSlot)},
  get saveSlot(){return saveSlot},
  save, load, placeBuilding, canPlace, placeBlockReason, buildingShortage, footprintCells, stepWorld,
  totalGrain, totalFlour, readyWorker, roleWorkers, jobLimit, productionTargets, adjustStaff, plantedTreeSlot,
  get rotation(){return rotation}, set rotation(v){rotation=v},
  getSiteWorkState, indexSiteClearing, clearingQuote, queueClearJob, get excavations(){return excavations},
  plotRectangle, plantRectangle, pave, roadLand, get roadJobs(){return roadJobs},
};`;

export function bootGame(seed = 11) {
  const worldSeed = Number.isFinite(Number(seed)) ? (Number(seed) >>> 0) : 11;
  const els = new Map(), store = new Map();
  const location = { search: `?new=1&seed=${worldSeed}`, pathname: '/', hash: '', reload() {} };
  const doc = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; }, querySelector() { return null; },
    createElement() { return makeStub(); }, addEventListener() {}, body: makeStub(),
  };
  let rngState = worldSeed >>> 0;
  const math = Object.create(Math);
  math.random = () => { rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0; return rngState / 4294967296; };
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
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'tianyuan-game-module.js' }).runInContext(sandbox);
  const sim = sandbox.__sim;
  if (!sim || !sim.api) throw new Error('构建产物中未找到 GameAPI；请先执行 node build.mjs');
  return { sim, api: sim.api, snapshot: sandbox.GameSnapshot, worldSeed };
}

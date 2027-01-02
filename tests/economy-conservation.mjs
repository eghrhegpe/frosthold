// 食物 / 面粉 / 木柴 / 工具 / 衣物统一守恒测试（只读测试，不修改生产代码）。
// 运行：node build.mjs && npm run test:economy:quick（短事务检查）
// 全量：node tests/economy-conservation.mjs（短事务 + 原五年逐tick审计）
// 调度器已经选择短事务时：--long-only（只跑仍独立启动的五年 EC3）；--plan 不启动世界。
//
// 总量口径（与 tests/material-conservation.mjs 的木材/矿石/皮革互补）：
//   快照由 experiments/economy-accounting.mjs 的 snap() 从原始字段独立求和（不读生产统计聚合）：
//   即食食物 F = resources.food + 磨坊机内/在途原粮 millGrain
//               + 尚未绑定磨坊的即食批次（foodKind 存在且非 flour，且 !l.mill）
//   面粉   Q = resources.flour + 建筑 inputs.flour 缓存 + 地面/在途面粉批次
//   木柴   H = resources.firewood + 建筑 inputs.firewood 缓存 + 地面/在途 firewood 批次
//   工具   T = resources.tools + 地面/在途 tool 批次
//   衣物   C = resources.clothes + 地面/在途 clothes 批次
//   石材   S = resources.stone + 地面/在途 stone 批次；建造石料下单时消耗。
//   地表石源独立按新 clearedRock ID × 5；地下采石按 pitLeft 实际单格-1，并且固定产出1。
//
// 允许的源汇事件（不是搬运泄漏）：
//   - p2.jobs[*].work 的生产/消耗/转换（含磨坊磨粉、面包房烘焙、裁缝、铁匠、劈柴、采集、狩猎）
//   - 农田收割（不经过 p2.jobs[*].work，测试侧通过 dropGoods 只读包装识别 isField 批次）
//   - p2.food.consume 的实际扣减（日常口粮、新居民、狼群等）
//   - 冬季取暖实际烧掉的木柴（按住宅热负荷、衣物系数与可用本地/全村柴独立估算）
//   - p2.afterCycle 的工具磨损（按 toolWear + 周期磨损阈值独立计算）
//   - 施工清障掉木、施工完工耗木（沿用 material-conservation 的事件白名单）
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {ZERO, KEYS, snap, sameSnap, addEvent, diffSnap, observeJob, capturePitSource} from '../experiments/economy-accounting.mjs';
import {BALANCE, TOOL_RULE} from './balance-contracts.mjs';
import {ECONOMY_RECEIPT_CASES,economyCasesComplete,economyPartitions,economyLabel} from './economy-receipt-contract.mjs';
import {compileScript} from '../experiments/vm-compile-cache.mjs';

const args=process.argv.slice(2);
const quickOnly=args.includes('--quick'),longOnly=args.includes('--long-only');
if(args.some(a=>!['--quick','--long-only','--plan'].includes(a))||new Set(args).size!==args.length||(quickOnly&&longOnly)){
  console.error('FAIL unsupported economy-conservation arguments');process.exit(2);
}
const partitions=economyPartitions(args);
if(args.includes('--plan')){
  console.log('ECONOMY-CONSERVATION-PLAN',JSON.stringify({partitions,expectedChecks:Object.fromEntries(partitions.map(p=>[p,ECONOMY_RECEIPT_CASES[p].length])),plannedLongTicks:partitions.includes('long')?36000:0,plannedYearLoads:partitions.includes('long')?5:0}));
  process.exit(0);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
if (!fs.existsSync(htmlPath)) {
  console.error('请先运行 node build.mjs（构建产物不入库）。');
  process.exit(2);
}
const html = fs.readFileSync(htmlPath, 'utf8');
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
    apply() { return makeStub(); },
    construct() { return makeStub(); },
    has() { return true; },
  });
}

const HOOK = `
let __fieldDropRecorder = null;
globalThis.__sim = {
  get territory(){return territorySnapshot()},
  get villagers(){return villagers}, get buildings(){return buildings}, get resources(){return resources},
  get grid(){return grid}, get p2(){return p2}, get gameTime(){return gameTime}, get buildingDefs(){return buildingDefs},
  get groundLots(){return groundLots}, get seasonIndex(){return seasonIndex},
  get api(){return globalThis.GameAPI}, get clearedRock(){return clearedRock}, get excavations(){return excavations}, get roadJobs(){return roadJobs}, get deliveries(){return deliveries},
  footprintCells, walkable, setMode, stagePlacement, pave, cancelRoadJobAt, confirmPlacement(){ $('mobileConfirm').onclick(); },
  // Deliberate fault injection in an isolated VM only, never the long simulation.
  injectExtraDropForTest(kind, extra){ const original=dropGoods; dropGoods=function(...args){ if(args[2]===kind)args[3]+=extra;return original.apply(this,args); }; },
  get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  save, load, placeBuilding, canPlace, seedBuild, stepWorld, inspect, demolishSelected,
  finishLot, offerBuildingInputLot, buildingInputTotal, buildingAcceptsInput, productionTargets, productionJobOpen, productionJobStopped, stockReached, jobLimit, buildingWantsInputSupply,
  setRoleCapForTest(value){roleCaps.blacksmith=value;},
  handmillDemand, handmillTarget, flourCommitted, flourBufferTarget, setGameTimeForTest(value){gameTime=value},
  stepVillagers, setSeasonForFieldTest(value){seasonIndex=value}, farmActionDuration, marketYieldFactor, isMarketCovered,
  installFieldDropRecorder(rec){ __fieldDropRecorder = rec; },
  installWearEpochRecorder(begin,end){
    // Independent observation of actual substep entry, including season cuts.
    // Do not read the implementation's remaining wear stock.
    const originalBegin=beginToolStep,originalEnd=endToolStep;
    beginToolStep=function(){begin(Number(resources.tools)||0);return originalBegin.apply(this,arguments);};
    endToolStep=function(){try{return originalEnd.apply(this,arguments);}finally{end();}};
  },
  installDropGoodsHook(){
    if (dropGoods.__mcFieldHook) return;
    const orig = dropGoods;
    const wrapped = function(v,b,kind,amount,leather=0,clearing=false,keepWorker=false,foodKind=null){
      const r = orig(v,b,kind,amount,leather,clearing,keepWorker,foodKind);
      if (__fieldDropRecorder && typeof isField==='function' && isField(b)) __fieldDropRecorder({kind,amount,leather,foodKind});
      return r;
    };
    wrapped.__mcFieldHook = true;
    dropGoods = wrapped;
  },
};`;

let boots = 0;
function boot() {
  boots++;
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
    querySelector() { return makeStub(); },
    createElement() { return makeStub(); },
    addEventListener() {},
    body: makeStub(),
  };
  const store = new Map();
  const sandbox = {
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { search: '', reload() {} },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  compileScript(gameSrc + '\n' + HOOK, { filename: 'economy-conservation.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

function firstSpot(sim, type, rot = 0) {
  for (const centralOnly of [true, false]) for (const t of sim.grid) {
    if (type !== 'mill' && centralOnly && (Math.abs(t.wx) > 4 || Math.abs(t.wz) > 4)) continue;
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (sim.canPlace(type, x, z, rot)) return [x, z];
  }
  return null;
}
// A site with no walkable perimeter cell can never receive materials. Place the
// hunter after the other buildings so later placements cannot seal its approach.
function firstAccessibleSpot(sim, type, rot = 0) {
  for (const t of sim.grid) {
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (!sim.canPlace(type, x, z, rot)) continue;
    const cells = sim.footprintCells(type, x, z, rot);
    const own = new Set(cells.map(c => `${c.x},${c.z}`));
    const hasWalkablePerimeter = cells.some(c => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => {
      const gx = c.x + dx, gz = c.z + dz;
      return !own.has(`${gx},${gz}`) && sim.walkable(gx, gz);
    }));
    if (hasWalkablePerimeter) return [x, z];
  }
  return null;
}
const resetActors = sim => {
  for (const b of sim.buildings) b.active = false;
  for (const v of sim.villagers) {
    v.job = null; v.state = 'idle'; v.path = []; v.wait = 0;
    v.carry = null; v.carryAmount = 0; v.carryLeather = 0; v.lot = null; v.post = null;
  }
};
function addBuilding(sim, type) {
  const sp = firstSpot(sim, type); if (!sp) return null;
  sim.seedBuild(type, sp[0], sp[1]); const b = sim.buildings.at(-1);
  b.inputs = b.inputs || {}; return b;
}

let pass = 0, fail = 0;
const passedCases=[];
function check(name, cond, extra) {
  if (cond) { pass++; passedCases.push(name); console.log(`PASS ${name}`); if(name.startsWith('EC4')&&extra!==undefined)console.log('EC4-RECEIPT',JSON.stringify({name,...extra})); }
  else { fail++; console.error(`FAIL ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
}

function runShort(){
// ============ 1) 已知生产/转换配方 ============
{
  const sim = boot();
  sim.groundLots.length = 0;
  sim.resources.leather = 5; sim.resources.leatherUsed = 0; sim.resources.clothes = 0;
  resetActors(sim);
  const tl = addBuilding(sim, 'tailor');
  check('EC1.0 裁缝夹具可放置', !!tl);
  if (tl) {
    tl.active = true; tl.inputs.leather = 2;
    const v = sim.villagers[0];
    const a = snap(sim);
    const ok = sim.p2.jobs.tailor.work(v, tl);
    const z = snap(sim);
    check('EC1.1 裁缝 2 皮革 → 1 成衣批次：皮革 -2、成衣 +1，消耗账本 +2',
      ok && Math.abs((z.leather - a.leather) + 2) < 1e-6 && Math.abs((z.clothes - a.clothes) - 1) < 1e-6 && sim.resources.leatherUsed === 2,
      { ok, before: a, after: z, used: sim.resources.leatherUsed });
  }
  // 工具磨损阈值：直接验证 afterCycle 的扣减事件
  const W = BALANCE.toolWearLimit - 1;
  const s = boot();
  s.resources.tools = 5; s.resources.toolWear = W;
  s.p2.afterCycle(null, null, 1);
  const w1 = { tools: s.resources.tools, wear: s.resources.toolWear };
  s.resources.tools = 0; s.resources.toolWear = W;
  s.p2.afterCycle(null, null, 1);
  const w2 = { tools: s.resources.tools, wear: s.resources.toolWear };
  check('EC1.2 工具磨损：阈值前一件累计到阈值消耗 1 件并归零；无工具时不累计磨损',
    w1.tools === 4 && w1.wear === 0 && w2.tools === 0 && w2.wear === W, { w1, w2 });
}

// ============ 2) 住宅木柴缓存与面包房燃料拆除退款 ============
{
  const sim = boot();
  sim.groundLots.length = 0;
  sim.resources.firewood = 50; sim.resources.wood = 100;
  resetActors(sim);
  const house = addBuilding(sim, 'house');
  check('EC2.0 民居夹具可放置', !!house);
  if (house) {
    house.occupants = 1; house.active = true;
    const v = sim.villagers[0];
    const a = snap(sim);
    const lot = sim.offerBuildingInputLot(v, house, 'firewood');
    const mid = snap(sim);
    let inserted = 0;
    if (lot) { v.lot = lot; v.state = 'return'; v.job = null; sim.finishLot(v); inserted = house.inputs.firewood || 0; }
    const z = snap(sim);
    check('EC2.1 住宅木柴补料：批次在途与交付前后木柴总量不变，入柴垛不超容量',
      !!lot && lot.amount === 2 && inserted === 2 && sameSnap(a, mid) && sameSnap(a, z) && inserted <= (sim.p2.housingHeat?.capacity(house) ?? inserted),
      { offered: lot?.amount, inserted, cap: sim.p2.housingHeat?.capacity(house), before: a, mid, after: z });
  }
  const bakery = addBuilding(sim, 'bakery');
  if (bakery) {
    bakery.active = true; bakery.inputs = { flour: 3, firewood: 4 };
    const a = snap(sim);
    sim.inspect(bakery); sim.demolishSelected();
    const z = snap(sim);
    const salvage = 0; // seedBuild fixture never paid materials
    check('EC2.2 拆除面包房：面粉 3、木柴 4 缓存全部退回，免费夹具不产生木材回收',
      Math.abs(z.flour - a.flour) < 1e-6 && Math.abs(z.firewood - a.firewood) < 1e-6 && Math.abs((z.wood - a.wood) - salvage) < 1e-6,
      { before: a, after: z, salvage });
  } else check('EC2.2 面包房夹具可放置', false);
}

// ============ 4) 独立配方与石材原子源汇（短层 + 五年层共用 oracle） ============
function recipeFixture(type,input) {
  const sim=boot();sim.groundLots.length=0;resetActors(sim);
  sim.resources.tools=0;sim.resources.clothes=0;sim.resources.firewood=50;
  const b=addBuilding(sim,type);
  if(!b)throw new Error('fixture missing '+type);
  b.active=true;
  b.inputs={...input};
  return {sim,b,v:sim.villagers[0],rule:sim.p2.jobs[type]};
}
function directJob(type,input,mutate=null) {
  const f=recipeFixture(type,input), fn=mutate?mutate(f):f.rule.work;
  return observeJob(f.sim,type,f.rule,fn,f.v,f.b);
}
{
  // Fixture resources and completed buildings are deliberately controlled unit-test inputs.
  // Actual production callbacks still run unmodified (except named negative controls below).
  for(const type of ['woodcutter','blacksmith','tailor','bakery','mine','stonePit']) {
    const rule=BALANCE.recipes[type];
    const input={...(rule.inputs||{})};
    const delta={};
    for(const [k,v] of Object.entries(input))delta[k]=-v;
    for(const [k,v] of Object.entries(rule.outputs||{}))delta[type==='bakery'&&k==='bread'?'food':k]=v;
    const r=directJob(type,input);
    check('EC4 recipe '+type+' 独立输入产出与来源',!!r.ok&&r.matched&&sameSnap(r.actual,{...ZERO(),...delta},2e-6),r);
  }
  {
    const r=directJob('hunter',{});
    const mult=r.multiplier;
    const expected={...ZERO(),food:+(2.5*mult).toFixed(6),leather:+(1*mult).toFixed(6)};
    check('EC4 recipe hunter 独立输入产出与来源',!!r.ok&&r.matched&&sameSnap(r.actual,expected,2e-6),r);
  }
  for(const [type,input] of [['woodcutter',{wood:0}],['blacksmith',{ore:2,wood:0}],['tailor',{leather:1}],['bakery',{flour:2,firewood:0}]]) {
    const r=directJob(type,input);
    check('EC4 reject '+type+' 缺料不扣不产',!r.ok&&r.matched&&sameSnap(r.actual,ZERO()),r);
  }
  // Inject faults only into otherwise freshly booted microfixtures. Old EC3
  // would whitelist the measured work delta; new oracle must reject it.
  const over=directJob('woodcutter',{wood:2},f=>{
    f.sim.injectExtraDropForTest('firewood',1);return f.rule.work;
  });
  const wcOut=BALANCE.recipes.woodcutter.outputs.firewood;
  check('EC4 negative 超产柴 +1 被独立配方拒绝',!!over.ok&&!over.matched&&Math.abs(over.actual.firewood-(wcOut+1))<1e-6&&Math.abs(over.expected.firewood-wcOut)<1e-6,over);
  const stolen=directJob('woodcutter',{wood:.5},f=>{
    const orig=f.rule.work;return function(v,b){const ok=orig.call(this,v,b);if(!ok)b.inputs.wood-=.5;return ok;};
  });
  check('EC4 negative 失败偷扣 .5 木被拒绝',!stolen.ok&&!stolen.matched&&Math.abs(stolen.actual.wood+.5)<1e-6,stolen);
  const fakeOre=directJob('mine',{},f=>{
    f.sim.injectExtraDropForTest('ore',1);return f.rule.work;
  });
  check('EC4 negative 矿场额外产1矿被独立配方拒绝',!!fakeOre.ok&&!fakeOre.matched&&fakeOre.sourceOK&&fakeOre.actual.ore===2&&fakeOre.expected.ore===1,fakeOre);
  const fakeStone=directJob('stonePit',{},f=>{
    f.sim.injectExtraDropForTest('stone',1);return f.rule.work;
  });
  check('EC4 negative 石坑额外产1石被拒绝',!!fakeStone.ok&&!fakeStone.matched&&fakeStone.sourceOK&&fakeStone.actual.stone===2,fakeStone);
  const noDepletion=directJob('stonePit',{},f=>{
    const orig=f.rule.work;return function(v,b){const old={...(f.sim.resources.pitLeft||{})};const ok=orig.call(this,v,b);f.sim.resources.pitLeft=old;return ok;};
  });
  check('EC4 negative 不扣地层但仍产1石被拒绝',!!noDepletion.ok&&!noDepletion.matched&&!noDepletion.sourceOK&&noDepletion.actual.stone===1,noDepletion);
  const fakeMeat=directJob('hunter',{},f=>{
    f.sim.injectExtraDropForTest('hunter',.5);return f.rule.work;
  });
  check('EC4 negative 狩猎额外产0.5肉被独立配方拒绝',!!fakeMeat.ok&&!fakeMeat.matched&&Math.abs((fakeMeat.actual.food-fakeMeat.expected.food)-.5)<1e-6,fakeMeat);
}
function actualAdvanceUntil(sim,condition,limit=120,step=5) {
  for(let elapsed=0;elapsed<=limit;elapsed+=step){
    if(condition())return elapsed;
    if(elapsed===limit)break;
    if(!sim.api.advance(step).ok)throw new Error('actual GameAPI advance failed');
  }
  return null;
}
{
  // Actual player clearing gesture and already-shared road escrow on the default
  // fresh map. No free places, unearned resources, production edits or manual lot completion.
  const sim=boot();
  sim.resources.wood=5; // explicit fixture: this conservation case tests road escrow once paving is funded
  const rock=sim.grid.filter(t=>t.type==='rock'&&!t.build&&!t.road).sort((a,b)=>Math.hypot(a.wx,a.wz)-Math.hypot(b.wx,b.wz))[0];
  if(!rock)throw Error('surface rock fixture absent');
  const initial=snap(sim), initialDelivery=sim.deliveries.stone, key=rock.z*(Math.max(...sim.grid.map(t=>t.x))+1)+rock.x;
  const startSet=new Set(sim.clearedRock),physicalUnits=rock.boulderIndices.length;
  const order=()=>{sim.setMode('quarry');sim.stagePlacement({x:rock.wx,z:rock.wz});sim.confirmPlacement();};
  order();
  const original=sim.excavations.find(q=>q.key===key),queued=sim.excavations.length;
  order(); // repeated order must use at most one native work item
  const once=original&&sim.excavations.filter(q=>q.key===key).length===1;
  const road=sim.pave([rock]), roadWood=sim.resources.wood;
  const cancel=sim.cancelRoadJobAt(rock.x,rock.z), cancelWood=sim.resources.wood;
  check('EC4 actual 同岩重复下单/铺路取消共享清障且木材仅退一次',
    !!once&&queued===1&&road&&cancel&&cancelWood===roadWood+1&&!sim.cancelRoadJobAt(rock.x,rock.z)&&sim.excavations.includes(original)&&sim.resources.wood===initial.wood&&snap(sim).stone===initial.stone,
    {key,queued,road,cancel,roadWood,cancelWood,stone:snap(sim).stone});
  const mined=actualAdvanceUntil(sim,()=>sim.clearedRock.has(key),120,1);
  const stoneAfter=snap(sim).stone;
  const newIds=[...sim.clearedRock].filter(id=>!startSet.has(id));
  check('EC4 actual 地表石唯一来源恰好等于可见实体数，非库存虚增',mined!==null&&newIds.length===1&&newIds[0]===key&&rock.type==='grass'&&stoneAfter===initial.stone+physicalUnits,{mined,key,newIds,stoneAfter,initial:initial.stone});
  const beforeReload=snap(sim), pendingBefore=sim.groundLots.filter(l=>l.kind==='stone').map(l=>({id:l.id,amount:l.amount}));
  const saved=sim.save(), raw=saved?JSON.parse(sim.savedRaw):null;
  const loaded=sim.load();
  const persistedLots=raw?.groundLots.filter(l=>l.kind==='stone').map(l=>({id:l.id,amount:l.amount}))||[];
  const preserved=saved===true&&loaded===true&&pendingBefore.length>0&&pendingBefore.reduce((n,l)=>n+l.amount,0)+sim.deliveries.stone-initialDelivery===physicalUnits&&JSON.stringify(pendingBefore)===JSON.stringify(persistedLots)&&sameSnap(beforeReload,snap(sim));
  const delivered=actualAdvanceUntil(sim,()=>sim.deliveries.stone>=initialDelivery+physicalUnits,120);
  const landed=snap(sim),actualDelivered=sim.deliveries.stone-initialDelivery;
  check('EC4 actual 石批存读和实际运输一次入库，来源持久化',preserved&&delivered!==null&&actualDelivered===physicalUnits&&landed.stone===initial.stone+physicalUnits&&sim.clearedRock.has(key)&&sim.resources.stone===initial.stone+physicalUnits,{preserved,saved,loaded,pendingBefore,persistedLots,delivered,actualDelivered,landed:landed.stone,inventory:sim.resources.stone});
  order();sim.api.advance(5);
  check('EC4 actual 已清地表岩再下单不复生不重复交付',snap(sim).stone===initial.stone+physicalUnits&&sim.deliveries.stone-initialDelivery===physicalUnits&&!sim.excavations.some(q=>q.key===key),{stone:snap(sim).stone,delivered:sim.deliveries.stone-initialDelivery});
}
{
  // Surface-source negative through the same real player gesture and step loop,
  // fault changes actual produced lot, not the independently expected +5.
  const sim=boot(),rock=sim.grid.filter(t=>t.type==='rock'&&!t.build&&!t.road).sort((a,b)=>Math.hypot(a.wx,a.wz)-Math.hypot(b.wx,b.wz))[0];
  if(!rock)throw Error('surface negative fixture absent');
  const stoneBefore=snap(sim).stone,key=rock.z*(Math.max(...sim.grid.map(t=>t.x))+1)+rock.x;
  const sourceBefore=new Set(sim.clearedRock),physicalUnits=rock.boulderIndices.length;
  sim.injectExtraDropForTest('stone',1);
  sim.setMode('quarry');sim.stagePlacement({x:rock.wx,z:rock.wz});sim.confirmPlacement();
  const mined=actualAdvanceUntil(sim,()=>sim.clearedRock.has(key),120,1);
  const sourceCount=[...sim.clearedRock].filter(id=>!sourceBefore.has(id)).length;
  const measured=snap(sim).stone-stoneBefore,expected=sourceCount*physicalUnits;
  check('EC4 negative 地表岩一次实际清除却多产1石，独立来源拒绝',mined!==null&&sourceCount===1&&measured===2*physicalUnits&&expected===physicalUnits&&measured!==expected,{mined,sourceCount,measured,expected});
}
{
  // Build a real, legal stonePit through GameAPI on a non-rock footprint;
  // no fixture material injections, direct work calls or direct delivery.
  const sim=boot(),api=sim.api;sim.resources.wood=200; // explicit fixture: unit test for legal stonePit production, not zero-opening funding
  const initial=snap(sim),initialDelivery=sim.deliveries.stone;
  const legal=api.legalActions({types:['build'],siteLimit:12}).actions.find(a=>a.building==='stonePit'&&a.allowed);
  const site=legal&&api.sites('stonePit',legal.siteCount).find(([x,z,rot])=>Array.from(sim.footprintCells('stonePit',x,z,rot)).every(t=>t.type!=='rock'));
  const placed=site&&api.execute({type:'build',building:'stonePit',x:site[0],z:site[1],rot:site[2]||0});
  const b=placed?.ok&&sim.buildings.find(q=>q.id===placed.result.buildingId);
  check('EC4 actual GameAPI 合法采石场下单本身不造石',!!b&&snap(sim).stone===initial.stone,{site,placed});
  if(b){
    const prior=capturePitSource(sim,b);
    const arrived=actualAdvanceUntil(sim,()=>sim.deliveries.stone>initialDelivery,180);
    const later=capturePitSource(sim,b);
    const used=prior.keys.reduce((n,k)=>n+(prior.values[k]??0)-(later.values[k]??0),0);
    const stock=snap(sim).stone;
    const carried=sim.groundLots.filter(l=>l.kind==='stone').reduce((n,l)=>n+l.amount,0);
    check('EC4 actual 真实采石源扣量=库存+在途，至少一次真实交付',arrived!==null&&used>0&&stock-initial.stone===used&&sim.deliveries.stone-initialDelivery>0&&sim.resources.stone-initial.stone+carried===used,{arrived,used,stock,initial:initial.stone,inventory:sim.resources.stone,carried,delivered:sim.deliveries.stone-initialDelivery});
    const saved=sim.save(),loaded=sim.load();
    const reloaded=sim.buildings.find(q=>q.id===b.id);
    check('EC4 actual 采石场已耗地层与石库存读档不回满',saved===true&&loaded===true&&!!reloaded&&snap(sim).stone===stock&&JSON.stringify(capturePitSource(sim,reloaded).values)===JSON.stringify(later.values),{saved,loaded,stone:snap(sim).stone,expected:stock,pitLeft:sim.resources.pitLeft});
  }else check('EC4 actual 采石场运行与读档',false);
}
{
  const sim=boot(),house=addBuilding(sim,'house');
  if(!house)throw Error('upgrade cottage fixture absent');
  const initial=snap(sim);
  const denied=sim.api.execute({type:'upgradeHouse',buildingId:house.id});
  check('EC4 actual 零石新局不可支付石基改造且不扣库存',!denied.ok&&denied.code==='shortage'&&house.upgradeProgress===undefined&&initial.stone===0&&sameSnap(initial,snap(sim)),{denied,initial:initial.stone});
}
{
  // Earn the entire upgrade cost through real UI clearing and deliveries. Seed only
  // the base cottage after collecting the stone, so growth cannot block its removal.
  const sim=boot(),api=sim.api;
  const rocks=sim.grid.filter(t=>t.type==='rock'&&!t.build&&!t.road).sort((a,b)=>Math.hypot(a.wx,a.wz)-Math.hypot(b.wx,b.wz)).slice(0,4);
  for(const rock of rocks){sim.setMode('quarry');sim.stagePlacement({x:rock.wx,z:rock.wz});sim.confirmPlacement();}
  const arrived=actualAdvanceUntil(sim,()=>sim.resources.stone>=8,240);
  const house=addBuilding(sim,'house');
  if(!house)throw Error('upgrade cottage fixture absent');
  const funded=snap(sim);
  const upgrade=api.execute({type:'upgradeHouse',buildingId:house.id});
  const paid=snap(sim).stone;
  const remove=upgrade.ok&&api.execute({type:'demolish',buildingId:house.id});
  check('EC4 actual 石基改造下单扣8石、拆除改造中的民居不退石',arrived!==null&&upgrade.ok&&upgrade.result.stone===8&&sim.deliveries.stone>=8&&paid===funded.stone-8&&!!remove?.ok&&snap(sim).stone===paid,{upgrade,remove,before:funded.stone,paid,final:snap(sim).stone,arrived,delivered:sim.deliveries.stone});
}
// ============ 5A) Ore ownership / tool capacity persistence (independent of auto goal policy) ============
{
  const sim=boot();resetActors(sim);sim.groundLots.length=0;
  const mine=addBuilding(sim,'mine'),smith=addBuilding(sim,'blacksmith');
  check('EC5A.0 真实矿场与铁匠夹具可放置',!!mine&&!!smith);
  if(mine&&smith){
    mine.active=smith.active=true;smith.stopAt=30;smith.inputs={ore:0,wood:1};
    sim.resources.tools=29;sim.resources.ore=2;
    const before=sim.productionTargets(),v=sim.villagers[0];
    const lot=sim.offerBuildingInputLot(v,smith,'ore');
    const transit=sim.productionTargets();
    smith.active=false;const disabledTransit=sim.productionTargets();smith.active=true;
    if(lot){v.lot=lot;v.state='return';v.job=null;sim.finishLot(v);}
    const local=sim.productionTargets();
    check('EC5A.1 真实补料中央→在途→本地，矿石实物与计划库存均保持2，不重复开矿',
      !!lot&&before.ore.target===2&&[before,transit,local].every(t=>t.ore.stock===2&&t.ore.physicalStock===2)
      &&before.ore.central===2&&transit.ore.committedTransit===2&&local.ore.committedLocal===2&&sim.resources.ore===0&&smith.inputs.ore===2&&!sim.productionJobOpen(mine)&&sim.productionJobStopped(mine),
      {before,transit,local});
    check('EC5A.2 暂停目的地的在途货保留实物，不计有效承诺',
      disabledTransit.ore.physicalStock===2&&disabledTransit.ore.stock===0&&disabledTransit.ore.strandedTransit===2,disabledTransit.ore);
    smith.active=false;const paused=sim.productionTargets();
    smith.active=true;smith.staffLimit=0;const zero=sim.productionTargets();
    smith.staffLimit=1;sim.setRoleCapForTest(0);const cap0=sim.productionTargets();
    sim.setRoleCapForTest(1);
    check('EC5A.3 暂停/编制零/职业上限零：本地矿保留实物，不抵有效承诺',
      [paused,zero,cap0].every(t=>t.ore.physicalStock===2&&t.ore.stock===0&&t.ore.strandedLocal===2),
      {paused:paused.ore,zero:zero.ore,cap0:cap0.ore});
    smith.stopAt=29;
    const manualStopped=sim.productionTargets();
    check('EC5A.8 当前手动停产的缓存仍是实物而非预计消耗',manualStopped.ore.stock===0&&manualStopped.ore.physicalStock===2);
    smith.stopAt=30;
    const ok=sim.p2.jobs.blacksmith.work(v,smith),made=sim.productionTargets(),product=sim.groundLots.find(l=>l.kind==='tool');
    check('EC5A.4 实际工序矿-2木-1，成品待运+1，缺口归零',ok&&smith.inputs.ore===0&&smith.inputs.wood===0&&made.ore.physicalStock===0&&made.tools.pending===1&&made.tools.demand===0&&!!product);
    if(product){const w=sim.villagers[1];w.lot=product;product.worker=w;w.state='return';sim.finishLot(w);}
    check('EC5A.5 工具实际入库30、交付+1，批次恰一次',sim.resources.tools===30&&sim.deliveries.tools===1&&sim.productionTargets().tools.pending===0);
  }
}
{
 const sim=boot();sim.resources.tools=34;
 const cap=sim.p2.tools.cap(),saved=sim.save(),loaded=sim.load();
 check('EC5A.6 动态仓容回落后读档不丢已有工具',cap===30&&saved&&loaded&&sim.resources.tools===34&&sim.productionTargets().tools.demand===0);
 const v=sim.villagers[0],lot={kind:'tool',amount:1,id:999999,worker:v};sim.groundLots.push(lot);v.lot=lot;v.state='return';
 const before=sim.deliveries.tools;sim.finishLot(v);
 check('EC5A.7 超仓容旧库存不能继续入库，也不丢待运工具',sim.resources.tools===34&&sim.deliveries.tools===before&&sim.groundLots.includes(lot)&&lot.amount===1);
}

// ============ 5B) Automatic tool goal is a policy, not a physical capacity ============
{
  const sim=boot();resetActors(sim);sim.groundLots.length=0;sim.resources.tools=0;sim.resources.ore=0;
  const lumberFixture=addBuilding(sim,'lumber');if(!lumberFixture)throw Error('lumber fixture missing');
  lumberFixture.active=false;
  const t0=sim.productionTargets().tools;
  check('EC5B.1 无覆盖岗：需求0，容量为配置下限，既有库存不会被自动目标扣减',t0.posts===0&&t0.autoTarget===0&&t0.cap===BALANCE.toolCapFloor&&t0.demand===0);
  lumberFixture.active=true;
  for(let i=0;i<3;i++){const b=addBuilding(sim,'gather');if(b){b.active=true;b.staffLimit=1;}}
  const t5=sim.productionTargets().tools;
  check('EC5B.2 5名义岗：满效需5、补货6、容量为配置下限、空库存矿目标12',t5.posts===5&&t5.autoTarget===6&&t5.cap===BALANCE.toolCapFloor&&t5.demand===6&&Math.abs(sim.p2.tools.mult()-TOOL_RULE.noToolMult)<1e-9&&sim.productionTargets().ore.target===12,t5);
  sim.resources.tools=5;
  const full=sim.productionTargets().tools;
  check('EC5B.3 5库存已满覆盖但仍有1件缓冲需求',full.demand===1&&sim.p2.tools.mult()===1);
  sim.resources.tools=4;sim.groundLots.push({kind:'tool',amount:2});
  const pending=sim.productionTargets().tools;
  check('EC5B.4 在途工具只计补货，不冒充覆盖',pending.stock===6&&pending.demand===0&&Math.abs(sim.p2.tools.planMult()-.92)<1e-9&&sim.p2.tools.actual()===0&&sim.p2.tools.mult()===1,pending);
  // Nominal-slot fixture only, no fake population or world stepping.
  sim.groundLots.length=0;
  for(let i=0;i<27;i++)sim.buildings.push({type:'gather',active:true,progress:1,staffLimit:1});
  sim.resources.tools=31;const high=sim.productionTargets().tools;
  check('EC5B.5 32名义岗：容量32与目标32，不虚增额外储备',high.posts===32&&high.cap===32&&high.autoTarget===32&&high.demand===1,high);
}
{
 const sim=boot();resetActors(sim);sim.groundLots.length=0;
 const mine=addBuilding(sim,'mine'),smith=addBuilding(sim,'blacksmith');
 check('EC5B.6 真实工业夹具可放置',!!mine&&!!smith);
 if(mine&&smith){
  mine.active=smith.active=true;smith.inputs={ore:2,wood:1};sim.resources.ore=0;sim.resources.tools=1;
  const auto=sim.productionTargets();
  check('EC5B.7 自动矿和铁匠都计入需工具岗位：目标3、矿继续补缺口、铁匠可工作',
    auto.tools.target===3&&auto.ore.stock===2&&sim.productionJobOpen(mine)&&!sim.productionJobStopped(mine)&&sim.productionJobOpen(smith));
  smith.stopAt=5;const manual=sim.productionTargets();
  check('EC5B.8 手动铁匠目标可高于自动且受仓容，上游目标同步',manual.tools.autoTarget===3&&manual.tools.target===5&&manual.tools.demand===4&&manual.ore.target===8);
  smith.stopAt=0;const initial=sim.productionTargets();
  check('EC5B.9 手动停产0禁止本楼派工、续作和补料；自动上游缓冲仍按覆盖缺口',
    initial.tools.target===3&&!sim.productionJobOpen(smith)&&sim.productionJobStopped(smith)&&sim.stockReached(smith)&&!sim.buildingWantsInputSupply(smith)&&initial.ore.committedLocal===0);
  smith.stopAt=100;const capped=sim.productionTargets();
  check('EC5B.10 手动工具目标不会绕过物理仓容',capped.tools.target===30&&capped.tools.cap===30);
  smith.stopAt=undefined;mine.stopAt=3;
  check('EC5B.11 手动矿目标覆盖自动，三入口同开',sim.productionJobOpen(mine)&&!sim.productionJobStopped(mine)&&!sim.stockReached(mine));
  mine.stopAt=2;
  check('EC5B.12 矿达到手动目标，三入口同停',!sim.productionJobOpen(mine)&&sim.productionJobStopped(mine)&&sim.stockReached(mine));
 }
}

// EC6: actual finishLot transfer, unchanged physical flour commitment and stable jobs.
for(const local of [4,6]){
 const sim=boot(); resetActors(sim);
 const hall=sim.buildings.find(b=>b.type==='hall'); hall.active=true;
 const mill=addBuilding(sim,'mill'), bakery=addBuilding(sim,'bakery');
 if(!mill||!bakery)throw Error('handmill fixture missing building');
 sim.resources.foodTypes={grain:20,vegetable:45,protein:0,fruit:0,bread:0};
 sim.resources.flour=2; mill.millGrain=2; bakery.inputs.flour=local;
 const carrier=sim.villagers[0]; carrier.state='return'; carrier.carry='flour'; carrier.carryAmount=2;
 const lot={kind:'flour',foodKind:'flour',dest:bakery,destKey:'flour',amount:2,worker:carrier,x:carrier.x,z:carrier.z};
 carrier.lot=lot;sim.groundLots.push(lot);
 for(const v of sim.villagers)v.readyAt=0;
 const expected=local===4?1:0, committed=local+6;
 const read=()=>({committed:sim.flourCommitted(),buffer:sim.flourBufferTarget(),cap:sim.jobLimit(hall),target:sim.handmillTarget(hall)});
 const before=read();
 sim.finishLot(carrier);
 const cached=read(); sim.setGameTimeForTest(sim.gameTime+6); const after=read();
 const same=q=>q.committed===committed&&q.buffer===12&&q.cap===expected&&q.target===expected;
 check('EC6 handmill inventory transfer invariant '+committed,same(before)&&same(cached)&&same(after)&&bakery.inputs.flour===local+2&&!sim.groundLots.includes(lot),{before,cached,after});
 const manual=sim.handmillDemand({flour:2,localFlour:1,pendingFlour:1,millGrain:1,buffer:12,rawAvail:20,idleReady:8});
 const explicit=sim.handmillDemand({committed:7,buffer:12,rawAvail:20,idleReady:8});
 check('EC6 handmill explicit overrides '+committed,manual.committed===5&&manual.desired===4&&explicit.committed===7&&explicit.desired===3,{manual,explicit});
}
// EC7: real harvest branch: one ripe bed, two tool-using jobs, no other world advancement.
// 86db467 made the market a physical handcart service; staffed coverage no longer adds +5% yield.
// Pin this independently: compare uncovered, covered without frost, and covered with frost.
for(const crop of ['barley','beans'])for(const tools of [0,1,2])for(const [covered,frost] of [[false,false],[true,false],[true,true]]){
 const sim=boot();resetActors(sim);sim.setSeasonForFieldTest(2);
 sim.resources.happiness=100;sim.resources.tools=tools;sim.resources.toolWear=0;
 const b=addBuilding(sim,'plot'), secondJob=addBuilding(sim,'gather');
 if(!b||!secondJob)throw Error('second actual tool-user fixture missing');
 const v=sim.villagers[0], logger=sim.villagers[1];
 for(const w of sim.villagers){w.retryAt=1e9;w.wait=1e9;w.readyAt=0;w.wandering=false}
 b.active=true;b.staffLimit=1;b.sown=[{id:crop,heat:200,start:0}];b.sownYears=[1];
 b.workers=[v];v.job=b;v.state='working';v.bed=0;v.x=b.x-.5;v.z=b.z-.5;v.wait=0;
 secondJob.active=true;secondJob.staffLimit=1;secondJob.workers=[logger];logger.job=secondJob;logger.state='working';logger.wait=-1000;
 if(covered){
  const site=sim.grid.map(t=>({x:Math.round(t.wx),z:Math.round(t.wz)})).filter(t=>sim.canPlace('market',t.x,t.z,0)).sort((a,c)=>Math.hypot(a.x-v.x,a.z-v.z)-Math.hypot(c.x-v.x,c.z-v.z))[0];
  if(!site||Math.hypot(site.x-v.x,site.z-v.z)>8)throw Error('market coverage fixture missing');
  sim.seedBuild('market',site.x,site.z);const market=sim.buildings.at(-1);
  const vendor=sim.villagers[2];market.workers=[vendor];vendor.job=market;vendor.state='working';vendor.wait=-1000;
 }
 if(frost)b.frostLoss={0:.5};
 const eta=TOOL_RULE.noToolMult+TOOL_RULE.fullSpan*tools/2, expected=+(BALANCE.farm[crop]*(frost?.5:1)).toFixed(2);
 const actualEta=sim.p2.tools.mult(), actualMarket=sim.marketYieldFactor(v), actualCovered=sim.isMarketCovered(v), actualUsers=sim.p2.tools.actual();
 const actualDuration=sim.farmActionDuration(v), before=snap(sim);
 let events=[];sim.installDropGoodsHook();sim.installFieldDropRecorder(e=>events.push(e));
 let elapsed=0;
 while(!events.length&&elapsed<25){sim.stepVillagers(.05);elapsed+=.05;sim.setGameTimeForTest(elapsed)}
 const delta=diffSnap(before,snap(sim)), event=events[0];
 check('EC7 harvest '+crop+' tools='+tools+' covered='+covered+' frost='+frost,
  actualUsers===2&&Math.abs(actualEta-eta)<1e-9&&Math.abs(actualDuration-BALANCE.farm.base/eta)<1e-8&&actualCovered===covered&&Math.abs(actualMarket-1)<1e-9&&
  events.length===1&&Math.abs(elapsed-BALANCE.farm.base/eta)<.051&&event.amount===expected&&event.kind===(crop==='barley'?'rawGrain':'food')&&
  b.sown[0]===null&&(!frost||b.frostLoss[0]===undefined)&&Math.abs(delta.food-expected)<1e-9&&
  KEYS.filter(k=>k!=='food').every(k=>delta[k]===0)&&Math.abs(sim.resources.toolWear-(tools>0?Math.min(tools,2)*actualDuration/9:0))<=0.01,
  {actualEta,actualDuration,actualMarket,actualCovered,expected,elapsed,event,delta,wear:sim.resources.toolWear});
}
} // runShort

// ============ 3) 五年自动模拟：九类资源逐 tick 守恒 + 年度存读档 ============
function runLong(){
  const sim = boot();
  sim.resources.wood = 800; sim.resources.stone = 800;
  // 工具略低于自动目标，确保矿场→铁匠铺产线在五年场景里真实开工（否则工具已达标会停产）。
  sim.resources.firewood = 12; sim.resources.tools = 3; sim.resources.ore = 0;
  sim.resources.leather = 5; sim.resources.clothes = 0;
  // 蔬菜/蛋白足够维持人口，谷物故意偏低以触发磨坊→面粉→面包房链路。
  sim.resources.foodTypes = { grain: 10, vegetable: 120, protein: 80, fruit: 0, bread: 0 };
  const placed = [], placeResult = {};
  for (const type of ['woodcutter', 'house', 'mine', 'blacksmith', 'tailor', 'mill', 'bakery', 'gather', 'granary', 'hunter']) {
    const sp = type === 'hunter' ? firstAccessibleSpot(sim, type) : firstSpot(sim, type);
    if (!sp) { placeResult[type] = 'no-spot'; continue; }
    const ok = sim.placeBuilding(type, sp[0], sp[1], 0, true);
    placeResult[type] = !!ok; if (ok) placed.push(type);
  }
  check('EC3.1 五年模拟夹具建成 10 类建筑（含粮仓/水磨/面包房）', placed.length === 10, { placed, placeResult });

  const ev = ZERO();
  const byType = {};
  const fieldEvents = [];
  const fieldEventByKind = {};
  let workCalls = 0, wearEvents = 0, wearMismatch = 0, consumedCalls = 0, fieldCount = 0, recipeBad = 0, recipeCalls = 0;
  const recipeFailures=[];
  const wearEpochs=[];
  sim.installWearEpochRecorder(stock=>wearEpochs.push(Math.max(0,stock)),()=>wearEpochs.pop());
  sim.installDropGoodsHook();
  sim.installFieldDropRecorder(info => {
    const d = ZERO();
    if (info.kind === 'rawGrain' || info.kind === 'food' || info.kind === 'hunter') d.food = Number(info.amount) || 0;
    else if (info.kind === 'flour') d.flour = Number(info.amount) || 0;
    else if (info.kind === 'firewood') d.firewood = Number(info.amount) || 0;
    else if (info.kind === 'clothes') d.clothes = Number(info.amount) || 0;
    else if (info.kind === 'tool') d.tools = Number(info.amount) || 0;
    if (info.leather) d.leather = Number(info.leather) || 0;
    addEvent(ev, d);
    fieldCount++;
    const key = `${info.kind}/${info.foodKind || ''}`;
    fieldEventByKind[key] = (fieldEventByKind[key] || 0) + 1;
    if (fieldEvents.length < 5) fieldEvents.push({ kind: info.kind, amount: info.amount });
  });
  const installJobWrappers = () => {
    for (const [type, rule] of Object.entries(sim.p2.jobs)) {
      if (!rule || typeof rule.work !== 'function' || rule.work.__ecWrapped) continue;
      const orig = rule.work;
      const wrapped = function (v, b) {
        const r=observeJob(sim,type,this,orig,v,b,Array.from(arguments).slice(2));
        if(r.expected){
          recipeCalls++;
          if(!r.matched){recipeBad++;if(recipeFailures.length<8)recipeFailures.push({type,t:sim.gameTime,...r});}
        }
        // Exact recipes no longer whitelist their own measured production.
        // Other jobs are still transport-audited with measured source events.
        addEvent(ev,r.expected??r.actual);
        if (r.ok) { workCalls++; byType[type] = (byType[type] || 0) + 1; }
        return r.ok;
      };
      wrapped.__ecWrapped = true;
      rule.work = wrapped;
    }
  };
  const installConsumeWrapper = () => {
    if (sim.p2.food.consume.__ecWrapped) return;
    const orig = sim.p2.food.consume;
    const wrapped = function (amt, reason) {
      const took = orig.call(this, amt, reason);
      ev.food -= Number(took) || 0;
      if (took > 0) consumedCalls++;
      return took;
    };
    wrapped.__ecWrapped = true;
    sim.p2.food.consume = wrapped;
  };
  const installWearWrapper = () => {
    if (sim.p2.afterCycle.__ecWrapped) return;
    const orig = sim.p2.afterCycle;
    const wrapped = function (v, b, wear = 1, action = null) {
      // Independent action oracle; a site's future building type is irrelevant to surface rock wear.
      const points = action===null ? (b && ['school','market','tradingPost'].includes(b.type) ? 0 : wear)
        : ({production:1,harvest:1,stonePit:4,surfaceRock:1,clearTree:1,service:0})[action];
      if(!Number.isFinite(points)||(action!==null&&points!==wear))wearMismatch++;
      let expected = 0,expectedWear=Number(sim.resources.toolWear)||0;
      const stock=Math.max(0,Number(sim.resources.tools)||0);
      const ownBudget=wearEpochs.length?wearEpochs.at(-1):stock;
      const eligible=Math.min(stock,ownBudget);
      if(points>0&&eligible>0){
        expectedWear+=points;
        if(expectedWear>=40){
          expectedWear-=40;expected=-Math.min(1,eligible);
          if(wearEpochs.length)wearEpochs[wearEpochs.length-1]+=expected;
        }
      }
      const toolsBefore = (Number(sim.resources.tools) || 0) + sim.groundLots.reduce((n, l) => n + (l.kind === 'tool' ? (Number(l.amount) || 0) : 0), 0);
      const r = orig.apply(this, arguments);
      const toolsAfter = (Number(sim.resources.tools) || 0) + sim.groundLots.reduce((n, l) => n + (l.kind === 'tool' ? (Number(l.amount) || 0) : 0), 0);
      if (Math.abs((toolsAfter - toolsBefore) - expected) > 1e-7
          || Math.abs(sim.resources.toolWear-expectedWear)>1e-7) wearMismatch++;
      ev.tools += expected;
      if (expected) wearEvents++;
      return r;
    };
    wrapped.__ecWrapped = true;
    sim.p2.afterCycle = wrapped;
  };
  const installWrappers = () => { installJobWrappers(); installConsumeWrapper(); installWearWrapper(); };
  installWrappers();

  const expectedHeatBurn = dt => {
    if (sim.seasonIndex !== 3) return 0;
    const hh = sim.p2.housingHeat;
    if (!hh) return 0;
    const heatMult = (Number(sim.resources.clothes) || 0) > 0 && sim.p2.clothesFuelMult ? sim.p2.clothesFuelMult() : 1;
    let global = Number(sim.resources.firewood) || 0;
    let housed = 0, burn = 0;
    for (const b of sim.buildings) {
      if (!hh.spec(b)) continue;
      housed += b.occupants || 0;
      const rate = hh.building(b) * heatMult;
      if (!(rate > 0)) continue;
      const need = rate * dt;
      if (b.inputs) {
        const local = Math.max(0, Number(b.inputs.firewood) || 0);
        const take = Math.min(local, need);
        burn += take;
        const short = need - take;
        if (short > 1e-12) { burn += Math.min(global, short); global = Math.max(0, global - short); }
      } else {
        burn += Math.min(global, need); global = Math.max(0, global - need);
      }
    }
    const homeless = Math.max(0, sim.villagers.length - housed);
    if (homeless > 0) {
      const need = homeless * hh.perOccupant * heatMult * dt;
      burn += Math.min(global, need);
    }
    return burn;
  };

  let prevProgress = new Map(sim.buildings.map(b => [b, b.progress]));
  let badTicks = 0, completions = 0, completedWood = 0, clearedEvents = 0, heatTotal = 0;
  let loadBad = 0, refBad = 0, carryBad = 0, orphanCarry = 0, partitionBad = 0, foodSumBad = 0;
  const maxResidual = ZERO();
  const samples = [];
  const dt = 0.05, ticksPerYear = Math.round(360 / dt), years = 5;
  let actualTicks=0,yearLoads=0;
  for (let i = 0; i < ticksPerYear * years; i++) {
    const before = snap(sim);
    const evBefore = { ...ev };
    const clearBefore = sim.buildings.reduce((n, b) => n + (Number(b.clearedWood) || 0), 0);
    const rocksBefore = sim.grid.reduce((n,t)=>n+(t.rockRemaining||0),0);
    const heat = expectedHeatBurn(dt);
    sim.stepWorld(dt);actualTicks++;
    let compWood = 0;
    for (const b of sim.buildings) {
      const was = prevProgress.get(b);
      if (was !== undefined && was < 1 && b.progress >= 1) {
        compWood += Number(b.materialsDelivered) || 0;
        completions++;
      }
      prevProgress.set(b, b.progress);
    }
    const clearDelta = sim.buildings.reduce((n, b) => n + (Number(b.clearedWood) || 0), 0) - clearBefore;
    if (clearDelta > 1e-9) clearedEvents++;
    completedWood += compWood;
    heatTotal += heat;
    ev.firewood -= heat;
    ev.wood += clearDelta;
    // Each visible stone is a distinct physical source. Partial depletion counts too.
    ev.stone += rocksBefore-sim.grid.reduce((n,t)=>n+(t.rockRemaining||0),0);
    ev.wood -= compWood;

    const after = snap(sim);
    const residual = {};
    for (const k of KEYS) {
      residual[k] = (after[k] - before[k]) - (ev[k] - evBefore[k]);
      maxResidual[k] = Math.max(maxResidual[k], Math.abs(residual[k]));
    }
    if (KEYS.some(k => Math.abs(residual[k]) > 1e-4)) {
      badTicks++;
      if (samples.length < 8) samples.push({ t: +sim.gameTime.toFixed(2), residual, before, after, dEv: diffSnap(evBefore, ev), heat, clearDelta, compWood });
    }
    if (i % 20 === 0) {
      for (const l of sim.groundLots) {
        if (l.dest && (!sim.buildings.includes(l.dest) || l.dest.removed)) refBad++;
        if (l.worker && l.worker.lot !== l) refBad++;
        if (!Number.isFinite(l.amount) || l.amount < -1e-9) partitionBad++;
      }
      for (const b of sim.buildings) {
        if (!b || b.removed || b.progress >= 1) continue;
        const carried = sim.villagers.reduce((n, v) => n + (v.job === b && v.carry === 'wood' ? (Number(v.carryAmount) || 0) : 0), 0);
        if (Math.abs(carried - (Number(b.materialsInTransit) || 0)) > 1e-5) carryBad++;
      }
      for (const v of sim.villagers) {
        if (v.carry === 'wood' && !v.lot && !(v.job && v.job.progress < 1)) orphanCarry++;
      }
      // 仓储分区与可食账本投影一致性（粮仓 foodStock/flourStock 是 resources 总量的物理分区，不能再相加一次）
      const ft = sim.resources.foodTypes || {};
      const ftSum = Object.values(ft).reduce((n, x) => n + (Number(x) || 0), 0);
      if (Math.abs(ftSum - sim.resources.food) > 1e-3) foodSumBad++;
      let gf = 0, gq = 0;
      for (const b of sim.buildings) {
        if (b.type !== 'granary' && b.type !== 'barn') continue;
        const foodStock = Number(b.foodStock) || 0, flourStock = Number(b.flourStock) || 0;
        if (foodStock < -1e-9 || flourStock < -1e-9 || !Number.isFinite(foodStock) || !Number.isFinite(flourStock)) partitionBad++;
        gf += foodStock; gq += flourStock;
      }
      if (gf > (Number(sim.resources.food) || 0) + 1e-4 || gq > (Number(sim.resources.flour) || 0) + 1e-4) partitionBad++;
    }
    if ((i + 1) % ticksPerYear === 0) {
      const pre = snap(sim);
      const saved=sim.save(),loaded=sim.load();yearLoads++;
      prevProgress = new Map(sim.buildings.map(b => [b, b.progress]));
      installWrappers();
      const post = snap(sim);
      if (saved!==true||loaded!==true||!sameSnap(pre, post)) loadBad++;
    }
  }
  // 五年自动场景不保证狩猎开工（基线即如此：狩猎由 wildlife-herd-contract / tool-career-contracts 专门契约覆盖）。
  const requiredJobs = ['mill', 'bakery', 'tailor', 'mine', 'blacksmith', 'woodcutter'];
  check('EC3.2 五年逐 tick 九类物资守恒：显式石源、独立固定配方与其余白名单事件',
    badTicks === 0 && KEYS.every(k => maxResidual[k] <= 1e-4),
    { badTicks, maxResidual, samples });
  check('EC3.7 五年真实固定配方独立oracle（其他岗位仍仅运输对账）',recipeCalls>0&&recipeBad===0,{recipeCalls,recipeBad,recipeFailures});
  check('EC3.3 覆盖磨坊/面包房/裁缝/采矿/铁匠/劈柴与农田收割、清障、完工、取暖、工具磨损（狩猎另由专门契约覆盖）',
    requiredJobs.every(k => (byType[k] || 0) > 0) && fieldCount > 0 &&
    clearedEvents > 0 && completions > 0 && heatTotal > 0 && wearEvents > 0 && consumedCalls > 0,
    { byType, workCalls, fieldCount, fieldEvents, fieldEventByKind, clearedEvents, completions, completedWood, heatTotal: +heatTotal.toFixed(3), wearEvents, consumedCalls });
  check('EC3.4 工具磨损事件严格符合 40 周期阈值（无多扣/漏扣）', wearMismatch === 0, { wearMismatch, wearEvents });
  check('EC3.5 每年末存读档前后九类物资总量不变', loadBad === 0, { loadBad });
  check('EC3.6 批次引用、施工在途/携带、仓储分区与 foodTypes 投影全程一致',
    refBad === 0 && carryBad === 0 && orphanCarry === 0 && partitionBad === 0 && foodSumBad === 0,
    { refBad, carryBad, orphanCarry, partitionBad, foodSumBad });
  return {
    actualTicks,yearLoads,placed, workCalls, byType, fieldCount, fieldEventByKind,recipeCalls,recipeBad,recipeFailures,
    clearedEvents, completions, completedWood, heatTotal: +heatTotal.toFixed(3),
    wearEvents, consumedCalls, badTicks, loadBad, refBad, carryBad, orphanCarry, partitionBad, foodSumBad,
    maxResidual, final: snap(sim),
    resources: { food: +sim.resources.food.toFixed(3), flour: +sim.resources.flour.toFixed(3), firewood: +sim.resources.firewood.toFixed(3), tools: sim.resources.tools, toolWear: sim.resources.toolWear, clothes: sim.resources.clothes },
    breadBaked: sim.resources.breadBaked || 0, flourUsed: sim.resources.flourUsed || 0, pop: sim.villagers.length, buildings: sim.buildings.length, lots: sim.groundLots.length,
  };
}

for(const partition of partitions){
  const before={pass,fail,boots};
  if(partition==='short')runShort();
  else console.log('ECONOMY-CONSERVATION-SUMMARY',JSON.stringify(runLong()));
  if(fail===before.fail&&!economyCasesComplete(partition,passedCases.slice(before.pass)))
    check('economy receipt case identities differ from declared '+partition,false);
  console.log('ECONOMY-CONSERVATION-PARTITION',JSON.stringify({partition,passed:pass-before.pass,failed:fail-before.fail,boots:boots-before.boots}));
}
const label=economyLabel(partitions);
console.log(`${label}: ${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);

// R4 Phase 3.2 家庭与住房实验原型验证。
// 运行：node tests/verify_family_r4.mjs
// 不依赖浏览器；直接执行 node build.mjs 产出的单文件模块。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { BALANCE } from './balance-contracts.mjs';

const B = BALANCE.beds;

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
if (!fs.existsSync(htmlPath)) {
  console.error('请先运行 node build.mjs（构建产物不入库）。');
  process.exit(2);
}
const html = fs.readFileSync(htmlPath, 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*$/gm, '');

function makeStub() {
  const target = function () {};
  const proxy = new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
      if (p in t) return t[p];
      const v = makeStub();
      t[p] = v;
      return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); },
    construct() { return makeStub(); },
    has() { return true; },
  });
  return proxy;
}

const HOOK = `
globalThis.__sim = {
  get villagers(){return villagers}, get buildings(){return buildings}, get resources(){return resources},
  get grid(){return grid}, get p2(){return p2}, get gameTime(){return gameTime},
  get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  save, load, placeBuilding, canPlace, stepWorld, popCap, growthBlockReason, houseKey,
  houseOccupants, hallOccupants, totalOccupied, totalBeds, houseBeds, HALL_BEDS, HOUSE_BEDS,
  fast(sec, dt){ dt=dt||0.05; for(let i=0,n=Math.round(sec/dt);i<n;i++) stepWorld(dt); return gameTime; },
  completeBuilding(b){ b.progress=1; return b; },
  freeSpot(type){
    type=type||'house';
    for(const t of grid){
      if(t.water||t.build) continue;
      const x=Math.round(t.wx), z=Math.round(t.wz);
      if(canPlace(type,x,z,0)) return [x,z];
    }
    return null;
  },
  placeComplete(type){
    const spot=this.freeSpot(type);
    if(!spot) return null;
    this.placeBuilding(type,spot[0],spot[1],0,true);
    const b=this.buildings.at(-1);
    this.completeBuilding(b);
    return b;
  }
};`;

function boot() {
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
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
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
      clear: () => store.clear(),
    },
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r4-family.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.error(`FAIL ${name}`, extra ?? '');
  }
}
function sustain(s) {
  s.resources.food = 100;
  s.resources.health = 100;
  s.resources.foodTypes = { grain: 100, vegetable: 0, protein: 0, fruit: 0 };
  s.resources.nutritionRate = { grain: 1, vegetable: 1, protein: 1, fruit: 1 };
}
function keyOf(b) { return `${b.x},${b.z}`; }
function familyAt(s, b) { return s.p2.family.householdAt(keyOf(b)); }
function childCount(s) { return s.villagers.filter(v => v.ageStage === 'child').length; }

// 1. 默认关闭：无开关字段、无家庭状态、旧人口增长路径仍工作。
{
  const s = boot();
  check('R4.0 默认 p2.people.enabled=false', s.p2.people.enabled === false);
  check('R4.0 默认 resources.people/school/familyExperiment 均不写入', s.resources.peopleExperiment === undefined && s.resources.schoolExperiment === undefined && s.resources.familyExperiment === undefined);
  check('R4.0 默认 familyState 懒创建为 null', s.p2.family.state() === null);
  check(`R4.0 默认 popCap=${B.hall}`, s.popCap() === B.hall);

  s.save();
  const raw = JSON.parse(s.savedRaw);
  check('R4.0 默认存档不新增 people/family 开关与 familyState',
    raw.resources.peopleExperiment === undefined && raw.resources.schoolExperiment === undefined && raw.resources.familyExperiment === undefined && raw.resources.familyState === undefined,
    { peopleExperiment: raw.resources.peopleExperiment, familyState: raw.resources.familyState });

  sustain(s);
  const house = s.placeComplete('house');
  check(`R4.0 默认民居可完工且容量仍为 ${B.hall + B.house}`, !!house && s.popCap() === B.hall + B.house);
  const before = s.villagers.length;
  s.fast(25);
  check('R4.0 默认旧增长路径仍会刷成人移民（25s 内 +1）', s.villagers.length === before + 1,
    { before, after: s.villagers.length });
  check('R4.0 默认不生成家庭 profile', s.p2.family.families().length === 0 &&
    s.villagers.every(v => v.ageStage === undefined && v.familyId === undefined));
}

// 2. 开启后：成年男女配对、一户一民居、约 20s 生子、满员后不继续刷人。
{
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  s.p2.family.ensureInitialized();
  check('R4.1 初始 5 人均为成年且男女交替确定',
    s.villagers.length === 5 &&
    s.villagers.every(v => v.ageStage === 'adult' && (v.sex === 'M' || v.sex === 'F')) &&
    s.villagers.filter(v => v.sex === 'M').length === 3 &&
    s.villagers.filter(v => v.sex === 'F').length === 2);

  const house = s.placeComplete('house');
  check('R4.1 空民居完工', !!house && house.occupants === 0);
  const t0 = s.gameTime;
  s.fast(21);

  const families = s.p2.family.families();
  check('R4.1 空民居只形成 1 个家庭', families.length === 1, { families: families.length });
  const f = families[0];
  check('R4.1 家庭已完成配对并入住该民居',
    f && f.status === 'active' && f.houseKey === keyOf(house) && f.formedAt != null &&
    f.husbandIndex === 0 && f.wifeIndex === 1, f);
  const husband = s.villagers[f.husbandIndex];
  const wife = s.villagers[f.wifeIndex];
  check('R4.1 夫妻双向 spouse 索引与 homeHouseKey 正确',
    husband.spouseIndex === f.wifeIndex && wife.spouseIndex === f.husbandIndex &&
    husband.homeHouseKey === keyOf(house) && wife.homeHouseKey === keyOf(house));
  check('R4.1 民居 occupants=3（2 成人+1 儿童）且 house.familyId 指向该户',
    house.occupants === 3 && house.familyId === f.id, { occupants: house.occupants, familyId: house.familyId });
  check('R4.1 儿童已出生并记录 childOf/年龄/民居',
    f.children.length === 1 && childCount(s) === 1 &&
    s.villagers[f.children[0]].ageStage === 'child' &&
    s.villagers[f.children[0]].childOf === f.id &&
    s.villagers[f.children[0]].homeHouseKey === keyOf(house));
  check('R4.1 从空屋到生育约 20 游戏秒（19.9~20.3）',
    f.birthAt != null && f.birthAt - t0 >= 19.9 && f.birthAt - t0 <= 20.3,
    { elapsed: f.birthAt - t0, birthAt: f.birthAt, t0 });
  check('R4.1 生育消耗 10 食物且仍在充足阈值之上', s.resources.food > 75 && s.resources.food < 95,
    { food: s.resources.food });

  const popAfterBirth = s.villagers.length;
  s.fast(30);
  check('R4.2 满员民居不再刷人/不再生育（30s 人口与儿童数不变）',
    s.villagers.length === popAfterBirth &&
    childCount(s) === 1 &&
    house.occupants === 3 &&
    f.children.length === 1,
    { pop: s.villagers.length, occupants: house.occupants, children: f.children.length });

  const house2 = s.placeComplete('house');
  s.fast(21);
  check('R4.3 第二栋空民居形成第二户并生育（初始 5 人 +2 名儿童=7）',
    s.p2.family.families().length === 2 &&
    house2.occupants === 3 &&
    familyAt(s, house2) &&
    familyAt(s, house2).children.length === 1 &&
    s.villagers.length === 7,
    { families: s.p2.family.families().length, pop: s.villagers.length, house2: house2.occupants });
  check('R4.3 两户分别占用不同民居，不存在一户多屋',
    new Set(s.p2.family.families().map(x => x.houseKey)).size === 2 &&
    s.p2.family.households().filter(x => x.family).length === 2);
}

// 3. 食物/健康门与显式关闭。
{
  const s = boot();
  s.p2.peopleEnable();
  s.placeComplete('house');
  s.resources.food = 19;
  s.resources.health = 100;
  check('R4.4 食物不足时 growthReason=food', s.p2.family.growthReason().code === 'food');
  s.resources.food = 100;
  s.resources.health = 49;
  check('R4.4 健康不足时 growthReason=health', s.p2.family.growthReason().code === 'health');
  s.resources.health = 100;
  const t0 = s.gameTime;
  s.fast(1);
  check('R4.4 条件恢复后开始配对计时', s.p2.family.families().length === 1 &&
    s.p2.family.families()[0].formTimer > 0, s.p2.family.families()[0]);

  s.p2.peopleDisable();
  const pop = s.villagers.length;
  s.fast(10);
  check('R4.5 运行中关闭开关后家庭 tick 立即停止，人口不增加',
    s.p2.people.enabled === false && s.resources.peopleExperiment === undefined && s.villagers.length === pop);
}

// 4. 宿舍：可住两户、低幸福目标、工作间隔增加、不能生育；有民居后可迁出。
{
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  s.resources.tools = 20; // isolate dorm penalty from tool-dependent base happiness (boot tools=0)
  const dorm = s.placeComplete('dorm');
  check('R4.6 宿舍建筑已注册并可完工', !!dorm && dorm.type === 'dorm' && dorm.occupants === 0);

  s.fast(10);
  const dormFamilies = s.p2.family.dormFamiliesAt(keyOf(dorm));
  check(`R4.6 一栋宿舍可容纳 2 户成年家庭/${B.dorm} 名成人`,
    dormFamilies.length === 2 &&
    dorm.occupants === B.dorm &&
    dorm.familyIds.length === 2 &&
    s.villagers.filter(v => v.ageStage === 'child').length === 0,
    { families: dormFamilies.length, occupants: dorm.occupants, ids: dorm.familyIds });
  check('R4.6 宿舍家庭状态为 dorm 且没有生育计时',
    dormFamilies.every(f => f.status === 'dorm' && f.children.length === 0 && f.birthTimer === 0));

  const target = s.p2.wellbeing.targets();
  check('R4.7 两户宿舍使幸福目标从 85 降到 61（-12/户，封顶 -24）',
    target.happiness === 61 && s.p2.family.dormPenalty() === 24,
    { target: target.happiness, penalty: s.p2.family.dormPenalty() });
  check('R4.7 宿舍居民工作间隔在普通幸福下 +1s（6->7）',
    s.p2.workInterval(s.villagers[0]) === 7,
    { interval: s.p2.workInterval(s.villagers[0]), happiness: s.resources.happiness });
  check('R4.7 宿舍住户实际幸福向 61 漂移', s.resources.happiness <= 62,
    { happiness: s.resources.happiness });

  const popBeforeHouse = s.villagers.length;
  s.fast(25);
  check('R4.8 宿舍内不生育，25s 后人口仍为 5', s.villagers.length === popBeforeHouse &&
    childCount(s) === 0);

  const house = s.placeComplete('house');
  const t0 = s.gameTime;
  s.fast(21);
  const moved = s.p2.family.families().find(f => f.houseKey === keyOf(house));
  check('R4.9 空置民居出现后，一户从宿舍迁入并在约 20s 内生育',
    !!moved && moved.status === 'active' && moved.children.length === 1 &&
    moved.birthAt - t0 >= 19.9 && moved.birthAt - t0 <= 20.3,
    { moved, elapsed: moved?.birthAt - t0 });
  check('R4.9 宿舍迁出 2 名成人后剩 1 户/2 人，床位账同步',
    dorm.occupants === 2 &&
    s.p2.family.dormFamiliesAt(keyOf(dorm)).length === 1 &&
    house.occupants === 3,
    { dormOccupants: dorm.occupants, houseOccupants: house.occupants });
}

// 5. 存档/读档：开关、家庭索引、儿童、床位和计时器一致。
{
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  const house = s.placeComplete('house');
  s.fast(21);
  const beforeFamilies = s.p2.family.families();
  const beforeProfiles = s.p2.family.state().profiles;
  check('R4.10 存档前已有 1 户、1 个儿童',
    beforeFamilies.length === 1 && beforeFamilies[0].children.length === 1 &&
    beforeProfiles.length === 6);

  s.save();
  const rawText = s.savedRaw;
  const raw = JSON.parse(rawText);
  check('R4.10 存档包含 peopleExperiment=true 与 familyState（旧键不写入）',
    raw.resources.peopleExperiment === true && raw.resources.schoolExperiment === undefined && raw.resources.familyExperiment === undefined &&
    Array.isArray(raw.resources.familyState.families) &&
    Array.isArray(raw.resources.familyState.profiles));

  const s2 = boot();
  s2.savedRaw = rawText;
  s2.load();
  const loadedFamilies = s2.p2.family.families();
  const loadedHouse = s2.buildings.find(b => b.type === 'house' && b.progress === 1);
  check('R4.11 读档后开关保持开启、旧键已清理、人口/民居床位一致',
    s2.p2.people.enabled === true && s2.resources.peopleExperiment === true && s2.resources.schoolExperiment === undefined && s2.resources.familyExperiment === undefined &&
    s2.villagers.length === 6 &&
    loadedHouse.occupants === 3 &&
    loadedFamilies.length === 1,
    { pop: s2.villagers.length, occupants: loadedHouse?.occupants, families: loadedFamilies.length });
  const f = loadedFamilies[0];
  const child = s2.villagers[f.children[0]];
  check('R4.11 读档后夫妻、儿童关系与 homeHouseKey 恢复',
    f.husbandIndex === 0 && f.wifeIndex === 1 &&
    s2.villagers[f.husbandIndex].spouseIndex === f.wifeIndex &&
    s2.villagers[f.wifeIndex].spouseIndex === f.husbandIndex &&
    child.ageStage === 'child' && child.childOf === f.id &&
    child.homeHouseKey === keyOf(loadedHouse) &&
    s2.villagers[f.husbandIndex].homeHouseKey === keyOf(loadedHouse));
  check('R4.11 读档后 familyState.profiles 与村民数量一致',
    s2.p2.family.state().profiles.length === s2.villagers.length);

  s2.save();
  const raw2 = JSON.parse(s2.savedRaw);
  const norm = x => JSON.stringify(x);
  check('R4.12 二次存档家庭 JSON 不漂移',
    norm(raw2.resources.familyState.families) === norm(raw.resources.familyState.families) &&
    norm(raw2.resources.familyState.profiles) === norm(raw.resources.familyState.profiles));
}

// 6. 旧 R3 床位口径在开关开启时仍可复算（家庭户占用 2 成人+1 儿童，总床位按契约推导）。
{
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  const h1 = s.placeComplete('house');
  const h2 = s.placeComplete('house');
  s.fast(45); // 两栋空屋各自完成 20s 生育
  check(`R4.13 两户均为 3 人，议事厅余 1 名单身成人，总床位=${B.hall}+2*${B.house}`,
    h1.occupants === 3 && h2.occupants === 3 &&
    s.totalOccupied() === 7 && s.totalBeds() === B.hall + 2 * B.house &&
    s.villagers.length === 7,
    { h1: h1.occupants, h2: h2.occupants, occupied: s.totalOccupied(), beds: s.totalBeds(), pop: s.villagers.length });
}

// 7. R7 家庭自然增长：成年子女退出父母家庭并可配对入住新屋；空民居吸引新家庭迁入。
{
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  s.placeComplete('house');
  s.placeComplete('house');
  s.fast(45);
  const fams = s.p2.family.families();
  const kids = fams.flatMap(f => f.children).map(i => s.villagers[i]);
  check('R7.1 第一代两户各 1 童且性别平衡',
    fams.length === 2 && kids.length === 2 && new Set(kids.map(v => v.sex)).size === 2,
    { families: fams.length, sexes: kids.map(v => v.sex) });
  for (const v of kids) v.age = s.p2.people.constants.AGE_SECONDS - 0.01;
  s.fast(1);
  check('R7.2 达到成年年龄即退出父母家庭，成为可配对成人',
    s.p2.family.families().every(f => f.children.length === 0) &&
    kids.every(v => v.ageStage === 'adult' && v.familyId === null && v.childOf === null),
    kids.map(v => ({ ageStage: v.ageStage, familyId: v.familyId, childOf: v.childOf })));
  const h3 = s.placeComplete('house');
  s.fast(8);
  const f3 = familyAt(s, h3);
  check('R7.3 成年子女可配对入住新民居',
    s.p2.family.families().length === 3 && !!f3 && h3.occupants === 2,
    { families: s.p2.family.families().length, f3: !!f3, occupants: h3.occupants });
}
{
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  const h1 = s.placeComplete('house');
  const h2 = s.placeComplete('house');
  const h3 = s.placeComplete('house');
  s.fast(45);
  const f3 = familyAt(s, h3);
  check('R7.4 空民居吸引新家庭迁入（3 户 10 人）',
    s.p2.family.families().length === 3 && !!f3 && f3.children.length === 1 &&
    h3.occupants === 3 && s.villagers.length === 10,
    { families: s.p2.family.families().length, f3: !!f3, h3: h3.occupants, pop: s.villagers.length });
}

console.log(`\nR4 family verification: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

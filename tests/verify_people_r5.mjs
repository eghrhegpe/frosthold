// R5 统一「人」实验：学校/年龄 + 家庭/生育收成一套可组合系统。
// 运行：node tests/verify_people_r5.mjs
// 复用 core.mjs 的 vm 惰性 DOM/THREE 桩，执行构建产物里的真实模块。
// 覆盖：
//   1) 默认关闭：无 people/旧实验键、无 age/ageStage、儿童谓词恒 false；
//   2) 旧运行性别名（school*/family*）已退休；旧档键只读迁移并清理；
//   3) 组合闭环：成年配对→生子(age=0)→孩子入学→毕业 educated→产量 ×1.2，
//      同时家庭住房（一户 3 人）与宿舍（两户/幸福惩罚/工作间隔）成立；
//   4) 存档迁移：旧 R4 school-only / family-only 键迁移为 people，旧家庭儿童补 age；
//      新 people 存档读回一致、二次存档不漂移；默认档无新字段；
//   5) 统一关闭：peopleDisable / 旧 disable 别名还原产量与开关。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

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
  get grid(){return grid}, get p2(){return p2}, get gameTime(){return gameTime}, get SIZE(){return SIZE},
  get buildingDefs(){return buildingDefs},
  get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  save, load, placeBuilding, canPlace, seedBuild, stepWorld, spawnVillager, nearestJob,
  popCap, houseKey, releaseVillager, readyWorker, admissionPlan,
  get api(){return GameAPI},
  setSeason(s,t){seasonIndex=s;seasonTime=t},
  fast(sec, dt){ dt=dt||0.05; for(let i=0,n=Math.round(sec/dt);i<n;i++) stepWorld(dt); return gameTime; },
  completeBuilding(b){ b.progress=1; return b; },
  forceWork(b,v){ b.workers=[v]; v.job=b; v.state='working'; v.wait=0; v.x=b.x+1.3; v.z=b.z; return v; },
  findSpot(type){
    for(let z=-2;z<=SIZE+1;z++)for(let x=-2;x<=SIZE+1;x++){
      if(canPlace(type,x,z,0))return [x,z];
    }
    return null;
  },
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
  },
};`;

function boot() {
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r5-people.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra ?? ''); }
}
const approx = (a, b, eps = 0.05) => Math.abs(a - b) <= eps;
function sustain(s) {
  s.resources.food = 100;
  s.resources.health = 100;
  s.resources.foodTypes = { grain: 100, vegetable: 0, protein: 0, fruit: 0 };
  s.resources.nutritionRate = { grain: 1, vegetable: 1, protein: 1, fruit: 1 };
}
const keyOf = b => `${b.x},${b.z}`;

// ============ 1) 默认关闭 ============
{
  const s = boot();
  check('R5.1a p2.people.enabled/peopleEnabled 默认 false',
    s.p2.people.enabled === false && s.p2.peopleEnabled() === false);
  check('R5.1b 旧运行性别名/旧开关已退休',
    s.p2.schoolEnable === undefined && s.p2.schoolDisable === undefined &&
    s.p2.schoolExperiment === undefined && s.p2.familyExperiment === undefined &&
    s.p2.familySetEnabled === undefined && s.p2.peopleIsChild === undefined);
  check('R5.1c 关闭时无 age/ageStage/educated 字段',
    s.villagers.every(v => v.age === undefined && v.ageStage === undefined && v.educated === undefined));
  s.save();
  const raw = JSON.parse(s.savedRaw);
  check('R5.1d 默认存档无 people/school/family 键与状态',
    raw.resources.peopleExperiment === undefined &&
    raw.resources.schoolExperiment === undefined &&
    raw.resources.familyExperiment === undefined &&
    raw.resources.schoolState === undefined &&
    raw.resources.familyState === undefined,
    Object.keys(raw.resources).filter(k => /experiment|State/.test(k)));
  // 年龄/劳动资格分开：手工赋龄 5 岁时 isMinor=true，但实验关闭时 canWork 仍为 true。
  s.villagers[0].age = 360;
  check('R5.1e 关闭时：isMinor 仍看年龄，canWork 不拦人',
    s.p2.peopleIsMinor(s.villagers[0]) === true &&
    s.p2.peopleIsAdult(s.villagers[0]) === false &&
    s.p2.peopleCanWork(s.villagers[0]) === true);
}

// ============ 2) 单一规范入口 + 独立谓词 ============
{
  const s = boot();
  s.p2.peopleEnable();
  check('R5.2a peopleEnable → 只写 resources.peopleExperiment，不写旧镜像键',
    s.p2.peopleEnabled() === true && s.p2.people.enabled === true &&
    s.resources.peopleExperiment === true &&
    s.resources.schoolExperiment === undefined && s.resources.familyExperiment === undefined);
  check('R5.2b 统一初始成年年龄（22..26），无儿童',
    s.villagers.every((v, i) => approx(s.p2.people.ageYears(v), 22 + i, 1e-6)) &&
    s.p2.people.isMinor(s.villagers[0]) === false &&
    s.p2.people.isAdult(s.villagers[0]) === true);

  // 年龄 / 劳动资格 / 教育三个谓词互不代替。
  const probe = s.villagers[1];
  probe.age = 360; probe.educated = false;
  const minorUneducated = s.p2.people.isMinor(probe) && !s.p2.people.isAdult(probe) &&
    !s.p2.people.isEducated(probe) && !s.p2.people.canWork(probe);
  probe.educated = true;
  const minorEducated = s.p2.people.isMinor(probe) && !s.p2.people.isAdult(probe) &&
    s.p2.people.isEducated(probe) && !s.p2.people.canWork(probe);
  check('R5.2c 未成年无论是否毕业都不能上岗，且仍非成年',
    minorUneducated && minorEducated, { minorUneducated, minorEducated });

  const s2 = boot();
  s2.p2.peopleSetEnabled(true);
  check('R5.2d peopleSetEnabled(true) → 同一 people 状态且不写旧键',
    s2.p2.peopleEnabled() === true && s2.resources.peopleExperiment === true &&
    s2.resources.familyExperiment === undefined && s2.resources.schoolExperiment === undefined);
  check('R5.2e 开启后初始 5 人均成年、可工作、男女确定',
    s2.villagers.length === 5 &&
    s2.villagers.every(v => v.ageStage === 'adult' && s2.p2.peopleCanWork(v) &&
      s2.p2.peopleIsAdult(v) && (v.sex === 'M' || v.sex === 'F')));
}

// ============ 3) 组合闭环：生育→年龄→入学→毕业→产量 + 住房/宿舍 ============
{
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  const house = s.placeComplete('house');
  check('R5.3a 民居完工', !!house);
  const t0 = s.gameTime;
  s.fast(21);

  const families = s.p2.family.families();
  check('R5.3b 约 20s 形成 1 户并生育',
    families.length === 1 && families[0].status === 'active' && families[0].children.length === 1,
    { n: families.length, f: families[0] });
  const f = families[0];
  const child = s.villagers[f.children[0]];
  check('R5.3c 孩子出生 age≈0、ageStage=child、childOf 正确',
    Number.isFinite(child.age) && child.age < 1 &&
    child.ageStage === 'child' && child.childOf === f.id,
    { age: child.age, stage: child.ageStage });
  check('R5.3c2 出生不再叠加 120s 安置延迟（岗位由 peopleCanWork 拦截）',
    child.readyAt <= s.gameTime && !s.p2.peopleCanWork(child) &&
    s.p2.peopleIsMinor(child) && !s.p2.peopleIsEducated(child),
    { readyAt: child.readyAt, t: s.gameTime });
  check('R5.3d 家庭住房 occupants=3', house.occupants === 3);

  // 年龄随模拟推进。
  const ageAtBirth = child.age;
  s.fast(5);
  check('R5.3e 孩子年龄随世界推进（+5s 左右）', approx(child.age, ageAtBirth + 5, 0.1),
    { age: child.age, ageAtBirth });

  // 学校：完工、教师周期招生并毕业。
  const spot = s.findSpot('school');
  check('R5.3f 学校选址可用', !!spot);
  s.seedBuild('school', spot[0], spot[1]);
  const school = s.buildings.at(-1);
  check('R5.3g 学校完工且 1 岗位', school.progress === 1 && s.p2.jobs.school.canAssign(school, s.villagers[0]) === true);
  const teacher = s.villagers.find(v => s.p2.peopleCanWork(v) && s.p2.peopleIsAdult(v));
  s.forceWork(school, teacher);
  s.resources.tools = 999;
  s.fast(30);
  check('R5.3h 孩子入学并毕业（educated=true、enrolled 清除）',
    child.educated === true && child.enrolled === false && child.study === 0,
    { educated: child.educated, enrolled: child.enrolled, study: child.study, stats: s.p2.people.stats });
  check('R5.3h1 毕业后：仍未成年 + educated，但不能上岗（成年后才成为劳力）',
    s.p2.peopleIsMinor(child) === true && s.p2.peopleIsAdult(child) === false &&
    s.p2.peopleIsEducated(child) === true && s.p2.peopleCanWork(child) === false,
    { age: child.age, minor: s.p2.peopleIsMinor(child), educated: child.educated });
  const multEdu = s.p2.yieldMult(child, { type: 'gather' });
  const plain = s.villagers.find(v => v !== child && !v.educated);
  const multPlain = s.p2.yieldMult(plain, { type: 'gather' });
  check('R5.3i 毕业生产量 ×1.2（工具满 η=1），未毕业 ×1',
    approx(multEdu, 1.2, 1e-9) && approx(multPlain, 1, 1e-9),
    { multEdu, multPlain });

  // 宿舍：剩余成人可配对入住；幸福惩罚与工作间隔。
  const dorm = s.placeComplete('dorm');
  check('R5.3j 宿舍可建（20 木，免费放置）', !!dorm && dorm.type === 'dorm');
  s.fast(12);
  const dormFamilies = s.p2.family.dormFamiliesAt(keyOf(dorm));
  check('R5.3k 宿舍形成 1 户成人家庭（2 人），不能生育',
    dormFamilies.length === 1 && dorm.occupants === 2 &&
    dormFamilies.every(x => x.status === 'dorm' && x.children.length === 0),
    { occ: dorm.occupants, n: dormFamilies.length });
  check('R5.3l 宿舍幸福惩罚 -12（目标 73）',
    s.p2.family.dormPenalty() === 12 && s.p2.wellbeing.targets().happiness === 73,
    { penalty: s.p2.family.dormPenalty(), target: s.p2.wellbeing.targets().happiness });
  const dormResident = s.villagers.find(v => s.p2.family.isDormResident(v));
  check('R5.3m 宿舍居民工作间隔 +1s（普通幸福 6→7）',
    !!dormResident && s.p2.workInterval(dormResident) === 7,
    { interval: dormResident && s.p2.workInterval(dormResident) });
}

// ============ 4) 存档：旧 R4 键迁移 + 新档一致 ============
function legacySchoolSave() {
  const s = boot();
  s.p2.peopleEnable();
  const spot = s.findSpot('school');
  s.seedBuild('school', spot[0], spot[1]);
  s.villagers[2].age = 360;
  s.resources.food = 9999; s.resources.health = 85;
  s.forceWork(s.buildings.at(-1), s.villagers[0]);
  s.fast(30);
  s.p2.peopleSync();
  s.save();
  const raw = JSON.parse(s.savedRaw);
  // 模拟 R4 旧档：无 people 统一键，只有 schoolExperiment + schoolState。
  delete raw.resources.peopleExperiment;
  delete raw.resources.familyExperiment;
  raw.resources.schoolExperiment = true;
  return { raw, edu: s.villagers.filter(v => v.educated).length, ages: s.villagers.map(v => v.age) };
}
{
  const { raw, edu, ages } = legacySchoolSave();
  check('R5.4a 旧 school 档保留 schoolExperiment/schoolState',
    raw.resources.schoolExperiment === true && Array.isArray(raw.resources.schoolState.ages));
  const s2 = boot();
  s2.savedRaw = JSON.stringify(raw);
  s2.load();
  check('R5.4b 读旧 school 档迁移为 people 开启，旧键清理',
    s2.p2.peopleEnabled() === true && s2.resources.peopleExperiment === true &&
    s2.resources.schoolExperiment === undefined && s2.resources.familyExperiment === undefined);
  check('R5.4c 年龄/毕业数回填，学校重建',
    s2.villagers.every((v, i) => approx(v.age, ages[i], 0.05)) &&
    s2.villagers.filter(v => v.educated).length === edu &&
    s2.buildings.some(b => b.type === 'school' && b.progress === 1));
}

function legacyFamilySave() {
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  const house = s.placeComplete('house');
  s.fast(21);
  s.save();
  const raw = JSON.parse(s.savedRaw);
  // 模拟真正的 R4 family-only 档：无 people、无 schoolExperiment、无 schoolState（年龄镜像）。
  delete raw.resources.peopleExperiment;
  delete raw.resources.schoolExperiment;
  delete raw.resources.schoolState;
  raw.resources.familyExperiment = true;
  return { raw, houseKey: keyOf(house), pop: s.villagers.length };
}
{
  const { raw, houseKey, pop } = legacyFamilySave();
  check('R5.4d 旧 family 档保留 familyExperiment/familyState',
    raw.resources.familyExperiment === true && Array.isArray(raw.resources.familyState.families));
  const s2 = boot();
  s2.savedRaw = JSON.stringify(raw);
  s2.load();
  check('R5.4e 读旧 family 档迁移为 people 开启、旧键清理、人口/床位一致',
    s2.p2.peopleEnabled() === true && s2.resources.peopleExperiment === true &&
    s2.resources.familyExperiment === undefined && s2.resources.schoolExperiment === undefined &&
    s2.villagers.length === pop &&
    s2.buildings.find(b => b.type === 'house' && b.progress === 1)?.occupants === 3);
  const f = s2.p2.family.families()[0];
  const child = s2.villagers[f.children[0]];
  check('R5.4f 旧家庭儿童补出 age（未成年区间）且 ageStage=child、关系恢复',
    Number.isFinite(child.age) && child.age >= 0 && child.age < s2.p2.people.constants.AGE_SECONDS &&
    child.ageStage === 'child' && child.childOf === f.id &&
    child.homeHouseKey === houseKey,
    { age: child.age, stage: child.ageStage });
  check('R5.4g 旧家庭 profile 数量与村民一致',
    s2.p2.family.state().profiles.length === s2.villagers.length);
}

{
  // 新 people 档：三键/两状态齐全，二次存档不漂移。
  const s = boot();
  s.p2.peopleEnable();
  sustain(s);
  s.placeComplete('house');
  s.fast(21);
  s.save();
  const raw = JSON.parse(s.savedRaw);
  check('R5.4h 新档只含 peopleExperiment，无旧镜像键，school/family 状态齐全',
    raw.resources.peopleExperiment === true &&
    raw.resources.schoolExperiment === undefined && raw.resources.familyExperiment === undefined &&
    Array.isArray(raw.resources.schoolState.ages) &&
    Array.isArray(raw.resources.familyState.families));
  const beforeFamilies = JSON.stringify(raw.resources.familyState.families);
  const beforeProfiles = JSON.stringify(raw.resources.familyState.profiles);

  const s2 = boot();
  s2.savedRaw = s.savedRaw;
  s2.load();
  check('R5.4i 新档读回人口/家庭/儿童一致',
    s2.p2.peopleEnabled() && s2.villagers.length === 6 &&
    s2.p2.family.families().length === 1 &&
    s2.villagers[s2.p2.family.families()[0].children[0]].ageStage === 'child');
  s2.save();
  const raw2 = JSON.parse(s2.savedRaw);
  check('R5.4j 二次存档 family JSON 不漂移',
    JSON.stringify(raw2.resources.familyState.families) === beforeFamilies &&
    JSON.stringify(raw2.resources.familyState.profiles) === beforeProfiles);
}

// ============ 5) 统一关闭 ============
{
  const s = boot();
  s.p2.peopleEnable();
  s.villagers[0].educated = true; s.villagers[0].age = 30 * 360;
  s.resources.tools = 999;
  check('R5.5a 开启时 ×1.2', approx(s.p2.yieldMult(s.villagers[0], { type: 'gather' }), 1.2, 1e-9));
  s.p2.peopleDisable();
  check('R5.5b peopleDisable 关闭统一开关并清资源键、产量还原',
    s.p2.peopleEnabled() === false &&
    s.resources.peopleExperiment === undefined && s.resources.schoolExperiment === undefined &&
    s.resources.familyExperiment === undefined &&
    approx(s.p2.yieldMult(s.villagers[0], { type: 'gather' }), 1, 1e-9));

  const s2 = boot();
  s2.p2.peopleEnable();
  check('R5.5c peopleEnable 可再次开启', s2.p2.peopleEnabled() === true && s2.resources.peopleExperiment === true);
  s2.p2.peopleDisable();
  check('R5.5d peopleDisable 再关闭，无旧键残留',
    s2.p2.peopleEnabled() === false && s2.resources.peopleExperiment === undefined &&
    s2.resources.schoolExperiment === undefined && s2.resources.familyExperiment === undefined);

  const s3 = boot();
  s3.p2.peopleSetEnabled(true);
  check('R5.5e peopleSetEnabled(true) 幂等开启', s3.p2.peopleEnabled() === true);
  s3.p2.peopleSetEnabled(false);
  check('R5.5f peopleSetEnabled(false) 关闭', s3.p2.peopleEnabled() === false);
}

// ============ 6) 统一接纳：真实食品账、整户原子性、有效住房与公开游戏入口 ============
// 控制夹具中移除初始配对条件，测试外来家庭（不是通过伪造生产/赠送绕开接纳）。
function allMale(s){
  for(const v of s.villagers){
    v.sex='M';v.familyProfile.sex='M';
  }
}
function settlerFixture(food=150){
  const s=boot();s.p2.peopleEnable();sustain(s);allMale(s);
  const house=s.placeComplete('house');s.resources.food=food;
  return {s,house};
}
{
  const {s,house}=settlerFixture(150), before=s.resources.food;
  const plan=s.admissionPlan(2);
  s.p2.familyGrowthTick(20);
  const [a,b]=s.villagers.slice(-2), families=s.p2.family.families();
  check('R5.6a 整户按统一2人报价接纳、扣粮20、床位与关系精确',
    plan.count===2 && s.villagers.length===7 && approx(before-s.resources.food,20,1e-8) &&
    house.occupants===2 && families.length===1 &&
    a.familyId===b.familyId && a.spouseIndex===6 && b.spouseIndex===5 &&
    a.homeHouseKey===keyOf(house) && b.homeHouseKey===keyOf(house),
    {plan,pop:s.villagers.length,food:s.resources.food,house:house.occupants});
  check('R5.6b 两名成人各有30秒安置、不能重复派工',
    a.readyAt===s.gameTime+30 && b.readyAt===a.readyAt &&
    !s.readyWorker(a) && !s.readyWorker(b));
  s.p2.familyGrowthTick(0.05);
  check('R5.6c 同一住宅不重复接纳或扣粮',
    s.villagers.length===7 && approx(before-s.resources.food,20,1e-8) && house.occupants===2);
  const pause=s.api.execute({type:'setActive',buildingId:house.id,active:false});
  const demolish=s.api.execute({type:'demolish',buildingId:house.id});
  check('R5.6c2 容量不足时含居民民居的暂停和拆除均拒绝，不丢两名居民',
    !pause.ok && !demolish.ok && s.villagers.length===7 && house.occupants===2 && house.active!==false);
  s.save();const raw=s.savedRaw;const restored=boot();restored.savedRaw=raw;restored.load();
  check('R5.6d 原生存档保留新家庭、人口、粮与两人安置截止时刻',
    restored.villagers.length===7 && approx(restored.resources.food,s.resources.food,1e-8) &&
    restored.villagers.slice(-2).every(v=>v.readyAt===a.readyAt) &&
    restored.buildings.find(b=>b.type==='house')?.occupants===2);
}
{
  // 同种地图/房，搜一个只够一人但不足两人的真实预测区间。
  const {s,house}=settlerFixture();s.setSeason(2,80);
  for(let qty=20;qty<200;qty++){
    s.resources.food=qty;if(s.admissionPlan(2).count===1) break;
  }
  const plan=s.admissionPlan(2),before=s.resources.food;
  s.p2.familyGrowthTick(20);
  check('R5.6e 秋末预测只够一人时整户原子拒绝、不扣粮、不占床',
    plan.count===1 && s.villagers.length===5 && s.resources.food===before && !house.occupants &&
    s.p2.family.families().length===0,{plan,before});
  s.resources.food=150;s.p2.familyGrowthTick(8.05);
  check('R5.6f 真实储粮恢复才可重新尝试整户',
    s.villagers.length===7 && s.resources.food===130 && house.occupants===2);
}
{
  const {s,house}=settlerFixture(150);
  const p=s.api.execute({type:'setActive',buildingId:house.id,active:false});
  s.p2.familyGrowthTick(22);
  check('R5.6g API暂停民居后不计容量、不迁入',
    p.ok && s.popCap()===5 && s.villagers.length===5 && s.resources.food===150);
  const q=s.api.execute({type:'setActive',buildingId:house.id,active:true});
  s.p2.familyGrowthTick(22);
  check('R5.6h API恢复空民居后容量与整户重新开放',
    q.ok && s.popCap()===8 && s.villagers.length===7 && house.occupants===2);
}
{
  const s=boot();s.p2.peopleEnable();sustain(s);
  const dorm=s.placeComplete('dorm');
  const p=s.api.execute({type:'setActive',buildingId:dorm.id,active:false});
  s.p2.familyGrowthTick(20);
  check('R5.6h2 暂停宿舍不计床位，不能分配新家庭',
    p.ok && s.popCap()===5 && !dorm.occupants && s.p2.family.families().length===0);
}
{
  const s=boot();sustain(s);s.p2.peopleEnable();
  const house=s.placeComplete('house');s.p2.familyGrowthTick(6.1);
  s.resources.food=20;const before=s.resources.food;
  s.p2.familyGrowthTick(14.1);
  check('R5.6i 出生保留原10粮成本，但低粮预测拒绝、不增加人口',
    s.villagers.length===5 && s.resources.food===before && house.occupants===2);
  s.resources.food=150;s.p2.familyGrowthTick(14.1);
  check('R5.6j 补足粮再生育一人，年龄资格不另加安置等待',
    s.villagers.length===6 && s.resources.food===140 && house.occupants===3 &&
    s.villagers.at(-1).age===0 && s.villagers.at(-1).readyAt===s.gameTime &&
    !s.readyWorker(s.villagers.at(-1)));
}
{
  // 用真实API付费建造并推进实际游戏；仅将初始居民设为同一性别及充足食物的隔离条件。
  const s=boot();s.p2.peopleEnable();allMale(s);sustain(s);s.resources.food=180;
  const sites=s.api.sites('house',20), [x,z,rot]=sites[0];
  const r=s.api.execute({type:'build',building:'house',x,z,rot});
  let paid=0;const original=s.p2.food.consume;
  s.p2.food.consume=function(n,reason){const took=original.call(this,n,reason);if(reason==='growth')paid+=took;return took};
  while(r.ok&&s.gameTime<180&&s.villagers.length<7){
    const a=s.api.execute({type:'advance',seconds:0.5});if(!a.ok)break;
  }
  const adults=s.villagers.slice(5);
  check('R5.6k 公开API真实房屋工地完工、自然整户迁入、只发生20增长粮支付',
    r.ok && s.villagers.length===7 && paid===20 &&
    adults.every(v=>v.readyAt-s.gameTime>29 && !s.readyWorker(v)),
    {time:s.gameTime,paid,adults:adults.length,receipt:r});
}
{
  const s=boot();sustain(s);const house=s.placeComplete('house');
  s.resources.food=150;let paid=0;const original=s.p2.food.consume;
  s.p2.food.consume=function(n,reason){const took=original.call(this,n,reason);if(reason==='growth')paid+=took;return took};
  while(s.gameTime<40&&s.villagers.length<6)s.api.execute({type:'advance',seconds:0.5});
  check('R5.6l 普通模式保持单人10粮与30秒安置（无家庭字段）',
    s.villagers.length===6 && paid===10 && !s.readyWorker(s.villagers.at(-1)) &&
    s.villagers.at(-1).readyAt-s.gameTime>29 &&
    s.villagers.at(-1).familyId===undefined && house.occupants===1,
    {time:s.gameTime,pop:s.villagers.length,paid});
}
console.log(`\nR5 people verification: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

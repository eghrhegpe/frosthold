// R4 Phase 3.1 年龄阶段与学校：独立 node 验证（不依赖浏览器）。
// 运行：node tests/verify_school_r4.mjs
// 复用 core.mjs 的 vm 惰性 DOM/THREE 桩，执行构建产物里的真实模块。
// 覆盖：
//   1) 默认关闭：无 age/educated、无 UI、禁止放置、产量不被教育倍率影响、推进无副作用；
//   2) 开启：初始年龄分段、年龄随模拟秒推进、新居民成年年龄、超龄退学；
//   3) 学校：3×3/契约造价/1 岗，成人可任教，教师周期招收并毕业，educated 比例上升；
//   4) 产量：教育倍率（工具满/零两档），矿产实际产量、固定木柴配方；
//   5) 存档：开关与 age/educated/enrolled/study 镜像入库，读档自动启用并回填；默认档不启用；
//   6) 关闭开关：包装/UI/放置拦截全部还原。
import fs from 'node:fs';
import { BALANCE } from './balance-contracts.mjs';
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
  save, load, placeBuilding, canPlace, seedBuild, stepWorld, removeLastVillager,
  nearestJob, jobLimit, maxJobs, releaseVillager,
  // 方法形式：运行时读取模块内可能被开关包装替换的 spawnVillager 绑定（对象属性不会固化旧引用）。
  spawnVillager(...a){ return spawnVillager(...a); },
  fast(sec, dt){ dt=dt||0.05; for(let i=0,n=Math.round(sec/dt);i<n;i++) stepWorld(dt); return gameTime; },
  setDropSpy(fn){ const orig=dropGoods; dropGoods=function(...a){ if(fn)fn(...a); return orig.apply(this,a); };
    return ()=>{ dropGoods=orig; }; },
  findSpot(type){
    for(let z=-2;z<=SIZE+1;z++)for(let x=-2;x<=SIZE+1;x++){
      if(canPlace(type,x,z,0))return [x,z];
    }
    return null;
  },
  forceWork(b,v){ b.workers=[v]; v.job=b; v.state='working'; v.wait=0; v.x=b.x+1.3; v.z=b.z; return v; },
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
    location: { reload() {} },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r4-school.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra ?? ''); }
}
const approx = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;
const setSafe = (s) => { s.resources.food = 9999; s.resources.firewood = 9999; s.resources.health = 85; };

// ============ 1) 默认关闭 ============
{
  const s = boot();
  check('R4.1a 默认开关为 false', s.p2.people.enabled === false);
  check('R4.1b 关闭时无 age/educated/enrolled 字段', s.villagers.every(v => v.age === undefined && v.educated === undefined && v.enrolled === undefined));
  check('R4.1c 关闭时无持久化开关与 schoolState', s.resources.peopleExperiment === undefined && s.resources.schoolState === undefined);
  check('R4.1d 建造页/生产类型/总览无 school UI',
    !s.p2.pages.newBuild.some(r => r[0] === 'school') &&
    !s.p2.pages.productionTypes.includes('school') &&
    !s.p2.pages.overviewLines.some(f => f.__schoolLine));
  check('R4.1e 静态定义存在但 canAssign 拒绝（关闭）',
    !!s.buildingDefs.school && s.buildingDefs.school.cost.wood === BALANCE.buildingCosts.school.wood && s.buildingDefs.school.cost.stone === BALANCE.buildingCosts.school.stone &&
    s.buildingDefs.school.w === 3 && s.buildingDefs.school.d === 3 && s.buildingDefs.school.jobs === 1 &&
    s.p2.jobs.school.canAssign({ type: 'school' }, s.villagers[0]) === false);

  const spot = s.findSpot('school');
  check('R4.1f 能找到合法 3x3 选址', !!spot, spot);
  if (spot) {
    const woodBefore = s.resources.wood, stoneBefore = s.resources.stone, nBefore = s.buildings.length;
    const ok = s.placeBuilding('school', spot[0], spot[1], 0, false);
    check('R4.1g 关闭时放置被拦截、不扣资源、不新增建筑',
      ok === false && s.resources.wood === woodBefore && s.resources.stone === stoneBefore && s.buildings.length === nBefore);
  }

  // 即使手工把 educated 置 true，关闭时产量也不被改变（包装未安装）。
  const v = s.villagers[0];
  v.educated = true; v.age = 30 * 360;
  s.resources.tools = 0;
  const multOff = s.p2.yieldMult(v, { type: 'gather' });
  check('R4.1h 关闭时 educated 不产生 +20%（yieldMult 不含工具倍率）', approx(multOff, 1, 1e-9), { multOff });

  const manuallySetAge = s.villagers[0].age; // R4.1h 手工设置；关闭时不应随时间推进
  setSafe(s);
  s.fast(120);
  check('R4.1i 推进 120s 后无 schoolState、手动 age 不推进、人口不变',
    s.resources.schoolState === undefined && s.villagers.length === 5 &&
    s.villagers[0].age === manuallySetAge && s.villagers.slice(1).every(x => x.age === undefined),
    { age0: s.villagers[0].age, expect: manuallySetAge });
}

// ============ 2) 开启：年龄初始化/推进/新居民/退学 ============
{
  const s = boot();
  s.p2.peopleEnable();
  check('R4.2a 开启后运行时与持久化开关为 true（旧资源键不写入）', s.p2.people.enabled === true && s.resources.peopleExperiment === true && s.resources.schoolExperiment === undefined && s.resources.familyExperiment === undefined);
  const ages = s.villagers.map(v => s.p2.people.ageYears(v));
  // R5：初始村民与新迁入统一为成年确定性年龄 22..26 岁（旧 R4 开局 3 儿童表已废止，
  // 儿童改由家庭生育产生）；这里同时保留“年龄可按岁读取”的覆盖。
  check('R4.2b R5 统一初始成年年龄 22..26 岁',
    ages.length === 5 && ages.every((a, i) => approx(a, 22 + i, 1e-6)), ages);
  let kids = s.villagers.filter(v => (s.p2.peopleIsMinor(v) && !s.p2.peopleIsEducated(v))).length;
  check('R4.2c 初始 0 名学龄儿童、5 名成人（R5 口径）',
    kids === 0 && s.villagers.every(v => s.p2.people.ageYears(v) >= 2), { kids });
  // 显式赋龄保留“儿童判定/学龄计数”的原断言强度（旧表 [14,9,6]）。
  [1, 1.5, 1.75].forEach((y, k) => { s.villagers[k + 2].age = y * 360; s.villagers[k + 2].educated = false; });
  kids = s.villagers.filter(v => (s.p2.peopleIsMinor(v) && !s.p2.peopleIsEducated(v))).length;
  check('R4.2c2 赋龄后 3 名学龄儿童、2 名成人', kids === 3, { kids });

  setSafe(s);
  const before = s.villagers.map(v => v.age);
  s.fast(360); // 1 游戏年
  check('R4.2d 年龄随模拟秒推进 360s（1 游戏年）',
    s.villagers.every((v, i) => approx(v.age, before[i] + 360, 0.05)),
    s.villagers.map((v, i) => +(v.age - before[i]).toFixed(2)));

  // 新居民（增长/直接 spawn）成年年龄。
  s.removeLastVillager();
  const nv = s.spawnVillager();
  check('R4.2e 新 spawn 居民获得成年年龄', Number.isFinite(nv.age) && nv.age >= s.p2.people.constants.AGE_SECONDS, { age: nv.age });
  s.removeLastVillager();

  // 超龄退学：在校儿童满 16 岁未毕业 → enrolled 清除、educated 仍 false。
  // R5：初始无儿童，显式造一个学龄儿童（与 R4 开局赋龄等价）。
  const child = s.villagers[2];
  child.educated = false; child.enrolled = true; child.study = 10;
  child.age = s.p2.people.constants.AGE_YEARS * s.p2.people.constants.YEAR_SECONDS; // 已到成年年龄
  const gradBefore = s.p2.people.stats.graduated;
  s.fast(1);
  check('R4.2f 满成年年龄未毕业退学（enrolled=false、educated=false）',
    child.enrolled === false && child.educated === false && s.p2.people.stats.dropout === 1 &&
    s.p2.people.stats.graduated === gradBefore);
}

// ============ 3) 学校建造/岗位/毕业闭环 ============
{
  const s = boot();
  s.p2.peopleEnable();
  const spot = s.findSpot('school');
  check('R4.3a 学校选址可用', !!spot, spot);
  s.seedBuild('school', spot[0], spot[1]);
  const school = s.buildings.at(-1);
  check('R4.3b 学校完工、1 岗位、jobLimit=1',
    school.progress === 1 && s.jobLimit(school) === 1 && s.maxJobs(school) === 1);

  // R5：初始村民全成年；显式造一名学龄儿童用于任教/招生断言。
  const kid = s.villagers[2];
  kid.educated = false; kid.enrolled = false; kid.age = 360;
  const teacher = s.villagers.find(v => !(s.p2.peopleIsMinor(v) && !s.p2.peopleIsEducated(v)));
  check('R4.3c 成人可任教、儿童不可任教',
    s.p2.jobs.school.canAssign(school, teacher) === true &&
    s.p2.jobs.school.canAssign(school, kid) === false);

  // 屏蔽其他岗位，nearestJob 应把学校分给教师。
  for (const b of s.buildings) if (b !== school) b.active = false;
  const picked = s.nearestJob(teacher);
  check('R4.3d nearestJob 选中学校岗位', !!picked && picked.type === 'school', { type: picked?.type });

  // 直接置于工作态（绕开寻路，专注周期结算），跑 30s（默认 6s/周期，4 周期毕业）。
  s.forceWork(school, teacher);
  setSafe(s);
  const eduBefore = s.villagers.filter(v => v.educated).length;
  s.fast(30);
  const eduAfter = s.villagers.filter(v => v.educated).length;
  check('R4.3e 教师周期招收并毕业至少 1 名儿童，educated 比例上升',
    eduAfter > eduBefore && s.p2.people.stats.enrolled >= 1 && s.p2.people.stats.graduated >= 1,
    { eduBefore, eduAfter, stats: s.p2.people.stats });
  const grad = s.villagers.find(v => v.educated);
  check('R4.3f 毕业生 enrolled 清除、study 清零', grad && grad.enrolled === false && grad.study === 0);
}

// ============ 4) 产量叠乘：η工具 ×1.2 ============
{
  const s = boot();
  s.p2.peopleEnable();
  const edu = s.villagers[0]; edu.educated = true; edu.age = 30 * 360;
  const plain = s.villagers[1]; plain.educated = false; plain.age = 30 * 360;
  const b = { type: 'gather' };

  s.resources.tools = 999; // 岗位覆盖率=1 → η=1
  check('R4.4a 工具满：受教育 ×1.2、未教育 ×1',
    approx(s.p2.yieldMult(edu, b), 1.2, 1e-9) && approx(s.p2.yieldMult(plain, b), 1, 1e-9),
    { edu: s.p2.yieldMult(edu, b), plain: s.p2.yieldMult(plain, b) });

  s.resources.tools = 0;  // 工具不再乘产量：零工具时教育仍只乘 1.2，不乘 0.65
  check('R4.4b 零工具：受教育 1.2、未教育 1（工时另由工具速度处理）',
    approx(s.p2.yieldMult(edu, b), 1.2, 1e-9) && approx(s.p2.yieldMult(plain, b), 1, 1e-9),
    { edu: s.p2.yieldMult(edu, b), plain: s.p2.yieldMult(plain, b) });

  // Mechanism fixture, not a zero-stock playtest. Explicit manual target keeps
  // the mine open even with full tool coverage; real production remains native.
  function actualBatch(type, educated, kind, maxSeconds) {
    const t=boot();
    t.p2.peopleEnable();
    t.resources.tools=999;
    t.resources.wood=100;
    t.resources.firewood=0;
    t.resources.ore=0;
    const pos=t.findSpot(type);
    if(!pos) throw Error('No legal site for '+type);
    t.seedBuild(type,pos[0],pos[1]);
    const site=t.buildings.at(-1);
    const recipe=BALANCE.recipes[type];
    site.stopAt=type==='mine'?6:8;
    if(type==='woodcutter')site.inputs={wood:recipe.inputs.wood};
    const worker=t.villagers[0];
    worker.educated=educated;worker.age=30*360;
    t.forceWork(site,worker);
    let captured=null;
    const restore=t.setDropSpy((vv,bb,k,amount)=>{
      if(vv===worker&&bb===site&&k===kind&&captured===null)captured=amount;
    });
    try {
      for(let elapsed=0;captured===null&&elapsed<maxSeconds;elapsed+=.05)t.fast(.05);
    } finally {restore();}
    return captured;
  }
  const ore=BALANCE.recipes.mine.outputs.ore;
  const educatedOre=actualBatch('mine',true,'ore',9);
  const plainOre=actualBatch('mine',false,'ore',9);
  check('R4.4c 教育提升真实矿产 ×1.2',educatedOre===ore*1.2,{educatedOre});
  check('R4.4d 未教育矿工产量不变',plainOre===ore,{plainOre});
  const firewood=BALANCE.recipes.woodcutter.outputs.firewood;
  const educatedFirewood=actualBatch('woodcutter',true,'firewood',18);
  const plainFirewood=actualBatch('woodcutter',false,'firewood',18);
  check('R4.4f 固定劈柴配方不随教育改变',educatedFirewood===firewood&&plainFirewood===firewood,{educatedFirewood,plainFirewood});

  // 学校不使用工具：不应计入 12-p2-tools 的“需工具岗位”分母（启用时包装扣除）。
  const s4 = boot();
  s4.p2.peopleEnable();
  for (const b of s4.buildings) b.active = false; // 关停初始岗位，分母归零
  const postsBefore = s4.p2.tools.posts();
  const spot4 = s4.findSpot('school');
  s4.seedBuild('school', spot4[0], spot4[1]);
  const postsAfter = s4.p2.tools.posts();
  check('R4.4e 学校不计入需工具岗位分母', postsBefore === 0 && postsAfter === 0, { postsBefore, postsAfter });
}

// ============ 5) 存档回读 ============
{
  const s = boot();
  s.p2.peopleEnable();
  const spot = s.findSpot('school');
  s.seedBuild('school', spot[0], spot[1]);
  const school = s.buildings.at(-1);
  // R5：显式造一名学龄儿童，保证教师周期有学生可招/可毕业。
  const kid5 = s.villagers[2];
  kid5.educated = false; kid5.enrolled = false; kid5.age = 360;
  s.forceWork(school, s.villagers.find(v => !(s.p2.peopleIsMinor(v) && !s.p2.peopleIsEducated(v))));
  setSafe(s);
  s.fast(30);
  s.p2.peopleSync();
  const eduCount = s.villagers.filter(v => v.educated).length;
  const agesBefore = s.villagers.map(v => v.age);
  s.save();
  const raw = JSON.parse(s.savedRaw);
  check('R4.5a 存档含 peopleExperiment 与 schoolState（age/educated/enrolled/study）',
    raw.resources.peopleExperiment === true && raw.resources.schoolExperiment === undefined && raw.resources.familyExperiment === undefined &&
    Array.isArray(raw.resources.schoolState.ages) && raw.resources.schoolState.ages.length === s.villagers.length &&
    Array.isArray(raw.resources.schoolState.educated) &&
    raw.resources.schoolState.educated.some(Boolean),
    { keys: Object.keys(raw.resources.schoolState || {}) });

  const s2 = boot();
  s2.savedRaw = s.savedRaw;
  s2.load();
  check('R4.5b 读档自动启用开关、学校建筑重建、人口一致',
    s2.p2.people.enabled === true && s2.buildings.some(b => b.type === 'school' && b.progress === 1) &&
    s2.villagers.length === s.villagers.length);
  check('R4.5c 读档回填 age/educated',
    s2.villagers.every((v, i) => approx(v.age, agesBefore[i], 0.05)) &&
    s2.villagers.filter(v => v.educated).length === eduCount,
    { edu: s2.villagers.filter(v => v.educated).length, expect: eduCount });
  const age0 = s2.villagers[0].age;
  setSafe(s2);
  s2.fast(5);
  check('R4.5d 读档后年龄继续推进且无异常', s2.villagers[0].age > age0);

  // 默认档（未开启）读档不应启用。
  const s3 = boot();
  setSafe(s3);
  s3.fast(10);
  s3.save();
  const raw3 = JSON.parse(s3.savedRaw);
  check('R4.5e 默认存档无 people/school 字段', raw3.resources.peopleExperiment === undefined && raw3.resources.schoolExperiment === undefined && raw3.resources.schoolState === undefined);
  const s4 = boot();
  s4.savedRaw = s3.savedRaw;
  s4.load();
  check('R4.5f 默认档读回仍关闭、无 age 字段', s4.p2.people.enabled === false && s4.villagers.every(v => v.age === undefined));
}

// ============ 6) 关闭还原 ============
{
  const s = boot();
  s.p2.peopleEnable();
  const v = s.villagers[0]; v.educated = true; v.age = 30 * 360;
  s.resources.tools = 999;
  check('R4.6a 开启时 ×1.2', approx(s.p2.yieldMult(v, { type: 'gather' }), 1.2, 1e-9));
  s.p2.peopleDisable();
  check('R4.6b 关闭后开关/资源键/UI 还原，产量回到 1',
    s.p2.people.enabled === false && s.resources.peopleExperiment === undefined &&
    !s.p2.pages.newBuild.some(r => r[0] === 'school') &&
    !s.p2.pages.productionTypes.includes('school') &&
    approx(s.p2.yieldMult(v, { type: 'gather' }), 1, 1e-9));
  const spot = s.findSpot('school');
  const ok = s.placeBuilding('school', spot[0], spot[1], 0, true);
  check('R4.6c 关闭后再次禁止放置', ok === false);
  // 重新开启幂等且不重复注册。
  s.p2.peopleEnable();
  check('R4.6d 重复 enable 不重复加 UI 行',
    s.p2.pages.newBuild.filter(r => r[0] === 'school').length === 1 &&
    s.p2.pages.overviewLines.filter(f => f.__schoolLine).length === 1);
}

console.log(`\nR4 school verification: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

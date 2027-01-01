// ===== 家庭/生育模块（R4 原型，R5 起并入统一「人」实验）=====
// 开关委托 p2.people.enabled（21-school.js）；R6 起旧 familyExperiment/familySetEnabled
// 别名已退休，旧档键只在读档迁移时读取并删除。默认完全关闭时，所有包装函数都转调
// 原始实现，不推进家庭计时器、不改变 popCap/床位/幸福/工作间隔，也不消费 rnd()。
//
// 口径（详见 _analysis/r4-family.md）：
//   * 民居最多一户配偶家庭、同时最多 1 名未成年子女；成年子女可继续住原屋至迁居，物理床位随住宅变体。
//   * 成年男女在“住房空位 + 食物 >=20 + 健康 >=50”同时满足时配对；实际新增人口另走统一 admissionPlan；空置民居先成家，
//     6 游戏秒完成配对，再经 14 游戏秒生育，总计约 20 游戏秒。
//   * 宿舍是过渡住房：每栋最多 2 户成年家庭、4 名成人，不能生育；每户使幸福目标 -12，
//     整栋封顶 -24；宿舍居民的生产周期额外 +1 秒（普通幸福 6s -> 7s，低幸福 9s -> 10s）。
//   * 生育和整户迁入统一走 admitVillagers，新增每人扣 10 粮并检查未来口粮。
//
// 本文件只在开关开启时写 v.sex/v.ageStage/v.familyId/v.spouseIndex/v.childOf 与
// resources.familyState；这些字段随 resources 整体存档。homeHouseKey 仍由 R3 床位账维护。

const FAMILY_FOOD_MIN = 20;
const FAMILY_HEALTH_MIN = 50;
const FAMILY_FORM_SECONDS = 6;
const FAMILY_BIRTH_SECONDS = 14;
const FAMILY_MAX_CHILDREN = 1;
const FAMILY_DORM_HOUSEHOLD_CAP = 2;
const FAMILY_DORM_CAP = 4;
const FAMILY_DORM_HAPPINESS_PER_FAMILY = 12;
const FAMILY_DORM_HAPPINESS_CAP = 24;
const FAMILY_DORM_WORK_EXTRA = 1;

let familySpawnContext = null;
let familyLoading = false;

// 唯一启用状态是 people（21-school.js）；这里不再有第二份开关。
function familyEnabled() {
  return typeof peopleEnabled === 'function' ? peopleEnabled() : false;
}
function familyCreateState() {
  return { version: 1, nextFamilyId: 1, profiles: [], families: [] };
}
function familyState() {
  if (!familyEnabled()) return null;
  if (!resources.familyState || typeof resources.familyState !== 'object' ||
      !Array.isArray(resources.familyState.families)) {
    resources.familyState = familyCreateState();
  }
  if (!Array.isArray(resources.familyState.profiles)) resources.familyState.profiles = [];
  if (!Number.isInteger(resources.familyState.nextFamilyId) || resources.familyState.nextFamilyId < 1) {
    resources.familyState.nextFamilyId = resources.familyState.families.length + 1;
  }
  return resources.familyState;
}
function familyProfileOf(v) {
  if (!v.familyProfile || typeof v.familyProfile !== 'object') v.familyProfile = {};
  return v.familyProfile;
}
function familyDefaultSex(index) { return index % 2 === 0 ? 'M' : 'F'; }
function familyBuildingAtKey(key) {
  return buildings.find(b => houseKey(b) === key);
}
function familyCompletedHouses() {
  return completedHouses();
}
function familyCompletedDorms() {
  return buildings.filter(b => b.type === 'dorm' && b.progress === 1 && b.active !== false);
}
function familyHouseholdAt(key) {
  const st = familyState();
  return st ? st.families.find(f => f.houseKey === key && (f.status === 'forming' || f.status === 'active')) : null;
}
function familyDormFamiliesAt(key) {
  const st = familyState();
  return st ? st.families.filter(f => f.dormKey === key && f.status === 'dorm') : [];
}
function familyUnpairedAdults(sex) {
  const out = [];
  villagers.forEach((v, i) => {
    // R5：成年口径与年龄真源统一（age>=16；年龄缺失按成年兜底），不再读 ageStage 字符串。
    const adult = typeof peopleIsAdult === 'function' ? peopleIsAdult(v) : v.ageStage === 'adult';
    if (adult && v.sex === sex && !Number.isInteger(v.familyId)) {
      out.push({ v, i });
    }
  });
  return out;
}
function familyFindPair() {
  const men = familyUnpairedAdults('M');
  const women = familyUnpairedAdults('F');
  if (!men.length || !women.length) return null;
  return { husband: men[0], wife: women[0] };
}
function familySetHome(v, key, b) {
  if (!v) return;
  const oldKey = v.homeHouseKey;
  if (oldKey === key) return;
  if (oldKey && oldKey !== key) {
    const old = familyBuildingAtKey(oldKey);
    if (old) old.occupants = Math.max(0, (old.occupants || 0) - 1);
  }
  v.homeHouseKey = key;
  if (b) b.occupants = (b.occupants || 0) + 1;
}
function familyEnsureProfiles() {
  if (!familyEnabled()) return;
  const st = familyState();
  villagers.forEach((v, i) => {
    const p = familyProfileOf(v);
    if (p.sex !== 'M' && p.sex !== 'F') p.sex = v.sex === 'F' || v.sex === 'M' ? v.sex : familyDefaultSex(i);
    // R5：v.age 是唯一真源。age 缺失时，旧 profile.ageStage==='child' 按 0 岁迁移，
    // 其余按成年初始化；已有 age 一律派生 ageStage，旧字符串不能反向覆盖年龄。
    if (!Number.isFinite(v.age)) {
      if (p.ageStage === 'child') {
        if (typeof peopleInitAge === 'function') peopleInitAge(v, i, { child: true });
        else v.age = 0;
      } else if (typeof peopleInitAge === 'function') {
        peopleInitAge(v, i);
      }
    }
    const derivedStage = typeof peopleAgeStage === 'function' ? peopleAgeStage(v) : null;
    if (derivedStage === 'adult' || derivedStage === 'child') {
      p.ageStage = derivedStage;
    } else if (p.ageStage !== 'adult' && p.ageStage !== 'child') {
      p.ageStage = 'adult';
    }
    if (!Number.isInteger(p.familyId)) p.familyId = Number.isInteger(v.familyId) ? v.familyId : null;
    if (!Number.isInteger(p.spouseIndex)) p.spouseIndex = Number.isInteger(v.spouseIndex) ? v.spouseIndex : null;
    if (!Number.isInteger(p.childOf)) p.childOf = Number.isInteger(v.childOf) ? v.childOf : null;
    v.sex = p.sex;
    v.ageStage = p.ageStage;
    v.familyId = p.familyId;
    v.spouseIndex = p.spouseIndex;
    v.childOf = p.childOf;
    v.familyIndex = i;
  });
  return st;
}
function familySerialize(force) {
  if (!familyEnabled() || (familyLoading && !force)) return;
  const st = familyEnsureProfiles();
  st.profiles = villagers.map(v => ({
    sex: v.sex,
    ageStage: v.ageStage,
    familyId: Number.isInteger(v.familyId) ? v.familyId : null,
    spouseIndex: Number.isInteger(v.spouseIndex) ? v.spouseIndex : null,
    childOf: Number.isInteger(v.childOf) ? v.childOf : null,
  }));
}
function familyCreatePair(husband, wife, location) {
  const st = familyState();
  const id = st.nextFamilyId++;
  const family = {
    id,
    husbandIndex: husband.i,
    wifeIndex: wife.i,
    houseKey: null,
    dormKey: null,
    status: 'forming',
    formTimer: 0,
    birthTimer: 0,
    formedAt: null,
    children: [],
  };
  st.families.push(family);
  const hv = husband.v, wv = wife.v;
  hv.familyId = id;
  wv.familyId = id;
  hv.spouseIndex = wife.i;
  wv.spouseIndex = husband.i;
  // 配对者必须是成年人；年龄真源同步派生 ageStage（不再直接写死字符串）。
  if (typeof peopleInitAge === 'function') { peopleInitAge(hv, husband.i); peopleInitAge(wv, wife.i); }
  if (typeof peopleSyncStage === 'function') { peopleSyncStage(hv); peopleSyncStage(wv); }
  else { hv.ageStage = 'adult'; wv.ageStage = 'adult'; }
  familyProfileOf(hv).familyId = id;
  familyProfileOf(wv).familyId = id;
  familyProfileOf(hv).spouseIndex = wife.i;
  familyProfileOf(wv).spouseIndex = husband.i;

  if (location.type === 'house') {
    family.houseKey = houseKey(location.b);
    family.status = 'forming';
    familySetHome(hv, family.houseKey, location.b);
    familySetHome(wv, family.houseKey, location.b);
    location.b.familyId = id;
  } else {
    family.dormKey = houseKey(location.b);
    family.status = 'dorm';
    family.formedAt = gameTime;
    familySetHome(hv, family.dormKey, location.b);
    familySetHome(wv, family.dormKey, location.b);
    location.b.familyIds = Array.isArray(location.b.familyIds) ? location.b.familyIds : [];
    if (!location.b.familyIds.includes(id)) location.b.familyIds.push(id);
  }
  return family;
}
function familyVacantHouse() {
  return familyCompletedHouses().find(b =>
    !familyHouseholdAt(houseKey(b)) &&
    !(b.occupants > 0) &&
    !b.familyId
  ) || null;
}
function familyMoveDormToHouse(family, house) {
  const oldDorm = family.dormKey ? familyBuildingAtKey(family.dormKey) : null;
  if (oldDorm) {
    oldDorm.familyIds = (oldDorm.familyIds || []).filter(id => id !== family.id);
  }
  family.dormKey = null;
  family.houseKey = houseKey(house);
  family.status = 'forming';
  family.formTimer = 0;
  family.birthTimer = 0;
  family.formedAt = null;
  for (const index of [family.husbandIndex, family.wifeIndex]) {
    const v = villagers[index];
    if (v) familySetHome(v, family.houseKey, house);
  }
  house.familyId = family.id;
}
function familyMoveWaitingDormFamilies() {
  const st = familyState();
  for (const family of st.families.filter(f => f.status === 'dorm')) {
    const house = familyVacantHouse();
    if (!house) break;
    familyMoveDormToHouse(family, house);
  }
}
// 住宅迁居报价必须纯读。成员先按家庭组成整体，再为无家庭的居民分配空床；
// 只移动本次关闭范围内受影响的居民，不把全村居民重新分配。
function familyRelocationPlan(excluded) {
  const closing = new Set(Array.from(excluded).filter(b => b && b.progress >= 1 &&
    (b.type === 'house' || b.type === 'dorm')));
  const keys = new Set(Array.from(closing,houseKey));
  const fail = reason => ({ok:false,reason,moves:[]});
  const loss = Array.from(closing).reduce((n,b) => n + (b.active === false ? 0 :
    b.type === 'house' ? houseCapacity(b) : FAMILY_DORM_CAP),0);
  if (loss > 0 && popCap()-loss < villagers.length) return fail('剩余住房床位不足，无法迁居');
  // 不调用 familyState()：UI / GameAPI / 框选报价不能创建或修补存档。
  const families = Array.isArray(resources.familyState?.families) ? resources.familyState.families : [];
  const moving = new Set(), groups = [], staying = [];
  for (const f of families) {
    const members = Array.from(new Set([f.husbandIndex,f.wifeIndex,...(f.children || [])]))
      .filter(i => Number.isInteger(i) && villagers[i]).map(i => villagers[i]);
    const origins = new Set([f.houseKey,f.dormKey,...members.map(v => v.homeHouseKey)].filter(Boolean));
    if (![...origins].some(k => keys.has(k))) {staying.push(f);continue;}
    if (members.some(v => moving.has(v) || (Number.isInteger(v.familyId) && v.familyId !== f.id)))
      return fail('家庭成员归属不一致，无法安全迁居');
    for (const v of members) moving.add(v);
    const canDorm = f.status !== 'single' && members.length === 2 && !(f.children || []).length &&
      members.every(v => peopleIsAdult(v));
    groups.push({family:f,members,origins,canDorm});
  }
  const singles = villagers.filter(v => !moving.has(v) && keys.has(v.homeHouseKey));
  if (singles.some(v => Number.isInteger(v.familyId))) return fail('家庭成员归属不一致，无法安全迁居');
  if (!groups.length && !singles.length) return {ok:true,reason:'',moves:[]};
  for (const v of singles) moving.add(v);
  const fixedByKey = new Map(), releasedByKey = new Map(), claimsByKey = new Map();
  for (const v of villagers) {
    const counts = moving.has(v) ? releasedByKey : fixedByKey, key = v.homeHouseKey;
    if (key) counts.set(key,(counts.get(key)||0)+1);
  }
  for (const f of staying) {
    const members = [f.husbandIndex,f.wifeIndex,...(f.children||[])];
    if (members.some(i => Number.isInteger(i) && moving.has(villagers[i])))
      return fail('家庭成员归属不一致，无法安全迁居');
    for (const key of new Set([f.houseKey,f.dormKey].filter(Boolean)))
      claimsByKey.set(key,(claimsByKey.get(key)||0)+1);
  }
  const available = buildings.filter(b => !b.removed && !closing.has(b) && b.progress === 1 &&
    (b.type === 'hall' || (b.active !== false && (b.type === 'house' || b.type === 'dorm'))));
  const keyOf = b => houseKey(b);
  // 优先保持已有家庭在民居，必要时再采用宿舍优先方案，避免成人双人户占走
  // 有子女家庭/单身需要的房间。每次都为整个关闭集合排除目标，不分步猜测。
  const assign = preferHouse => {
    const rooms = available.map(b => {
      const key = keyOf(b), fixed = fixedByKey.get(key)||0;
      const released = releasedByKey.get(key)||0, claims = claimsByKey.get(key)||0;
      return {b,key,used:Math.max(fixed,(b.occupants||0)-released),claims,
        cap:b.type === 'hall' ? HALL_BEDS : b.type === 'house' ? houseCapacity(b) : FAMILY_DORM_CAP};
    });
    const moves = [];
    const position = (a,b) => a.b.x-b.b.x || a.b.z-b.b.z;
    const houses = group => rooms.filter(r => r.b.type === 'house' && r.used === 0 &&
      !r.claims && r.cap >= group.members.length)
      .sort((a,b) => a.cap-b.cap || position(a,b));
    const dorms = group => !group.canDorm ? [] : rooms.filter(r => r.b.type === 'dorm' &&
      r.claims < FAMILY_DORM_HOUSEHOLD_CAP && r.used+group.members.length <= r.cap)
      .sort((a,b) => b.used-a.used || position(a,b));
    const ordered = groups.slice().sort((a,b) => Number(a.canDorm)-Number(b.canDorm) ||
      b.members.length-a.members.length || a.family.id-b.family.id);
    for (const group of ordered) {
      if (!group.members.length) {moves.push({...group,dest:null});continue;}
      const candidates = preferHouse && group.family.status !== 'dorm' ? [...houses(group),...dorms(group)] :
        [...dorms(group),...houses(group)];
      const room = candidates[0];
      if (!room) return null;
      ++room.claims; room.used += group.members.length;
      moves.push({...group,dest:room.b});
    }
    for (const v of singles) {
      // 单身与普通住房账保持相同优先级，不占用宿舍的家庭专用床。
      const free = rooms.filter(r => r.b.type !== 'dorm' && r.used < r.cap).sort((a,b) =>
        a.used-b.used || Math.hypot((v.x||0)-a.b.x,(v.z||0)-a.b.z) -
        Math.hypot((v.x||0)-b.b.x,(v.z||0)-b.b.z) || position(a,b));
      const room = free[0];
      if (!room) return null;
      ++room.used;
      moves.push({family:null,members:[v],origins:new Set([v.homeHouseKey]),dest:room.b});
    }
    return moves;
  };
  const moves = assign(true) || assign(false);
  return moves ? {ok:true,reason:'',moves} : fail('剩余住房无法完整安置家庭及居民，先建好合适住房');
}
// 批量拆除复用完整方案，但每步只提交与当前建筑有关的迁居；下一步仍重新报价。
// 两段提交：先放开本步所有成员旧床，再写新床和家庭位置。没有中途查询或资源结算。
function applyFamilyRelocation(plan,b) {
  const key = houseKey(b);
  const moves = plan.moves.filter(m => m.origins.has(key));
  // 兼容旧档中家庭成员曾被逐人改派的情况：若本步目的住宅还含有本批其他
  // 待迁家庭的成员/归属，先将这一依赖也纳入同一事务，避免瞬间超床。
  for (let i=0;i<moves.length;i++) if (moves[i].dest) {
    const destKey = houseKey(moves[i].dest);
    for (const m of plan.moves) if (m.origins.has(destKey) && !moves.includes(m)) moves.push(m);
  }
  for (const move of moves) for (const v of move.members) releaseHome(v);
  for (const {family:f,members,dest} of moves) {
    if (!f) {familySetHome(members[0],houseKey(dest),dest);continue;}
    const oldHouse = f.houseKey && familyBuildingAtKey(f.houseKey);
    const oldDorm = f.dormKey && familyBuildingAtKey(f.dormKey);
    if (oldHouse && oldHouse.familyId === f.id) oldHouse.familyId = null;
    if (oldDorm) oldDorm.familyIds = (oldDorm.familyIds || []).filter(id => id !== f.id);
    if (dest?.type === 'house' && f.status === 'dorm') {
      familyMoveDormToHouse(f,dest);
      for (const v of members) familySetHome(v,houseKey(dest),dest);
      continue;
    }
    f.houseKey = dest?.type === 'house' ? houseKey(dest) : null;
    f.dormKey = dest?.type === 'dorm' ? houseKey(dest) : null;
    if (!dest) {f.status = 'single';continue;}
    if (f.dormKey) {
      if (f.status !== 'dorm') {
        f.status = 'dorm'; f.formTimer = 0; f.birthTimer = 0; f.formedAt ??= gameTime;
      }
      dest.familyIds = [...new Set([...(dest.familyIds||[]),f.id])];
    } else dest.familyId = f.id;
    for (const v of members) familySetHome(v,houseKey(dest),dest);
  }
}
function familyAssignNewHouseholds() {
  for (const house of familyCompletedHouses()) {
    if (familyHouseholdAt(houseKey(house)) || (house.occupants || 0) > 0 || house.familyId) continue;
    const pair = familyFindPair();
    if (!pair) break;
    familyCreatePair(pair.husband, pair.wife, { type: 'house', b: house });
  }
}
function familyAssignDorms() {
  for (const dorm of familyCompletedDorms()) {
    if ((dorm.occupants || 0) + 2 > FAMILY_DORM_CAP) continue;
    if (familyDormFamiliesAt(houseKey(dorm)).length >= FAMILY_DORM_HOUSEHOLD_CAP) continue;
    const pair = familyFindPair();
    if (!pair) break;
    familyCreatePair(pair.husband, pair.wife, { type: 'dorm', b: dorm });
  }
}
function familyNextChildSex() {
  // Keep the next generation balanced: count minors and unpaired adults by sex.
  let males = 0, females = 0;
  for (const v of villagers) {
    if (!v || (v.sex !== 'M' && v.sex !== 'F')) continue;
    const minor = typeof peopleIsMinor === 'function' ? peopleIsMinor(v) : v.ageStage === 'child';
    if (!minor && Number.isInteger(v.familyId)) continue;
    if (v.sex === 'M') males++; else females++;
  }
  return males <= females ? 'M' : 'F';
}
function familyGrowChildren(st) {
  // 家庭成长继承：16 岁成年即退出父母家庭，成为可配对成人；搬入新居后父母可再生育。
  for (const family of st.families) {
    if (!Array.isArray(family.children) || !family.children.length) continue;
    const keep = [];
    for (const index of family.children) {
      const v = villagers[index];
      if (!v) continue;
      const adult = typeof peopleIsAdult === 'function' ? peopleIsAdult(v) : v.ageStage === 'adult';
      if (!adult) { keep.push(index); continue; }
      v.familyId = null;
      v.spouseIndex = null;
      v.childOf = null;
      const p = familyProfileOf(v);
      p.familyId = null;
      p.spouseIndex = null;
      p.childOf = null;
      if (typeof peopleAgeStage === 'function' && Number.isFinite(v.age)) v.ageStage = peopleAgeStage(v);
      if (typeof message === 'function') message('孩子长大成人，开始组建自己的家庭。');
    }
    family.children = keep;
  }
}
// 家庭策略与物理容量独立：一次最多育有一名未成年子女，同时必须有实际空床。
function familyBirthSpace(family,house) {
  return !!house && house.type === 'house' && house.progress === 1 && house.active !== false &&
    family.children.length < FAMILY_MAX_CHILDREN && (house.occupants || 0) < houseCapacity(house);
}
function familyBirth(family, house) {
  if (!familyBirthSpace(family,house)) return false;
  const childSex = familyNextChildSex();
  familySpawnContext = {
    familyId: family.id,
    houseKey: houseKey(house),
    childOf: family.id,
    ageStage: 'child',
    sex: childSex,
  };
  let child;
  try { [child] = admitVillagers(1, { exact: true, readyDelay: 0 }); }
  finally { familySpawnContext = null; }
  if (!child) return false;
  const childIndex = villagers.length - 1;
  family.children.push(childIndex);
  family.birthAt = gameTime;
  // R5：新生儿 age 从 0 开始（spawn 包装也会置 0，这里显式兜底），ageStage 派生为 child。
  child.age = 0;
  if (typeof peopleInitAge === 'function') peopleInitAge(child, childIndex, { child: true });
  child.ageStage = 'child';
  child.sex = childSex;
  child.familyId = family.id;
  child.childOf = family.id;
  child.spouseIndex = null;
  // 出生不再额外设 120s 安置延迟——能否上岗统一由 peopleCanWork（年龄/毕业）门控，
  // 否则提前毕业的孩子仍会被 readyWorker 挡住。FAMILY_CHILD_READY_SECONDS 保留为兼容导出。
  child.readyAt = gameTime;
  const p = familyProfileOf(child);
  p.ageStage = 'child';
  p.sex = child.sex;
  p.familyId = family.id;
  p.childOf = family.id;
  p.spouseIndex = null;
  if (typeof message === 'function') message('一户家庭迎来了孩子。');
  return true;
}
function familyAdvanceHouseholds(dt) {
  const st = familyState();
  for (const family of st.families) {
    if (family.status === 'dorm') continue;
    const house = familyBuildingAtKey(family.houseKey);
    if (!house || house.progress < 1 || house.active === false) continue;
    if (family.status === 'forming') {
      family.formTimer += dt;
      if (family.formTimer >= FAMILY_FORM_SECONDS) {
        family.status = 'active';
        family.formedAt = gameTime;
      }
      continue;
    }
    if (family.status !== 'active') continue;
    if (!familyBirthSpace(family,house)) continue;
    family.birthTimer += dt;
    if (family.birthTimer >= FAMILY_BIRTH_SECONDS) {
      familyBirth(family, house);
      family.birthTimer = 0;
    }
  }
}
function familyGrowthConditions() {
  const food = Number(resources.food) || 0;
  const health = Number.isFinite(resources.health) ? resources.health : 85;
  const foodOk = food >= FAMILY_FOOD_MIN;
  const healthOk = health >= FAMILY_HEALTH_MIN;
  return { food, health, foodOk, healthOk, allowed: foodOk && healthOk };
}
function familyHasBirthCapacity() {
  return familyCompletedHouses().some(house => {
    const family = familyHouseholdAt(houseKey(house));
    if (!family) return !(house.occupants > 0) && !house.familyId;
    return familyBirthSpace(family,house);
  });
}
function familyHasBirthInProgress() {
  const st = familyState();
  return st.families.some(f => {
    const house = familyBuildingAtKey(f.houseKey);
    return f.status === 'active' && familyBirthSpace(f,house);
  });
}
function familyGrowthReason() {
  const c = familyGrowthConditions();
  if (!c.foodOk) return { code: 'food', text: `存粮不足：家庭生育需要至少 ${FAMILY_FOOD_MIN} 食物。` };
  if (!c.healthOk) return { code: 'health', text: `健康不足：家庭生育需要健康达到 ${FAMILY_HEALTH_MIN}。` };
  if (!familyHasBirthCapacity()) {
    return { code: 'housing', text: '没有空置民居或家庭生育空间不足：每户同时最多一名未成年子女，且须有空床。宿舍不能生育。' };
  }
  if (familyHasBirthInProgress()) {
    const plan = admissionPlan(1);
    if (plan.count !== 1) return { code: 'food', text: plan.reason };
  }
  if (!familyFindPair() && !familyHasBirthInProgress()) {
    if (familyVacantHouse()) {
      const plan = admissionPlan(2);
      if (plan.count !== 2) return { code: 'food', text: plan.reason };
      return { code: 'settler', text: '空民居正在等待新家庭迁入。' };
    }
    return { code: 'pair', text: '缺少可配对的成年男女，或所有家庭都已达到实验中的儿童上限。' };
  }
  return { code: 'ready', text: '' };
}
let familySettlerTimer = 20;
function familyAdmitHousehold(dt) {
  const house = familyVacantHouse();
  if (!house) { familySettlerTimer = Math.max(familySettlerTimer, 8); return false; }
  familySettlerTimer -= dt;
  if (familySettlerTimer > 0) return false;
  const hi = villagers.length, wi = hi + 1;
  const [husband, wife] = admitVillagers(2, { exact: true });
  if (!husband || !wife) { familySettlerTimer = 8; return false; }
  releaseHome(husband);
  releaseHome(wife);
  husband.sex = 'M'; wife.sex = 'F';
  const hp = familyProfileOf(husband), wp = familyProfileOf(wife);
  hp.sex = 'M'; hp.familyId = null; hp.spouseIndex = null; hp.childOf = null;
  wp.sex = 'F'; wp.familyId = null; wp.spouseIndex = null; wp.childOf = null;
  familyCreatePair({ v: husband, i: hi }, { v: wife, i: wi }, { type: 'house', b: house });
  familySettlerTimer = 20;
  if (typeof message === 'function') message('一户新家庭迁入聚落。');
  return true;
}
function familyGrowthTick(dt) {
  if (!familyEnabled() || !SCENARIO.features.family) return;
  familyEnsureProfiles();
  const st = familyState();
  if (st) familyGrowChildren(st);
  const conditions = familyGrowthConditions();
  if (!conditions.allowed) return;
  familyMoveWaitingDormFamilies();
  familyAssignNewHouseholds();
  familyAssignDorms();
  familyAdmitHousehold(dt);
  familyAdvanceHouseholds(dt);
  familySerialize();
}
function familyDormFamilyCount() {
  return familyState()
    ? familyState().families.filter(f => f.status === 'dorm' && familyBuildingAtKey(f.dormKey)?.progress === 1).length
    : 0;
}
function familyDormPenalty() {
  if (!familyEnabled()) return 0;
  return Math.min(
    FAMILY_DORM_HAPPINESS_CAP,
    FAMILY_DORM_HAPPINESS_PER_FAMILY * familyDormFamilyCount()
  );
}
function familyIsDormResident(v) {
  if (!familyEnabled() || !v || !v.homeHouseKey) return false;
  const b = familyBuildingAtKey(v.homeHouseKey);
  return !!b && b.type === 'dorm' && b.progress === 1;
}
function familyOnVillagerRemoved(v) {
  if (!v) return;
  const st = familyState();
  if (!st) return;
  const index = Number.isInteger(v.familyIndex) ? v.familyIndex : villagers.length;
  const family = st.families.find(f => f.id === v.familyId);
  if (!family) {
    familySerialize();
    return;
  }
  if (family.husbandIndex === index) family.husbandIndex = null;
  if (family.wifeIndex === index) family.wifeIndex = null;
  family.children = family.children.filter(i => i !== index);
  if (family.husbandIndex == null && family.wifeIndex == null && family.children.length === 0) {
    st.families = st.families.filter(f => f.id !== family.id);
  } else {
    const remaining = family.husbandIndex ?? family.wifeIndex;
    const rv = Number.isInteger(remaining) ? villagers[remaining] : null;
    if (rv) {
      rv.familyId = null;
      rv.spouseIndex = null;
      const p = familyProfileOf(rv);
      p.familyId = null;
      p.spouseIndex = null;
    }
    family.status = 'single';
  }
  familySerialize();
}
function familyChildBirthAge(index, st) {
  // 旧 R4 家庭档儿童没有 age：优先按 family.birthAt 与当前 gameTime 推算存活秒数，
  // 取不到出生时间（或 gameTime 异常）时回退 0 岁。
  const fam = (st && st.families || []).find(f => Array.isArray(f.children) && f.children.includes(index));
  if (fam && Number.isFinite(fam.birthAt) && Number.isFinite(gameTime)) {
    return Math.max(0, gameTime - fam.birthAt);
  }
  return 0;
}
function familyRestore() {
  if (!familyEnabled()) return;
  const st = familyEnsureProfiles();
  // 迁移例外范围：仅当旧存档没有 schoolState（年龄快照）时，才用 family.birthAt
  // 纠正被“成年兜底”填出的年龄；有真实 age 快照时年龄仍为唯一真源，不被 profile 覆盖。
  const hadSchoolSnapshot = typeof peopleRestoreHadSchoolState === 'function'
    ? peopleRestoreHadSchoolState() : true;
  if (!Array.isArray(st.families)) st.families = [];
  villagers.forEach((v, i) => {
    const p = st.profiles[i] || {};
    const profile = familyProfileOf(v);
    if (p.sex === 'M' || p.sex === 'F') {
      v.sex = p.sex;
      profile.sex = p.sex;
    }
    // 年龄迁移：age 为真源。缺失时旧 child profile 按出生时间回填；
    // 仅无 schoolState 的旧家庭档才修正被成年兜底填出的年龄（见 hadSchoolSnapshot）。
    const legacyChild = p.ageStage === 'child';
    if (!Number.isFinite(v.age)) {
      if (legacyChild) {
        if (typeof peopleInitAge === 'function') peopleInitAge(v, i, { child: true });
        v.age = familyChildBirthAge(i, st);
      } else if (typeof peopleInitAge === 'function') {
        peopleInitAge(v, i);
      }
    } else if (!hadSchoolSnapshot && legacyChild && Number.isFinite(v.age) &&
               (typeof PEOPLE_AGE_SECONDS !== 'undefined') && v.age >= PEOPLE_AGE_SECONDS) {
      v.age = familyChildBirthAge(i, st);
    }
    const derivedStage = typeof peopleAgeStage === 'function' ? peopleAgeStage(v) : null;
    if (derivedStage === 'adult' || derivedStage === 'child') {
      v.ageStage = derivedStage;
      profile.ageStage = derivedStage;
    } else if (p.ageStage === 'adult' || p.ageStage === 'child') {
      v.ageStage = p.ageStage;
      profile.ageStage = p.ageStage;
    }
    v.familyId = Number.isInteger(p.familyId) ? p.familyId : null;
    v.spouseIndex = Number.isInteger(p.spouseIndex) ? p.spouseIndex : null;
    v.childOf = Number.isInteger(p.childOf) ? p.childOf : null;
    profile.familyId = v.familyId;
    profile.spouseIndex = v.spouseIndex;
    profile.childOf = v.childOf;
    v.familyIndex = i;
  });

  for (const b of buildings) {
    if (b.type === 'hall' || b.type === 'house' || b.type === 'dorm') {
      b.occupants = 0;
      if (b.type === 'house') b.familyId = null;
      if (b.type === 'dorm') b.familyIds = [];
    }
  }

  for (const family of st.families) {
    const validIndex = i => Number.isInteger(i) && i >= 0 && i < villagers.length;
    if (!validIndex(family.husbandIndex)) family.husbandIndex = null;
    if (!validIndex(family.wifeIndex)) family.wifeIndex = null;
    family.children = (family.children || []).filter(validIndex);

    if (family.houseKey) {
      const house = familyBuildingAtKey(family.houseKey);
      if (!house || house.progress < 1 || house.type !== 'house') {
        family.houseKey = null;
        if (family.status !== 'dorm') family.status = 'dorm';
      } else {
        for (const i of [family.husbandIndex, family.wifeIndex, ...family.children]) {
          if (validIndex(i)) villagers[i].homeHouseKey = family.houseKey;
        }
        house.familyId = family.id;
      }
    }
    if (family.dormKey) {
      const dorm = familyBuildingAtKey(family.dormKey);
      if (!dorm || dorm.progress < 1 || dorm.type !== 'dorm') {
        family.dormKey = null;
      } else {
        for (const i of [family.husbandIndex, family.wifeIndex]) {
          if (validIndex(i)) villagers[i].homeHouseKey = family.dormKey;
        }
        dorm.familyIds = dorm.familyIds || [];
        if (!dorm.familyIds.includes(family.id)) dorm.familyIds.push(family.id);
      }
    }
    if (!family.houseKey && !family.dormKey) family.status = 'single';
    else if (family.dormKey) family.status = 'dorm';
    else if (family.status === 'dorm') family.status = 'forming';
  }

  for (const v of villagers) {
    if (!v.homeHouseKey) continue;
    const b = familyBuildingAtKey(v.homeHouseKey);
    if (!b || b.progress < 1 || !['hall', 'house', 'dorm'].includes(b.type)) {
      v.homeHouseKey = null;
      continue;
    }
    b.occupants = (b.occupants || 0) + 1;
    if (b.type === 'dorm' && Number.isInteger(v.familyId)) {
      b.familyIds = b.familyIds || [];
      if (!b.familyIds.includes(v.familyId)) b.familyIds.push(v.familyId);
    }
  }
  familySerialize(true);
}
function familyEnsureBuildButton() {
  if (!familyEnabled() || typeof document === 'undefined') return;
  const bar = document.getElementById('buildbar');
  if (!bar || bar.querySelector('[data-build="dorm"]')) return;
  const btn = document.createElement('button');
  btn.dataset.build = 'dorm';
  btn.textContent = '🏠 宿舍 · '+buildCostShort('dorm');
  const rotate = bar.querySelector('#rotate');
  if (rotate && rotate.parentNode) rotate.parentNode.insertBefore(btn, rotate);
  else if (bar.appendChild) bar.appendChild(btn);
  if (btn.addEventListener) btn.addEventListener('click', () => setMode('dorm'));
}
// 家庭运行时接线（由统一 peopleEnable 调用）。
function familyRuntimeEnable() {
  familyEnsureProfiles();
  familyEnsureBuildButton();
}
// 开关只走 p2.peopleEnable()/p2.peopleSetEnabled()；?family=1 是开局快捷方式。
try {
  if (typeof location !== 'undefined' && /[?&](?:family|people)=1(?:&|$)/.test(location.search || '')) {
    if (typeof peopleEnable === 'function') peopleEnable();
  }
} catch (err) { /* 无 location 的 Node 桩忽略 */ }

// 建筑与建造页：默认不新增入口；开关开启后才出现宿舍。
buildingDefs.dorm = {
  label: '宿舍',
  cost: { wood: 20 },
  w: 2,
  d: 2,
  desc: '过渡住房：每栋最多 2 户成年家庭、4 名成人；不能生育，宿舍住户幸福目标降低。',
  jobs: 0,
};

p2.familyBuildRows = function () {
  const rows = p2.pages.newBuild;
  if (!familyEnabled()) return rows;
  if (rows.some(r => r[0] === 'dorm')) return rows;
  return rows.concat([[
    'dorm', '宿舍', buildCostText('dorm'),
    '过渡住房，最多 2 户成年家庭；不能生育，幸福目标较低。',
  ]]);
};

// 只在开关开启时替换人口/床位/增长解释；关闭时逐字调用原函数。
// 民居和议事厅继续使用普通床位账；只在家庭模式中增加宿舍容量。
const familyOriginalTotalBeds = totalBeds;
totalBeds = function familyTotalBeds() {
  return familyOriginalTotalBeds() + (familyEnabled() ? familyCompletedDorms().length * FAMILY_DORM_CAP : 0);
};
const familyOriginalTotalOccupied = totalOccupied;
totalOccupied = function familyTotalOccupied() {
  if (!familyEnabled()) return familyOriginalTotalOccupied();
  const dormOccupied = familyCompletedDorms().reduce((n, b) => n + (b.occupants || 0), 0);
  return hallOccupants() + houseOccupants() + dormOccupied;
};
const familyOriginalGrowthBlockReason = growthBlockReason;
growthBlockReason = function familyGrowthBlockReason() {
  if (!familyEnabled()) return familyOriginalGrowthBlockReason();
  return familyGrowthReason();
};

// 幸福目标：15 的实际漂移在 p2WellbeingStep 内直接调用局部 p2WellbeingTargets，
// 因此除了包装 p2.wellbeing.targets 供 UI 使用，还必须替换这个函数绑定。
// 关闭时原样转调，目标值与漂移速度均不变。
const familyOriginalWellbeingTargets = p2WellbeingTargets;
function familyWellbeingTargets() {
  const target = familyOriginalWellbeingTargets.apply(null, arguments);
  if (familyEnabled()) {
    target.happiness = clamp(
      (target.happiness ?? 85) - familyDormPenalty(),
      0, 100
    );
  }
  return target;
}
p2WellbeingTargets = familyWellbeingTargets;
p2.wellbeing.targets = familyWellbeingTargets;

// 宿舍居民工作间隔小幅增加；低幸福时在既有 9s 上继续叠加。
const familyOriginalWorkInterval = p2.workInterval;
p2.workInterval = function familyWorkInterval(v) {
  const interval = familyOriginalWorkInterval(v);
  if (familyIsDormResident(v)) return interval + FAMILY_DORM_WORK_EXTRA;
  return interval;
};

// 新出生儿童的 profile 初始化；默认关闭时只调用原 spawn。
const familyOriginalSpawnVillager = spawnVillager;
spawnVillager = function familySpawnVillager() {
  const v = familyOriginalSpawnVillager.apply(this, arguments);
  if (!familyEnabled()) return v;
  const ctx = familySpawnContext;
  // 先于 ensureProfiles 置 age=0，避免被成年初始化覆盖；age 是唯一真源。
  if (ctx && ctx.ageStage === 'child' && !Number.isFinite(v.age)) v.age = 0;
  familyEnsureProfiles();
  const p = familyProfileOf(v);
  if (ctx && ctx.ageStage === 'child') {
    if (typeof peopleInitAge === 'function') peopleInitAge(v, villagers.length - 1, { child: true });
    v.ageStage = 'child';
    v.sex = ctx.sex === 'M' || ctx.sex === 'F' ? ctx.sex : (v.sex === 'M' || v.sex === 'F' ? v.sex : (ctx.childOf != null ? 'F' : 'M'));
    v.familyId = ctx.familyId ?? null;
    v.childOf = ctx.childOf ?? null;
    v.spouseIndex = null;
    p.ageStage = 'child';
    p.sex = v.sex;
    p.familyId = v.familyId;
    p.childOf = v.childOf;
    p.spouseIndex = null;
    v.readyAt = gameTime; // 岗位门控统一为 peopleCanWork（年龄/毕业），不再用 120s 延迟
    if (ctx.houseKey) {
      const house = familyBuildingAtKey(ctx.houseKey);
      releaseHome(v);
      familySetHome(v, ctx.houseKey, house);
    }
  } else {
    if (typeof peopleInitAge === 'function') peopleInitAge(v, villagers.length - 1);
    v.ageStage = 'adult';
    p.ageStage = 'adult';
  }
  familySerialize();
  return v;
};

// 减员时清理家庭索引；R3 的 releaseHome 已先释放床位。
const familyOriginalRemoveLastVillager = removeLastVillager;
removeLastVillager = function familyRemoveLastVillager() {
  const v = familyOriginalRemoveLastVillager.apply(this, arguments);
  if (familyEnabled() && v) familyOnVillagerRemoved(v);
  return v;
};

p2.familyGrowthTick = familyGrowthTick;
p2.familySerialize = familySerialize;
p2.familyRestore = familyRestore;
p2.familyLoadBegin = function () { familyLoading = true; };
p2.familyLoadEnd = function () { familyLoading = false; };
p2.family = {
  constants: {
    foodMin: FAMILY_FOOD_MIN,
    healthMin: FAMILY_HEALTH_MIN,
    formSeconds: FAMILY_FORM_SECONDS,
    birthSeconds: FAMILY_BIRTH_SECONDS,
    houseCap: HOUSE_BEDS, // 旧诊断字段仅代表普通木屋物理床数
    maxChildren: FAMILY_MAX_CHILDREN,
    dormHouseholdCap: FAMILY_DORM_HOUSEHOLD_CAP,
    dormCap: FAMILY_DORM_CAP,
    dormHappinessPerFamily: FAMILY_DORM_HAPPINESS_PER_FAMILY,
    dormHappinessCap: FAMILY_DORM_HAPPINESS_CAP,
    dormWorkExtra: FAMILY_DORM_WORK_EXTRA,
  },
  enabled: familyEnabled,
  ensureInitialized: familyEnsureProfiles,
  serialize: familySerialize,
  restore: familyRestore,
  state: familyState,
  families: () => familyState()?.families || [],
  households: () => familyCompletedHouses().map(b => ({
    key: houseKey(b),
    building: b,
    family: familyHouseholdAt(houseKey(b)),
  })),
  dorms: () => familyCompletedDorms().map(b => ({
    key: houseKey(b),
    building: b,
    families: familyDormFamiliesAt(houseKey(b)),
  })),
  householdAt: key => familyHouseholdAt(key),
  dormFamiliesAt: key => familyDormFamiliesAt(key),
  growthReason: familyGrowthReason,
  growthConditions: familyGrowthConditions,
  dormPenalty: familyDormPenalty,
  isDormResident: familyIsDormResident,
};

p2.onLoad(() => {
  if (!familyEnabled()) return;
  familyEnsureProfiles();
  familyRestore();
  familyEnsureBuildButton();
});

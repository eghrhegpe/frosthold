// 建筑空间交互面：建筑定义声明合法访问点（局部坐标 + 用途 + 入口选择偏好），
// 占地区域复用 footprintCells() 推导外部边界，再旋转/吸附到实际格心。
// 访问点只描述“哪些外部边界格物理上可以交互”；占用与路径成本留给运行时各自计算。
// preferencePenalty（旧数据字段 penalty 为兼容别名）只用于入口选择评分：
//   选择分 = pathCost + preferencePenalty
// 它不是实际装卸工时，也不会进入村民状态机或劳动统计；若将来要表达侧面装卸更慢，
// 应另设真实 workTime，而不是复用本字段。
// 未声明 accessPoints 的建筑保持旧的 siteApproach / buildingApproach 行为。
const ACCESS_CARGO_ROLES = ['cargo', 'input', 'output', 'storage'];
const ACCESS_ROLE_LABELS = {worker: '工人', input: '原料', output: '产出', storage: '仓储', cargo: '货运'};

function matchAccessPurpose(roles, purpose) {
  const list = Array.isArray(roles) ? roles : [roles];
  if (!purpose || purpose === '*') return true;
  if (purpose === 'cargo') return list.some(r => ACCESS_CARGO_ROLES.includes(r));
  if (['input', 'output', 'storage'].includes(purpose)) return list.includes(purpose) || list.includes('cargo');
  return list.includes(purpose);
}

function buildingAccessHasDef(bOrType) {
  const type = typeof bOrType === 'string' ? bOrType : bOrType && bOrType.type;
  const def = buildingDefs[type], pts = def && def.accessPoints;
  return Array.isArray(pts) && pts.length > 0;
}

function buildingAccessPreferenceOf(point) {
  const raw = point && (point.preferencePenalty !== undefined ? point.preferencePenalty : point.penalty);
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

// 建筑局部点 -> 占地边界格。坐标与 Three.js Y 轴旋转及 meshOffset 保持同一口径。
// 3×3 等奇数占地先按 meshOffset 平移，再旋转，所以这里不能直接复用地图 floor 公式。
function buildingAccessSnapAxis(value) {
  const lo = Math.floor(value), hi = lo + 1;
  const dl = Math.abs(value - lo), dh = Math.abs(value - hi), m = Math.min(dl, dh), out = [];
  if (Math.abs(dl - m) < 1e-9) out.push(lo);
  if (Math.abs(dh - m) < 1e-9 && hi !== lo) out.push(hi);
  return out;
}

// ∂F：与占地四邻接、且不属于占地的可走边界格（仅几何；walkable 由 facts 另行判定）。
// P0：占地由生产 footprintCells 唯一定义，不再在访问模块复制 floor 公式。
function buildingAccessBoundaryCells(b) {
  const cells = footprintCells(b.type, b.x, b.z, b.rot || 0);
  const foot = new Set();
  for (const t of cells) if (t) foot.add(t.z * GRID_W + t.x);
  const boundary = new Set();
  for (const k of foot) {
    const gx = k % GRID_W, gz = (k - gx) / GRID_W;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = gx + dx, z = gz + dz;
      if (x < 0 || z < 0 || x >= GRID_W || z >= GRID_H) continue;
      const nk = z * GRID_W + x;
      if (foot.has(nk) || !grid[nk]) continue;
      boundary.add(nk);
    }
  }
  return [...boundary].sort((a, b) => a - b).map(k => {
    const gx = k % GRID_W, gz = Math.floor(k / GRID_W), t = grid[k];
    return {gx, gz, x: t.wx, z: t.wz};
  });
}

// 每个格保留按用途分开的规则（role -> 最小 preferencePenalty）；同一格同时承担 worker/input
// 等不同用途时不会因 Math.min 合并而丢失各自成本。
function buildingAccessRawCells(b) {
  if (!buildingAccessHasDef(b)) return [];
  const def = buildingDefs[b.type], pts = def.accessPoints;
  const rot = (((b.rot || 0) % 4) + 4) % 4;
  const [ox, oz] = meshOffset(b.type, rot);
  const cx = b.x + ox, cz = b.z + oz;
  const th = rot * Math.PI / 2, cos = Math.cos(th), sin = Math.sin(th);
  const boundary = new Set(buildingAccessBoundaryCells(b).map(q => q.gz * GRID_W + q.gx));
  const map = new Map();
  for (const p of pts) {
    if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.z))) continue;
    const xw = cx + Number(p.x) * cos + Number(p.z) * sin;
    const zw = cz - Number(p.x) * sin + Number(p.z) * cos;
    const xs = buildingAccessSnapAxis(xw + HALF_W - .5), zs = buildingAccessSnapAxis(zw + HALF_H - .5);
    const roles = Array.isArray(p.roles) && p.roles.length ? p.roles : [p.role || 'cargo'];
    const preferencePenalty = buildingAccessPreferenceOf(p);
    for (const gx of xs) for (const gz of zs) {
      if (gx < 0 || gz < 0 || gx >= GRID_W || gz >= GRID_H) continue;
      const k = gz * GRID_W + gx;
      if (!boundary.has(k) || !grid[k]) continue;
      let cell = map.get(k);
      if (!cell) {
        const t = grid[k];
        cell = {gx, gz, x: t.wx, z: t.wz, rules: new Map()};
        map.set(k, cell);
      }
      for (const role of roles) {
        const key = String(role || 'cargo');
        const prev = cell.rules.get(key);
        cell.rules.set(key, prev === undefined ? preferencePenalty : Math.min(prev, preferencePenalty));
      }
    }
  }
  return [...map.values()].sort((a, b) => a.gz - b.gz || a.gx - b.gx).map(c => {
    const rules = [...c.rules.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([role, preferencePenalty]) => ({role, preferencePenalty, penalty: preferencePenalty}));
    return {gx: c.gx, gz: c.gz, x: c.x, z: c.z, rules, roles: rules.map(r => r.role)};
  });
}

// 纯几何筛选：只返回该用途下建筑定义明确允许的交互格，并带上该用途的 preferencePenalty。
// 返回对象仍保留所有 rules/roles，供旋转预览和 GameAPI 说明“这一格还能做什么”。
// R4：同一建筑/朝向/坐标的入口几何与用途过滤结果在当前世界状态下可复用。
// 旋转、移动、读档都会改变 b.x/b.z/b.rot 或产生新建筑对象；缓存只保存纯几何，
// 不包含 walkable、工位占用、路径成本或村民状态。
const buildingAccessCellsCache = new WeakMap();
function buildingAccessCells(b, purpose) {
  const rot = (((b.rot || 0) % 4) + 4) % 4;
  const points = buildingDefs[b.type]?.accessPoints || null;
  const signature = `${b.x}|${b.z}|${rot}|${GRID_W}x${GRID_H}`;
  let entry = buildingAccessCellsCache.get(b);
  if (!entry || entry.signature !== signature || entry.points !== points) {
    entry = {signature, points, byPurpose: new Map()};
    buildingAccessCellsCache.set(b, entry);
  }
  const purposeKey = purpose || '*';
  const cached = entry.byPurpose.get(purposeKey);
  if (cached) return cached;

  const raw = buildingAccessRawCells(b);
  const out = [];
  for (const cell of raw) {
    const matched = cell.rules.filter(r => matchAccessPurpose(r.role, purpose));
    if (!matched.length) continue;
    const preferencePenalty = Math.min(...matched.map(r => r.preferencePenalty));
    out.push({
      gx: cell.gx, gz: cell.gz, x: cell.x, z: cell.z,
      rules: cell.rules.map(r => ({role: r.role, preferencePenalty: r.preferencePenalty, penalty: r.preferencePenalty})),
      roles: cell.roles.slice(),
      matchedRoles: matched.map(r => r.role),
      preferencePenalty,
      penalty: preferencePenalty // 旧调用点兼容别名；语义同 preferencePenalty
    });
  }
  entry.byPurpose.set(purposeKey, out);
  return out;
}

// 与 walkable() 共用同一个底层空间事实，避免预览阻挡原因和寻路布尔判定分叉。
function buildingAccessBlockedReason(gx, gz) {
  return walkBlockReason(gx, gz);
}

function buildingAccessReachableFrom(from, cell) {
  if (!from || !Number.isFinite(Number(from.x)) || !Number.isFinite(Number(from.z))) return false;
  return findPath(Number(from.x), Number(from.z), cell.x, cell.z).length > 0;
}

// 纯几何 + 地形事实：不包含工位占用、路径成本或村民状态，建造预览/GameAPI 可安全复用。
// 五项语义分开报告：
//   hasAccessDef   建筑定义是否声明入口规则（与是否映射成功无关）
//   validCells     已成功映射到占地边界的入口格数
//   walkableCells  其中当前地形/占用可走的格数
//   reachableCells 从 options.from 起点路径可达的格数（未给起点时为 null，不冒充 0）
//   availableStations 仅由 buildingAccessRuntimeFacts 提供，不混入纯事实。
function buildingAccessFacts(b, purpose, options = {}) {
  const hasAccessDef = buildingAccessHasDef(b);
  const mark = c => {
    const blockedReason = buildingAccessBlockedReason(c.gx, c.gz);
    return {...c, walkable: !blockedReason, blocked: !!blockedReason, blockedReason: blockedReason || null};
  };
  const cells = hasAccessDef ? buildingAccessCells(b, purpose).map(mark) : [];
  const from = options && options.from;
  const hasFrom = !!(from && Number.isFinite(Number(from.x)) && Number.isFinite(Number(from.z)));
  let reachableCells = null;
  if (hasFrom) {
    for (const c of cells) c.reachable = c.walkable && buildingAccessReachableFrom(from, c);
    reachableCells = cells.filter(c => c.reachable).length;
  }
  return {
    type: b.type, rot: (((b.rot || 0) % 4) + 4) % 4,
    purpose: purpose || '*', hasAccessDef,
    validCells: cells.length,
    walkableCells: cells.filter(c => c.walkable).length,
    reachableCells,
    cells,
    boundary: buildingAccessBoundaryCells(b).map(mark)
  };
}

// 运行时事实：在纯事实之上叠加实时工位占用与可到达工位数量，供 GameAPI/调试读取。
// buildingAccessFacts 本身仍然不读取 workSpots/freeStation，避免建造预览因村民占位误判入口不合法。
function buildingAccessRuntimeFacts(b, v, purpose) {
  const facts = buildingAccessFacts(b, purpose, {from: v});
  const spots = workSpots(v);
  const cells = facts.cells.map(c => ({...c, available: !!(c.walkable && freeStation(spots, c.x, c.z))}));
  return {
    ...facts,
    cells,
    availableStations: cells.filter(c => c.available).length,
    reachableStations: v ? cells.filter(c => c.available && c.reachable).length : null
  };
}

// 预览/状态栏摘要：只读 facts，不改变任何状态。用途与阻挡原因都从同一份事实派生。
function buildingAccessPreviewText(facts) {
  if (!facts || !facts.hasAccessDef) return '';
  if (!facts.validCells) return '入口：已声明但未落到占地边界';
  const roles = [...new Set((facts.cells || []).flatMap(c => c.roles || []))]
    .sort((a, b) => a.localeCompare(b));
  const bits = [`入口 ${facts.walkableCells}/${facts.validCells} 格可走`];
  if (roles.length) bits.push('用途 ' + roles.map(r => ACCESS_ROLE_LABELS[r] || r).join('/'));
  const prefs = (facts.cells || []).map(c => Number(c.preferencePenalty) || 0);
  const minPref = prefs.length ? Math.min(...prefs) : 0;
  bits.push(`优先面 +${minPref}`);
  const backups = [...new Set(prefs.filter(p => p > minPref))].sort((a, b) => a - b);
  if (backups.length) bits.push('备用面偏好 ' + backups.map(p => `+${p}`).join('/'));
  const reasonLabels = {water: '水域', rock: '岩石', occupied: '被占用', outside_map: '地图外'};
  const reasonCounts = new Map();
  for (const c of facts.cells || []) if (c.blockedReason) reasonCounts.set(c.blockedReason, (reasonCounts.get(c.blockedReason) || 0) + 1);
  if (reasonCounts.size) bits.push('阻挡 ' + [...reasonCounts.entries()].map(([r, n]) => `${reasonLabels[r] || r} ${n}`).join('、'));
  return bits.join(' · ');
}

// 运行时选择：只考虑建筑定义声明且匹配用途的格；对每个候选格按
// pathCost + preferencePenalty 比较（不是先按路径成本选最近再事后加惩罚）。
// 偏好只影响选择评分，不产生额外劳动时间。
function buildingAccessChoose(b, v, purpose) {
  const cells = buildingAccessCells(b, purpose);
  if (!cells.length) return null;
  const candidates = cells.filter(c => walkable(c.gx, c.gz) && dispatchStationFree(c.x, c.z, v))
    .map(c => ({...c, preferencePenalty: Number(c.preferencePenalty) || 0, penalty: Number(c.preferencePenalty) || 0}));
  if (!candidates.length) return null;
  const ap = reachableApproach(v, candidates, null, null,
    a => Number(a.preferencePenalty) || 0);
  if (!ap) return null;
  ap.accessPreferencePenalty = Number(ap.preferencePenalty) || 0;
  ap.accessPenalty = ap.accessPreferencePenalty; // 旧实验字段兼容别名
  ap.accessScore = (Number(ap.pathCost) || 0) + ap.accessPreferencePenalty;
  return ap;
}

// 初始生产建筑声明：水磨正面（+Z）是门口/粉袋/原粮袋所在的服务面，入口选择偏好最低；
// 另外三侧作为建筑定义明确允许的现场作业面，保留旧世界任意朝向仍可工作的可达性，
// 但在入口选择时需要付出绕行/搬运偏好成本（不是真实工时）。这里不是把“任意可走边界”当入口：未列出的格不合法。
buildingDefs.mill.accessPoints = [
  {x: 0, z: 1.5, roles: ['worker', 'input', 'output'], preferencePenalty: 0},
  {x: 0, z: -1.5, roles: ['worker', 'input', 'output'], preferencePenalty: 2},
  {x: -1.5, z: 0, roles: ['worker', 'input', 'output'], preferencePenalty: 2},
  {x: 1.5, z: 0, roles: ['worker', 'input', 'output'], preferencePenalty: 2}
];

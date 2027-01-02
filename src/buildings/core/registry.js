// 建筑模型注册表（阶段 1/3 引入；阶段 4 起是 makeBuilding 唯一的模型来源）。
//
// 所有 src 模块最终拼进同一个脚本作用域，这里用两个顶层 Map 保存：
//   buildingModelRegistry   : 建筑类型 → 模型工厂
//   buildingVariantRegistry : 建筑类型 → 变体表（key → { key, label, ...meta }）
//
// makeBuilding() 只查本注册表：找不到就抛错（不再静默回退到通用小屋 / p2.meshes 旧钩子），
// 这样「正式建筑漏注册」会在测试和运行时立刻暴露。market 的通用小屋是显式注册的普通模型。
//
// 工厂签名：function(g, ctx)，g 是已就位（position/rotation/userData）的 THREE.Group，
// ctx 由 makeBuilding 注入（box/roofMesh/roofPart/gable/wood/roof/mats/x/z/rot/progress/variant/type/def）。
// 工厂只负责往 g 里加网格与必要的 userData.stage 标记；outline 由 makeBuilding 统一追加。
//
// 变体是数据而不是散落的分支：同一个 type 下的变体用 registerBuildingVariant(type, key, meta) 登记，
// 模型工厂通过 ctx.variant 读取；预览器等工具用 getBuildingVariants(type) 自动列出，不再硬编码选项。
const buildingModelRegistry = new Map();
const buildingVariantRegistry = new Map();

// 注册一种建筑模型。重复注册同 type 会覆盖（便于迭代/热修），返回工厂本身。
function registerBuildingModel(type, factory) {
  if (typeof type !== 'string' || !type) throw new Error('registerBuildingModel: type 必须是非空字符串');
  if (typeof factory !== 'function') throw new Error(`registerBuildingModel(${type}): factory 必须是函数`);
  buildingModelRegistry.set(type, factory);
  return factory;
}

// 取已注册工厂；未注册返回 null（makeBuilding 据此直接抛错）。
function getBuildingModel(type) {
  return buildingModelRegistry.has(type) ? buildingModelRegistry.get(type) : null;
}

// 已注册类型列表（按 type 排序），供测试/调试/文档/预览器核对。
function listBuildingModels() {
  return [...buildingModelRegistry.keys()].sort();
}

// 登记某建筑的变体（如 house 的 stone）。必须先有该 type 的模型；meta.label 显示给人看。
function registerBuildingVariant(type, variant, meta = {}) {
  if (typeof type !== 'string' || !type) throw new Error('registerBuildingVariant: type 必须是非空字符串');
  if (typeof variant !== 'string' || !variant) throw new Error(`registerBuildingVariant(${type}): variant 必须是非空字符串`);
  if (variant === 'default') throw new Error(`registerBuildingVariant(${type}): 'default' 是保留的默认变体名，不用登记`);
  if (!buildingModelRegistry.has(type)) throw new Error(`registerBuildingVariant(${type}/${variant}): 请先 registerBuildingModel(${type})`);
  const table = buildingVariantRegistry.get(type) || new Map();
  const entry = { ...meta, key: variant, label: String(meta.label || variant) };
  table.set(variant, entry);
  buildingVariantRegistry.set(type, table);
  return entry;
}

// 已登记变体列表（按 key 排序）；无变体返回空数组。
function getBuildingVariants(type) {
  const table = buildingVariantRegistry.get(type);
  return table ? [...table.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) : [];
}


// 统一建筑身份入口：把历史别名/变体名归一化成一个明确的结果。
//   resolveBuilding('house')            -> { canonicalType:'house', variant:null, definition: buildingDefs.house, model }
//   resolveBuilding('house','stone')    -> { canonicalType:'house', variant:'stone', definition: buildingDefs.stoneHouse, model }
//   resolveBuilding('stoneHouse')       -> 兼容别名，等价于 house + stone（legacyAlias:true）
// 未知类型 / 未登记变体 / 别名与变体冲突 / 变体指向的定义不存在 都直接抛错，不再静默兜底。
function normalizeBuildingVariant(variant) {
  if (variant === undefined || variant === null || variant === '' || variant === 'default') return null;
  return String(variant);
}
function resolveBuilding(type, variant) {
  if (typeof type !== 'string' || !type) throw new Error('resolveBuilding: type 必须是非空字符串');
  let canonicalType = type, forcedVariant = null;
  if (type === 'stoneHouse') { canonicalType = 'house'; forcedVariant = 'stone'; }
  const model = getBuildingModel(canonicalType);
  if (!model) throw new Error(`建筑模型未注册：${type}（查找 key=${canonicalType}）——检查 src/buildings/ 是否调用 registerBuildingModel`);
  const variants = getBuildingVariants(canonicalType);
  let v = normalizeBuildingVariant(variant);
  if (forcedVariant) {
    if (v !== null && v !== forcedVariant) throw new Error(`建筑变体冲突：${type} 等价于 ${canonicalType}/${forcedVariant}，不能再指定变体 ${v}`);
    v = forcedVariant;
  }
  if (v !== null && !variants.some(e => e.key === v)) {
    const avail = ['default', ...variants.map(e => e.key)].join('、');
    throw new Error(`建筑变体未登记：${canonicalType}/${v}（可用：${avail}）`);
  }
  const variantMeta = v !== null ? variants.find(e => e.key === v) : null;
  const defKey = (variantMeta && variantMeta.def) ? variantMeta.def : canonicalType;
  const definition = variantMeta?.definition ?? buildingDefs[defKey];
  if (!definition) throw new Error(`建筑定义缺失：${canonicalType}${v ? '/' + v : ''} 指向 buildingDefs.${defKey}`);
  return { canonicalType, variant: v, definition, model, variantMeta, defKey, legacyAlias: type !== canonicalType };
}

// 建筑模型注册表（阶段 1/3 引入）。
//
// 所有 src 模块最终拼进同一个脚本作用域，这里用一个顶层 Map 保存「建筑类型 → 模型工厂」。
// makeBuilding() 的查找顺序是：
//   1) 本注册表（registerBuildingModel；阶段 4 起全部内置建筑、旧 p2.meshes 钩子与 market 通用兜底都在此注册）；
//   2) 旧的 p2.meshes[type] 扩展钩子（保留为外部/实验扩展点，当前 src 内无注册）；
//   3) genericBuildingModel 通用兜底（core/generic.js，未知类型时使用）。
//
// 工厂签名：function(g, ctx)，g 是已就位（position/rotation/userData）的 THREE.Group，
// ctx 由 makeBuilding 注入（box/roofPart/gable/wood/roof/mats/x/z/variant/type 等）。
// 工厂只负责往 g 里加网格与必要的 userData.stage 标记；outline 由 makeBuilding 统一追加。
//
// 命名统一带 buildingModel 前缀，避免与既有全局函数/变量冲突。
const buildingModelRegistry = new Map();

// 注册一种建筑模型。重复注册同 type 会覆盖（便于迭代/热修），返回工厂本身。
function registerBuildingModel(type, factory) {
  if (typeof type !== 'string' || !type) throw new Error('registerBuildingModel: type 必须是非空字符串');
  if (typeof factory !== 'function') throw new Error(`registerBuildingModel(${type}): factory 必须是函数`);
  buildingModelRegistry.set(type, factory);
  return factory;
}

// 取已注册工厂；未注册返回 null（调用方据此回退到 p2.meshes / genericBuildingModel）。
function getBuildingModel(type) {
  return buildingModelRegistry.has(type) ? buildingModelRegistry.get(type) : null;
}

// 已注册类型列表（按 type 排序），供测试/调试/文档核对。
function listBuildingModels() {
  return [...buildingModelRegistry.keys()].sort();
}

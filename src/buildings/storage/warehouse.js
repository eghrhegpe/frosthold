// 工业堆场模型：V1 复用通用建筑体块作为占位外观，不改动建筑注册表结构。
// 将来若要为区域堆场设计专用 3×3 外观，可替换本文件的注册工厂而不影响物流与库存契约。
registerBuildingModel('warehouse', genericBuildingModel);

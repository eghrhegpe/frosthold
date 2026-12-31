// 预览器运行时垫片：补上 10-defs-buildings.js 在 makeBuilding 运行时需要、但独立页不需要的全局。
// 与模型模块拼在同一脚本作用域；函数声明会提升，所以可在模型代码之前声明。
function heightAt() { return 0; }
const p2 = { meshes: {} };
const mats = createMats();

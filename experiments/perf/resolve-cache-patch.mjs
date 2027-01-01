// 实验内存补丁：缓存 resolveBuilding(type, variant) 的纯元数据查找结果。
// 建筑模型/变体注册在模块初始化时完成，运行期不再变更；缓存只保存成功结果，
// 非法类型/变体仍走原函数抛同样的错误。不改变返回对象，调用方只读使用。
export function resolveCachePatch() {
  return `
globalThis.__resolveCacheStats = {calls:0, hits:0, misses:0, size:0};
{
 const S = globalThis.__resolveCacheStats, cache = new Map(), orig = resolveBuilding;
 resolveBuilding = function(type, variant) {
  S.calls++;
  const key = String(type) + '\\u0000' + (variant === undefined || variant === null ? '' : String(variant));
  if (cache.has(key)) { S.hits++; return cache.get(key); }
  const r = orig.apply(this, arguments);
  S.misses++; cache.set(key, r); S.size = cache.size;
  return r;
 };
}
p2.__resolveCacheStats = globalThis.__resolveCacheStats;
`;
}

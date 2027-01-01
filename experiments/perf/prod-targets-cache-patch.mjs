// 实验内存补丁：仅在 productionQueue(v,...) 单次纯查询期间缓存 productionTargets()。
// productionQueue 全程只读，不改变资源/建筑/地面批次；离开时 finally 清空缓存。
// 不写回 src/ 或构建产物；用于验证“同一纯查询内复用未变化结果”的语义保持与收益。
export function prodTargetsCachePatch() {
  return `
globalThis.__prodTargetsCacheStats = {calls:0, hits:0, misses:0, queueCalls:0, queueMaxMisses:0};
{
 const S = globalThis.__prodTargetsCacheStats;
 const origPT = productionTargets, origPQ = productionQueue;
 let depth = 0, cache = null, missesThisQueue = 0;
 productionTargets = function(...a) {
  S.calls++;
  if (depth > 0) {
   if (cache !== null) { S.hits++; return cache; }
   S.misses++; missesThisQueue++;
   cache = origPT.apply(this, a);
   return cache;
  }
  S.misses++;
  return origPT.apply(this, a);
 };
 productionQueue = function(...a) {
  S.queueCalls++;
  if (depth > 0) return origPQ.apply(this, a);
  depth = 1; cache = null; missesThisQueue = 0;
  try { return origPQ.apply(this, a); }
  finally {
   if (missesThisQueue > S.queueMaxMisses) S.queueMaxMisses = missesThisQueue;
   depth = 0; cache = null;
  }
 };
}
p2.__prodTargetsCacheStats = globalThis.__prodTargetsCacheStats;
`;
}

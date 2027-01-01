// 实验内存补丁：在单次只读的 productionQueue / offerBuildingInputSupply 枚举期间，
// 复用不随该枚举变化的木柴与建筑输入投影结果（以及纯元数据 buildingInputEntries）。
// 不改变调度规则、不跨调用/跨 tick 保留缓存；仅实验用。
export function woodQueryCachePatch() {
  return `
globalThis.__woodQueryCacheStats = {scopes:0, depth:0, hits:{}, misses:{}, mineRockHits:0, mineRockMisses:0, mineRockInvalidations:0};
{
 const S = globalThis.__woodQueryCacheStats;
 let depth = 0, cache = {};
 const bump = (m, k) => { m[k] = (m[k] || 0) + 1; };
 function cached(key, fn) {
  return function(...a) {
   if (depth > 0) {
    if (Object.prototype.hasOwnProperty.call(cache, key)) { bump(S.hits, key); return cache[key]; }
    bump(S.misses, key);
    const r = fn.apply(this, a); cache[key] = r; return r;
   }
   return fn.apply(this, a);
  };
 }
 function withCache(fn, key) { return cached(key, fn); }
 firewoodProcessingReserve = withCache(firewoodProcessingReserve, 'firewoodProcessingReserve');
 firewoodHousingStock = withCache(firewoodHousingStock, 'firewoodHousingStock');
 heatingFuelSupply = withCache(heatingFuelSupply, 'heatingFuelSupply');
 woodcutterAutoStopTarget = withCache(woodcutterAutoStopTarget, 'woodcutterAutoStopTarget');
 fuelCoverTarget = withCache(fuelCoverTarget, 'fuelCoverTarget');
 const origBIE = buildingInputEntries;
 buildingInputEntries = function(type, variant) {
  const key = 'bie:' + type + '|' + (variant === undefined || variant === null ? '' : variant);
  if (depth > 0) {
   if (Object.prototype.hasOwnProperty.call(cache, key)) { bump(S.hits, 'buildingInputEntries'); return cache[key]; }
   bump(S.misses, 'buildingInputEntries');
   const r = origBIE.apply(this, arguments); cache[key] = r; return r;
  }
  return origBIE.apply(this, arguments);
 };
 const origMineRock = p2MineHasRock;
 const mineRockCache = new Map();
 function mineHasRockCached(x, z) {
  const key = x + ',' + z;
  if (mineRockCache.has(key)) { S.mineRockHits++; return mineRockCache.get(key); }
  S.mineRockMisses++;
  const r = origMineRock.call(this, x, z); mineRockCache.set(key, r); return r;
 }
 p2MineHasRock = mineHasRockCached;
 p2.p2MineHasRock = mineHasRockCached;
 const invalidateMineRock = () => { if (mineRockCache.size) { mineRockCache.clear(); S.mineRockInvalidations++; } };
 const origRemoveBoulder = removeBoulder;
 removeBoulder = function(...a) { invalidateMineRock(); return origRemoveBoulder.apply(this, a); };
 const origLoadOnce = loadOnce;
 loadOnce = function(...a) { invalidateMineRock(); const r = origLoadOnce.apply(this, a); invalidateMineRock(); return r; };
 function wrapScope(fn) {
  return function(...a) {
   if (depth > 0) return fn.apply(this, a);
   depth = 1; cache = {}; S.scopes++;
   try { return fn.apply(this, a); }
   finally { depth = 0; cache = {}; }
  };
 }
 productionQueue = wrapScope(productionQueue);
 offerBuildingInputSupply = wrapScope(offerBuildingInputSupply);
}
p2.__woodQueryCacheStats = globalThis.__woodQueryCacheStats;
`;
}

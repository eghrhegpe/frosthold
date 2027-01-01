import assert from 'node:assert/strict';
const code=`var PATH_FAILURES=null,PATH_FAILURE_SUSPEND=0,PATH_FAILURE_STATS={hits:0,misses:0,inserts:0,clears:0};
function invalidatePathFailures(){if(PATH_FAILURES)PATH_FAILURES.clear();if(PATH_FAILURE_STATS)PATH_FAILURE_STATS.clears++}
function cachedPathFailure(key){if(PATH_FAILURE_SUSPEND)return false;if(!PATH_FAILURES)PATH_FAILURES=new Set();if(PATH_FAILURES.has(key)){PATH_FAILURE_STATS.hits++;return true}PATH_FAILURE_STATS.misses++;return false}
function rememberPathFailure(key){if(PATH_FAILURE_SUSPEND)return;if(!PATH_FAILURES)PATH_FAILURES=new Set();if(PATH_FAILURES.size>=128)PATH_FAILURES.delete(PATH_FAILURES.values().next().value);PATH_FAILURES.add(key);PATH_FAILURE_STATS.inserts++}
`;
export function sourcePatch(s){const reps=[
['function findPath(sx,sz,tx,tz){',code+'function findPath(sx,sz,tx,tz){'],
['const size=GRID_W*GRID_H,start=s0.z*GRID_W+s0.x,target=goal.z*GRID_W+goal.x;','const size=GRID_W*GRID_H,start=s0.z*GRID_W+s0.x,target=goal.z*GRID_W+goal.x,key=start*size+target;if(cachedPathFailure(key))return [];'],
['\n return [];\n}\n// Multi-target Dijkstra:','\n rememberPathFailure(key);return [];\n}\n// Multi-target Dijkstra:'],
["clearedRock.add(t.z*GRID_W+t.x);t.type='grass';","clearedRock.add(t.z*GRID_W+t.x);t.type='grass';invalidatePathFailures();"],
['cells.forEach(t=>t.build=b);syncSiteStage(b);','cells.forEach(t=>t.build=b);invalidatePathFailures();syncSiteStage(b);'],
['footprintCells(type,x,z,0).forEach(t=>{if(t)t.build=b})}','footprintCells(type,x,z,0).forEach(t=>{if(t)t.build=b});invalidatePathFailures()}'],
['  t.road=true;\n  if(entityMaterialsEnabled())','  t.road=true;invalidatePathFailures();\n  if(entityMaterialsEnabled())'],
['b.rot=newRot;cells.forEach(t=>{t.build=b});clearDropFootprint();','b.rot=newRot;cells.forEach(t=>{t.build=b});invalidatePathFailures();clearDropFootprint();'],
['grid.forEach(t=>{if(t.build===b)t.build=null});if(isField(b)){','grid.forEach(t=>{if(t.build===b)t.build=null});invalidatePathFailures();if(isField(b)){'],
["}else if(!t.road){t.roadStone=false;t.bridge=t.type==='water';t.road=true;addRoadMesh(t)}\n _spotsVersion++;","}else if(!t.road){t.roadStone=false;t.bridge=t.type==='water';t.road=true;addRoadMesh(t)}\n invalidatePathFailures();_spotsVersion++;"],
['if(wasStone)hasStoneRoad=grid.some(x=>x&&x.roadStone);\n _spotsVersion++;','if(wasStone)hasStoneRoad=grid.some(x=>x&&x.roadStone);\n invalidatePathFailures();_spotsVersion++;'],
["b.mesh=mesh;b.site=null;b.variant=upgrade.variant;b.stage='complete';","b.mesh=mesh;b.site=null;b.variant=upgrade.variant;b.stage='complete';invalidatePathFailures();"],
["if(b.progress>=1){if(b.type==='plot')rebuildPlots();","if(b.progress>=1){invalidatePathFailures();if(b.type==='plot')rebuildPlots();"],
['function loadOnce(rawOverride=null){','function loadOnce(rawOverride=null){PATH_FAILURE_SUSPEND=(PATH_FAILURE_SUSPEND||0)+1;invalidatePathFailures();try{return loadOnceUncached(rawOverride)}finally{PATH_FAILURE_SUSPEND--;invalidatePathFailures()}}\nfunction loadOnceUncached(rawOverride=null){'],
['function loadWithRollback(){','function loadWithRollback(){PATH_FAILURE_SUSPEND=(PATH_FAILURE_SUSPEND||0)+1;invalidatePathFailures();try{return loadWithRollbackUncached()}finally{PATH_FAILURE_SUSPEND--;invalidatePathFailures()}}\nfunction loadWithRollbackUncached(){'],
['function gameSnapshotRestore(snapshot){','function gameSnapshotRestore(snapshot){PATH_FAILURE_SUSPEND=(PATH_FAILURE_SUSPEND||0)+1;invalidatePathFailures();try{return gameSnapshotRestoreUncached(snapshot)}finally{PATH_FAILURE_SUSPEND--;invalidatePathFailures()}}\nfunction gameSnapshotRestoreUncached(snapshot){']];for(const [a,b] of reps){assert.equal(s.split(a).length,2,a);s=s.replace(a,b)}return s}
export const experimentPatch=`globalThis.__experimentProbe={findPath,walkable,nearestWalkableCell,get cache(){return typeof PATH_FAILURES!=="undefined"?PATH_FAILURES:null},get stats(){return typeof PATH_FAILURE_STATS!=="undefined"?PATH_FAILURE_STATS:null},invalidate:typeof invalidatePathFailures!=="undefined"?invalidatePathFailures:()=>{},finishRoadTile,removeRoadTile,updateBuildingConstructionVisual,rotateForTest:b=>{inspect(b);$("rotateInspect").onclick();}};`;

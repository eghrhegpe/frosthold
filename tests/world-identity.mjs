// Short native save (cold) and GameSnapshot (hot) identity contract; no long-run simulation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {bootGame} from '../experiments/game-api.mjs';

const seed=11;
const probe={experimentPatch:'globalThis.__experimentProbe={get loadError(){return persistenceLoadError}};'};
const {sim,snapshot,api}=bootGame(seed,{historicalFrontierFixture:true,...probe});
sim.save();
const historical=JSON.parse(sim.savedRaw);
delete historical.world.terrainVersion;delete historical.world.frontierVersion;
const cold=bootGame(seed,{nativeRaw:JSON.stringify(historical),...probe});
assert.equal(cold.sim.experimentProbe.loadError,null);
const restoredWorld=cold.snapshot.capture().state.world;
assert.equal(restoredWorld.terrainVersion,1);assert.equal(restoredWorld.frontierVersion,0);
assert.equal(restoredWorld.width,22);assert.equal(restoredWorld.materialVersion,2);
console.log('PASS native cold boot: historical missing rules remain terrain 1 / frontier 0');

function rejected(override,expectedField,pattern,unsupported=false){
 const hot=structuredClone(snapshot.capture());Object.assign(hot.state.world,override);
 const previous=snapshot.digest(snapshot.capture());
 const out=snapshot.restore(hot);
 assert.equal(out.ok,false);assert.equal(out.code,unsupported?'badSnapshot':'worldMismatch');
 if(!unsupported)assert.equal(out.field,expectedField);
 assert.match(out.error,pattern);assert.equal(snapshot.digest(snapshot.capture()),previous);
 const d=structuredClone(historical);Object.assign(d.world,override);
 cold.sim.setSavedRawForWorkTest(JSON.stringify(d));assert.equal(cold.sim.load(),false);
 assert.match(cold.sim.experimentProbe.loadError,pattern);
 const world=cold.snapshot.capture().state.world;
 assert.equal(world.width,22);assert.equal(world.height,22);assert.equal(world.seed,seed);
}
rejected({frontierVersion:1},'frontierVersion',/开局地图与当前世界不一致/);
rejected({terrainVersion:2},'terrainVersion',/地形生成版本与当前世界不一致/);
rejected({terrainVersion:3},'terrainVersion',/地形生成版本与当前世界不一致/);
rejected({terrainVersion:9},null,/地形生成版本不受支持/,true);
rejected({materialVersion:1},null,/仅支持实体材料 V2/,true);
rejected({frontierVersion:2},null,/开局与地图规则版本不受支持/,true);
rejected({seed:12},'seed',/种子 12 与当前.*种子 11 不一致/);
rejected({width:23},'dimensions',/23×22 与当前世界 22×22/);
console.log('PASS 8 wrong-world/unsupported cases: native rejection, hot reason and non-mutation');
api.advance(1);
const root=snapshot.capture();api.advance(2);const future=snapshot.capture();
assert.equal(snapshot.restore(root).ok,true);assert.equal(snapshot.compare(root,snapshot.capture()).equal,true);
api.advance(2);assert.equal(snapshot.compare(future,snapshot.capture()).equal,true);
console.log('PASS exact warm branch: restore and identical future');

function terrainHash(host,size,frontier,version){
 return createHash('sha256').update(JSON.stringify(host.generateWorldTerrain(seed,size,size,frontier,version))).digest('hex');
}
for(const [size,f,v] of [[22,0,1],[36,1,2]]){
 const a=terrainHash(sim,size,f,v);assert.equal(a,terrainHash(cold.sim,size,f,v));
 console.log(`PASS deterministic TerrainData: seed=${seed} ${size}×${size} frontier=${f} terrain=${v} sha256=${a}`);
}

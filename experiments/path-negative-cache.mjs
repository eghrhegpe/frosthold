// Research-only negative A* result cache, real runtime and saved 32-person world.
// Default is original 3x AB/BA plus controlled mutation probes. --short runs one
// 20-second actual saved-world pair only; never counts the controlled fixtures as play.
import fs from 'node:fs';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {bootGame} from './game-api.mjs';import {sourcePatch,experimentPatch} from './path-negative-cache-patch.mjs';
// Only the independently rechecked 6e6f734 runtime is accepted. Newer road
// mutations invalidate the historical source anchors; never adapt silently.
const expectedHTML='af35e6fe3227bef3d27e5abf03d4f43c4024d4145ed2e1cb48fc0a39ee717d9f';
const actualHTML=crypto.createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))).digest('hex');
assert.equal(actualHTML,expectedHTML,'Historical 6e6f734 runtime required; see path-negative-cache-study.md for isolated checkout and build instructions');
const raw=fs.readFileSync(new URL('./fixtures/warehouse-fixture-seed77-12y.json',import.meta.url),'utf8');
const copy=x=>JSON.parse(JSON.stringify(x));
const short=process.argv.includes('--short');
// Exact AB/BA, 20s each. No cache during baseline. Report timing, no thresholds.
{
const times={old:[],negative:[]},final=[];
for(let n=0;n<(short?1:3);n++){for(const k of n%2?[1,0]:[0,1]){const h=bootGame(77,{nativeRaw:raw,...(k?{sourcePatch}:{}),experimentPatch});assert.equal(h.sim.villagers.length,32);const start=h.sim.gameTime;const t=performance.now(),r=h.api.advance(20),elapsed=performance.now()-t;assert.ok(r.ok);const snap=h.snapshot.capture();times[k?'negative':'old'].push(elapsed);final[k]=snap;console.log(JSON.stringify({n,variant:k?'negative':'old',elapsed,pop:h.sim.villagers.length,start,end:h.sim.gameTime,digest:h.snapshot.digest(snap),stats:h.sim.experimentProbe.stats}));}const h=bootGame(77,{nativeRaw:raw});const c=h.snapshot.compare(final[0],final[1]);assert.equal(c.equal,true,JSON.stringify(c));}
console.log(JSON.stringify({times,exact:true,short}));}
if(!short){
// Controlled topology only: actual game API and native actual mutators; not real gameplay balance.
{
const h=bootGame(11,{historicalFrontierFixture:true,sourcePatch,experimentPatch}),{sim,api,snapshot}=h,p=sim.experimentProbe,g=sim.grid,W=22;const at=(x,z)=>g[z*W+x],path=(a,b)=>p.findPath(a.wx,a.wz,b.wx,b.wz);sim.resources.wood=100;sim.resources.stone=100;for(const b of sim.buildings)b.active=false;
let col=16,z=10;for(let k=0;k<W;k++){const t=at(col,k);if(t.build){col=18;break}}
for(let k=0;k<W;k++){const t=at(col,k);assert.ok(!t.build);t.type='water';t.road=false;t.bridge=false;t.roadSite=false;delete t.roadStone;}
let a=at(col-1,z),b=at(col+1,z),m=at(col,z);for(const t of [a,b]){assert.ok(!t.build);t.type='grass';t.road=false;t.bridge=false;t.roadSite=false;delete t.roadStone;}p.invalidate();
assert.equal(path(a,b).length,0);const hit0=p.stats.hits;assert.equal(path(a,b).length,0);assert.equal(p.stats.hits,hit0+1);let c=p.stats.clears;
assert.ok(sim.pave([a,m,b],true));assert.ok(p.stats.clears>c);assert.equal(path(a,b).length,3);assert.ok(m.bridge);p.removeRoadTile(m,{refund:false});assert.equal(path(a,b).length,0);assert.equal(path(a,b).length,0);console.log('PASS bridge open/remove and negative hit');
const stone=sim.grid.find(t=>t.x<col-2&&t.type==='grass'&&!t.build&&!t.road&&!t.roadSite);c=p.stats.clears;assert.ok(p.cache.size);assert.ok(sim.pave([stone],true,{stone:true}));assert.ok(p.stats.clears>c);assert.equal(p.cache.size,0);assert.equal(path(a,b).length,0);console.log('PASS stone-road clears same-topology failure cache');
for(let k=0;k<W;k++){const t=at(col,k);t.type=k===z?'grass':'rock';t.road=false;t.bridge=false;t.roadSite=false;delete t.roadStone;}p.invalidate();assert.equal(path(a,b).length,3);
const action={type:'build',building:'plot',x:m.wx+.5,z:m.wz+.5,rot:0};c=p.stats.clears;let r=api.execute(action);assert.ok(r.ok,r.error);assert.ok(p.stats.clears>c);assert.equal(path(a,b).length,0);assert.equal(path(a,b).length,0);let plot=sim.buildings.find(x=>x.id===r.result.buildingId);
for(let i=0;i<120&&plot.progress<1;i++)api.advance(.5);assert.ok(plot.progress>=1,'actual completion not reached '+plot.progress);assert.equal(path(a,b).length,3);console.log('PASS real plot construction/normal lane completion at '+sim.gameTime);
r=api.execute({type:'demolish',buildingId:plot.id});assert.ok(r.ok,r.error);r=api.execute(action);assert.ok(r.ok,r.error);assert.equal(path(a,b).length,0);assert.ok(p.cache.size);assert.ok(api.execute({type:'demolish',buildingId:r.result.buildingId}).ok);assert.equal(path(a,b).length,3);console.log('PASS incomplete plot demolition reopens path');
for(let k=0;k<W;k++){const t=at(col,k);t.type='water';t.road=false;t.bridge=false;t.roadSite=false;delete t.roadStone;}p.invalidate();assert.equal(path(a,b).length,0);assert.ok(p.cache.size);const snap=snapshot.capture();c=p.stats.clears;assert.ok(snapshot.restore(snap).ok);assert.ok(p.stats.clears>c);assert.equal(p.cache.size,0);assert.equal(path(a,b).length,0);assert.ok(sim.save());c=p.stats.clears;assert.ok(sim.load());assert.ok(p.stats.clears>c);assert.equal(p.cache.size,0);console.log('PASS snapshot restore/native load clear cache');}
// Natural rock actual removeBoulder and actual rotate UI. Controlled barrier, not natural terrain study.
{
const h=bootGame(37,{historicalFrontierFixture:true,sourcePatch,experimentPatch}),{sim}=h,p=sim.experimentProbe,g=sim.grid,W=22;const at=(x,z)=>g[z*W+x],path=(a,b)=>p.findPath(a.wx,a.wz,b.wx,b.wz);
let rock=g.find(t=>t.type==='rock'&&t.boulderIndices?.length&&t.x>1&&t.x<W-2&&!g.some(q=>q.x===t.x&&q.build)&&[at(t.x-1,t.z),at(t.x+1,t.z)].every(q=>q.type==='grass'&&!q.build&&!q.roadSite));assert.ok(rock,'natural rock candidate');
let a=at(rock.x-1,rock.z),b=at(rock.x+1,rock.z),col=rock.x;for(let z=0;z<W;z++){const t=at(col,z);if(t===rock)continue;t.type='rock';t.road=false;t.bridge=false;t.roadSite=false;delete t.roadStone;}p.invalidate();
let nearest=p.nearestWalkableCell(rock.x,rock.z);assert.ok(nearest.x!==rock.x||nearest.z!==rock.z);assert.equal(path(a,b).length,0);const hit0=p.stats.hits;assert.equal(path(a,b).length,0);assert.equal(p.stats.hits,hit0+1);assert.ok(sim.removeBoulder(rock));assert.equal(p.cache.size,0);assert.equal(path(a,b).length,3);assert.deepEqual(copy(p.nearestWalkableCell(rock.x,rock.z)),{x:rock.x,z:rock.z});console.log(JSON.stringify({PASS:'natural rock final clear and nearest endpoint',cell:[rock.x,rock.z],oldNearest:nearest,newNearest:[rock.x,rock.z],route:path(a,b)}));
rock.type='rock';p.invalidate();assert.equal(path(a,b).length,0);const lumber=sim.buildings.find(x=>x.type==='lumber'),r0=lumber.rot,c0=p.stats.clears;p.rotateForTest(lumber);assert.equal(lumber.rot,(r0+1)%4);assert.ok(p.stats.clears>c0);assert.equal(p.cache.size,0);console.log('PASS UI rotate clears cache');}
// Failed native load rollback: compare ordinary engine vs patched after same actual bad save.
{
let out=[];for(const k of [0,1]){const t=bootGame(77,{nativeRaw:raw,...(k?{sourcePatch}:{}),experimentPatch});t.api.advance(1);if(k)assert.ok(t.sim.experimentProbe.cache?.size>0);assert.ok(t.sim.save());let bad=JSON.parse(t.sim.savedRaw);bad.world.seed=999;t.sim.setSavedRawForWorkTest(JSON.stringify(bad));assert.equal(t.sim.load(),false);if(k)assert.equal(t.sim.experimentProbe.cache.size,0);out[k]=t.snapshot.capture();console.log(JSON.stringify({variant:k?'negative':'original',failedLoad:true,digest:t.snapshot.digest(out[k]),stats:t.sim.experimentProbe.stats}))}
const v=bootGame(77,{nativeRaw:raw});const cmp=v.snapshot.compare(out[0],out[1]);assert.equal(cmp.equal,true,JSON.stringify(cmp));console.log('PASS failed native load rollback same original snapshot');
const fresh=bootGame(719,{historicalFrontierFixture:true,sourcePatch,experimentPatch});assert.ok(!fresh.sim.experimentProbe.cache?.size);assert.equal(fresh.sim.experimentProbe.stats.hits,0);console.log('PASS new world has fresh negative cache');}
}

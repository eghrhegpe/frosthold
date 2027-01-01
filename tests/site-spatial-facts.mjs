// Spatial quotes use live terrain + exact footprint accounting, never a future tick.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const json=x=>JSON.parse(JSON.stringify(x));
const boot=()=>bootGame(11,{tutorial:false});
{
 const h=boot(),{api,sim}=h;
 const [x,z,rot]=api.sites('gather',1)[0];
 const target={building:'gather',x,z,rot};
 const before=h.snapshot.capture(),q=api.explain(target).building;
 assert.ok(q.constructionExteriorAccess.exteriorWalkable>0);
 assert.ok(q.constructionExteriorAccess.villageReachable>0);
 assert.ok(h.snapshot.compare(before,h.snapshot.capture()).equal,'query changed world');
 const r=api.execute({type:'build',...target});assert.ok(r.ok);
 const b=sim.buildings.at(-1),actual=api.explain({buildingId:b.id});
 assert.deepEqual(json(q.constructionExteriorAccess),json(actual.building.exteriorAccess));
 assert.match(actual.detail,/外围可走/);
 // Seal only the building perimeter fixture, not the depot, then inspect.
 const cells=sim.footprintCells(b.type,b.x,b.z,b.rot),foot=new Set(cells);
 for(const t of cells)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
  const k=sim.grid.find(a=>a.x===t.x+dx&&a.z===t.z+dz);
  if(k&&!foot.has(k)){k.type='rock';k.bridge=false;}
 }
 assert.equal(api.explain({buildingId:b.id}).building.exteriorAccess.exteriorWalkable,0);
 assert.equal(api.explain({buildingId:b.id}).building.exteriorAccess.villageReachable,0);
 console.log('PASS S1 construction quote agrees with actual footprint; blocked perimeter is visible');
}
{
 const {sim,api,snapshot}=boot();sim.resources.wood=100;
 const [x,z,rot]=api.sites('gather',1)[0];sim.seedBuild('gather',x,z,rot);
 const b=sim.buildings.at(-1),before=sim.forageRangeStats(b);
 const candidate=api.sites('woodcutter',1000).map(([x,z,rot])=>({building:'woodcutter',x,z,rot})).find(t=>sim.footprintCells(t.building,t.x,t.z,t.rot).some(c=>sim.forestTrees(b).some(id=>sim.treeRecords[id].cell===sim.grid.indexOf(c))));
 assert.ok(candidate,'fixture must find overlap');
 const s=snapshot.capture(),q=api.explain(candidate).building;
 const impact=q.gatheringImpact.find(i=>i.buildingId===b.id);assert.ok(impact);
 assert.ok(impact.after.matureTrees<before.matureTrees); assert.ok(impact.after.seasonCapacity<=before.seasonCapacity);
 assert.ok(snapshot.compare(s,snapshot.capture()).equal,'query changed world');
 assert.ok(api.execute({type:'build',...candidate}).ok);
 assert.deepEqual(json(impact.after),json(sim.forageRangeStats(b)));
 console.log('PASS S2 real paid footprint precisely matches affected gathering quota quote');
}
{
 const {sim,api}=boot();const [x,z,rot]=api.sites('lumber',1)[0];
 const proposed=api.explain({building:'lumber',x,z,rot}).building.forestry;
 assert.equal(proposed.eligibleCuts,null,'unbuilt hut must not promise eligibility');
 assert.ok(proposed.matureTrees>=proposed.cutCandidates);
 sim.seedBuild('lumber',x,z,rot);const b=sim.buildings.at(-1);b.forestCut=false;
 const inspected=api.explain({buildingId:b.id}).building.forestry;
 assert.ok(inspected.matureTrees>0);assert.equal(inspected.eligibleCuts,0);
 console.log('PASS S3 mature trees are not automatically eligible cuts');
}

console.log('SITE-SPATIAL-FACTS 3/3');

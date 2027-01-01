// Display the recorded historical prototype evidence on its exact saved world.
// Do not run an obsolete warehouse access patch against a newer native API.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
const evidence=JSON.parse(fs.readFileSync(new URL('fixtures/spatial-survey/warehouse-seed77-dd7.json',import.meta.url),'utf8'));
const raw=fs.readFileSync(new URL('../'+evidence.source.fixture,import.meta.url),'utf8');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
assert.equal(sha(raw),evidence.source.fixtureSha256);
const {sim,api,snapshot}=bootGame(77,{nativeRaw:raw,tutorial:false,experimentPatch:'globalThis.__experimentProbe={walkable,treeStateOf};'});
const current=api.observe(),before=snapshot.capture(),p=sim.experimentProbe;
assert.ok(Math.abs(sim.gameTime-evidence.world.time)<1e-5);assert.equal(sim.GRID_W,22);assert.equal(sim.GRID_H,22);assert.equal(sim.villagers.length,32);assert.equal(sim.buildings.length,59);
for(let i=0;i<evidence.lotIds.length;i++){
 const l=sim.groundLots.find(l=>l.id===evidence.lotIds[i]);assert.ok(l,'missing recorded lot ID '+evidence.lotIds[i]);
 assert.equal(l.kind,'wood');assert.equal(l.amount,1);
 assert.ok(Math.abs(l.x-evidence.lotPositions[i][0])<1e-5&&Math.abs(l.z-evidence.lotPositions[i][1])<1e-5,'historic lot position changed');
}
const tc=new Map(),treeRecords=sim.treeRecords.map(t=>({id:t.id,cell:t.cell,x:t.x,z:t.z,species:t.species,state:p.treeStateOf(t),planted:!!t.planted,growLeft:sim.saplingIds.get(t.id)??0}));
for(const t of treeRecords){const c=tc.get(t.cell)??{mature:0,sapling:0,stump:0,removed:0};c[t.state]++;tc.set(t.cell,c);}
const grid=sim.grid.map((t,cell)=>({cell,x:t.x,z:t.z,wx:t.wx,wz:t.wz,type:t.type,road:!!t.road,roadStone:!!t.roadStone,bridge:!!t.bridge,walkable:p.walkable(t.x,t.z),buildId:t.build?.id??null,trees:tc.get(cell)??{mature:0,sapling:0,stump:0,removed:0},rockRemaining:t.rockRemaining??null}));
const sites=evidence.sites.map(s=>{
 const lost=evidence.lotIds.filter((id,i)=>evidence.baselineDepot[i]!=null&&s.warehouse.postBuildDepot[i]==null);
 assert.equal(lost.length,s.warehouse.lostDepotRoutes);
 return {...s,footprint:s.footprint.map(([x,z])=>z*22+x),access:{...s.access,routeBasis:'historical warehouse prototype, geometry-only completed site',before:null,after:null,beforeRoute:null,afterRoute:null},warehouse:{...s.warehouse,capacity:evidence.assumptions.capacityPrototype,centralLoadedSeconds:evidence.baselineLoadedSeconds,lostDepotLotIds:lost,actualWarehouseStock:0,actualSource:'central',inputToSmithCentral:8.696,inputToWoodcutterCentral:0.741},netBenefit:null,reason:{netBenefit:evidence.reason}};
});
const metric=(key,label,unit,meaning)=>({key,label,unit,meaning,evidence:'historical-native-prototype-static-route-model'});
const metrics=[
 metric('warehouse.centralLoadedSeconds','中央：基准10批可达木材重载','理想人秒','不计6批原不可达；仅重载路线模型，无实际交通等待'),
 metric('warehouse.idealWarehouseLoadedSeconds','假想仓库：同10批重载','理想人秒','几何完工夹具，未实际存货或运货'),
 metric('warehouse.conditionalLoadedDelta','条件性出库端差值','理想人秒','基准减假想仓路线；不扣建仓/补料绕行/空载/交通，非净收益'),
 metric('warehouse.lostDepotRoutes','新占地阻断原中央路线','批','原本可达而拟建后不可达的真实lot ID数'),
 metric('warehouse.inputToSmith','假设仓有货：供铁匠理想路径','理想人秒/批','当前仓空，实际原型仍走中央，基准8.696'),
 metric('warehouse.inputToWoodcutter','假设仓有木：供劈柴理想路径','理想人秒/批','当前仓空，实际原型仍走中央，基准0.741'),
 metric('netBenefit','完整产业链净收益','人秒或单位/年','未知；从未实测付费建成并运行闭环')];
const unavailable={status:'unavailable',coverage:'unavailable',metrics:[],sites:[],reason:'本独立场景只展示历史仓储原型记录；森林测绘使用独立严格开局场景。'};
const data={schema:'frosthold-spatial-survey-v1',source:{head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),sourceTree:execFileSync('git',['rev-parse','HEAD:src'],{encoding:'utf8'}).trim(),evidenceSource:evidence.source,meaning:'map restored from identical native raw; route measurements belong to the earlier experimental head, not current production'},world:{...evidence.world,materialVersion:current.materialVersion,frontierVersion:current.frontierVersion,season:current.season,resources:current.resources,buildings:current.buildings},grid,treeRecords,layers:{lumber:unavailable,gather:unavailable,warehouse:{status:'experimental',coverage:'sampled',metrics,sites,reason:evidence.reason,assumptions:evidence.assumptions,lotIds:evidence.lotIds,lotPositions:evidence.lotPositions,baselineDepot:evidence.baselineDepot,inputsBaseline:evidence.inputsBaseline}},pairs:[],highlights:sites.map(s=>({siteId:s.id,label:'历史原型独立样本 '+s.x+','+s.z,reason:'几何可建样本而非推荐排名'})),evidence:{...evidence,sites:undefined,exactSnapshotUnchanged:snapshot.compare(before,snapshot.capture()).equal}};
assert.equal(data.evidence.exactSnapshotUnchanged,true);
const output=process.argv.find(a=>a.startsWith('--out='))?.slice(6);
if(output)fs.writeFileSync(output,JSON.stringify(data)+'\n');else console.log(JSON.stringify(data));
console.error('Warehouse: exact saved map, historical 16 lot IDs and amounts verified, 3 recorded prototype sites; no new route-earning claim.');

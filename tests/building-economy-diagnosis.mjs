import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {fixtureSite} from './workshop-batch-fixture.mjs';
const game=bootGame(37,{tutorial:false,experimentPatch:`globalThis.__experimentProbe={
 inspect(b){inspect(b);refreshInspect(b);const m=siteOverviewModel(b);return {detail:$('inspectText').textContent,diagnostics:m.diagnostics.join(' | '),note:$('upgradeNote').textContent}},
 diagnosis:buildingEconomyDiagnosis
};`});
const {sim,api,snapshot}=game,probe=sim.experimentProbe;
// Completed-site fixture, not a legal zero-start playthrough.
function seedBuild(type){const [x,z]=fixtureSite(game,type);sim.seedBuild(type,x,z,0);return sim.buildings.at(-1);}
const wood=seedBuild('woodcutter'),gather=seedBuild('gather'),house=seedBuild('house');
const diagnosis=b=>api.explain({buildingId:b.id}).building.diagnosis;
assert.equal(diagnosis(wood).category,'material');
sim.resources.stone=25;
const panel=probe.inspect(wood);
assert.match(panel.diagnostics,/经营限制：原料/);
assert.doesNotMatch(panel.detail,/经营限制：原料/);
assert.match(panel.note,/先解决原料不足/);
assert.equal(diagnosis(wood).upgrade.improves,'workstation');
assert.equal(api.execute({type:'setStopAt',buildingId:wood.id,value:0}).ok,true);
assert.equal(diagnosis(wood).category,'demand');
assert.match(probe.inspect(wood).note,/当前需求已满足/);
assert.equal(api.execute({type:'setActive',buildingId:wood.id,active:false}).ok,true);
assert.equal(diagnosis(wood).state,'paused');
assert.equal(diagnosis(wood).category,null);
assert.equal(api.execute({type:'setActive',buildingId:wood.id,active:true}).ok,true);
assert.equal(api.execute({type:'setStopAt',buildingId:wood.id,value:null}).ok,true);
const action=diagnosis(wood).upgrade.action;
assert.equal(api.execute({type:action,buildingId:wood.id}).ok,true);
assert.equal(diagnosis(wood).upgrade,null);
assert.equal(api.advance(75).ok,true);
assert.equal(api.explain({buildingId:wood.id}).building.cycleMultiplier,.8);
assert.equal(diagnosis(wood).upgrade,null);
sim.regularForageTake(gather,1e4);
assert.equal(diagnosis(gather).category,'natural');
assert.equal(diagnosis(house).upgrade.improves,'space');
assert.equal(probe.diagnosis(house,null,{villageReachable:0}).category,'space');
assert.equal(probe.diagnosis(wood,{reason:{code:'inputDelivery'}},null).category,'logistics');
assert.equal(probe.diagnosis(wood,{reason:{code:'waitingWorkers'}},null).category,'workstation');
assert.equal(probe.diagnosis(wood,{reason:{code:'futureCode'}},null).state,'unknown');
const watch=seedBuild('watch');
assert.equal(diagnosis(watch).upgrade.improves,'defense');
assert.match(diagnosis(watch).upgrade.hint,/威胁路径/);
const before=snapshot.capture();
for(const b of [wood,gather,house,watch])diagnosis(b);
assert.equal(snapshot.compare(before,snapshot.capture()).equal,true);
console.log('PASS building economy: real API/inspector, demand/material/pause, paid upgrade, quota, space/logistics/scheduling categories, defense, read-only snapshot');

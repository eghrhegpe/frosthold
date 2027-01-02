import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const seed = 719;
const experimentPatch = `
 globalThis.__experimentProbe={mineralCells,mineralStock,mineralRemaining};
`;

for (const [type, key, ledger, radius] of [
  ['stonePit','stone','pitLeft',5],
  ['mine','ore','oreLeft',8],
]) {
  const {sim,api} = bootGame(seed,{experimentPatch});
  const {mineralCells,mineralStock,mineralRemaining} = sim.experimentProbe;
  const mineable = api.sites(type,1000).map(([x,z])=>({type,x,z,rot:0}));
  let pair;
  mineable.some(a=>mineralCells(type,a.x,a.z).some(deposit=>{
    if(deposit.build || Math.hypot(deposit.wx-a.x,deposit.wz-a.z)<=2)return false;
    const b=mineable.find(b=>(Math.abs(a.x-b.x)>=2 || Math.abs(a.z-b.z)>=2) &&
      Math.hypot(deposit.wx-b.x,deposit.wz-b.z)>2 &&
      Math.hypot(deposit.wx-b.x,deposit.wz-b.z)<=radius);
    if(!b)return false;
    pair={a,b,deposit};
    return true;
  }));
  assert.ok(pair,'two legal, distinct sites must reach the same non-footprint deposit');
  const {a,b,deposit} = pair;
  const originalReserve = mineralRemaining(type,deposit);
  assert.ok(originalReserve>0);
  assert.ok(sim.removeBoulder(deposit));
  assert.equal(mineralRemaining(type,deposit),originalReserve);
  sim.seedBuild('house',deposit.wx,deposit.wz);
  assert.equal(deposit.build.type,'house');
  assert.equal(mineralRemaining(type,deposit),originalReserve);
  // Isolate a two-unit shared deposit while keeping actual placement and production.
  sim.resources[ledger]=Object.fromEntries(sim.grid.map((t,i)=>[i,t===deposit?2:0]));
  for(const site of [a,b])assert.ok(sim.canPlace(type,site.x,site.z,0));
  for(const site of [a,b])sim.seedBuild(type,site.x,site.z);
  const [first,second] = sim.buildings.filter(site=>site.type===type);
  for(const [index,site] of [first,second].entries()){
    assert.ok(sim.p2.jobs[type].work(sim.villagers[index],site));
    assert.equal(mineralStock(type,a.x,a.z),1-index);
    assert.equal(mineralStock(type,b.x,b.z),1-index);
  }
  assert.ok(!sim.p2.jobs[type].canAssign(first));
  assert.ok(!sim.p2.jobs[type].work(sim.villagers[2],first));
  assert.equal(sim.groundLots.filter(l=>l.kind===key).reduce((sum,l)=>sum+l.amount,0),2);
  sim.demolishBuildingCore(first);
  assert.ok(!sim.buildings.includes(first));
  assert.ok(!sim.canPlace(type,a.x,a.z,0));
  assert.ok(sim.save());
  const restored=bootGame(seed,{experimentPatch,nativeRaw:sim.savedRaw}).sim;
  assert.equal(restored.experimentProbe.mineralStock(type,b.x,b.z),0);
  assert.equal(restored.groundLots.filter(l=>l.kind===key).reduce((sum,l)=>sum+l.amount,0),2);

  if(type==='stonePit'){
    const old=JSON.parse(sim.savedRaw);
    delete old.resources.mineralVersion;
    const footprint=sim.footprintCells(type,b.x,b.z,0);
    const [depleted,untouched]=footprint;
    old.resources.pitLeft={[sim.grid.indexOf(depleted)]:0};
    const migrated=bootGame(seed,{experimentPatch,nativeRaw:JSON.stringify(old)}).sim;
    const [zero,full]=[depleted,untouched].map(t=>migrated.grid[sim.grid.indexOf(t)]);
    assert.equal(migrated.experimentProbe.mineralRemaining(type,zero),0);
    assert.equal(migrated.experimentProbe.mineralRemaining(type,full),15);
  }
}
const large = bootGame(seed,{experimentPatch,search:'?new=1&seed=719&size=36'});
assert.equal(large.sim.grid.length,36*36);
for(const type of ['stonePit','mine']){
  const [x,z]=large.api.sites(type,1)[0];
  assert.ok(large.sim.experimentProbe.mineralStock(type,x,z)>0);
}
console.log('PASS shared mineral range, surface clearing, housing, depletion, demolition and save migration');

import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const seed = 719;
const profile = process.argv.includes('--profile');
const experimentPatch = `
 const mineralTiming={};
 if(${profile}){
   function timed(fn){
     const stats=mineralTiming[fn.name]={calls:0,ms:0};
     return (...args)=>{
       const start=performance.now();
       try{return fn(...args);}
       finally{stats.calls++;stats.ms+=performance.now()-start;}
     };
   }
   mineralStock=timed(mineralStock);
   mineralCells=timed(mineralCells);
   extractMineral=timed(extractMineral);
 }
 globalThis.__experimentProbe={mineralCells,mineralStock,mineralRemaining,mineralStockText,extractMineral,tileInOwnedTerritory,mineralTiming};
`;

for (const [type, key, ledger, radius] of [
  ['stonePit','stone','pitLeft',8],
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
  assert.equal(originalReserve,type==='stonePit'?60:30);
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
  if(type==='mine'){
    assert.ok(sim.save());
    const live=bootGame(seed,{experimentPatch,nativeRaw:sim.savedRaw}).sim;
    const mines=live.buildings.filter(site=>site.type==='mine');
    live.resources.oreLeft[sim.grid.indexOf(deposit)]=6;
    for(const v of live.villagers){
      live.releaseVillager(v);
      Object.assign(v,{retryAt:0,readyAt:0,path:[],wandering:false});
    }
    for(const [index,mine] of mines.entries()){
      const worker=live.villagers[index];
      const approach=live.buildingApproach(mine,worker,'worker');
      assert.ok(approach);
      mine.workers=[worker];
      Object.assign(worker,{job:mine,state:'working',wait:0,x:approach.x,z:approach.z,tx:approach.x,tz:approach.z});
    }
    const outputs=new Map();
    live.installLaborEvents({
      drop(_v,site,_job,lots){
        for(const lot of lots)if(lot.kind==='ore')outputs.set(site.id,(outputs.get(site.id)||0)+lot.amount);
      },
      finishLot(){},sow(){},frost(){}
    });
    const timings=live.experimentProbe.mineralTiming;
    for(const stats of Object.values(timings))Object.assign(stats,{calls:0,ms:0});
    for(let tick=0;tick<6000&&(!mines.every(mine=>!live.p2.jobs.mine.canAssign(mine))||live.groundLots.some(lot=>lot.kind==='ore'));tick++){
      live.stepWorld(.05);
    }
    if(profile)console.log('Timed shared-mine simulation (inclusive milliseconds)',JSON.stringify(timings));
    assert.equal(outputs.size,2);
    assert.equal([...outputs.values()].reduce((a,b)=>a+b,0),6);
    assert.equal(live.resources.ore,6);
    assert.ok(mines.every(mine=>!live.p2.jobs.mine.canAssign(mine)));
  }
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

const f4=bootGame(2027,{experimentPatch,search:'?new=1&seed=2027&terrain=f4&size=44&tutorial=0'});
const {sim,api}=f4;
const probe=sim.experimentProbe;
for(const [type,ledger] of [['stonePit','pitLeft'],['mine','oreLeft']]){
  const unownedLand=sim.grid.filter(t=>t.type!=='water'&&!probe.tileInOwnedTerritory(t));
  const boundarySite=api.sites(type,sim.grid.length).find(([x,z])=>
    unownedLand.some(t=>Math.hypot(x-t.wx,z-t.wz)<=8));
  assert.ok(boundarySite);
  const [x,z]=boundarySite;
  const outside=unownedLand.find(t=>Math.hypot(x-t.wx,z-t.wz)<=8);
  const site={type,x,z,rot:0};
  const inside=sim.grid.find(t=>probe.tileInOwnedTerritory(t)&&t.type!=='water'&&Math.hypot(x-t.wx,z-t.wz)<=8);
  assert.ok(inside);
  sim.resources[ledger]=Object.fromEntries(sim.grid.map((t,i)=>[i,t===outside?7:0]));
  assert.ok(!sim.canPlace(type,x,z,0));
  assert.ok(!sim.p2.jobs[type].canAssign(site));
  assert.match(probe.mineralStockText(type,x,z),/剩余 0 /);
  assert.equal(probe.extractMineral(site,1),0);
  sim.resources[ledger][sim.grid.indexOf(inside)]=2;
  assert.ok(sim.canPlace(type,x,z,0));
  assert.ok(sim.p2.jobs[type].canAssign(site));
  assert.match(probe.mineralStockText(type,x,z),/剩余 2 /);
  assert.equal(probe.extractMineral(site,3),2);
  assert.equal(probe.mineralRemaining(type,outside),7);
}
console.log('PASS F4 territory gates placement, job assignment, displayed reserves and extraction');

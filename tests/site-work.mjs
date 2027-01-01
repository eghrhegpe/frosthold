// node build.mjs && node tests/site-work.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

for (const seed of [11, 3, 19]) {
  const { sim: s, api, snapshot } = bootGame(seed);
  for (const b of s.buildings) b.active = false;
  s.resources.wood=80;
  const tiles = s.grid.slice().sort((a,b) => Math.hypot(a.wx,a.wz)-Math.hypot(b.wx,b.wz));
  const cells = t => s.footprintCells('house',t.wx+.5,t.wz+.5,0);
  const isHouse = t => s.canPlace('house',t.wx+.5,t.wz+.5,0);
  const a = tiles.find(t => isHouse(t) && cells(t).some(c => c.type==='forest') && cells(t).some(c => c.type==='rock'));
  const order = tiles => {
    const { jobs } = s.clearingQuote(tiles,'clearLand');
    for (const q of jobs.values()) s.queueClearJob(q);
    assert.equal(jobs.size,tiles.length);
    assert.equal(s.clearingQuote(tiles,'clearLand').jobs.size,0);
  };
  const until = (name,done,limit=180) => {
    for (let i=0; i<limit*20; i++) {
      if (done()) return;
      s.stepWorld(.05);
      verify();
    }
    assert.fail('seed '+seed+' timed out: '+name);
  };
  function verify() {
    const index = s.indexSiteClearing();
    assert.equal(new Set(s.excavations.map(q=>q.key)).size,s.excavations.length);
    for (const b of s.buildings) {
      if (!b.obstacles) continue;
      const w=s.getSiteWorkState(b,index), m=w.materials;
      assert.deepEqual(w,s.getSiteWorkState(b));
      assert.equal(b.stage,w.phase);
      assert.equal(m.delivered+m.inTransit+m.remaining,m.required);
      assert.equal(m.inTransit,b.deliveryWorkers.reduce((sum,v)=>sum+(v.state==='toSite'?v.carryAmount:0),0));
      assert.equal(w.canConstruct,b.active && b.progress<1 && !w.clearing.pending && m.ready);
      assert.equal(w.canDeliver,b.active && b.progress<1 && !w.clearing.pending && m.remaining>0);
      assert.equal(w.canClear,b.active && b.progress<1 && b.obstacleIndex<b.obstacles.length);
      if (w.clearing.pending) assert.equal(b.progress+m.delivered+m.inTransit,0);
    }
  }

  order([cells(a).find(t=>t.type==='forest')]);
  assert.ok(s.placeBuilding('house',a.wx+.5,a.wz+.5,0));
  const house=()=>cells(a)[0].build;
  const plots=['rock','forest'].map(type=>tiles.find(t=>t.type===type && s.canPlace('plot',t.wx+.5,t.wz+.5,0)));
  order(plots);
  const area=api.execute({type:'buildArea',building:'plot',cells:plots.map(t=>({x:t.wx+.5,z:t.wz+.5})),rot:0});
  assert.ok(area.ok,JSON.stringify(area));
  assert.equal(area.result.succeeded,2);
  const road=tiles.filter(t=>!t.road && s.roadLand(t));
  const adjacentForest=t=>road.find(u=>u.type==='forest' && Math.abs(t.x-u.x)+Math.abs(t.z-u.z)===1);
  const start=road.find(t=>t.type==='rock' && adjacentForest(t));
  const path=[start,adjacentForest(start)];
  order([start]);
  assert.ok(s.pave(path));
  assert.equal(s.excavations.length,5);
  const trees=s.excavations.flatMap(q=>q.trees||[]).concat(house().obstacles.filter(o=>o.kind==='tree').map(o=>o.id));
  assert.equal(new Set(trees).size,trees.length);
  const stone=s.resources.stone+s.excavations.reduce((n,q)=>n+(q.stone||0),0)+house().obstacles.filter(o=>o.kind==='rock').reduce((n,o)=>n+o.t.rockRemaining,0);
  const wood=s.resources.wood+trees.length-house().materialsRequired-plots.reduce((n,t)=>n+t.build.materialsRequired,0);
  // A stale compatibility field cannot unlock the site or be rewritten by a query.
  const index=s.indexSiteClearing();
  house().stage='complete';
  assert.equal(s.getSiteWorkState(house(),index).phase,'clearing');
  assert.equal(house().stage,'complete');
  house().stage='clearing';
  house().active=false;
  until('logging assigned',()=>s.getSiteWorkState(house()).clearing.manualAssigned>0);
  assert.deepEqual(s.getSiteWorkState(house(),index),s.getSiteWorkState(house()));
  until('independent logging during pause',()=>!s.getSiteWorkState(house()).clearing.manualRemaining);
  assert.ok(house().obstacles.every(o=>!o.progress));
  house().active=true;
  until('automatic quarry',()=>house().obstacles.some(o=>o.kind==='rock' && o.progress>0 && o.progress<1));
  const snap=snapshot.capture();
  const legacy=structuredClone(snap);
  for (const b of legacy.state.buildings) b.stage=b.progress>=1?'clearing':'complete';
  assert.ok(snapshot.restore(legacy).ok);
  verify();
  assert.equal(house().stage,'clearing');
  for (const o of house().obstacles) if (o.kind==='rock') assert.ok(o.t===s.grid[o.id]);
  for (const q of s.excavations) assert.ok(q.t===s.grid[q.key]);
  until('loaded',()=>s.getSiteWorkState(house()).materials.awaitingArrival);
  const buildingId=house().id;
  const detail=api.explain({buildingId});
  assert.ok(detail.building.work.materials.awaitingArrival && !detail.blockers.length);
  const loaded=snapshot.capture(), stock=s.resources.wood;
  // Native saves refund cargo once and reassign workers. Snapshots resume the loaded trips.
  s.save();
  assert.ok(s.load());
  assert.equal(s.resources.wood,stock+loaded.state.buildings.reduce((n,b)=>n+(b.materialsInTransit||0),0));
  assert.equal(house().materialsInTransit,0);
  assert.equal(house().materialsDelivered,detail.building.work.materials.delivered);
  assert.equal(house().stage,'materials');
  assert.ok(snapshot.restore(loaded).ok);
  verify();
  assert.equal(s.resources.wood,stock);
  assert.ok(api.execute({type:'demolish',buildingId}).ok);
  assert.equal(s.resources.wood,stock+detail.building.work.materials.required);
  assert.ok(snapshot.restore(loaded).ok);
  until('settled',()=>house().progress===1 && plots.every(t=>t.build.progress===1) &&
    path.every(t=>t.road) && !s.excavations.length && !s.roadJobs.length && s.resources.stone===stone && s.resources.wood===wood);
  console.log('PASS mixed site batch',seed,s.gameTime.toFixed(2));
}

// Separate player control from inventory constraints. Change the reserve after dispatch.
{
  const {sim:s,api,snapshot}=bootGame(11);
  for (const b of s.buildings) b.active=false;
  const a=s.grid.slice().sort((a,b)=>Math.hypot(a.wx,a.wz)-Math.hypot(b.wx,b.wz)).find(t=>s.canPlace('house',t.wx+.5,t.wz+.5,0) &&
    s.footprintCells('house',t.wx+.5,t.wz+.5,0).every(c=>c.type==='grass'));
  assert.ok(s.placeBuilding('house',a.wx+.5,a.wz+.5,0));
  const b=s.buildings.at(-1), buildingId=b.id;
  // Controlled starting positions ensure a real pre-pickup walking window
  // even when a seven-wood home needs only one or two trips.
  const remote=s.grid.filter(t=>t.road&&!t.build).sort((a,b)=>Math.hypot(b.wx-1.8,b.wz-1.8)-Math.hypot(a.wx-1.8,a.wz-1.8))[0];
  for(const v of s.villagers)Object.assign(v,{x:remote.wx,z:remote.wz,tx:remote.wx,tz:remote.wz,state:'idle',job:null,path:[],wait:0,wandering:false});
  const issues=()=>api.explain().issues.filter(i=>i.buildingId===buildingId);
  const detail=()=>api.explain({buildingId});
  const before=snapshot.capture();
  assert.equal(detail().blockers[0].code,'waitingDelivery');
  assert.equal(issues().length,0);
  assert.equal(snapshot.compare(before,snapshot.capture()).equal,true);
  for (let i=0;i<600 && !b.deliveryWorkers.some(v=>v.state==='toSupply');i++) s.stepWorld(.05);
  assert.ok(b.deliveryWorkers.some(v=>v.state==='toSupply'));
  const stock=s.resources.wood, sent=b.materialsDelivered+b.materialsInTransit;
  s.resources.woodReserve=stock;
  assert.ok(s.getSiteWorkState(b).canDeliver);
  assert.equal(detail().blockers[0].shortfall,b.materialsRequired-sent);
  assert.equal(issues()[0].code,'building_materials');
  for (let i=0;i<600 && b.deliveryWorkers.length;i++) s.stepWorld(.05);
  assert.equal(b.deliveryWorkers.length,0);
  assert.equal(s.resources.wood,stock);
  assert.equal(b.materialsInTransit+b.materialsDelivered,sent);
  s.resources.woodReserve=0;
  for (let i=0;i<3000 && !s.getSiteWorkState(b).materials.awaitingArrival;i++) s.stepWorld(.05);
  assert.ok(s.getSiteWorkState(b).materials.awaitingArrival);
  assert.ok(api.execute({type:'setActive',buildingId,active:false}).ok);
  for (let i=0;i<600 && b.materialsInTransit;i++) s.stepWorld(.05);
  assert.equal(b.materialsDelivered,b.materialsRequired);
  assert.equal(b.stage,'building');
  assert.equal(b.progress,0);
  assert.ok(!s.getSiteWorkState(b).canConstruct);
  assert.equal(detail().blockers[0].code,'paused');
  assert.equal(issues().length,0);
  assert.ok(api.execute({type:'setActive',buildingId,active:true}).ok);
  assert.equal(detail().blockers[0].code,'waitingWorker');
  assert.equal(issues().length,0);
  for (let i=0;i<600 && !b.workers.some(v=>v.state==='building');i++) s.stepWorld(.05);
  assert.ok(b.workers.some(v=>v.state==='building'));
  const progress=b.progress;
  assert.ok(api.execute({type:'setActive',buildingId,active:false}).ok);
  s.stepWorld(.05);
  assert.equal(b.progress,progress);
  assert.equal(b.workers.length,0);
  console.log('PASS site diagnostics, pickup recheck and pause');
}

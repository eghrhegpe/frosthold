// Hot replay must retain the source of construction wood and the elapsed closure of a loaded route.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const selected = process.argv[2];
function run(key, test){
  if(selected && selected!==key) return;
  test();
  console.log('PASS logistics hot snapshot:',key);
}
function exact(snapshot, expected){
  const diff = snapshot.compare(expected,snapshot.capture());
  assert.ok(diff.equal,JSON.stringify(diff.differences.slice(0,10)));
}
run('source',()=>{
  const {sim,api,snapshot} = bootGame(11,{tutorial:false});
  const [wx,wz] = api.sites('warehouse',120).find(([x,z]) =>
    sim.footprintCells('warehouse',x,z,0).every(t=>t && !t.build && !t.road && t.type!=='water'));
  sim.seedBuild('warehouse',wx,wz);
  const wh = sim.buildings.at(-1), id=wh.id;
  sim.resources.wood=0;wh.storage.wood=20;
  const [x,z]=api.sites('watch',80).filter(([x,z])=>Math.hypot(x-wx,z-wz)>=5 && sim.footprintCells('watch',x,z,0)
    .every(t=>t && !t.build && !['forest','rock','water'].includes(t.type)))
    .sort((a,b)=>Math.hypot(a[0]-wx,a[1]-wz)-Math.hypot(b[0]-wx,b[1]-wz))[0];
  assert.equal(api.execute({type:'build',building:'watch',x,z,rot:0}).ok,true);
  let vi=-1;
  for(let i=0; i<80 && vi<0;i++){
    api.advance(.25);
    vi=sim.villagers.findIndex(v=>v.state==='toSupply' && v.woodSourceStore===wh);
  }
  assert.ok(vi>=0);
  const root=snapshot.capture(), elapsed=[];
  for(let i=0; i<120 && wh.storage.wood===20;i++){api.advance(.1);elapsed.push(.1);}
  assert.ok(wh.storage.wood<20,'original branch debits selected warehouse');
  const expected=snapshot.capture(), amount=wh.storage.wood;
  const carrierIndex=sim.villagers.findIndex(v=>v.state==="toSite" && v.woodSourceStore===wh);
  assert.ok(carrierIndex>=0);
  assert.ok(snapshot.restore(root).ok);
  for(const dt of elapsed) api.advance(dt);
  assert.equal(sim.buildings.find(b=>b.id===id).storage.wood,amount,'replay must debit the same warehouse on the same tick');
  exact(snapshot,expected);
  // The same reference is needed after pickup to refund to the original source.
  assert.ok(snapshot.restore(expected).ok);
  const carrier=sim.villagers[carrierIndex], currentWh=sim.buildings.find(b=>b.id===id);
  assert.equal(carrier.state,'toSite');
  assert.equal(carrier.woodSourceStore,currentWh,'in-transit refund source must be rebound');
  const cargo=carrier.carryAmount, siteId=carrier.job.id;
  assert.ok(sim.save());
  const cold=bootGame(11,{nativeRaw:sim.savedRaw,tutorial:false});
  assert.equal(cold.sim.resources.wood,cargo,'cold read returns in-flight wood to central stock');
  assert.equal(cold.sim.buildings.find(b=>b.id===siteId).materialsInTransit,0);
  assert.equal(cold.sim.buildings.find(b=>b.id===id).storage.wood,amount,'cold read preserves stored wood independently');
  sim.releaseVillager(carrier);
  assert.equal(currentWh.storage.wood,amount+cargo);
  assert.equal(sim.resources.wood,0);
});

run('timeout',()=>{
  const {sim,api,snapshot} = bootGame(11,{tutorial:false});
  // A fixed seed obstruction uses normal building footprints and survives both restore paths.
  const at=(x,z)=>sim.grid[z*sim.GRID_W+x];
  const open=t=>t && !t.build && !t.road && !['rock','water'].includes(t.type);
  const center=sim.grid.find(t=>open(t) && Math.hypot(t.wx,t.wz)>7 &&
    [[1,0],[-1,0],[0,1],[0,-1]].every(([dx,dz])=>open(at(t.x+dx,t.z+dz))));
  assert.ok(center);
  const v=sim.villagers[0];
  sim.releaseVillager(v);
  v.x=center.wx;v.z=center.wz;
  const lot={id:900099,kind:'wood',amount:2,x:center.wx,z:center.wz,since:-2};
  sim.groundLots.push(lot);
  assert.ok(sim.reserveLot(v,lot,null));
  for(let i=0;i<8 && v.state!=='return';i++)api.advance(.1);
  assert.equal(v.state,'return');
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const t=at(center.x+dx,center.z+dz);sim.seedBuild('well',t.wx,t.wz);
  }
  for(let i=0;i<20 && !Number.isFinite(v.blockedHaulSince);i++)api.advance(.1);
  assert.ok(Number.isFinite(v.blockedHaulSince));
  api.advance(19);
  assert.equal(v.state,'return');
  const root=snapshot.capture();
  api.advance(2);
  assert.equal(v.lot,null,'original branch releases blocked cargo after 20s');
  const expected=snapshot.capture();
  assert.ok(snapshot.restore(root).ok);
  api.advance(2);
  assert.equal(sim.villagers[0].lot?.id,undefined,'restored blocked cargo should release on the same tick');
  exact(snapshot,expected);
});

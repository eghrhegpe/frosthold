import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {formatPlan} from '../experiments/static-housing-plan.mjs';
import {planApartmentAccess,study} from '../experiments/apartment-access-study.mjs';

const plan=planApartmentAccess();
const fixture=new URL('../experiments/fixtures/apartment-access-study.json',import.meta.url);
assert.equal(formatPlan(plan),readFileSync(fixture,'utf8'),'fixture drift');
const {size,hallBeds}=plan.parameters;
const roots=new Set(plan.map.depotRing), terrain=plan.map.terrain.join('');
const adjacent=(a,b)=>Math.abs(a%size-b%size)+Math.abs(Math.floor(a/size)-Math.floor(b/size))===1;
for(const {pop,buildings,scenarios} of plan.layouts){
  assert.deepEqual(buildings.map(b=>b.slice(0,3)),plan.layouts.at(-1).buildings.slice(0,buildings.length).map(b=>b.slice(0,3)));
  assert.equal(buildings.reduce((n,b)=>n+b[3],0),pop-hallBeds);
  const footprint=new Set();
  for(const [x,z,,n] of buildings){
    assert.ok(n>=1&&n<=study.beds);
    for(let j=0;j<3;j++)for(let i=0;i<3;i++){
      const cell=(z+j)*size+x+i;
      assert.ok(!footprint.has(cell)&&!roots.has(cell)&&terrain[cell]==='.');footprint.add(cell);
    }
  }
  for(const s of scenarios){
    const want=study.variants.find(v=>v.id===s.id).accessPoints;
    assert.equal(s.summary.footprintCells,footprint.size);
    assert.equal(s.entries.length,buildings.length*want.length);
    const route=new Map(s.routes.map(([i,next])=>[i,next])), acc=new Map(), doors=new Map(), servedAt=new Map();
    let steps=0,cargoSteps=0,served=0,cargo=0;
    for(const [idx,e] of s.entries.entries()){
      const [cell,building,residents,trips,ok,roles]=e, [x,z,rot]=buildings[building];
      const p=want[idx%want.length];
      assert.deepEqual(roles,p.roles);
      // Independent exact quarter-turn arithmetic: do not call the production projection a second time.
      const [dx,dz]=[[p.x,p.z],[p.z,-p.x],[-p.x,-p.z],[-p.z,p.x]][rot];
      const u=x+1+dx,v=z+1+dz;
      assert.equal(cell,u<0||v<0||u>=size||v>=size?null:v*size+u);
      if(!ok)assert.equal(residents+trips,0);
      if(s.id==='service')assert.ok(!(residents&&trips));
      if(residents)assert.ok(roles.includes('worker'));
      if(trips)assert.ok(roles.includes('cargo'));
      if(!residents&&!trips)continue;
      served+=residents;cargo+=trips;
      if(residents)servedAt.set(building,(servedAt.get(building)||0)+residents);
      doors.set(cell,(doors.get(cell)||0)+residents);
      let i=cell,len=0;
      while(!roots.has(i)){
        const next=route.get(i);
        assert.ok(Number.isInteger(next)&&len<size*size&&adjacent(i,next));
        assert.ok(!footprint.has(i)&&!'#~B'.includes(terrain[i]));
        const old=acc.get(i)||[0,0];old[0]+=residents;old[1]+=trips;acc.set(i,old);
        i=next;len++;
      }
      steps+=residents*len;cargoSteps+=trips*len;
    }
    for(const [i,n] of servedAt)assert.equal(n,buildings[i][3]);
    assert.deepEqual(s.routes.map(([i,,r,c])=>[i,r,c]),[...acc].sort((a,b)=>a[0]-b[0]).map(([i,v])=>[i,...v]));
    assert.equal(s.summary.residentsUnserved,pop-hallBeds-served);
    assert.equal(s.summary.cargoTripsServed,cargo);
    assert.equal(s.summary.cargoTripsUnserved,buildings.length-cargo);
    assert.equal(s.summary.residentSteps,steps);
    assert.equal(s.summary.cargoSteps,cargoSteps);
    assert.equal(s.summary.peakEntranceResidentLoad,Math.max(0,...doors.values()));
    assert.equal(s.summary.peakRoadResidentLoad,Math.max(0,...s.routes.map(r=>r[2])));
    assert.equal(s.summary.extraCargoRoadCells,s.routes.filter(([i,,r,c])=>!r&&c&&!'=+'.includes(terrain[i])).length);
  }
}
const big=plan.layouts.at(-1).scenarios.map(s=>s.summary);
assert.deepEqual(big.map(s=>s.residentsUnserved),[54,0,54]);
assert.ok(big[2].extraCargoRoadCells>0&&big[2].cargoTripsUnserved>0);
const weighted=planApartmentAccess({seed:11,size:23,pops:[50],path:'weighted'});
const odd=planApartmentAccess({seed:11,size:23,pops:[50]});
assert.deepEqual(weighted.layouts[0].buildings,odd.layouts[0].buildings);
assert.ok(weighted.layouts[0].scenarios.some(s=>s.summary.meanResidentPathCost>0));
console.log('APARTMENT ACCESS: reproducible layouts, rotation, role split, cargo-only roads, route accounting and weighted mode pass');

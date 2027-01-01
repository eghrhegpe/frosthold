import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {formatPlan, planHousing} from '../experiments/static-housing-plan.mjs';

const plan=planHousing();
const fixture=readFileSync(new URL('../experiments/fixtures/static-housing-plan.json',import.meta.url),'utf8');
assert.equal(formatPlan(plan),fixture,'static layout fixture is stale');
const {size,hallBeds}=plan.parameters, map=plan.map.terrain.join(''), forest=plan.map.forest.join('');
const ring=new Set(plan.map.depotRing);
const adjacent=(a,b)=>Math.abs(a%size-b%size)+Math.abs(Math.floor(a/size)-Math.floor(b/size))===1;
assert.ok(forest.includes('f'));
assert.deepEqual(plan.schemes.map(s=>s.reports.at(-1).footprintCells),[660,396,248,252]);
for (const s of plan.schemes) {
  const [w,d]=s.footprint, lots=new Set(), paths=new Map(), route=new Map(s.largestLayout.routes.map(([a,b])=>[a,b]));
  for (const b of s.largestLayout.buildings) {
    const [x,z,door,residents,steps]=b, cells=[];
    assert.ok(x>=0&&z>=0&&x+w<=size&&z+d<=size);
    for(let v=z;v<z+d;v++)for(let u=x;u<x+w;u++){
      const i=v*size+u;
      assert.ok(map[i]==='.'&&!lots.has(i)&&!ring.has(i)&&!route.has(i));
      lots.add(i); cells.push(i);
    }
    assert.ok(cells.some(i=>adjacent(i,door)));
    assert.ok(residents>0&&residents<=s.beds);
    const path=[];
    let cell=door;
    while(!ring.has(cell)){
      assert.ok(route.has(cell)&&path.length<map.length);
      assert.ok(!'#~B'.includes(map[cell]));
      path.push(cell);
      const next=route.get(cell);
      assert.ok(adjacent(cell,next)); cell=next;
    }
    assert.equal(path.length,steps);
    paths.set(b,{path,cells});
  }
  for (const r of s.reports) {
    const loads=new Map(), doors=new Map();
    let people=Math.max(0,r.pop-hallBeds), personSteps=0, doorSteps=0, trees=0;
    for (const b of s.largestLayout.buildings.slice(0,r.placedBuildings)) {
      const residents=Math.min(people,s.beds);
      people-=residents;
      personSteps+=residents*b[4]; doorSteps+=b[4];
      trees+=paths.get(b).cells.filter(i=>forest[i]==='f').length;
      doors.set(b[2],(doors.get(b[2])||0)+residents);
      for(const i of paths.get(b).path)loads.set(i,(loads.get(i)||0)+residents);
    }
    assert.equal(people,r.unhoused);
    assert.equal(personSteps,r.residentSteps); assert.equal(doorSteps,r.doorSteps);
    assert.equal(trees,r.forestFootprintCells);
    assert.equal(loads.size,r.routeCells);
    assert.equal([...loads.keys()].filter(i=>!'=+'.includes(map[i])).length,r.newRoadCells);
    assert.equal(Math.max(0,...loads.values()),r.peakResidentLoad);
    assert.equal(Math.max(0,...doors.values()),r.peakDoorLoad);
    if(r===s.reports.at(-1)) assert.deepEqual([...loads].sort((a,b)=>a[0]-b[0]),s.largestLayout.routes.map(([i,,n])=>[i,n]));
  }
}
const small=planHousing({seed:11,size:22,pops:[3,500]});
assert.ok(small.schemes.every(s=>s.reports[0].placedBuildings===0&&s.reports[0].meanResidentSteps===null));
assert.ok(small.schemes[0].reports[1].unhoused>0,'undersized map must report the shortfall');
assert.throws(()=>planHousing({size:65}),/size must/);
console.log('STATIC HOUSING PLAN: reproducible, connected, no overlaps, forest/route accounting and under-capacity cases pass');

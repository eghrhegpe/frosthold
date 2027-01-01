// Contract checks for the experiment-only directional access-point probe.
// Run: node experiments/access-point-selftest.mjs   (requires built frosthold-threejs.html)
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {prepareAccessPointSource,accessPointPatch} from './access-point-patch.mjs';
import {warehouseRuntimePatch,warehouseSourcePatch} from './warehouse-prototype-patch.mjs';

const boot=(mode,extra={})=>bootGame(11,{tutorial:false,
 sourcePatch:(src,sb)=>prepareAccessPointSource(src,sb,{mode,...extra}),
 experimentPatch:accessPointPatch({mode,...extra})
});
const bootWh=(mode,extra={})=>bootGame(77,{tutorial:false,
 sourcePatch:(src,sb)=>prepareAccessPointSource(warehouseSourcePatch(src),sb,{mode,...extra}),
 experimentPatch:warehouseRuntimePatch({capacity:60})+accessPointPatch({mode,building:'warehouse',points:[{x:0,z:1.5,role:'storage'}],...extra})
});

// 1) Local access point -> rotated world tile centers (2x2 mill, front +Z -> +X under rot=1).
{
 const {sim}=boot('A');
 const t=sim.experimentProbe;
 const rot0=t.cellsFor({type:'mill',x:-3,z:-3,rot:0});
 const rot1=t.cellsFor({type:'mill',x:-3,z:-3,rot:1});
 const rot2=t.cellsFor({type:'mill',x:-3,z:-3,rot:2});
 const rot3=t.cellsFor({type:'mill',x:-3,z:-3,rot:3});
 const key=c=>c.map(p=>`${p.gx},${p.gz}`).sort().join('|');
 assert.equal(rot0.length,2,'front face of a 2x2 building spans two adjacent tiles');
 const foot=new Set(sim.footprintCells('mill',-3,-3,0).map(c=>`${c.x},${c.z}`));
 for(const c of rot0) assert.ok(!foot.has(`${c.gx},${c.gz}`),'access tiles are outside the footprint');
 // Rotation by 90 degrees maps the same local points around the building.
 assert.notEqual(key(rot0),key(rot1));
 assert.notEqual(key(rot1),key(rot2));
 assert.notEqual(key(rot2),key(rot3));
 // Exact half-grid tie includes both tiles; integer coordinate picks one tile.
 assert.equal(new Set(t.cellsFor({type:'mill',x:0,z:0,rot:0}).map(c=>c.gz)).size,1);
 console.log('PASS A1 rotated access face transforms with meshOffset and rotation');
}

// 2) A: any reachable edge; C: front only; B: front preferred with legacy fallback.
for(const mode of ['A','B','C']){
 const {sim}=boot(mode);
 const t=sim.experimentProbe, b={type:'mill',x:-3,z:-3,rot:0,progress:1};
 const front=t.cellsFor(b);
 const frontSet=new Set(front.map(c=>`${c.gx},${c.gz}`));
 const saved=[];
 const setType=(gx,gz,type)=>{const c=sim.grid[gz*sim.GRID_W+gx];if(!c)return;saved.push([c,c.type]);c.type=type};
 const W=sim.GRID_W, H=sim.GRID_H;
 for(const c of front)setType(c.gx,c.gz,'rock');
 const v=sim.villagers[0]; assert.ok(v);
 // Move the villager next to the back of the building so legacy prefers a non-front edge.
 const gx=b.x+10-1, gz=b.z+10-1; // grid-adjacent cell on the -x/-z side
 v.x=gx-sim.GRID_W/2+.5; v.z=gz-sim.GRID_H/2+.5;
 Object.assign(sim.experimentProbe.stats(),{}); // no-op refresh
 const openB=t.approach(b,v), openL=t.legacy(b,v);
 if(mode==='C'){assert.equal(openB,null,'front blocked -> C unreachable even though other edges are open');assert.ok(openL,'legacy control must be reachable')}
 else if(mode==='B'){assert.ok(openB,'B falls back to legacy when front is blocked');const k=`${Math.floor(openB.x+sim.GRID_W/2)},${Math.floor(openB.z+sim.GRID_H/2)}`;assert.ok(!frontSet.has(k))}
 else {assert.ok(openB);assert.ok(openL)}
 // Restore front tiles, then check front is used when reachable.
 for(const [c,type] of saved)c.type=type;
 const openFront=t.approach(b,v);
 assert.ok(openFront,'front reachable must be accepted');
 const keyOf=ap=>`${Math.floor(ap.x+sim.GRID_W/2)},${Math.floor(ap.z+sim.GRID_H/2)}`;
 if(mode==='A')assert.equal(keyOf(openFront),keyOf(t.legacy(b,v)),'A is still the legacy any-edge rule');
 else assert.ok(frontSet.has(keyOf(openFront)),`${mode} with open front should end on a front tile, got ${keyOf(openFront)}`);
 console.log(`PASS A2 mode ${mode}: front-blocked / front-open selection`);
}

// 3) off mode leaves production buildingApproach untouched and exposes no wrapper.
{
 const {sim}=boot('off');
 assert.equal(sim.experimentProbe.legacy,null);
 const stats=sim.experimentProbe.stats();
 assert.equal(stats.calls,0);
 console.log('PASS A3 off mode is a no-op');
}
// 4) 3x3 warehouse: boundary = 12 exterior edge-neighbour cells; front point maps to one
// boundary cell for every rotation (never an interior tile), using meshOffset -0.5.
{
 const {sim,api}=bootWh('A');
 sim.resources.stone=500;sim.resources.wood=500;
 sim.seedBuild('warehouse',4,2);
 const wh=sim.buildings.filter(b=>b.type==='warehouse').at(-1);
 const p=sim.experimentProbe;
 assert.equal(p.boundaryCells(wh).length,12,'3x3 exterior edge boundary has 12 cells');
 const allKeys=new Set();
 for(let rot=0;rot<4;rot++){
  const b={type:'warehouse',x:wh.x,z:wh.z,rot};
  const cells=p.cellsFor(b,'storage');
  assert.equal(cells.length,1,`3x3 front-center point yields one boundary cell at rot ${rot}`);
  const bd=new Set(p.boundaryCells(b).map(c=>`${c.gx},${c.gz}`));
  const foot=new Set(sim.footprintCells('warehouse',wh.x,wh.z,rot).map(c=>`${c.x},${c.z}`));
  assert.ok(bd.has(`${cells[0].gx},${cells[0].gz}`),'access cell is on exterior edge boundary');
  assert.ok(!foot.has(`${cells[0].gx},${cells[0].gz}`),'access cell is outside footprint');
  allKeys.add(`${cells[0].gx},${cells[0].gz}`);
 }
 assert.equal(allKeys.size,4,'four rotations choose four distinct faces');
 console.log('PASS A4 3x3 footprint boundary + four rotated access faces');
}

// 5) C mode with no geometrically valid access cell returns null, never legacy edges.
{
 const {sim}=boot('C',{building:'mill',points:[{x:99,z:99,role:'cargo'}]});
 const p=sim.experimentProbe,b={type:'mill',x:-3,z:-3,rot:0,progress:1},v=sim.villagers[0];
 assert.equal(p.cellsFor(b).length,0,'out-of-footprint local point snaps outside boundary and is discarded');
 assert.ok(p.legacy(b,v),'legacy control has an open edge');
 assert.equal(p.approach(b,v),null,'C must not fall back to legacy when geometry is empty');
 const st=p.stats();
 assert.equal(st.emptyGeom,1);assert.equal(st.frontOnlyNull,1);assert.equal(st.calls,1);
 console.log('PASS A5 C empty geometry -> null (no legacy fallback)');
}

// 6) Same grid cell carries multiple roles; purpose filter selects the right face.
{
 const {sim}=boot('C',{building:'mill',points:[
  {x:0,z:1.5,role:'worker'},{x:0,z:1.5,role:'input'},{x:0,z:-1.5,role:'output'}
 ]});
 const p=sim.experimentProbe,b={type:'mill',x:-3,z:-3,rot:0,progress:1},v=sim.villagers[0];
 const all=p.cellsFor(b);
 const front=all.filter(c=>c.gz===9),back=all.filter(c=>c.gz===6);
 assert.equal(front.length,2);assert.equal(back.length,2);
 for(const c of front)assert.deepEqual(Array.from(c.roles),['input','worker'],'same cell keeps both roles');
 for(const c of back)assert.deepEqual(Array.from(c.roles),['output']);
 assert.equal(p.cellsFor(b,'worker').length,2);
 assert.equal(p.cellsFor(b,'input').length,2);
 assert.equal(p.cellsFor(b,'output').length,2);
 assert.equal(p.cellsFor(b,'cargo').length,4,'cargo group matches input/output roles');
 const saved=[];
 for(const c of front){const t=sim.grid[c.gz*sim.GRID_W+c.gx];saved.push([t,t.type]);t.type='rock'}
 assert.equal(p.approach(b,v,'worker'),null,'blocked worker face is unreachable in C');
 const out=p.approach(b,v,'output');
 assert.ok(out,'output face on the other side stays usable');
 assert.ok(p.cellsFor(b,'output').some(c=>c.gx===Math.floor(out.x+sim.GRID_W/2)&&c.gz===Math.floor(out.z+sim.GRID_H/2)));
 for(const [t,type] of saved)t.type=type;
 console.log('PASS A6 multi-role cells + purpose-filtered approach');
}

// 7) D mode compares pathCost + penalty only among geometrically legal faces;
// accessFallback=false makes other edges illegal regardless of penalty.
{
 const {sim}=bootWh('D',{fallbackPenalty:3});
 sim.resources.stone=500;sim.resources.wood=500;
 sim.seedBuild('warehouse',4,2);
 const wh=sim.buildings.filter(b=>b.type==='warehouse').at(-1);
 const p=sim.experimentProbe,b={...wh},v=sim.villagers[0];
 const bd=p.boundaryCells(b),west=bd.find(c=>c.gx===Math.min(...bd.map(q=>q.gx)));
 sim.releaseVillager(v);v.state='idle';v.job=null;v.path=[];v.x=west.x;v.z=west.z;
 const a=p.approach(b,v,'storage');
 assert.equal(a._accessKind,'fallback','D picks closer side (0 + 3) over farther front (5 + 0)');
 assert.ok(Math.abs(a._accessScore-3)<1e-9);assert.ok(Math.abs(a.x-west.x)<1e-9&&Math.abs(a.z-west.z)<1e-9);
 sim.buildingDefs.warehouse.accessFallback=false;
 const b2=p.approach(b,v,'storage');
 assert.equal(b2._accessKind,'preferred','without fallback legality D must use the declared face even if farther');
 assert.ok(Math.abs(b2.pathCost-5)<1e-9);
 const front=p.cellsFor(b,'storage')[0],t=sim.grid[front.gz*sim.GRID_W+front.gx],old=t.type;t.type='rock';
 assert.equal(p.approach(b,v,'storage'),null,'front blocked + fallback geometrically illegal -> unreachable');
 t.type=old;
 console.log('PASS A7 D cost comparison + geometric legality precedence');
}
console.log('ACCESS-POINT SELFTEST 7/7');

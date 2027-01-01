// Contract checks for the experiment-only directional access-point probe.
// Run: node experiments/access-point-selftest.mjs   (requires built frosthold-threejs.html)
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {prepareAccessPointSource,accessPointPatch} from './access-point-patch.mjs';

const boot=mode=>bootGame(11,{tutorial:false,
 sourcePatch:(src,sb)=>prepareAccessPointSource(src,sb,{mode}),
 experimentPatch:accessPointPatch({mode})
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
console.log('ACCESS-POINT SELFTEST 3/3');

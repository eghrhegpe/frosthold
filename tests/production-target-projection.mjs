// Public production targets remain the full chronological view. Scoped
// projections are exact and are reused only during a read-only candidate scan.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootGame} from '../experiments/game-api.mjs';
const root=JSON.parse(fs.readFileSync(new URL('../experiments/harness/snapshots/P30-industry.seed37.snapshot.json',import.meta.url),'utf8'));
const fullOracle=`
function independentFullTargets(){
 const firewoodTarget=typeof fuelReserveGate==='function'?fuelReserveGate():(typeof fuelCoverTarget==='function'?fuelCoverTarget():0);
 const firewoodStock=heatingFuelSupply();
 const pendingTool=pendingGoods('tool'),posts=p2ToolPosts(),cap=p2ToolCap(posts),autoTarget=p2ToolAutoTarget(posts,cap);
 const tools={posts,cap,autoTarget,target:autoTarget,stock:resources.tools+pendingTool,pending:pendingTool,orderDemand:0};
 for(const b of buildings)if(smithSupplyEnabled(b))tools.target=Math.max(tools.target,smithToolGoal(b,tools));
 tools.demand=Math.max(0,tools.target-tools.stock);
 const ore={...oreSupplyState(tools),target:tools.demand*buildingDefs.blacksmith.recipe.inputs.ore};
 const bakeryStock=readyGrainFood(),bakeryPending=bakeryPendingBread(),bakeryGoal=bakeryTarget();
 return {firewood:{stock:firewoodStock,target:firewoodTarget},tools,ore,bakery:{stock:bakeryStock,pending:bakeryPending,target:bakeryGoal,flour:p2.flour.total(),bread:Math.max(0,Number(resources.foodTypes?.bread)||0)}};
}
`;
const normalProbe=fullOracle+`
const counts={posts:0,ore:0};
const oldPosts=p2ToolPosts,oldOre=oreSupplyState;
p2ToolPosts=function(...a){counts.posts++;return oldPosts.apply(this,a)};
oreSupplyState=function(...a){counts.ore++;return oldOre.apply(this,a)};
globalThis.__experimentProbe={counts,oracle:independentFullTargets};
`;
const equal=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
function native(patch,n=12){
 const w=bootGame(37,{historicalFrontierFixture:true,tutorial:false,experimentPatch:patch});
 assert.ok(w.snapshot.restore(root).ok);assert.ok(w.snapshot.compare(root,w.snapshot.capture()).equal);
 assert.equal(w.sim.villagers.length,12);
 while(w.sim.villagers.length<n)w.sim.spawnVillager().readyAt=0;
 return w;
}
{
 const {sim,api,snapshot}=native(normalProbe);
 const expected=sim.experimentProbe.oracle(),got=sim.productionTargets();
 equal(got,expected);equal(api.observe().production.targets,expected);
 const before=snapshot.capture();
 equal(sim.productionTargets('tools'),{tools:expected.tools});
 equal(sim.productionTargets('ore'),{tools:expected.tools,ore:expected.ore});
 equal(sim.productionTargets('bakery'),{bakery:expected.bakery});
 equal(sim.productionTargets('firewood'),{firewood:expected.firewood});
 assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 console.log('PASS TP1 full public and scoped projection parity with no state mutation');
 const c=sim.experimentProbe.counts,q={};c.posts=c.ore=0;
 equal(sim.productionTargets('tools',q),{tools:expected.tools});
 equal(sim.productionTargets('ore',q),{tools:expected.tools,ore:expected.ore});
 equal(sim.productionTargets('ore',q),{tools:expected.tools,ore:expected.ore});
 assert.equal(c.posts,1);assert.equal(c.ore,1);
 sim.productionTargets('ore',{});assert.equal(c.posts,2);assert.equal(c.ore,2);
 // Explicit controlled input change. A new independent query sees it.
 const previous=sim.productionTargets('tools').tools.stock;
 sim.resources.tools+=1;
 assert.equal(sim.productionTargets('tools',{}).tools.stock,previous+1);
 equal(sim.productionTargets(),sim.experimentProbe.oracle());
 console.log('PASS TP2 query receives one computation per needed projection; later query sees live inventory');
}
{
 // Force the historical full calculation on every call in the reference
 // arm. No candidate query is reused in that arm. Both take the same
 // actual simulation steps with identical pressure actors (no resource gift).
 const a=native(fullOracle+'productionTargets=independentFullTargets;',30),b=native('',30);
 assert.ok(b.snapshot.compare(a.snapshot.capture(),b.snapshot.capture()).equal);
 const start=a.sim.gameTime;
 for(let i=0;i<4;i++){
  for(let j=0;j<5;j++){a.sim.stepWorld(.05);b.sim.stepWorld(.05);}
  const c=b.snapshot.compare(a.snapshot.capture(),b.snapshot.capture());assert.ok(c.equal,JSON.stringify(c));
 }
 assert.ok(Math.abs(a.sim.gameTime-start-1)<1e-6);
 console.log('PASS TP3 real pressured idle dispatch full-reference vs scoped state and runtime exact');
}
console.log('TARGET-PROJECTION 3/3');

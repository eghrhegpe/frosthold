// Small independent positive/negative controls: no GameAPI or simulated time.
// The live two-year H receipt separately exercises these observers inside real native ticks.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {observeHJob,observeUnifiedFoodJob,hSourceObserver} from '../experiments/zero-frontier-accounting.mjs';
export function runFrontierOracleContracts(){
 let checks=0;
 const base=(stock={},mult=1)=>({resources:{food:0,wood:0,firewood:0,stone:0,ore:0,tools:0,...stock},buildings:[],groundLots:[],p2:{nonToolYieldMult:()=>mult},treeRecords:[],removedTrees:new Set(),stumps:new Set(),saplingIds:new Map(),clearedRock:new Set(),year:1,seasonIndex:0});
 function recipe(name,sim,fn,match,v={},b={type:name}){const r=observeHJob(sim,name,{},fn,v,b);assert.equal(r.matched,match,name+' '+JSON.stringify(r));checks++;return r;}
 function wood(inQty,outQty,m=1,match=true){const s=base({wood:4},m);recipe('woodcutter',s,()=>{s.resources.wood-=inQty;s.resources.firewood+=outQty;return true;},match);}
 wood(1,8);wood(1,8.4,1.05,false);wood(2,4,1,false);wood(1,7,1,false);
 let s=base({wood:4});recipe('woodcutter',s,()=>{return false;},true);recipe('woodcutter',s,()=>{s.resources.wood--;return false;},false);
 for(const [quantity,removed,stump,match] of [[1,true,true,true],[2,true,true,false],[1,false,false,false],[1,true,false,false]]){s=base();s.treeRecords=[{id:0,cell:0,state:'mature'}];recipe('lumber',s,()=>{s.resources.wood+=quantity;if(removed)s.removedTrees.add(0);if(stump)s.stumps.add(0);return true;},match,{treeId:0,planting:false});}
 // The H synthetic contract now supplies the physical source state required by
 // the shared geology oracle; it may no longer treat output as proof of extraction.
 function oreFixture(){const s=base();s.territory={terrainVersion:1,owned:[],territorySize:null};s.grid=[{wx:0,wz:0,type:'grass',rockInitial:1}];return s;}
 const mine={type:'mine',x:0,z:0};
 s=oreFixture();recipe('mine',s,()=>{s.resources.ore++;s.resources.oreLeft={0:29};return true;},true,{},mine);
 s=oreFixture();const extra=recipe('mine',s,()=>{s.resources.ore+=2;s.resources.oreLeft={0:29};return true;},false,{},mine);assert.equal(extra.sourceOK,true);
 s=oreFixture();const undepleted=observeHJob(s,'mine',{},()=>{s.resources.ore++;return true;},{},mine);assert.equal(undepleted.sourceOK,false);assert.equal(undepleted.matched,false);
 for(const [ore,wood,tool,match] of [[2,1,1,true],[1,1,1,false],[2,0,1,false]]){s=base({ore:4,wood:3});recipe('blacksmith',s,()=>{s.resources.ore-=ore;s.resources.wood-=wood;s.resources.tools+=tool;return true;},match);}
 function gather(old,allowed,actual,debits,match){const s=base({forestForage:{key:4,used:{...old}}});s.treeRecords=[{id:0,cell:0},{id:1,cell:0},{id:2,cell:0},{id:3,cell:1},{id:4,cell:2}];s.forestTrees=()=>allowed;
  recipe('gather',s,()=>{s.resources.food+=actual;for(const [id,n] of Object.entries(debits))s.resources.forestForage.used[id]=(s.resources.forestForage.used[id]||0)+n;return actual>0;},match);
 }
 gather({},[0,1,3],1,{0:.5,1:.5},true);
 gather({0:.5,1:.5},[0,1,3],.5,{3:.5},true);
 gather({0:.5,1:.5},[0,1],0,{},true);
 gather({},[0,1,3],1,{0:.5},false);
 gather({0:.5},[0,1,2,3],1,{1:.5,2:.5},false);
 gather({},[0,1],1,{0:.5,4:.5},false);
 gather({},[0,1],1,{0:1},false);
 gather({0:.5,1:.5},[0,1,3],1,{3:.5},false);
 function rock(qty,visible,delivered,match){const s=base(),t={x:0,z:0,type:'rock',rockRemaining:qty,frontierStoneCount:qty,boulderIndices:Array(visible).fill(0)};s.grid=[t];const token=hSourceObserver.begin(s,{}, {state:'workingRock',job:{t}});t.rockRemaining=qty-delivered;if(t.rockRemaining<=0){t.rockRemaining=0;t.type='grass';s.clearedRock.add(0);}s.resources.stone+=delivered;const r=hSourceObserver.end(s,token);assert.equal(r.matched,match);checks++;}
 rock(2,2,1,true);rock(2,2,2,false);rock(2,1,1,false);
 for(const [sapling,yieldWood,expected] of [[false,1,true],[false,2,false],[true,0,true],[true,1,false]]){s=base();s.treeRecords=[{id:0,cell:0,state:sapling?'sapling':'mature'}];if(sapling){s.removedTrees.add(0);s.saplingIds.set(0,4);}const t=hSourceObserver.begin(s,{}, {state:'workingRock',job:{trees:[0]}});s.removedTrees.add(0);s.saplingIds.delete(0);s.resources.wood+=yieldWood;assert.equal(hSourceObserver.end(s,t).matched,expected);checks++;}
 return checks;
}
// Independent injected fault controls for candidate-only water-resource accounting.
// These are explicitly fixtures, not legal-play or year-long evidence.
export function runUnifiedFoodOracleContracts(){
 let checks=0;
 const fixture=(old={},epoch=4,season=0)=>{
  const W=13,grid=Array.from({length:W*4},(_,i)=>({x:i%W,z:Math.floor(i/W),wx:i%W,wz:Math.floor(i/W),type:i<W?'water':'grass'}));
  const A={id:1,type:'fisher',x:2,z:2,rot:0},B={id:2,type:'fisher',x:6,z:2,rot:0};
  return {resources:{food:0,fisheryForage:{key:epoch,used:{...old}}},grid,buildings:[A,B],groundLots:[],year:1,seasonIndex:season,footprintCells:(type,x,z)=>[grid[W+x]],p2:{nonToolYieldMult:()=>1.05}};
 };
 function fish(old,debits,amount,match,{epoch=4,season=0,kind='protein',reset=false,ok=amount>0}={}){
  const sim=fixture(old,epoch,season),b=sim.buildings[1],key=sim.year*4+sim.seasonIndex;
  const result=observeUnifiedFoodJob(sim,'fisher',{},()=>{
   const u=sim.resources.fisheryForage;if(u.key!==key||reset)sim.resources.fisheryForage={key,used:{}};
   Object.assign(sim.resources.fisheryForage.used,debits);
   if(amount)sim.groundLots.push({id:1,kind:'food',foodKind:kind,amount});
   return ok;
  },{},b);
  assert.equal(result.matched,match,JSON.stringify({old,debits,amount,result}));checks++;
 }
 // B's truly exclusive cells are 7–10. A owns 0–6.
 fish({}, {7:1},1,true);
 fish({7:1,8:1,9:1},{10:1},1,true);
 fish({7:1,8:1,9:1,10:1},{},0,true);
 fish({7:1,8:1,9:1,10:1},{7:1},1,false);
 fish({},{7:1,8:1},1,false);
 fish({},{7:1},2,false);
 fish({},{7:1},.5,false);
 fish({},{5:1},1,false);
 fish({},{12:1},1,false);
 fish({},{19:1},1,false);
 fish({},{7:.5},1,false);
 fish({7:1},{8:1},1,false,{reset:true});
 fish({},{7:1},1,false,{kind:'vegetable'});
 fish({7:1,8:1,9:1,10:1},{7:1},1,true,{epoch:4,season:1});
 return checks;
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log('ZERO FRONTIER ORACLE CONTRACTS',runFrontierOracleContracts(),'UNIFIED FOOD ORACLE CONTRACTS',runUnifiedFoodOracleContracts());

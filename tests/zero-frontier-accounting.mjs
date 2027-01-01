// Small independent positive/negative controls: no GameAPI or simulated time.
// The live two-year H receipt separately exercises these observers inside real native ticks.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {observeHJob,hSourceObserver} from '../experiments/zero-frontier-accounting.mjs';
import {ZERO} from '../experiments/economy-accounting.mjs';
export function runFrontierOracleContracts(){
 let checks=0;
 const base=(stock={},mult=1)=>({resources:{...ZERO(),...stock},buildings:[],groundLots:[],p2:{nonToolYieldMult:()=>mult},treeRecords:[],removedTrees:new Set(),stumps:new Set(),saplingIds:new Map(),clearedRock:new Set(),year:1,seasonIndex:0});
 function recipe(name,sim,fn,match,v={},b={type:name}){const r=observeHJob(sim,name,{},fn,v,b);assert.equal(r.matched,match,name+' '+JSON.stringify(r));checks++;return r;}
 function wood(inQty,outQty,m=1,match=true){const s=base({wood:4},m);recipe('woodcutter',s,()=>{s.resources.wood-=inQty;s.resources.firewood+=outQty;return true;},match);}
 wood(1,8);wood(1,8.4,1.05);wood(2,4,1,false);wood(1,7,1,false);
 let s=base({wood:4});recipe('woodcutter',s,()=>{return false;},true);recipe('woodcutter',s,()=>{s.resources.wood--;return false;},false);
 for(const [quantity,removed,stump,match] of [[1,true,true,true],[2,true,true,false],[1,false,false,false],[1,true,false,false]]){s=base();s.treeRecords=[{id:0,cell:0,state:'mature'}];recipe('lumber',s,()=>{s.resources.wood+=quantity;if(removed)s.removedTrees.add(0);if(stump)s.stumps.add(0);return true;},match,{treeId:0,planting:false});}
 s=base();recipe('mine',s,()=>{s.resources.ore++;return true;},true);s=base();recipe('mine',s,()=>{s.resources.ore+=2;return true;},false);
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
 function rock(qty,visible,delivered,match){const s=base(),t={x:0,z:0,type:'rock',frontierStoneCount:qty,boulderIndices:Array(visible).fill(0)};s.grid=[t];const token=hSourceObserver.begin(s,{}, {state:'workingRock',job:{t}});t.type='grass';s.clearedRock.add(0);s.resources.stone+=delivered;const r=hSourceObserver.end(s,token);assert.equal(r.matched,match);checks++;}
 rock(2,2,2,true);rock(2,2,1,false);rock(2,1,2,false);
 for(const [sapling,yieldWood,expected] of [[false,1,true],[false,2,false],[true,0,true],[true,1,false]]){s=base();s.treeRecords=[{id:0,cell:0,state:sapling?'sapling':'mature'}];if(sapling){s.removedTrees.add(0);s.saplingIds.set(0,4);}const t=hSourceObserver.begin(s,{}, {state:'workingRock',job:{trees:[0]}});s.removedTrees.add(0);s.saplingIds.delete(0);s.resources.wood+=yieldWood;assert.equal(hSourceObserver.end(s,t).matched,expected);checks++;}
 return checks;
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log('ZERO FRONTIER ORACLE CONTRACTS',runFrontierOracleContracts());

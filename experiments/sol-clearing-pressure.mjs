// One-variable triad at the second player's first felling order. The sim is
// read only to measure deposited totals; counterfactual actions use GameAPI.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
const seq=fs.readFileSync(new URL('./fixtures/sol-low-seed11-forecast-player.jsonl',import.meta.url),'utf8').trim().split('\n').map(JSON.parse);
const gather=seq.find(r=>r.actions?.[0]?.building==='gather').actions[0],clear=seq.find(r=>r.action?.type==='clearCells').action;
const {api,snapshot,sim}=bootGame(11,{tutorial:false});
assert.ok(api.execute(gather).ok);assert.ok(api.advance(19.75).ok);
const base=snapshot.capture();
const results=[];
for(const count of [0,2,5]){
 assert.ok(snapshot.restore(base).ok);
 if(count)assert.ok(api.execute({...clear,cells:clear.cells.slice(0,count)}).ok);
 let zeroStockSamples=0;
 for(let i=0;i<65;i++){assert.ok(api.advance(1).ok);if(sim.resources.food<=1e-8)zeroStockSamples++;}
 results.push({count,deliveredFood:sim.deliveries.food||0,deliveredWood:sim.deliveries.wood||0,
   food:Number(sim.resources.food.toFixed(2)),zeroStockSamples});
}
console.log(JSON.stringify({seed:11,from:19.75,to:84.75,results},null,2));

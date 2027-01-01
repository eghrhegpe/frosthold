// A completed barn must be selectable as a food-delivery destination, not only counted in foodCap.
// Uses the real pathfinder/stockpileApproach on the built game; no mocks or resource grants.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const {api,sim}=bootGame(77,{tutorial:false});
const [bx,bz]=api.sites('barn',1)[0];
sim.seedBuild('barn',bx,bz);
const store=sim.buildings.at(-1);
assert.equal(store.type,'barn');
let chosen=null;
for(let dx=-3;dx<=3&&!chosen;dx++)for(let dz=-3;dz<=3;dz++){
 const c={x:bx+dx+.5,z:bz+dz+.5,lot:{foodKind:'grain'}};
 const ap=sim.stockpileApproach(c);
 if(ap&&ap.store===store){chosen={dx,dz,pathCost:ap.pathCost};break;}
}
console.log('barn site',bx,bz,'chosen',chosen);
assert.ok(chosen,'completed barn was never selected by stockpileApproach near the barn');
console.log('PASS barn-delivery');

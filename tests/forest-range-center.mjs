// 最小回归：forestRange 以格心判定，不能因树苗随机偏移把半径内林地误拒。
// 运行：node build.mjs && node tests/forest-range-center.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const {sim}=bootGame(11,{search:'?new=1&seed=11',sourcePatch:s=>s+'\nglobalThis.__forestProbe={forestRange,forestryRadius:FORESTRY_RADIUS};\n'});
const range=sim.forestProbe?.forestRange;
assert.equal(typeof range,'function','forestRange probe missing');
const radius=sim.forestProbe?.forestryRadius;
assert.equal(radius,7,'forestry radius contract');
let caseFound=null;
for(const rec of sim.treeRecords||[]){
  if(rec.cell===undefined||!Number.isFinite(rec.x)||!Number.isFinite(rec.z))continue;
  const tile=sim.grid[rec.cell];
  if(!tile||!Number.isFinite(tile.wx))continue;
  const dx=rec.x-tile.wx,dz=rec.z-tile.wz,len=Math.hypot(dx,dz);
  if(len<0.12)continue;
  const R=radius;
  const bx=tile.wx-dx/len*(R-0.05),bz=tile.wz-dz/len*(R-0.05);
  const cellDist=Math.hypot(tile.wx-bx,tile.wz-bz);
  const treeDist=Math.hypot(rec.x-bx,rec.z-bz);
  if(cellDist<R&&treeDist>R){caseFound={id:rec.id,bx,bz,cellDist,treeDist};break;}
}
assert.ok(caseFound,'fixture must contain a jittered tree whose cell center is inside range but rendered position is outside');
assert.equal(range({x:caseFound.bx,z:caseFound.bz},caseFound.id),true,
  `forestRange must use tile center: cell=${caseFound.cellDist.toFixed(2)} tree=${caseFound.treeDist.toFixed(2)}`);
console.log('forestRange center regression OK',{cellDist:+caseFound.cellDist.toFixed(2),treeDist:+caseFound.treeDist.toFixed(2)});

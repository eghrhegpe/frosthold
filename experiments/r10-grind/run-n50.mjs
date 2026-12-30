import {writeFileSync,readFileSync,existsSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runCase} from './harness.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const out=resolve(here,'output/n50-runs.json');
const rows=existsSync(out)?JSON.parse(readFileSync(out,'utf8')):[];
const done=new Set(rows.map(r=>r.c.id));
const base={
 n:50,years:1,seed:101,plotsRatio:1.8,millFactor:1,storeMode:'base',storageKind:'granary',
 layout:'near',roads:false,farmStaff:1,fuel:'adequate',tools:'full',industry:false,startFoodPerPop:4
};
const cases=[
 {...base,id:'r10g-n50-legacy',variant:'legacy',grind:false},
 {...base,id:'r10g-n50-hand3',variant:'parallel-hand3',grind:true,handWorkers:3},
 {...base,id:'r10g-n50-hand5',variant:'parallel-hand5',grind:true,handWorkers:5}
];
for(const c of cases){
 if(done.has(c.id)){console.log('skip',c.id);continue}
 const r=runCase(c);
 rows.push(r);
 writeFileSync(out,JSON.stringify(rows,null,2)+'\n');
 const s=r.summary;
 console.log(c.id,{
  pop:s.avgPop,missing:s.missing.toFixed(1),empty:s.empty.toFixed(1),
  harvest:s.harvest,millSupply:s.millSupply,hallDrop:s.hallFoodDrop,millDrop:s.millFoodDrop,
  delivered:s.foodDelivered,endRaw:s.end.rawStore,endMill:s.end.millGrain,endFood:s.end.food,
  hallPct:s.detailPct.work_hall,millPct:s.detailPct.work_mill,grind:s.grindState
 });
}

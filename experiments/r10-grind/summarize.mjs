import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const rows=JSON.parse(readFileSync(resolve(here,'output/n50-runs.json'),'utf8'));
const keys=['id','variant','n','seed','missingPct','empty','harvest','millSupply','hallFoodDrop','millFoodDrop','foodDelivered','winterEndFood','end.food','end.rawStore','end.millGrain','end.rawLoose','end.foodLoose','detailPct.work_hall','detailPct.work_mill','labourPct.haul','grindState.target','grindState.batches'];
function get(o,p){const v=p.split('.').reduce((x,k)=>x==null?x:x[k],o);return Array.isArray(v)?v.join('|'):v}
const csv=[keys.join(','),...rows.map(r=>keys.map(k=>JSON.stringify(get(r.summary,k)??'')).join(','))].join('\n');
writeFileSync(resolve(here,'output/n50-summary.csv'),csv+'\n');
console.log(csv);

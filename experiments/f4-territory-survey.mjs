// Read-only F4 territory geography survey using the public preview API.
// Run after `node build.mjs`:
//   node experiments/f4-territory-survey.mjs --seeds=2027,719,11 --out=/tmp/f4-territory-survey.json
// It answers "what resource trade-off does each adjacent territory offer before
// unlocking" without unlocking, changing save state, or adding unlock costs.
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';
let seeds=[2027,719,11],out=null;
for(const arg of process.argv.slice(2)){
 if(arg.startsWith('--seeds='))seeds=arg.slice(8).split(',').map(Number).filter(Number.isInteger);
 if(arg.startsWith('--out='))out=arg.slice(6);
}
const report={schema:'frosthold-f4-territory-survey-v1',generatedFor:'terrainVersion 3 (F4) 44x44 initial central 4 territories',seeds:[]};
for(const seed of seeds){
 const {api}=bootGame(seed,{search:`?new=1&seed=${seed}&terrain=f4&size=44&tutorial=0`});
 const bounds=api.observe().territory,territories=[];
 const half=Math.sqrt(bounds.totalTerritories)/2;
 for(let tz=-half;tz<half;tz++)for(let tx=-half;tx<half;tx++){
  const s=api.surveyTerritory(tx,tz);
  if(s.ok)territories.push(s);
 }
 const adjacent=territories.filter(t=>t.territory.unlockable);
 report.seeds.push({seed,size:44,initialOwned:bounds.owned,territories});
 const top=(key,label)=>{
  const t=[...adjacent].sort((a,b)=>key(b)-key(a))[0];
  return t?`${label}首选 (${t.territory.key}) ${key(t)}`:'';
 };
 console.log(`seed ${seed}: adjacent ${adjacent.length} / total ${territories.length}`);
 for(const t of adjacent)console.log(`  (${t.territory.key}) forest=${t.geography.forestCells}/${t.geography.matureTrees} trees wood=${t.geography.clearWood} rock=${t.geography.visibleRockCells} stone=${t.minerals.stone.remaining} ore=${t.minerals.ore.remaining} farm=${t.arable.farmAnchors} plot=${t.arable.plotAnchors} water=${t.geography.water} shore=${t.geography.shore}`);
 console.log('  '+[top(t=>t.geography.matureTrees,'成树'),top(t=>t.minerals.ore.remaining,'铁矿'),top(t=>t.minerals.stone.remaining,'地下石料'),top(t=>t.arable.farmAnchors,'农田候选'),top(t=>t.geography.shore,'河岸')].filter(Boolean).join(' · '));
}
if(out){fs.mkdirSync(new URL('.',new URL('file://'+out)).pathname,{recursive:true});fs.writeFileSync(out,JSON.stringify(report,null,2));console.log('wrote',out)}
console.log('F4 TERRITORY SURVEY SUMMARY:',report.seeds.length,'seeds');

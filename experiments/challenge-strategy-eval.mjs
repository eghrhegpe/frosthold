// L3 长期策略实验：独立运行五年挑战并报告指标/瓶颈，不参与 core 默认通过率门禁。
// 用法：node build.mjs && node experiments/challenge-strategy-eval.mjs [--seeds=11,23,37] [--strict]
import { bootGame } from './game-api.mjs';
import { runCampaign } from './first-30.mjs';

const arg=(name,fallback)=>{const hit=process.argv.find(a=>a.startsWith(`--${name}=`));return hit?hit.slice(name.length+3):fallback;};
const seeds=arg('seeds','11,23,37').split(',').map(Number);
const strict=process.argv.includes('--strict');
const boot=(seed,_tutorial)=>bootGame(seed,{historicalFrontierFixture:true,first30:true,tutorial:false}).sim;
console.error('HISTORICAL SCHEDULE + FRONTIER FIXTURE (not current zero-stock growth): npm run experiment:growth for staged economic diagnosis.');
const rows=[];
for(const seed of seeds){
  const t0=performance.now();
  try{
    const row=runCampaign(boot,seed,'base',false,null,null,true);
    rows.push({seed,ok:!!row.won,wallMs:Math.round(performance.now()-t0),row});
  }catch(error){
    rows.push({seed,ok:false,wallMs:Math.round(performance.now()-t0),error:String(error?.message||error)});
  }
}
const summary={kind:'challenge-strategy-experiment',seeds:rows.map(r=>({seed:r.seed,ok:r.ok,wallMs:r.wallMs,error:r.error||null})),rows};
console.log('CHALLENGE STRATEGY '+JSON.stringify(summary,null,2));
const failed=rows.filter(r=>!r.ok);
console.log(`SUMMARY ${rows.length-failed.length}/${rows.length} strategy runs met the historical self-sufficiency goal${failed.length?`; failures: ${failed.map(r=>r.seed).join(', ')}`:''}`);
if(strict&&failed.length)process.exit(1);

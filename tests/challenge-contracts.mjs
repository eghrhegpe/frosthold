// Current strategy evidence and versioned historical replay are different contracts.
// Raw worker/cache records are never rewritten to fit a challenge expectation.
import {validRow,validRecord} from './t64-cache.mjs';
import {seeds,ticksPerSeed,sha256} from './t64-worker.mjs';

export function historicalReference(meta, bytes){
 if(!meta||meta.schema!==1||meta.kind!=='historical-challenge-reference'||
    !/^[0-9a-f]{40}$/.test(meta.sourceCommit)||meta.goldenSha256!==sha256(bytes)||
    JSON.stringify(meta.seeds)!==JSON.stringify(seeds)||meta.ticksPerSeed!==ticksPerSeed||meta.variant!=='base')
  throw new Error('invalid or changed historical challenge reference; preserve the original and review a new version explicitly');
 const golden=JSON.parse(bytes.toString('utf8'));
 if(!golden.seeds||Object.keys(golden.seeds).length!==seeds.length||
    !seeds.every(seed=>validRow(golden.seeds[String(seed)],seed)))throw new Error('invalid historical challenge rows');
 return {meta,golden};
}

export function assessChallenge(records,reference,compare,strict=false){
 const issues=[],bySeed=new Map();
 if(!Array.isArray(records)||records.length!==seeds.length)issues.push('missing/extra seed records');
 for(const rec of Array.isArray(records)?records:[]){
  if(!rec||!seeds.includes(rec.seed)||bySeed.has(rec.seed)){
   issues.push('unknown or duplicate seed '+rec?.seed);continue;
  }
  bySeed.set(rec.seed,rec);
  if(!validRecord(rec,rec.seed))
   issues.push('invalid/incomplete actual seed '+rec.seed);
 }
 for(const seed of seeds)if(!bySeed.has(seed))issues.push('missing seed '+seed);
 const complete=issues.length===0;
 const rows=complete?seeds.map(seed=>bySeed.get(seed).row):[];
 // won is the actual game CHALLENGE_SPEC verdict from runCampaign, not an invented population threshold.
 const currentWin=complete&&rows.every(r=>r.won===true);
 // This is the intentionally stricter fixed unattended strategy contract, not the official win predicate.
 const selfSufficient=complete&&rows.every(r=>r.won===true&&r.dry===0&&r.cold===0&&r.tools>0&&r.toolTime>0&&r.missed.length===0);
 const advanced=complete&&rows.every(r=>r.challenge===true);
 const diffs=complete?seeds.flatMap(seed=>compare(reference.golden.seeds[String(seed)],bySeed.get(seed).row).map(d=>'seed '+seed+' '+d)):[];
 const replay={sourceCommit:reference.meta.sourceCommit,goldenSha256:reference.meta.goldenSha256,
  strict, status:!complete?'unavailable':diffs.length?'different':'match',diffs};
 return {complete,issues,currentWin,selfSufficient,advanced,replay,ok:complete&&selfSufficient&&(!strict||diffs.length===0)};
}

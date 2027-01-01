// Legal, real GameAPI labor/production research. Require an explicit synthetic native root.
// Example: node experiments/labor-capacity.mjs --native=/path/to/synthetic.native.json --crop=barley --seconds=425 --out=out-dir
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
const options=Object.fromEntries(process.argv.slice(2).map(x=>x.replace(/^--/,'').split('=')));
const rootPath=options.native;if(!rootPath)throw Error('Provide an explicit authorized synthetic native root');
const raw=fs.readFileSync(rootPath,'utf8'),native=JSON.parse(raw),seed=native.world.seed;
const crop=options.crop||'barley',seconds=Number(options.seconds||360),out=options.out?path.resolve(options.out):null;
assert.ok(['barley','beans'].includes(crop));assert.ok(Number.isFinite(seconds)&&seconds>0&&Math.abs(seconds/.05-Math.round(seconds/.05))<1e-6);
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const hash=x=>crypto.createHash('sha256').update(typeof x==='string'?x:JSON.stringify(stable(x))).digest('hex');
const save=(name,x)=>{if(out)fs.writeFileSync(path.join(out,name),typeof x==='string'?x:JSON.stringify(x,null,2)+'\n')};
if(out)fs.mkdirSync(out,{recursive:true});
const ledger=makeLaborLedger(),g=bootGame(seed,{nativeRaw:raw,ledger});
const {api,sim,snapshot}=g,rootObs=api.observe(),rootSnapshot=snapshot.capture();
assert.equal(rootObs.population.count,native.population);assert.equal(rootSnapshot.state.world.seed,seed);
assert.ok(Math.abs(rootObs.time-native.gameTime)<.011);
const nativeReceipt=api.snapshot();assert.ok(nativeReceipt.saved&&nativeReceipt.raw);
const rootNative=JSON.parse(nativeReceipt.raw);delete rootNative.savedAt;
const receipt={seed,rootInputSHA:hash(raw),rootObserveSHA:hash(rootObs),rootSnapshotSHA:hash(rootSnapshot),normalizedRootNativeSHA:hash(rootNative),world:{width:native.world.width,height:native.world.height},population:rootObs.population.count,source:'exact native re-open; not continuous predecessor simulation',crop,seconds};
save('root-receipt.json',receipt);console.log('ROOT',JSON.stringify(receipt));
if(options.parity==='true'){
 const plain=bootGame(seed,{nativeRaw:raw}),obs=plain.api.observe(),state=plain.snapshot.capture(),plainNative=plain.api.snapshot();assert.ok(plainNative.saved);
 assert.equal(hash(obs),hash(rootObs));
 assert.ok(snapshot.compare(rootSnapshot,state).equal,'root snapshots differ');
 // Compare full real snapshots at after actual path, delivery and production. Both execute exact observations.
 let elapsed=0;
 for(const t of [.05,4.95,10,15]){
  assert.ok(api.advance(t).ok&&plain.api.advance(t).ok);elapsed+=t;
  const a=api.observe(),b=plain.api.observe(),s=snapshot.capture(),p=plain.snapshot.capture(),cmp=snapshot.compare(s,p);
  if(!cmp.equal){save('parity-failure.json',{elapsed,differences:cmp.differences});throw Error('measurement altered complete snapshot '+JSON.stringify(cmp.differences));}
  assert.equal(hash(a),hash(b));
  console.log('PARITY',JSON.stringify({elapsed,snapshotSHA:hash(s),observeSHA:hash(a)}));
 }
 const measured=ledger.result();assert.ok(measured.periods.every(p=>p.recipeFailures===0));
 save('parity-ledger.json',measured);console.log('PARITY_COMPLETE',JSON.stringify({elapsed,persons:measured.actors.length,events:measured.events.length,periods:measured.periods.map(p=>({ticks:p.ticks,populationClosure:p.populationClosure,readyClosure:p.readyClosure,recipeCalls:p.recipeCalls,recipeFailures:p.recipeFailures,byRole:p.byRole,counts:p.counts}))}));process.exit(0);
}
// Model-free intervention: the current field region's planting crop only.
// Existing planted crops, if any, are not modified by setFieldCrop; use a winter root.
const fields=rootObs.buildings.filter(b=>b.type==='plot'||b.type==='farm');
assert.ok(fields.length>0&&sim.cropBeds.every(b=>b.stage===0),'must start before sowing');
const groups=new Map();for(const f of fields) {
 // Region membership is available in real sim; one legal management action per region.
 const b=sim.buildings.find(b=>b.id===f.id);if(!b||b.progress<1)continue;
 const id=b.region?.[0]?.id??b.id;groups.set(id,b);
}
const actions=[];
for(const [id,b] of groups){
 const prior=b.crop||'barley';
 if(prior===crop)continue;
 const legal=api.legalActions({sites:false}).actions.find(a=>a.type==='setFieldCrop'&&a.buildingId===id&&a.allowed);
 assert.ok(legal,'current legal crop action missing');
 const action={type:'setFieldCrop',buildingId:id,crop};
 const r=api.execute(action);assert.ok(r.ok,JSON.stringify(r));actions.push({action,result:r});
}
save('actions.json',actions);assert.ok(sim.cropBeds.every(b=>b.crop===crop));
console.log('ACTIONS',JSON.stringify(actions));
const start=sim.gameTime,samples=[];
const simple=()=>{const o=api.observe(); const st={elapsed:+(sim.gameTime-start).toFixed(3),time:o.time,season:o.seasonIndex,seasonTime:o.seasonTime,year:o.year,population:o.population.count,health:o.population.health,food:o.resources.food,foodTypes:{...sim.resources.foodTypes},firewood:o.firewood.housingStock,tools:o.tools.stock,toolMultiplier:o.tools.mult,ore:o.resources.ore,storage:o.storage.used,storageCapacity:o.storage.cap,wood:o.resources.wood,planted:sim.cropBeds.filter(b=>b.stage>0).length,mature:sim.cropBeds.filter(b=>b.stage===4).length,rawLots:sim.groundLots.filter(l=>l.kind==='rawGrain').reduce((n,l)=>n+l.amount,0),delivery:{...sim.deliveries},events:(sim.resources.eventLog||[]).map(e=>e.id)};samples.push(st);return st;};
simple();let elapsed=0,advanceReceipts=[];
while(elapsed<seconds-1e-7){
 const step=Math.min(5,seconds-elapsed),r=api.advance(step);assert.ok(r.ok,JSON.stringify(r));
 elapsed+=step;advanceReceipts.push({elapsed,advance:r});
 const x=simple();
 if(elapsed%60===0||elapsed===seconds||elapsed===360)console.log('AT',JSON.stringify(x));
 if(elapsed===360||elapsed===seconds){const n=api.snapshot();assert.ok(n.saved);save('checkpoint-'+elapsed+'.native.json',n.raw);save('snapshot-'+elapsed+'.json',snapshot.capture());save('observe-'+elapsed+'.json',api.observe());}
}
const measured=ledger.result();
assert.ok(measured.periods.every(p=>p.recipeFailures===0),'independent recipe changed or telemetry failed');
assert.ok(Math.abs(measured.periods.reduce((n,p)=>n+p.seconds,0)-seconds)<1e-5);
save('advance-receipts.json',advanceReceipts);save('samples.json',samples);save('labor-ledger.json',measured);
const result={receipt,actions,end:samples.at(-1),elapsed,advances:advanceReceipts.length,minFood:Math.min(...samples.map(x=>x.food)),minHealth:Math.min(...samples.map(x=>x.health)),periods:measured.periods.map(p=>({year:p.year,season:p.season,seconds:p.seconds,ticks:p.ticks,populationSeconds:p.populationSeconds,readySeconds:p.readySeconds,populationClosure:p.populationClosure,readyClosure:p.readyClosure,counts:p.counts,byRole:p.byRole,recipeCalls:p.recipeCalls,recipeFailures:p.recipeFailures,commodityProduction:p.commodityProduction,commodityDelivered:p.commodityDelivered,eventCounts:p.eventCounts,heatBurn:p.heatBurn,heatDemand:p.heatDemand,foodShortfallSeconds:p.foodShortfallSeconds,heatShortfallSeconds:p.heatShortfallSeconds,idleRetrySeconds:p.idleRetrySeconds,consumed:p.consumed})),years:measured.years,recordedEvents:measured.events.length,actorCount:measured.actors.length};
save('result.json',result);console.log('RESULT',JSON.stringify(result));

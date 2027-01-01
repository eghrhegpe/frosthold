// Real built module, isolated in-memory storage and inert THREE, fault-injected migrations.
// No real browser/player storage. Run node build.mjs && node tests/save-reliability.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const html=fs.readFileSync(process.argv[2]||path.join(root,'frosthold-threejs.html'),'utf8');
const script=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm,'');
const point=script.includes('const persistenceBootOK=load();')?'const persistenceBootOK=load();':'load();consumeFreshBootQuery();';
assert.ok(script.includes(point));
const injection="if(globalThis.__lateFault)p2.onLoad(()=>{if(!globalThis.__lateFault)return;if(globalThis.__lateFault!==2)globalThis.__lateFault=false;globalThis.__lateSnapshot??={year,wood:resources.wood};resources.wood+=7;globalThis.__saveDuringLoad=save();throw new Error('injected late migration');});";
const src=script.replace(point,injection+point);
const SLOT='frosthold-three-save',LEGACY='frosthold-first30-v1';
let passes=0,failures=0;
function check(name,fn){
 try{fn();passes++;console.log('PASS',name);}
 catch(e){failures++;console.error('FAIL',name,e?.stack||e);}
}
function boot({saved,legacy,query='',getFail=false,lateFault=false}={}){
 const store=new Map(),els=new Map(),timers=[],events=[],reads=[],writes=[],removes=[],warnings=[];
 if(saved!==undefined)store.set(SLOT,saved);if(legacy!==undefined)store.set(LEGACY,legacy);
 const fault={get:getFail,set:false,remove:false};
 let loop=null;
 function stub(){
  const t=function(){},p=new Proxy(t,{
   get(o,k){if(k===Symbol.toPrimitive)return ()=>0;if(k===Symbol.iterator)return function*(){};if(k==='then')return undefined;if(k==='length')return 0;if(k in o)return o[k];if(k==='setAnimationLoop')return fn=>{loop=fn;};const v=stub();o[k]=v;return v;},
   set(o,k,v){o[k]=v;return true;},apply(){return stub();},construct(){return stub();},has(){return true;}
  });return p;
 }
 function element(){
  const e=stub(),classes=new Set();
  Object.assign(e,{dataset:{},children:[],textContent:'',title:'',hidden:false,inert:false,style:stub(),classList:{add(...a){a.forEach(v=>classes.add(v));},remove(...a){a.forEach(v=>classes.delete(v));},contains(v){return classes.has(v);},toggle(v,b){const on=b===undefined?!classes.has(v):!!b;on?classes.add(v):classes.delete(v);return on;}},
   appendChild(c){this.children.push(c);return c;},setAttribute(){},querySelector(){return stub();},querySelectorAll(){return [];}});
  return e;
 }
 function node(id){if(!els.has(id)){const e=element();e.id=id;els.set(id,e);}return els.get(id);}
 const body=element();body.children=['game','loading','top','bottom','pagePanel'].map(node);
 node('pagePanel').classList.add('open');
 const doc={body,hidden:false,getElementById:node,createElement:element,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(event,fn)=>events.push({event,fn,owner:'document'})};
 const loc={search:query,pathname:'/',hash:'',reload(){}};
 const hist={replaceState(_a,_b,u){const i=u.indexOf('?');loc.search=i<0?'':u.slice(i).split('#')[0];}};
 const sandbox={console:{log(){},warn(...x){warnings.push(x.map(String).join(' '));},error(...x){warnings.push(x.map(String).join(' '));}},Math,Date,JSON,Number,String,Array,Object,Map,Set,isFinite,parseFloat,parseInt,performance,
  setInterval(fn,ms){timers.push({fn,ms});return timers.length;},clearInterval(){},setTimeout:()=>0,clearTimeout(){},requestAnimationFrame:()=>0,cancelAnimationFrame(){},
  addEventListener:(event,fn)=>events.push({event,fn,owner:'window'}),removeEventListener(){},matchMedia:()=>({matches:false,addEventListener(){}}),
  innerWidth:1280,innerHeight:800,devicePixelRatio:1,location:loc,history:hist,navigator:{userAgent:'node'},__lateFault:lateFault,
  localStorage:{getItem(k){reads.push(k);if(fault.get)throw new Error('SecurityError: blocked storage');return store.has(k)?store.get(k):null;},setItem(k,v){writes.push(k);if(fault.set)throw new Error('QuotaExceededError: full');store.set(k,String(v));},removeItem(k){removes.push(k);if(fault.remove)throw new Error('SecurityError: remove denied');store.delete(k);},clear(){store.clear();}},
  document:doc,THREE:stub(),OrbitControls:class{constructor(){this.target=stub();}update(){}}
 };
 sandbox.window=sandbox;vm.createContext(sandbox);
 new vm.Script(src+"\nglobalThis.__saveProbe={save,load,newWorld,startFreshWorld,get world(){return WORLD},get rng(){return seed},set rng(v){seed=v},get year(){return year},set year(v){year=v},get resources(){return resources},get buildings(){return buildings},get villagers(){return villagers},get lots(){return groundLots},sowBed,dropGoods,finishLot,get people(){return p2.people},popCap,admitVillagers,removeLastVillager,get paused(){return lessonPaused},get blocked(){return typeof persistenceLoadBlocked!=='undefined'&&persistenceLoadBlocked},get writesBlocked(){return typeof persistenceWriteBlocked!=='undefined'&&persistenceWriteBlocked},get challenge(){return lesson},attachChallengeTask,get speed(){return gameSpeed}};").runInContext(sandbox,{timeout:15000});
 return {sim:sandbox.__saveProbe,sandbox,els,store,reads,writes,removes,fault,events,timers,doc,loc,warnings,get loop(){return loop;},node,
  fireHidden(){doc.hidden=true;for(const e of events)if(e.event==='visibilitychange')e.fn();},
  fireAuto(){for(const e of timers)if(e.ms===5000)e.fn();}
 };
}
function expectClosed(x,raw,key=SLOT){
 // Exercise the actual formerly unsafe save entry points before asserting flags:
 // on stock this overwrites the synthetic raw slot rather than merely failing a new UI expectation.
 const n=x.writes.length;x.fireAuto();x.fireHidden();const result=x.sim.save();
 assert.ok(x.store.get(key)===raw,'original bytes changed after failed load + autosave/visibility/direct save');
 assert.equal(result,false);assert.equal(x.writes.length,n,'must not even try to write on blocked page');
 assert.equal(x.sim.blocked,true,'failed load must close page');assert.equal(x.sandbox.__frostReady,false,'must not mark game ready');assert.equal(x.sim.paused,true,'simulation paused');
 assert.equal(x.loop,null,'no animation loop installed');assert.equal(x.timers.some(t=>t.ms===5000),false,'no 5s save timer installed');
 assert.equal(x.events.some(e=>e.event==='visibilitychange'),false,'no visibility save listener installed');
 assert.equal(x.doc.body.dataset.persistenceBlocked,'1');assert.equal(x.node('loading').classList.contains('hide'),false);
 for(const e of x.doc.body.children.filter(y=>y!==x.node('loading')))assert.equal(e.inert,true);

}
const base=boot();base.sim.resources.wood=123;base.sim.year=7;base.sim.rng=0x12345678;
base.sim.attachChallengeTask(null,{pause:false});
base.sim.save();const saved=base.store.get(SLOT),data=JSON.parse(saved);
check('SR1 normal native state roundtrip preserves world ID/seed/RNG/resources/challenge and schedules autosave',()=>{
 const x=boot({saved,query:'?seed=999'});assert.equal(x.sandbox.__frostReady,true);assert.equal(x.sim.world.id,data.world.id);assert.equal(x.sim.world.seed,data.world.seed);
 assert.equal(x.sim.rng,data.rngState);assert.equal(x.sim.resources.wood,data.resources.wood);assert.equal(x.sim.year,data.year);assert.ok(x.sim.challenge);assert.ok(x.loop);
 x.fireAuto();assert.equal(JSON.parse(x.store.get(SLOT)).world.id,data.world.id);
 // Durable cursor assertions belong to the native state roundtrip contract.
 {
 const x=boot({query:'?seed=37'});
 const sow=sim=>{const b=sim.buildings.find(b=>b.type==='plot');sim.sowBed(b,0);const id=b.sown[0].batchId;b.sown[0]=null;return id;};
 const deliver=sim=>{const v=sim.villagers[0];sim.dropGoods(v,null,'wood',1,0,false,true);const l=sim.lots.at(-1);v.lot=l;l.worker=v;const id=l.id;sim.finishLot(v);assert.equal(sim.lots.length,0);return id;};
 const crop=sow(x.sim),lot=deliver(x.sim);
 assert.ok(x.sim.save());const early=x.store.get(SLOT);
 const futureCrop=sow(x.sim),futureLot=deliver(x.sim);
 assert.ok(futureCrop>crop&&futureLot>lot);
 assert.equal(x.sim.load(),true);
 const cold=boot({saved:early});
 const rewoundCrop=sow(x.sim),rewoundLot=deliver(x.sim),coldCrop=sow(cold.sim),coldLot=deliver(cold.sim);
 assert.deepEqual({rewoundCrop,coldCrop,rewoundLot,coldLot},{rewoundCrop:futureCrop,coldCrop:futureCrop,rewoundLot:futureLot,coldLot:futureLot});
 // Legacy/malformed-low cursors must derive the live lower bound, not inherit
 // a future branch. Keep one live crop and one in-transit lot across load.
 const field=x.sim.buildings.find(b=>b.type==='plot');x.sim.sowBed(field,0);
 const liveCrop=field.sown[0].batchId;
 x.sim.dropGoods(x.sim.villagers[0],null,'wood',1,0,false,true);
 const liveLot=x.sim.lots.at(-1).id;
 assert.ok(x.sim.save());
 const native=JSON.parse(x.store.get(SLOT));
 for(const legacy of [true,false]){
  const altered=JSON.parse(JSON.stringify(native));
  if(legacy){delete altered.groundLotSeq;delete altered.cropBatchSeq;}
  else{altered.groundLotSeq=0;altered.cropBatchSeq=0;}
  const restored=boot({saved:JSON.stringify(altered)});
  const b=restored.sim.buildings.find(b=>b.type==='plot');assert.equal(b.sown[0].batchId,liveCrop);
  assert.equal(restored.sim.lots[0].id,liveLot);
  restored.sim.sowBed(b,0);assert.ok(b.sown[0].batchId>liveCrop);
  restored.sim.dropGoods(restored.sim.villagers[0],null,'wood',1,0,false,true);
  assert.ok(restored.sim.lots.at(-1).id>liveLot);
  assert.equal(new Set(restored.sim.lots.map(l=>l.id)).size,restored.sim.lots.length);
 }
 const duplicate=JSON.parse(JSON.stringify(native));duplicate.groundLots.push({...duplicate.groundLots[0]});
 const raw=JSON.stringify(duplicate);expectClosed(boot({saved:raw}),raw);
 }
});
check('SR2 native roster survives temporarily reduced housing on cold and in-process reads',()=>{
 const x=boot({query:'?seed=37'}),api=x.sandbox.GameAPI;
 x.sim.people.setEnabled(true);
 const [gx,gz,rot]=api.sites('dorm',1)[0];
 const placed=api.execute({type:'build',building:'dorm',x:gx,z:gz,rot});
 assert.ok(placed.ok,JSON.stringify(placed));
 const dorm=x.sim.buildings.find(b=>b.id===placed.result.buildingId);
 for(let i=0;i<12&&dorm.progress<1;i++)assert.ok(api.advance(5).ok);
 assert.equal(dorm.progress,1);
 assert.equal(x.sim.popCap(),9);
 assert.equal(x.sim.admitVillagers(2,{exact:true}).length,2);
 assert.equal(x.sim.villagers.length,7);
 assert.equal(x.sim.save(),true);
 const familyRaw=x.store.get(SLOT),activeFamily=boot({saved:familyRaw});
 assert.equal(activeFamily.sim.people.enabled,true);
 assert.equal(activeFamily.sim.villagers.length,7);
 // Native school records serialize ages to three decimals. Compare their
 // precision rather than requiring live floating-point ages bit-for-bit.
 const nativeAges=JSON.parse(familyRaw).resources.schoolState.ages;
 nativeAges.forEach((age,i)=>{if(Number.isFinite(age))assert.equal(activeFamily.sim.villagers[i].age,age)});
 assert.deepEqual(Array.from(activeFamily.sim.villagers,v=>activeFamily.sim.people.ageYears(v).toFixed(9)),
  Array.from(x.sim.villagers,v=>x.sim.people.ageYears(v).toFixed(9)));
 // The supported debug option can be turned off with residents still in the
 // saved roster. This persistently exercises over-cap without mutating count
 // fields or depending on an unrelated dorm pause/demolition bug.
 x.sim.people.setEnabled(false);
 assert.equal(x.sim.popCap(),5);
 assert.equal(x.sim.save(),true);
 const raw=x.store.get(SLOT),prior=JSON.parse(raw);
 const y=boot({saved:raw});
 assert.equal(y.sandbox.__frostReady,true);
 assert.equal(y.sim.popCap(),5);
 assert.equal(y.sim.villagers.length,7);
 assert.equal(y.sim.resources.food,prior.resources.food);
 assert.equal(y.sim.resources.wood,prior.resources.wood);
 assert.equal(y.sim.world.id,prior.world.id);
 assert.ok(y.sim.buildings.some(b=>b.id===dorm.id&&b.type==='dorm'));
 assert.deepEqual(Array.from(y.sim.villagers,v=>v.readyAt),prior.readyTimes);
 assert.equal(y.sim.admitVillagers(1,{exact:true}).length,0);
 assert.equal(y.sim.save(),true);
 assert.equal(JSON.parse(y.store.get(SLOT)).population,7);
 const active=boot({query:'?seed=37'});
 active.store.set(SLOT,raw);
 assert.equal(active.sim.load(),true);
 assert.equal(active.sim.villagers.length,7);
 assert.equal(active.sim.villagers[6].readyAt,prior.readyTimes[6]);
 assert.equal(active.sim.resources.food,prior.resources.food);
});
check('SR3 a smaller native roster is restored exactly without issuing old-runtime stock refunds',()=>{
 const x=boot({query:'?seed=37'});
 while(x.sim.villagers.length>3)x.sim.removeLastVillager();
 assert.equal(x.sim.save(),true);
 const raw=x.store.get(SLOT),prior=JSON.parse(raw);
 assert.equal(prior.population,3);
 const y=boot({saved:raw});
 assert.equal(y.sim.villagers.length,3);
 const running=boot({query:'?seed=37'});
 const discarded=running.sim.villagers.at(-1);
 discarded.job={workers:[],materialsInTransit:2};discarded.state='toSupply';discarded.carry='wood';discarded.carryAmount=2;
 running.store.set(SLOT,raw);
 assert.equal(running.sim.load(),true);
 assert.equal(running.sim.villagers.length,3);
 assert.equal(running.sim.resources.wood,prior.resources.wood);
});
check('SR4 explicit empty native roster is not replaced with five starter villagers',()=>{
 const x=boot({query:'?seed=37'});
 while(x.sim.villagers.length)x.sim.removeLastVillager();
 assert.equal(x.sim.save(),true);
 const raw=x.store.get(SLOT);
 assert.equal(JSON.parse(raw).population,0);
 assert.equal(boot({saved:raw}).sim.villagers.length,0);
});
check('SR5 uncorroborated legacy scalar count stays capped and absent count defaults to five',()=>{
 const legacy={...data,population:7};
 delete legacy.homeHouses;delete legacy.readyTimes;delete legacy.farmPosts;
 assert.equal(boot({saved:JSON.stringify(legacy)}).sim.villagers.length,5);
 delete legacy.population;
 assert.equal(boot({saved:JSON.stringify(legacy)}).sim.villagers.length,5);
});
check('SR6 impossible scalar and contradictory native roster fail closed before allocation',()=>{
 for(const population of [Number.MAX_SAFE_INTEGER,1.5,-1,7]){
  const raw=JSON.stringify({...data,population});
  const x=boot({saved:raw});
  expectClosed(x,raw);
  assert.ok(x.warnings.some(w=>w.includes('存档人口')),x.warnings.join('; '));
 }
});
check('SR7 storage write throws: explicit false; old bytes untouched; retry succeeds only on real write',()=>{
 const x=boot({saved});const last=x.store.get(SLOT);x.sim.resources.wood+=9;x.fault.set=true;
 assert.equal(x.sim.save(),false);assert.equal(x.store.get(SLOT),last);assert.match(x.node('saveStatus').textContent,/保存失败/);assert.equal(x.node('saveRetry').hidden,false);
 x.fireAuto();x.fireHidden();assert.equal(x.store.get(SLOT),last);
 x.fault.set=false;x.node('saveRetry').onclick();assert.equal(JSON.parse(x.store.get(SLOT)).resources.wood,data.resources.wood+9);assert.match(x.node('saveStatus').textContent,/已保存/);
});
const invalidFixtures=[
 ['malformed JSON','{bad'],['JSON null','null'],['JSON array','[]'],['empty object','{}'],
 ['invalid map width',JSON.stringify({...data,world:{...data.world,width:99}})],
 ['invalid tree identity',JSON.stringify({...data,trees:[{id:4,cell:1}]})],
];
for(const [i,[name,bad]] of invalidFixtures.entries())
 check('SR'+(8+i)+' invalid save preserved '+name,()=>{expectClosed(boot({saved:bad,query:'?first30'}),bad);});
check('SR14 getItem SecurityError does not select fallback or create new save',()=>{
 const x=boot({saved,legacy:saved,query:'?first30',getFail:true});expectClosed(x,saved);assert.ok(!x.reads.includes(LEGACY));assert.equal(x.store.get(LEGACY),saved);
});
check('SR15 late p2.onLoad fault after real state restoration invokes rollback, rejects in-load save and blocks failed boot; reload recovers',()=>{
 const x=boot({saved,query:'?first30',lateFault:true});
 assert.equal(x.sandbox.__lateSnapshot.wood,data.resources.wood);assert.equal(x.sandbox.__lateSnapshot.year,data.year);
 assert.ok(x.store.get(SLOT)===saved,'migration hook overwrote the original slot while loading');assert.equal(x.sandbox.__saveDuringLoad,false);assert.ok(x.warnings.some(w=>w.includes('已回滚')),'one-shot migration fault must trigger native snapshot rollback');assert.notEqual(x.sim.resources.wood,data.resources.wood,'failed target not left active');expectClosed(x,saved);
 const recovered=boot({saved:x.store.get(SLOT)});assert.equal(recovered.sandbox.__frostReady,true);assert.equal(recovered.sim.resources.wood,data.resources.wood);assert.equal(recovered.sim.world.id,data.world.id);
});
check('SR16 persistent late hook failure also prevents all writes when rollback itself fails',()=>{
 const x=boot({saved,lateFault:2});assert.equal(x.sandbox.__lateSnapshot.wood,data.resources.wood);
 assert.ok(x.warnings.some(w=>w.includes('回滚读档前状态也失败')));
 assert.equal(x.sandbox.__saveDuringLoad,false);expectClosed(x,saved);
});
check('SR17 failed runtime load leaves original target bytes and inhibits already-installed autosave until actual successful load',()=>{
 const x=boot({saved});const broken='{bad';x.store.set(SLOT,broken);
 assert.equal(x.sim.load(),false);assert.ok(x.sim.writesBlocked);
 assert.match(x.node('saveStatus').textContent,/自动保存已暂停/);
 const n=x.writes.length;x.fireAuto();x.fireHidden();assert.equal(x.sim.save(),false);
 assert.equal(x.writes.length,n);assert.equal(x.store.get(SLOT),broken);
 x.store.set(SLOT,saved);assert.equal(x.sim.load(),true);assert.equal(x.sim.writesBlocked,false);
 x.sim.resources.wood+=1;x.fireAuto();assert.equal(JSON.parse(x.store.get(SLOT)).resources.wood,data.resources.wood+1);
});
check('SR18 direct new=1 with existing world stays blocked and never deletes; deliberately cleared boot works',()=>{
 const x=boot({saved,query:'?new=1&seed=444'});expectClosed(x,saved);assert.equal(x.removes.length,0);assert.equal(x.loc.search,'?new=1&seed=444');
 const y=boot({query:'?new=1&seed=444'});assert.equal(y.sandbox.__frostReady,true);assert.equal(y.sim.world.seed,444);assert.equal(y.loc.search,'?seed=444');
});
check('SR19 explicit newWorld removes slot only on successful storage delete',()=>{
 const x=boot({saved});x.fault.remove=true;assert.equal(x.sim.newWorld(222),false);assert.equal(x.store.get(SLOT),saved);assert.equal(x.loc.search,'');assert.match(x.node('saveStatus').textContent,/清除存档失败/);
 x.fault.remove=false;assert.equal(x.sim.newWorld(222),222);assert.equal(x.store.has(SLOT),false);assert.match(x.loc.search,/new=1.*seed=222/);x.fireHidden();assert.equal(x.store.has(SLOT),false);
});
check('SR20 newWorld from a challenge-attached world opens a free-mode world (no first30 in boot query)',()=>{
 const x=boot({saved});assert.ok(x.sim.challenge,'precondition: current world has the challenge task attached');
 assert.equal(x.sim.newWorld(333),333);
 assert.match(x.loc.search,/new=1.*seed=333/,x.loc.search);
 assert.ok(!/first30/.test(x.loc.search),'new world must not inherit the previous world challenge: '+x.loc.search);
 const y=boot({query:x.loc.search});assert.equal(y.sandbox.__frostReady,true);assert.equal(y.sim.challenge,null,'fresh new world must boot into free mode');assert.equal(y.sim.world.seed,333);
});
check('SR21 legacy slot only selected if unified key absent; malformed unified never falls back',()=>{
 const legacy={...data,lesson:data.challenge};delete legacy.world;delete legacy.rngState;delete legacy.challenge;const raw=JSON.stringify(legacy);
 const x=boot({legacy:raw,query:'?first30'});assert.equal(x.sandbox.__frostReady,true);assert.equal(x.sim.resources.wood,data.resources.wood);assert.ok(x.sim.challenge);
 assert.equal(x.sim.save(),true);assert.ok(JSON.parse(x.store.get(SLOT)).world.id);assert.equal(x.store.get(LEGACY),raw);
 const y=boot({saved:'{bad',legacy:raw,query:'?first30'});expectClosed(y,'{bad');assert.ok(!y.reads.includes(LEGACY));assert.equal(y.store.get(LEGACY),raw);
});
console.log('SAVE RELIABILITY SUMMARY:',passes+'/'+(passes+failures),'passed');
process.exitCode=failures?1:0;

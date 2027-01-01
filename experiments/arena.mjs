// Frosthold Arena A: one resident, unmodified GameAPI world per JSONL process.
// Player commands do not expose the Node sim, raw save, snapshots, patches, or branches.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {bootGame} from './game-api.mjs';
import {compactStatus, replay} from './play-session.mjs';

const clone = x => JSON.parse(JSON.stringify(x));
const canonical = x => x === null || typeof x !== 'object' ? JSON.stringify(x) :
  Array.isArray(x) ? '[' + x.map(canonical).join(',') + ']' :
  '{' + Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => JSON.stringify(k)+':'+canonical(x[k])).join(',') + '}';
const sha = x => createHash('sha256').update(typeof x === 'string' ? x : canonical(x)).digest('hex');
const bytes = x => Buffer.byteLength(JSON.stringify(x));
const fail = (error,code='badArguments') => ({ok:false,code,error});
const round = x => Number(x.toFixed(2));
const dt = .05, maxTicks = 72000, epsilon = 1e-7;
const toTicks = s => typeof s === 'number' && Number.isFinite(s) && s > 0 &&
  s <= maxTicks*dt && Math.round(s/dt)>=1 && Math.abs(s/dt-Math.round(s/dt))<=1e-6 ? Math.round(s/dt) : null;
const deliveryKeys = ['food','rawGrain','wood','stone','firewood','ore','tools','flour','bread','leather','clothes'];
const riskKeys = ['food','firewood','health','tools'];
const plainObject = o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const validLimit = n=>n===undefined||(Number.isSafeInteger(n)&&n>=1&&n<=64);
const allowedOps = ['init','observe','legal','sites','clearingSites','roadPath','explain','execute','batch','advance','finish'];
function sourceMetadata(){
  const git = (...args) => execFileSync('git',args,{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
  return {head:git('rev-parse','HEAD'),srcTree:git('rev-parse','HEAD:src'),
    builtHtmlSha256:sha(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url),'utf8')),
    runnerSha256:sha(fs.readFileSync(new URL('./arena.mjs',import.meta.url),'utf8')),
    node:process.versions.node};
}
function parseUntil(u){
  if(u===undefined)return null;
  if(!u||typeof u!=='object'||Array.isArray(u))throw Error('invalid until event');
  const kind=u.kind;
  if(kind==='buildingComplete'&&(u.buildingId===undefined||Number.isSafeInteger(u.buildingId)))return {kind,...(u.buildingId===undefined?{}:{buildingId:u.buildingId})};
  if(kind==='delivery'&&deliveryKeys.includes(u.resource))return {kind,resource:u.resource};
  if(kind==='season'||kind==='population')return {kind};
  if(kind==='risk'&&riskKeys.includes(u.resource)&&Number.isFinite(u.atOrBelow))return {kind,resource:u.resource,atOrBelow:u.atOrBelow};
  throw Error('unknown or malformed until event');
}
function signal(sim,u){
  if(!u)return null;
  if(u.kind==='buildingComplete')return sim.buildings.filter(b=>!b.removed&&b.progress>=1&&(u.buildingId===undefined||b.id===u.buildingId)).map(b=>b.id);
  if(u.kind==='delivery')return Number(sim.deliveries[u.resource]||0);
  if(u.kind==='season')return sim.year*4+sim.seasonIndex;
  if(u.kind==='population')return sim.villagers.length;
  return Number(sim.resources[u.resource]||0);
}
function detected(u,before,after){
  if(!u)return false;
  if(u.kind==='buildingComplete')return after.some(id=>!before.includes(id));
  if(u.kind==='delivery')return after>before+epsilon;
  if(u.kind==='risk')return before>u.atOrBelow&&after<=u.atOrBelow;
  return before!==after;
}
function normalizedWorldOnly(snap){
  // CLI creates a new random world instance ID on each boot. No other simulation
  // field is normalized; the internal verifier below uses the actual A root.
  const x=clone(snap);delete x.state.world.id;return x;
}
export function compareIndependent(snapshot,a,b){
  return snapshot.compare(normalizedWorldOnly(a),normalizedWorldOnly(b));
}
export class Arena {
  constructor({ledgerPath=null}={}){
    this.ledgerPath=ledgerPath;
    this.entries=[];this.actions=[];this.attempts=[];this.closed=false;this.startedAt=Date.now();
    this.metrics={boots:0,actualTicks:0,advanceCalls:0,queryCalls:0,observationCalls:0,rawObservationBytes:0,compactObservationBytes:0,requestBytes:0,responseBytes:0,engineMs:0,firstFoodDeliveryAt:null,foodZeroSampleSecondsAfterFirstDelivery:0,foodZeroSamplingStepSeconds:1};
  }
  view(mode='compact'){
    const pair=this.api.observeAndExplain();
    const raw=pair.observation, compact={...compactStatus(this.api,pair),materialVersion:raw.materialVersion,frontierVersion:raw.frontierVersion,frontierCampAvailable:raw.frontierCampAvailable,
      frontierLayout:raw.frontierLayout,clearing:raw.clearing,fields:raw.fields,roads:raw.roads,
      buildings:raw.buildings.map(b=>({id:b.id,type:b.type,label:b.label,x:b.x,z:b.z,rot:b.rot,progress:b.progress,complete:b.complete,active:b.active,priority:b.priority,staffLimit:b.staffLimit,jobLimit:b.jobLimit,crew:b.crew,status:b.status,stopAt:b.stopAt,crop:b.crop,sown:b.sown,materials:b.materials,forage:b.forage,fishery:b.fishery,hunting:b.hunting,forestCut:b.forestCut,forestPlant:b.forestPlant,plantSpecies:b.plantSpecies}))};
    this.metrics.observationCalls++;
    this.metrics.rawObservationBytes+=bytes(raw);
    this.metrics.compactObservationBytes+=bytes(compact);
    return mode==='full'?raw:compact;
  }
  init(req){
    if(this.host)return fail('session already initialized','alreadyInitialized');
    const seed=req.seed??11;
    if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)return fail('seed must be an unsigned integer');
    if(Object.keys(req).some(k=>!['id','op','seed'].includes(k)))return fail('init accepts seed only');
    this.host=bootGame(seed,{tutorial:false});this.metrics.boots++;
    Object.assign(this,this.host);this.seed=seed;this.meta=sourceMetadata();
    this.root=this.snapshot.capture();
    const o=this.view();
    if(o.materialVersion!==2||o.frontierVersion!==1||o.time!==0||o.population.count!==5||
      Object.values(o.resources).some(n=>n!==0)||o.buildings.length!==1||o.buildings[0].type!=='hall'||o.buildings[0].progress!==0||
      Object.values(this.sim.resources.foodTypes||{}).some(n=>n!==0)||this.sim.groundLots.length||this.sim.grid.some(t=>t.road||t.roadSite)||Object.values(this.sim.deliveries).some(n=>n!==0)){
      this.closed=true;throw Error('Arena requires the real strict zero-resource opening');
    }
    this.initial=o;
    return {ok:true,mode:'A',seed,observation:o,protocol:1};
  }
  attempt(action){
    const before=this.sim.gameTime,beforeState=this.snapshot.capture();
    const receipt=this.api.execute(action);
    const tried={action:clone(action),receipt:clone(receipt),before:round(before),after:round(this.sim.gameTime)};
    this.attempts.push(tried);
    if(!receipt.ok&&!this.snapshot.compare(beforeState,this.snapshot.capture()).equal)throw Error('rejected GameAPI action changed simulation state');
    if(receipt.ok)this.actions.push(clone(action));
    return receipt;
  }
  execute(req){
    const a=req.action;
    if(a?.type==='advance')return fail('use advance op for time');
    const receipt=this.attempt(a??null);
    return {...receipt,observation:this.view()};
  }
  batch(req){
    if(!Array.isArray(req.actions)||req.actions.length>64||req.actions.some(a=>a?.type==='advance'))return fail('batch requires up to 64 non-time GameAPI actions');
    const results=[];
    for(const a of req.actions){const r=this.attempt(a);results.push(r);if(!r.ok)break;}
    const completed=results.filter(r=>r.ok).length,ok=completed===req.actions.length;
    return {ok,mode:'partial_sequential',rolledBack:false,completed,results,
      ...(ok?{}:{failedAt:completed,error:results.at(-1).error,code:results.at(-1).code,unattempted:req.actions.length-results.length}),observation:this.view()};
  }
  advance(req){
    const ticks=toTicks(req.seconds);
    if(ticks===null)return fail('seconds must be a positive .05s multiple, at most 3600');
    let u;try{u=parseUntil(req.until);}catch(e){return fail(e.message);}
    const chunkTicks=req.chunkTicks??20;
    if(!Number.isInteger(chunkTicks)||chunkTicks<1||chunkTicks>200)return fail('chunkTicks must be 1..200');
    const start=this.sim.gameTime,baseline=signal(this.sim,u);
    let event=null,actual=0,stalled=false;
    if(u?.kind==='risk'&&baseline<=u.atOrBelow)return {ok:true,result:{requested:req.seconds,advanced:0,ticks:0,time:round(start),stop:'already_met',event:{...u,before:baseline,after:baseline}},observation:this.view()};
    while(actual<ticks){
      // Exact first food delivery time; thereafter sampled at no more than a second
      // for the separately named zero-food estimate, or finer for requested events.
      const n=Math.min(ticks-actual,this.metrics.firstFoodDeliveryAt===null?1:20,u?chunkTicks:20);
      const before=this.sim.gameTime,zero=this.sim.resources.food<=epsilon,hadFirst=this.metrics.firstFoodDeliveryAt!==null;
      const receipt=this.api.advance(round(n*dt));this.metrics.advanceCalls++;
      const elapsed=Math.round((this.sim.gameTime-before)/dt);
      if(!receipt.ok||elapsed<0||elapsed>n)throw Error('native advance receipt/time mismatch');
      if(elapsed>0){
        const action={type:'advance',seconds:round(elapsed*dt)};
        this.actions.push(action);this.attempts.push({action,receipt:clone(receipt),before:round(before),after:round(this.sim.gameTime)});
        actual+=elapsed;this.metrics.actualTicks+=elapsed;
        if(hadFirst&&zero)this.metrics.foodZeroSampleSecondsAfterFirstDelivery+=elapsed*dt;
        if(!hadFirst&&((this.sim.deliveries.food||0)+(this.sim.deliveries.rawGrain||0))>epsilon)this.metrics.firstFoodDeliveryAt=round(this.sim.gameTime);
      }
      const after=signal(this.sim,u);
      if(detected(u,baseline,after)){event={...u,before:baseline,after,observedAt:round(this.sim.gameTime)};break;}
      if(elapsed!==n){stalled=true;break;}
    }
    return {ok:true,result:{requested:req.seconds,advanced:round(actual*dt),ticks:actual,time:round(this.sim.gameTime),
      stop:event?'event':stalled?'stalled':'limit',event,eventSampleSeconds:Math.min(chunkTicks,20)*dt},observation:this.view()};
  }
  verify(){
    const final=this.snapshot.capture();
    this.finalCheckpoint=final;
    const cold=bootGame(this.seed,{tutorial:false});
    const restore=cold.snapshot.restore(this.root);
    const initial=restore.ok?cold.snapshot.compare(this.root,cold.snapshot.capture()):restore;
    if(!initial.equal)return {ok:false,initial,finalSha256:sha(final)};
    // Re-run attempted actions including genuine rejections and compare receipts.
    // A failed prefix member is not silently dropped; unexecuted tail never runs.
    let receiptMismatch=null;
    for(let i=0;i<this.attempts.length;i++){
      const a=this.attempts[i],r=cold.api.execute(a.action);
      if(canonical(r)!==canonical(a.receipt)){receiptMismatch={index:i,expected:a.receipt,actual:r};break;}
    }
    const end=cold.snapshot.capture(),comparison=cold.snapshot.compare(final,end);
    // Independently replay the old CLI's accepted action ledger from fresh world.
    // Only different random world instance ID is omitted.
    const cli=bootGame(this.seed,{tutorial:false});
    replay(cli.api,{actions:this.actions});
    const cliComparison=compareIndependent(cli.snapshot,final,cli.snapshot.capture());
    return {ok:!receiptMismatch&&comparison.equal&&cliComparison.equal,initial,comparison,receiptMismatch,cliComparison,
      finalSha256:sha(final),replayedSha256:sha(end),initialSha256:sha(this.root),verifierBoots:2,acceptedActions:this.actions.length,attemptedActions:this.attempts.length};
  }
  finish(){
    const observation=this.view(),verification=this.verify();
    this.closed=true;
    this.final={observation,deliveries:clone(this.sim.deliveries),verification};
    this.metrics.wallSeconds=(Date.now()-this.startedAt)/1000;
    return {ok:verification.ok,observation,verification,metrics:{...this.metrics}};
  }
  handle(req){
    if(!req||typeof req!=='object'||Array.isArray(req)||!allowedOps.includes(req.op))return fail('unknown request op');
    if(this.closed)return fail('session finished','finished');
    if(req.op==='init')return this.init(req);
    if(!this.host)return fail('initialize first','notInitialized');
    switch(req.op){
      case 'observe': this.metrics.queryCalls++;return {ok:true,observation:this.view(req.mode)};
      case 'legal':{
        const o=req.options??{};
        if(!plainObject(o)||(o.types!==undefined&&(!Array.isArray(o.types)||o.types.some(t=>typeof t!=='string')))||(o.siteLimit!==undefined&&(!Number.isInteger(o.siteLimit)||o.siteLimit<0||o.siteLimit>12))||(o.sites!==undefined&&typeof o.sites!=='boolean'))return fail('invalid legal options');
        this.metrics.queryCalls++;return {ok:true,legal:this.api.legalActions(o)};
      }
      case 'sites':
        if(typeof req.building!=='string'||!Object.hasOwn(this.sim.buildingDefs,req.building)||!validLimit(req.limit))return fail('unknown building or invalid limit');
        this.metrics.queryCalls++;return {ok:true,building:req.building,sites:this.api.sites(req.building,req.limit??8)};
      case 'clearingSites':
        if(!['quarry','fell','clearLand'].includes(req.tool)||!validLimit(req.limit))return fail('unknown clearing tool or invalid limit');
        this.metrics.queryCalls++;return {ok:true,tool:req.tool,sites:this.api.clearingSites(req.tool,req.limit??8)};
      case 'roadPath':this.metrics.queryCalls++;return this.api.roadPath(req.from,req.to);
      case 'explain':this.metrics.queryCalls++;return this.api.explain(req.target);
      case 'execute':return this.execute(req);
      case 'batch':return this.batch(req);
      case 'advance':return this.advance(req);
      case 'finish':return this.finish();
    }
  }
  dispatch(req,lineBytes=bytes(req)+1){
    const start=performance.now();let result;
    try{
      if(typeof req?.id!=='string'&&!Number.isSafeInteger(req?.id))result=fail('request id string or integer required');
      else result=this.handle(req);
    }catch(error){
      result=fail(String(error?.message||error),'internalError');
      // Unexpected engine failure is not a valid playable continuation.
      this.closed=true;
    }
    const response={id:req?.id??null,...result};
    this.metrics.engineMs+=performance.now()-start;
    this.metrics.requestBytes+=lineBytes;this.metrics.responseBytes+=bytes(response)+1;
    this.entries.push({request:clone(req??null),response:clone(response)});
    return response;
  }
  writeLedger(){
    if(!this.ledgerPath)return;
    const doc={format:'frosthold-arena-v1',mode:'A',source:this.meta,seed:this.seed,initial:this.initial,
      requests:this.entries,attempts:this.attempts,acceptedActions:this.actions,
      final:this.final??null,metrics:{...this.metrics},
      // Only after terminal finish. Never a public player response or a new init input.
      ...(this.final?{trustedCheckpoint:{initial:this.root,final:this.finalCheckpoint}}:{})};
    const tmp=this.ledgerPath+'.tmp';fs.writeFileSync(tmp,JSON.stringify(doc,null,2)+'\n');fs.renameSync(tmp,this.ledgerPath);
  }
}

async function main(){
  const path=process.argv.find(a=>a.startsWith('--ledger='))?.slice(9)||null;
  const arena=new Arena({ledgerPath:path});
  // Existing engine diagnostics must never contaminate line-delimited protocol.
  console.log=(...args)=>console.error(...args);
  const rl=readline.createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
  for await(const line of rl){
    if(!line.trim())continue;
    let req;try{req=JSON.parse(line);}catch{process.stdout.write(JSON.stringify({id:null,ok:false,code:'badJSON',error:'invalid JSON line'})+'\n');continue;}
    const response=arena.dispatch(req,Buffer.byteLength(line)+1);
    process.stdout.write(JSON.stringify(response)+'\n');
    arena.writeLedger();
    if(arena.closed)break;
  }
  arena.writeLedger();
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1])await main();

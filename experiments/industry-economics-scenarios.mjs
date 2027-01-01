// Live economic-design scenarios: small, legal-GameAPI-only experiments on both
// sides of the model thresholds. This is a design study, not a regression gate;
// it writes a fixture only when --out is passed.
// Run: node experiments/industry-economics-scenarios.mjs [--out=experiments/fixtures/industry-economics/scenarios.json]
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';

const args={}; for(const a of process.argv.slice(2)){if(a.startsWith('--')){const i=a.indexOf('=');args[a.slice(2,i<0?undefined:i)]=i<0?true:a.slice(i+1);}}
const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:null;
const r3=v=>Number.isFinite(v)?Math.round(v*1000)/1000:null;

const TOOLS_PLAN=[['mine',1],['blacksmith',1]];
const PROCESS_PLAN=[['mill',1],['bakery',1]];
const PROCESS_FUEL_PLAN=[['woodcutter',1],['mill',1],['bakery',1]];

const SCENARIOS={
  'labor-low':{
    note:'Fresh 5-pop, 9 initial plots: labor is slack; both sides of the tools question as low-pressure reference.',
    seconds:720,seed:11,plots:'initial',
    arms:{base:{plan:[]},tools:{plan:TOOLS_PLAN}},
  },
  'labor-high':{
    note:'Fresh 5-pop but 45 plots (above no-tool capacity 36.6, below full-tool capacity 56.25): tests whether tools unlock harvest under labor pressure, including the real build-up cost.',
    seconds:1080,seed:11,plots:{target:45,layout:'near'},
    arms:{base:{plan:[]},tools:{plan:TOOLS_PLAN}},
  },
  'processing-lowstock':{
    note:'Fresh 5-pop with mill+bakery only: ready grain starts at 36 (< target 48), then bread/flour buffers fill and processing stops; no woodcutter means firewood reserve blocks baking later.',
    seconds:720,seed:11,plots:'initial',
    arms:{base:{plan:[]},processing:{plan:PROCESS_PLAN}},
  },
  'processing-highstock':{
    note:'30 plots + woodcutter+mill+bakery: grain climbs above the 48 target; the complete processing chain finishes but never runs.',
    seconds:1080,seed:11,plots:{target:30,layout:'near'},
    arms:{base30:{plan:[]},processing30:{plan:PROCESS_FUEL_PLAN}},
  },
  'storage-low':{
    note:'Fresh 5-pop, one granary: cap is nowhere near binding; granary is wood/labor cost only.',
    seconds:720,seed:11,plots:'initial',
    arms:{base:{plan:[]},granary1:{plan:[['granary',1]]}},
  },
  'storage-high':{
    note:'45 plots: harvest arrivals hit the 270 depot cap and leave 102 grain on the ground; one granary (cap 390) relieves congestion and raises harvested/stored food.',
    seconds:1080,seed:11,plots:{target:45,layout:'near'},
    arms:{base:{plan:[]},granary1:{plan:[['granary',1]]}},
  },
  'road-far':{
    note:'9 initial plots + 11 far-west plots, 4-tile road between existing road and far field block (8 wood, 6 build-sec): travel is on the critical path for a subset of fields.',
    seconds:720,seed:11,plots:{target:20,layout:'far'},
    arms:{base:{plan:[]},road4:{plan:[],roadCells:[[7,10],[6,10],[5,10],[4,10]]}},
  },
};

function buildPlots(api,sim,spec,act){
  const existing=sim.buildings.filter(b=>b.type==='plot'&&!b.removed);
  const cur=existing.length;
  let cells=[];
  if(spec==='initial')return {requested:0,accepted:0,total:cur};
  if(spec.layout==='far'){
    for(let z=1;z<=3;z++)for(let x=-9;x<=-6;x++){
      const t=sim.grid[(z+10)*22+(x+10)];
      const occupied=sim.buildings.some(b=>!b.removed&&b.x===x&&b.z===z);
      if(!occupied&&t&&!t.build&&!t.road&&t.type==='grass')cells.push({x,z});
    }
  }else{
    for(let z=-4;z<=10;z++)for(let x=-10;x<=-3;x++){
      if(sim.buildings.some(b=>b.type==='plot'&&!b.removed&&b.x===x&&b.z===z))continue;
      const t=sim.grid[(z+10)*22+(x+10)];
      if(t&&!t.build&&!t.road&&t.type==='grass')cells.push({x,z,d:Math.abs(x+4)+Math.abs(z-2)});
    }
    cells.sort((a,b)=>a.d-b.d);
  }
  const want=Math.max(0,spec.target-cur);
  if(want<=0)return {requested:0,accepted:0,total:cur};
  const chosen=cells.slice(0,want).map(({x,z})=>({x,z}));
  if(chosen.length<want)throw Error('not enough legal plot cells for '+JSON.stringify(spec));
  const res=act({type:'buildArea',building:'plot',cells:chosen});
  const accepted=res.result?.succeeded||0;
  if(accepted!==want)throw Error(`plot buildArea expected ${want}, got ${accepted}`);
  return {requested:want,accepted,total:cur+accepted};
}

function groundFood(sim){
  let n=0;
  for(const l of sim.groundLots||[])if(l.kind==='food'||l.kind==='rawGrain')n+=Number(l.amount)||0;
  return n;
}

function runArm(name,armName,cfg){
  const armCfg=cfg.arms[armName];
  const {api,sim}=bootGame(cfg.seed,{});
  const actions=[]; let rejects=0;
  const act=a=>{
    const r=api.execute(a);
    if(!r.ok){rejects++;throw Error(`${name}/${armName} rejected ${JSON.stringify(a)}: ${r.code} ${r.error}`);}
    actions.push(a.type+(a.building?':'+a.building:''));
    return r;
  };
  const plotInfo=buildPlots(api,sim,cfg.plots,act);
  if(armCfg.roadCells){
    act({type:'planRoad',cells:armCfg.roadCells.map(([x,z])=>({x,z}))});
  }
  const plan=armCfg.plan||[];
  const dt=10,endT=cfg.seconds;
  let minFood=Infinity,minHealth=Infinity,maxStorageUtil=0,maxGroundFood=0;
  let travelSum=0,workSum=0,idleSum=0,sampleCount=0;
  const samples=[];
  const snap=()=>{
    const o=api.observe(),res=o.resources||{},tools=o.tools||{},labor=o.labor||{},pop=o.population||{};
    const r=sim.resources||{};
    return {
      t:r2(o.time),food:r2(res.food),grain:r2(res.grain),flour:r2(res.flour),
      bread:r2(res.bread??res.foodTypes?.bread??r.foodTypes?.bread??0),
      wood:r2(res.wood),stone:r2(res.stone),firewood:r2(res.firewood??r.foodTypes?.firewood??0),
      ore:r2(res.ore),toolsStock:tools.stock??0,coverage:r2(tools.coverage),actualCoverage:r2(tools.actualCoverage),
      pop:pop.count,health:r2(pop.health),happiness:r2(pop.happiness),
      storageUtil:r3(o.storage?.utilization),groundFood:r2(groundFood(sim)),
      labor:{working:labor.working||0,traveling:labor.traveling||0,idle:labor.idle||0},
      produced:{rawGrain:r2(sim.deliveries.rawGrain||0),flour:r2(sim.deliveries.flour||0),
        breadBaked:r2(r.breadBaked||0),flourUsed:r2(r.flourUsed||0),bakeryFuelUsed:r2(r.bakeryFuelUsed||0)},
    };
  };
  let lastSampleT=-1e9, lastMinute=-1, chainMilestone=null;
  while(true){
    const o=api.observe(); const t=o.time; if(t>=endT-1e-6)break;
    const wood=Number(o.resources?.wood)||0, stone=Number(o.resources?.stone)||0;
    const done=ty=>o.buildings.filter(b=>b.type===ty&&b.complete).length;
    const pending=ty=>o.buildings.filter(b=>b.type===ty&&!b.complete).length;
    let acted=false;
    for(const [ty,want] of plan){
      if(!want||done(ty)+pending(ty)>=want)continue;
      const def=sim.buildingDefs[ty]; if(!def)throw Error('unknown building '+ty);
      const needWood=def.cost?.wood||0,needStone=def.cost?.stone||0;
      const queued=o.clearing.filter(q=>q.kind==='quarry').length;
      if(stone+queued*5<needStone&&queued<2){
        const cs=api.clearingSites('quarry',1);
        if(cs.length){act({type:'clearCells',tool:'quarry',cells:[{x:cs[0].x,z:cs[0].z}]});acted=true;break;}
      }
      if(wood+1e-6>=needWood&&stone+1e-6>=needStone){
        const d=api.legalActions().actions.find(a=>a.type==='build'&&a.building===ty&&a.allowed&&a.sites?.length);
        if(d){const [x,z,rot]=d.sites[0];act({type:'build',building:ty,x,z,rot:rot??0});acted=true;break;}
      }
    }
    if(acted)continue;
    const rem=Math.min(dt,endT-t); api.advance(rem);
    const o2=api.observe();
    const l=o2.labor||{};
    travelSum+=l.traveling||0;workSum+=l.working||0;idleSum+=l.idle||0;sampleCount++;
    minFood=Math.min(minFood,Number(o2.resources?.food)||0);
    minHealth=Math.min(minHealth,Number(o2.population?.health)||0);
    maxStorageUtil=Math.max(maxStorageUtil,Number(o2.storage?.utilization)||0);
    maxGroundFood=Math.max(maxGroundFood,groundFood(sim));
    if(plan.length&&!chainMilestone){
      const ready=plan.every(([ty,want])=>o2.buildings.filter(b=>b.type===ty&&b.complete).length>=want);
      if(ready)chainMilestone=snap();
    }
    const minute=Math.floor(o2.time/60);
    if(minute!==lastMinute){lastMinute=minute;const s=snap();samples.push(s);lastSampleT=o2.time;}
  }
  const s=snap();
  const o=api.observe();
  return {
    meta:{scenario:name,arm:armName,seed:cfg.seed,seconds:cfg.seconds,dt,note:cfg.note},
    plots:plotInfo,actions,rejects,milestones:{chainComplete:chainMilestone},
    final:{time:s.t,food:s.food,grain:s.grain,flour:s.flour,bread:s.bread,wood:s.wood,stone:s.stone,firewood:s.firewood,
      toolsStock:s.toolsStock,coverage:s.coverage,actualCoverage:s.actualCoverage,pop:s.pop,health:s.health,happiness:s.happiness,
      storageUtil:s.storageUtil,groundFood:s.groundFood,
      storage:{used:r2(o.storage?.used),cap:o.storage?.cap,utilization:r3(o.storage?.utilization)},
      buildings:o.buildings.reduce((m,b)=>{const k=b.type+(b.variant?':'+b.variant:'');m[k]=m[k]||{count:0,complete:0,active:0};m[k].count++;if(b.complete)m[k].complete++;if(b.active)m[k].active++;return m;},{}),
      roads:sim.grid.filter(t=>t.road).length},
    delivered:Object.fromEntries(Object.entries(sim.deliveries).map(([k,v])=>[k,r2(v)])),
    produced:s.produced,
    minFood:r2(minFood),minHealth:r2(minHealth),maxStorageUtil:r3(maxStorageUtil),maxGroundFood:r2(maxGroundFood),
    averages:{travelPerSample:r2(travelSum/Math.max(1,sampleCount)),workPerSample:r2(workSum/Math.max(1,sampleCount)),
      idlePerSample:r2(idleSum/Math.max(1,sampleCount)),travelWorkRatio:r3(travelSum/Math.max(1,workSum)),
      travelSharePct:r2(100*travelSum/Math.max(1,5*sampleCount))},
    samples,
  };
}

const out={kind:'economic-design-live-scenarios-not-golden',note:'Legal GameAPI only; each arm starts from the same real new game/plot layout; no resource injection and no rule edits.',scenarios:{}};
for(const [name,cfg] of Object.entries(SCENARIOS)){
  out.scenarios[name]={note:cfg.note,arms:{}};
  for(const armName of Object.keys(cfg.arms)){
    const r=runArm(name,armName,cfg);
    out.scenarios[name].arms[armName]=r;
    console.log(name,armName,JSON.stringify({food:r.final.food,grain:r.final.grain,flour:r.final.flour,bread:r.final.bread,wood:r.final.wood,tools:r.final.toolsStock,coverage:r.final.coverage,health:r.final.health,happy:r.final.happiness,minFood:r.minFood,minHealth:r.minHealth,storage:r.final.storage,ground:r.final.groundFood,maxGround:r.maxGroundFood,rawGrain:r.delivered.rawGrain,breadBaked:r.produced.breadBaked,flourMade:r.delivered.flour,travelWork:r.averages.travelWorkRatio,rejects:r.rejects}));
  }
}
const json=JSON.stringify(out,null,2)+'\n';
if(args.out){fs.mkdirSync(new URL('./fixtures/industry-economics/',import.meta.url),{recursive:true});fs.writeFileSync(new URL('./fixtures/industry-economics/scenarios.json',import.meta.url),json);}
else console.log(json.slice(0,500));

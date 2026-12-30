// Standalone, read-only harness for the built game. No dependency on local analysis files.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const html=fs.readFileSync(new URL('../../frosthold-threejs.html',import.meta.url),'utf8');
export const hash=s=>createHash('sha256').update(s).digest('hex');
export const gameHash=hash(html);
const script=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm,'');

// One factor per run. Matched literals must be unique. No rounding before the game's own rounding.
export const factors={
  speed:['v.state===\'return\'||v.state===\'toSite\'?1.15:1.35',k=>'(v.state==="return"||v.state==="toSite"?1.15:1.35)*'+k],
  carrySpeed:["?1.15:1.35",k=>'?1.15*'+k+':1.35'],
  work:['p2.workInterval(v)*(v.job.type',k=>'p2.workInterval(v)*'+k+'*(v.job.type'],
  fieldWork:["v.job.type==='plot' ? .25 : 1",k=>"v.job.type==='plot' ? .25*"+k+" : 1"],
  maturity:['maturity:145',k=>'maturity:145*'+k],
  yield:['yield:6,maturity',k=>'yield:6*'+k+',maturity'],
  hallTime:["v.job.type==='hall'?12:",k=>"v.job.type==='hall'?12*"+k+":"],
  millTime:["v.job.type==='mill'?5:",k=>"v.job.type==='mill'?5*"+k+":"],
  ration:['dt*(winter?.035:.018)',k=>'dt*(winter?.035:.018)*'+k],
  cold:['winter?.035:.018',k=>'winter?.035*'+k+':.018'],
  wolf:['p2.food.consume(12)',k=>'p2.food.consume(12*'+k+')'],
  raidGap:['raidTimer=190;',k=>'raidTimer=190*'+k+';'],
  pickup:['PICKUP_URGENT_DELAY=6,',k=>'PICKUP_URGENT_DELAY=6*'+k+','],
  wood:['const amount=4*mult;',k=>'const amount=4*mult*'+k+';'],
  settler:['p2.food.consume(10)',k=>'p2.food.consume(10*'+k+')'],
  growthGate:['resources.food>=20&&',k=>'resources.food>=20*'+k+'&&'],
  ready:['readyAt=gameTime+30;',k=>'readyAt=gameTime+30*'+k+';'],
  fuel:['villagers.length*dt*.012',k=>'villagers.length*dt*.012*'+k],
  wear:['P2_TOOL_WEAR_LIMIT=40;',k=>'P2_TOOL_WEAR_LIMIT=40*'+k+';'],
  // Experiment-only switches for R8 population/school research (never enabled by the game build).
  noChildLabor:['return !peopleIsMinor(v)||peopleIsEducated(v);',k=>'return !peopleIsMinor(v);'],
  ageYears:['const PEOPLE_AGE_YEARS=16;',k=>'const PEOPLE_AGE_YEARS='+k+';'],
  // R10-G experiment switch. Never enabled by the normal game build.
  r10Grind:['const ledger=[];',()=>'const ledger=[];globalThis.__R10_GRIND__=true;'],
  // R10-G2 logistics probes. Experimental only; default source behavior is unchanged.
  g2Buffer:['const room=12-(mill.millGrain||0)-incoming;',()=>'const room=24-(mill.millGrain||0)-incoming;'],
  g2Stay:['b.millGrain>1e-7&&villagers.some(w=>w!==v&&readyWorker(w)&&w.state===\'idle\')',()=>'b.millGrain>1e-7'],
  g2SelfOutput:['if(hasRoom(l)&&(!workOptions.haul||!villagers.some(w=>w!==v&&readyWorker(w)&&w.state===\'idle\')))',()=>'if(hasRoom(l)&&(l.source===\'mill\'||!workOptions.haul||!villagers.some(w=>w!==v&&readyWorker(w)&&w.state===\'idle\')))'],
};
export function variant(factor,k){
  let src=script;
  const list=Array.isArray(factor)?factor.map((f,i)=>[f,Array.isArray(k)?k[i]:k]):(factor?[[factor,k]]:[]);
  for(const [f,val] of list){
    const [needle,replace]=factors[f];
    assert.equal(src.split(needle).length,2,f);
    src=src.replace(needle,replace(val));
  }
  return src;
}
function stub(){
  const t=function(){};
  return new Proxy(t,{
    get(t,p){
      if(p===Symbol.toPrimitive)return ()=>0;
      if(p===Symbol.iterator)return function*(){};
      if(p==='then')return;
      if(p in t)return t[p];
      return t[p]=stub();
    },
    apply:stub,construct:stub,has:()=>true
  });
}
export function rng(s){return ()=>((s=(Math.imul(1664525,s)+1013904223)>>>0)/4294967296)}
const hook = [
  'globalThis.sim={stepWorld,seedBuild,placeBuilding,canPlace,footprintCells,rebuildPlots,spawnVillager,gatherForestOk,',
  'get buildings(){return buildings},get villagers(){return villagers},resources,groundLots,deliveries,p2,',
  'get season(){return seasonIndex},get time(){return gameTime},get seed(){return seed},set seed(n){seed=n},',
  'set pop(n){popTimer=n},set raid(n){raidTimer=n},',
  'foodCap,totalGrain,foodTypesSum,readyWorker,jobLimit,cropStage,grid,popCap,workingMills,fieldLots,buildingApproach,stockpileApproach,',
  'observe(o){const sow=sowBed,drop=dropGoods,frost=frostFields,consume=p2.food.consume;',
  'sowBed=(...a)=>{o.sow();return sow(...a)};',
  'dropGoods=(...a)=>{o.drop(...a);return drop(...a)};',
  'frostFields=()=>{const n=frost();o.frost(n);return n};',
  'p2.food.consume=amt=>{const n=consume(amt);o.consume(amt,n);return n};}};'
].join('');
export function boot(c){
  const els=new Map(),noop=()=>{},math=Object.create(Math);
  math.random=rng(719);
  const ctx={console,Math:math,Date,JSON,Number,String,Array,Object,Map,Set,isFinite,parseFloat,parseInt,performance,
    setInterval:noop,clearInterval:noop,setTimeout:noop,clearTimeout:noop,requestAnimationFrame:noop,
    addEventListener:noop,removeEventListener:noop,matchMedia:()=>({matches:false,addEventListener:noop}),
    innerWidth:1280,innerHeight:800,devicePixelRatio:1,location:{reload:noop},navigator:{userAgent:'node'},
    localStorage:{getItem:()=>null,setItem:noop,removeItem:noop},
    document:{getElementById(id){if(!els.has(id))els.set(id,stub());return els.get(id)},
      querySelectorAll:()=>[],createElement:stub,addEventListener:noop,body:stub()},
    THREE:stub(),OrbitControls:class{constructor(){this.target=stub()}update(){}}
  };
  ctx.window=ctx;
  vm.runInNewContext(variant(c.factor,c.k)+'\n'+hook,ctx,{filename:'frosthold-sim.js'});
  return ctx.sim;
}

// Scenarios use validated grass sites. In build, materials and labour are paid in game.
export function setup(s,c){
  const {scene,n=5,option=''}=c;
  const scaled=scene==='scaled',scale=scaled||scene==='fixed';
  const free=(t,x,z)=>s.canPlace(t,x,z,0)&&s.footprintCells(t,x,z,0).every(f=>f.type==='grass');
  function add(t,x,z,site=false){
    assert(free(t,x,z),[t,x,z].join());
    if(site)assert(s.placeBuilding(t,x,z,0));
    else s.seedBuild(t,x,z);
  }
  if(scene==='build'){
    if(option!=='noHouse')add('house',-2,-3,true);
    if(option!=='noCutter')add('woodcutter',4,4,true);
    if(option!=='hand')add('mill',6,4,true);
    for(const [x,z] of [[-5,1],[-5,2],[-5,3],[-5,4],[-4,4],[-3,4],[-2,4]])add('plot',x,z,true);
  }
  if(scale){
    // Equal housing footprint in every cohort, admission timer held, health exits remain live.
    const sites=s.grid.map(t=>[t.wx+.5,t.wz+.5]).sort(([x,z],[a,b])=>Math.hypot(a,b)-Math.hypot(x,z));
    for(let i=0;i<12;i++)add('house',...sites.find(([x,z])=>Math.hypot(x,z)>7&&!(x>=9&&Math.abs(z-3)<=1)&&free('house',x,z)));
    s.pop=Infinity;
    if(scaled||option==='mill')add('mill',6,4);
    if(option==='two'||option==='four')add('mill',6,6);
    if(option==='four'){add('mill',10,3);add('mill',-7,-5)}
    if(scaled){
      for(let i=9;i<1.8*n;i++){
        const adjacent=([x,z])=>s.buildings.some(b=>b.type==='plot'&&Math.abs(b.x-x)+Math.abs(b.z-z)===1);
        const p=sites.filter(([x,z])=>!s.villagers.some(v=>v.x===x-.5&&v.z===z-.5)&&free('plot',x,z)&&adjacent([x,z]))
          .sort(([x,z],[a,b])=>Math.hypot(x+3,z-2)-Math.hypot(a+3,b-2))[0];
        assert(p,'connected farmland');
        add('plot',...p);
      }
    }
    s.rebuildPlots();
    while(s.villagers.length<n)s.spawnVillager();
    assert(s.popCap()>=n);
  }
  if(option==='watch')add('watch',-3,-1);
  if(option==='gather')add('gather',-5,4);
  if(option==='paidWatch'||option==='paidBoth')add('watch',-3,-1,true);
  if(option==='paidMill'||option==='paidBoth')add('mill',6,4,true);
  if(option==='paidGather')add('gather',-5,4,true);
  if(option==='mill'&&!scale)add('mill',6,4);
  if(option==='peace')s.raid=Infinity;
  if(option==='reserve')s.resources.autoFarm=true;
  if(option==='noLumber')s.buildings.find(b=>b.type==='lumber').active=false;
  if(option==='pauseCutter')s.buildings.find(b=>b.type==='woodcutter').active=false;
  if(option==='stock')s.p2.food.add('grain',Math.max(0,6*n-s.resources.food));
  if(c.stores){
    for(const [x,z] of [[3,4],[3,2],[3,0],[6,0],[3,9]].slice(0,c.stores))add('granary',x,z);
  }
  if(c.reserveFood)s.p2.food.add('grain',c.reserveFood-s.resources.food);
  if(c.seed!=null)s.seed=c.seed;
  return s;
}




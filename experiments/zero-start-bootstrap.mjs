// Ordinary fresh-world bootstrap without granting any resources or disabling stage locks.
// Buildings use public GameAPI; clearing uses the same clearingQuote + queueClearJob
// operation as the player's applyPlan because clearing is not yet exposed by GameAPI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';
const seed=Number(process.argv[2]??719),until=Number(process.argv[3]??1440),out=process.argv[4],policy=process.argv[5]??'steady';
assert.ok(['steady','fast-stress'].includes(policy));
const {api,sim}=bootGame(seed),initial=api.observe(),actions=[],samples=[],milestones={};
assert.deepEqual({stone:initial.resources.stone,tools:initial.tools.stock,wood:initial.resources.wood,food:initial.resources.food,firewood:initial.resources.firewood,ore:initial.resources.ore},{stone:0,tools:0,wood:28,food:86,firewood:12,ore:0});
assert.equal(initial.tools.mult,.65);assert.equal(sim.deliveries.stone,0);assert.equal(sim.deliveries.tools,0);assert.equal(sim.deliveries.ore,0);assert.equal(sim.resources.toolWear,0);assert.equal(sim.gameTime,0);
const sample=()=>{const o=api.observe(),v={t:o.time,year:o.year,season:o.seasonIndex,stage:o.buildSequence.index,pop:o.population.count,health:o.population.health,food:o.resources.food,wood:o.resources.wood,stone:o.resources.stone,ore:o.resources.ore,tools:o.tools.stock,toolMult:o.tools.mult,fuel:o.firewood.housingStock,delivered:{...sim.deliveries},jobs:sim.excavations.length,buildings:o.buildings.filter(b=>['gather','woodcutter','granary','mine','blacksmith'].includes(b.type)).map(b=>({id:b.id,type:b.type,progress:b.progress,x:b.x,z:b.z,rot:b.rot}))};samples.push(v);for(const k of ['stone','ore','tools'])if(v.delivered[k]>0&&!milestones[k])milestones[k]=v;if(v.year>=2&&!milestones.firstWinter)milestones.firstWinter=v;return v;};
const built=type=>sim.buildings.some(b=>b.type===type&&b.progress>=1),ordered=type=>sim.buildings.some(b=>b.type===type);
function build(type){if(ordered(type))return false;const l=api.legalActions({sites:false}).actions.find(a=>a.type==='build'&&a.building===type);if(!l?.allowed)return false;
 const sites=api.sites(type,32);const spots=sites.map(p=>({p,cells:sim.footprintCells(type,...p)})).filter(x=>x.cells.length).map(x=>({...x,obstacles:sim.clearingQuote(x.cells,'clear').wood+sim.clearingQuote(x.cells,'clear').stone}));
 // API sites order is deterministic and legal. Avoid needless clearances, except gather/mine require habitat.
 spots.sort((a,b)=>a.obstacles-b.obstacles);const spot=spots[0]?.p;if(!spot)return false;const [x,z,rot]=spot,action={type:'build',building:type,x,z,rot},r=api.execute(action);assert.ok(r.ok,JSON.stringify({action,r}));actions.push({t:sim.gameTime,action,result:r});return true;
}
function clear(type,count){
 const protect=sim.buildings.filter(b=>['lumber','gather'].includes(b.type)),candidates=sim.grid.filter(t=>!t.build&&!t.road&&!t.roadSite&&t.type!=='water').map(t=>({t,q:sim.clearingQuote([t],type)})).filter(x=>x.q.jobs.size);
 candidates.sort((a,b)=>{
  const d=t=>Math.hypot(t.wx,t.wz)+(type==='fell'&&protect.some(p=>Math.hypot(t.wx-p.x,t.wz-p.z)<5.5)?100:0);
  return d(a.t)-d(b.t)||a.t.z-b.t.z||a.t.x-b.t.x;
 });
 for(const {t,q} of candidates.slice(0,count)){
  const [job]=q.jobs.values();assert.equal(sim.clearingQuote([t],type).jobs.size,1,'source became unavailable');const before=sim.resources.stone,wood=sim.resources.wood;sim.queueClearJob(job);assert.ok(sim.excavations.includes(job));assert.equal(sim.resources.stone,before);assert.equal(sim.resources.wood,wood);
  actions.push({t:sim.gameTime,action:{type:'player-clear',tool:type,x:t.wx,z:t.wz},quote:{stone:q.stone,wood:q.wood},result:{queued:true,key:job.key}});
 }
}
build('gather');if(policy==='fast-stress'){build('woodcutter');clear('quarry',4);clear('fell',4);}
let current=sample();while(sim.gameTime<until-1e-6){
 if(built('gather'))build('woodcutter');
 if(built('gather')&&built('woodcutter'))build('granary');
 if(built('granary'))build('mine');
 if(built('mine'))build('blacksmith');
 if(!ordered('blacksmith')||sim.deliveries.tools===0){
  const timberJobs=sim.excavations.filter(q=>q.trees).length,stoneJobs=sim.excavations.filter(q=>!q.trees).length;
  if(policy==='fast-stress'){
   if(sim.resources.wood<30&&timberJobs<2)clear('fell',2-timberJobs);
   if(sim.deliveries.stone<20&&stoneJobs===0)clear('quarry',Math.ceil((20-sim.deliveries.stone)/5));
  }else if(built('gather')&&built('woodcutter')&&current.food>=45){
   // A small planned batch; subtract actual pending lots before making more. Leave time for farm and gather.
   const pendingWood=sim.groundLots.filter(l=>l.kind==='wood').reduce((n,l)=>n+l.amount,0);
   const pendingStone=sim.groundLots.filter(l=>l.kind==='stone').reduce((n,l)=>n+l.amount,0);
   const pendingSite=sim.buildings.some(b=>b.progress<1);
   const nextWood=!ordered('granary')?20:!ordered('mine')?20:!ordered('blacksmith')?25:2;
   if(!pendingSite&&!timberJobs&&sim.resources.wood+pendingWood<nextWood)clear('fell',1);
   if(built('granary')&&!stoneJobs&&sim.deliveries.stone+pendingStone<20)clear('quarry',Math.min(2,Math.ceil((20-sim.deliveries.stone-pendingStone)/5)));
  }
 }
 const step=Math.min(10,until-sim.gameTime);assert.ok(api.advance(step).ok);current=sample();
 if(Math.round(sim.gameTime)%60===0)console.log('AT',JSON.stringify(current));
 if(milestones.tools&&milestones.firstWinter)break;
}
const result={seed,policy,initial:{t:initial.time,resources:initial.resources,tools:initial.tools,pop:initial.population},actions,samples,milestones,end:current,minFood:Math.min(...samples.map(x=>x.food)),minHealth:Math.min(...samples.map(x=>x.health)),success:!!(milestones.stone&&milestones.ore&&milestones.tools&&milestones.firstWinter&&current.pop===5)};
if(out)fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');console.log('ZERO_START',JSON.stringify({...result,samples:undefined}));
assert.ok(result.success,'did not complete zero-start chain and first winter within budget');

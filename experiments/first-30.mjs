// Run against the built game via node tests/core.mjs --mill30 [--all].
// The map is fixed. Seeds vary idle paths after boot, not the underlying terrain.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';

const dt=.05, seeds=[11,23,37,53,71];
const mills={hand:null, near:[6,4], far:[-7,-10]};
const n=x=>+x.toFixed(2);
const sum=(items,fn)=>items.reduce((a,b)=>a+fn(b),0);
function fixture(s,type,x,z){
  assert(s.canPlace(type,x,z,0),type+' blocked at '+[x,z]);
  const cells=s.footprintCells(type,x,z,0);
  assert(!cells.some(t=>t.type==='rock')&&!s.treePositions.some((p,i)=>cells.includes(s.grid[p.cell])&&!s.removedForest.has(i)),'fixture needs clearing '+[type,x,z]);
  s.seedBuild(type,x,z);
}
function grainTotal(s){
  return s.totalGrain()+sum(s.buildings,b=>b.millGrain||0)+sum(s.groundLots,l=>['rawGrain','food'].includes(l.kind)?l.amount:0)+s.deliveries.food;
}
function measureMill(boot,seed,route,harvest,scenario){
  const s=boot(seed,scenario);
  s.routeSeed=seed;
  s.raidTimer=9999;
  fixture(s,'house',3,4);
  fixture(s,'house',3,0);
  while(s.villagers.length<11)s.spawnVillager();
  if(mills[route])fixture(s,'mill',...mills[route]);
  for(let z=1;z<=4;z++)for(let x=-6;x<=-2;x++)if(!s.buildings.some(b=>b.x===x&&b.z===z))fixture(s,'plot',x,z);
  s.rebuildPlots();
  for(const b of s.buildings)if(b.type==='lumber'||(!harvest&&b.type==='plot'))b.active=false;
  if(!s.resources.autoFarm)s.toggleReserve();
  s.resources.rawGrain=harvest?84:60;
  const start=s.totalGrain();
  assert.equal(start,harvest?84:60);
  s.resources.food=harvest?16.25:86;
  let first=null,at90=0,at60=null,dry=0,grind=0,transport=0,walk=0,low=Infinity;
  for(let tick=1;tick<=20*(harvest?360:750);tick++){
    for(const v of s.villagers){
      if(['mill','hall'].includes(v.job?.type)){
        if(v.state==='working')grind+=dt;
        else walk+=dt;
      }else if(v.lot&&(v.lot.mill||['mill','hall'].includes(v.lot.source)))transport+=dt;
    }
    s.stepWorld(dt);
    low=Math.min(low,s.resources.food);
    if(s.resources.food<1e-8)dry+=dt;
    const arrived=s.deliveries.food;
    if(arrived&&!first)first=n(s.gameTime);
    if(tick<=1800)at90=arrived;
    if(tick%20===0&&(!harvest||tick<=3600))assert(Math.abs(grainTotal(s)-start)<1e-5,'grain conservation at '+tick);
    if(!at60&&arrived>=60){
      at60=n(s.gameTime);
      if(!harvest)break;
    }
  }
  if(!harvest)assert.equal(grainTotal(s),60);
  if(scenario){
    const {hand:h,water:w,build}=s.lesson.millLog;
    assert.equal(build,0);
    for(const [key,observed] of Object.entries({work:grind,walk,haul:transport,food:s.deliveries.food}))
      assert(Math.abs(h[key]+w[key]-observed)<1e-5,route+' meter '+key);
  }
  return {seed,route,harvest,first,at90,at60,grind:n(grind),walk:n(walk),haul:n(transport),labor:n(grind+transport+walk),
    foodIn:n(s.deliveries.food),rawIn:n(s.deliveries.rawGrain||0),grain:n(s.totalGrain()),low:n(low),dry:n(dry)};
}
export function runCampaign(boot,seed,variant,verbose,report,quota,quiet=false){
 let s=boot(seed,true);
 s.initialGrain=s.totalGrain();
 if(seed)s.routeSeed=seed;
 if(variant==='late')assert(s.lessonDelayWater(true));
 const plans=s.lessonPending().map(p=>({...p}));
 // Retiring the gatherer is already satisfied until one is actually built.
 plans.push(s.lessonPlans.find(p=>p.id==='retire'));
 if(variant==='early')plans.find(p=>p.id==='water').at=540;
 if(variant==='noland')for(const p of plans.filter(p=>p.id.startsWith('field')))plans.splice(plans.indexOf(p),1);
 if(variant==='far')plans.find(p=>p.id==='water').id='far';
 if(variant==='hand')plans.splice(plans.findIndex(p=>p.id==='water'),1);
 if(variant==='agrarian'){
   for(let i=plans.length-1;i>=0;i--)if(['iron','tools','smith'].includes(plans[i].id))plans.splice(i,1);
 }
 if(variant==='poor'){
   const fn=s.p2.yieldMult;
   s.p2.yieldMult=(v,b)=>fn(v,b)*(b?.type==='plot'?.9:1);
 }
 if(variant==='slow')for(const p of plans)p.at+=30;
 const orders=new Map(),finished=new Set(),logged=new Set();
 const samples=[],seasons=[];
 function sample(t){
   const f=s.lessonFlow();
   samples.push([n(s.resources.food),n(f.store),s.villagers.length,n(f.field+f.supply+f.inside+f.milled),s.deliveries.tools]);
   if(t&&!(t%90)){
     const {raw,hand,water,forest,dry,minFood}=s.lesson.lastSeason;
     seasons.push([raw,hand,water,forest,dry,minFood,t%360===180?s.lesson.arrivals:0].map(n));
   }
 }
 if(report)sample(0);
 let toolTime=null;
 for(let tick=0;tick<36000;tick++){
   const t=tick/20;
   if(!(tick%20)){
     const flow=s.lessonFlow(),active=s.lesson.annual;
     // 三层语义：原粮可直接食用，不再要求“收成全部经磨坊变成口粮”；
     // 保留可核算关系：磨粉交付量不会超过累计原粮收成 + 开局库存，且资源非负有限。
     const got=active.hand+active.water+sum(s.lesson.years,y=>y.hand+y.water);
     const made=active.raw+sum(s.lesson.years,y=>y.raw);
     assert(got<=made+s.initialGrain+1e-5,'flour deliveries exceed harvested grain at '+t);
     assert(s.resources.food>=0&&s.resources.flour>=0&&s.totalGrain()>=0,'negative grain/flour at '+t);
     assert(Number.isFinite(flow.edible)&&Number.isFinite(flow.store),'non-finite lesson flow at '+t);
     for(const p of plans){
       if(p.at>t||orders.has(p.id))continue;
       // A manual quota replaces only this summer's request, never the admission check.
       const ok=quota&&p.quota?s.lessonSetQuota(Number(quota[Math.floor(p.at/360)])):s.lessonOrder(p.id);
       if(ok||s.lessonPlanDone(p)){
         orders.set(p.id,t);
         if(verbose)console.log(t,p.id,ok?'queued':'skipped','free wood',n(s.resources.wood-s.reservedWood()),'food',n(s.resources.food));
       }else if(!logged.has(p.id)){
         if(verbose)console.log(t,p.id,'BLOCKED',p.type&&s.canPlace(p.type,p.x,p.z,0),n(s.resources.wood-s.reservedWood()));
         logged.add(p.id);
       }
     }
     for(const b of s.buildings)if(b.progress>=1&&b.type!=='plot'&&!finished.has(b.type+b.x+','+b.z)){
       finished.add(b.type+b.x+','+b.z);
       if(verbose)console.log(t,'finished',b.type,b.x,b.z);
     }
     if(s.deliveries.tools>=1&&toolTime===null)toolTime=t;
     if(variant==='reload'&&t===713){
       s.save();const raw=s.savedRaw;s=boot(seed,true);s.savedRaw=raw;s.load();
     }
   }
   s.stepWorld(dt);
   if(report&&!((tick+1)%100))sample((tick+1)/20);
   if(verbose&&!((tick+1)%1800))console.log('season',n(s.gameTime),s.villagers.length,'food',n(s.resources.food),'grain',n(s.totalGrain()),'wood',n(s.resources.wood),'fuel',n(s.resources.firewood),'ore',n(s.resources.ore),'tools',n(s.resources.tools),'plots',s.buildings.filter(b=>b.type==='plot'&&b.progress>=1).length);
 }
 const years=s.lesson.years;
 assert.equal(years.length,5);
 const m=s.lesson.summary.mill;
 if(verbose)console.log('mill',JSON.stringify(m,(k,v)=>typeof v==='number'?n(v):v));
 for(const key of ['hand','water'])assert(Math.abs(m[key].food-sum(years,y=>y[key]))<1e-5);
 assert(Math.abs(sum(years,y=>y.grinding)-m.hand.work-m.hand.walk-m.water.work-m.water.walk)<1e-5);
 assert.equal(m.build>0,variant!=='hand');
 assert.equal(m.first!==null,m.water.food>0);
 for(const y of years){assert(y.raw>=0&&y.grain>=0&&y.dry>=0,'bad yearly ledger '+y.year);}
 assert(s.paused&&s.lesson.result,'winter 5 must stop and record a score');
 const row={seed,variant,pop:s.villagers.length,tools:s.deliveries.tools,toolTime,best:s.lesson.bestWater,
  dry:n(sum(years,y=>y.dry)),cold:n(sum(years,y=>y.cold)),lost:sum(years,y=>y.lost),
  food:n(s.resources.food),low:n(Math.min(...years.map(y=>y.minFood))),grain:n(s.totalGrain()),wood:n(s.resources.wood),
  missed:plans.filter(p=>!orders.has(p.id)).map(p=>p.id),...s.lessonGoals()};
 if(quota){
   const admitted=years.map(y=>y.paid/10);
   assert(admitted.every((n,i)=>n>=0&&n<=Number(quota[i])));
   Object.assign(row,{quota,admitted});
 }
 if(!quota&&variant==='base'&&[0,...seeds].includes(seed)){
   // 三层语义：原粮可直接吃，水磨/手磨产出面粉仅作面包原料；面粉缓冲满后磨坊自然停工，
   // 不再要求水磨在 90 秒内独立交出 60 份口粮，也不再用“水磨比手磨省时”作为通关硬门槛。
   assert(m.saved===null||(m.water.food>0&&m.hand.food>0&&m.saved>0&&m.water.per60<m.hand.per60));
   assert.equal(row.pop,20);
   assert.equal(row.tools,6);
   assert(row.toolTime>=1090&&row.toolTime<1200);
   assert.equal(row.dry+row.cold,0);
   assert.equal(row.missed.length,0);
   assert(s.lesson.result.challenge);
 }
 if(variant==='hand')assert(row.best===0);
 if(variant==='agrarian'&&!quota&&seed===11)assert(row.won&&row.tools===0);
 if(!quota&&variant==='late'&&seeds.includes(seed))assert(row.pop>=14&&row.won);
 if(!quiet)console.log(JSON.stringify(row));
 if(report)report[variant]={row,samples,seasons,mill:JSON.parse(JSON.stringify(m,(k,v)=>typeof v==='number'?n(v):v))};
 if(verbose)console.table(years.map(y=>Object.fromEntries(Object.entries(y).map(([k,v])=>[k,n(v)]))));
 return row;
}
export function run(boot,args){
  if(args.includes('--lesson30'))return contracts(boot);
  const quota=args.find(a=>a.startsWith('--quota='))?.slice(8);
  if(quota!==undefined){
    assert(/^[0-3]{5}$/.test(quota),'--quota requires five summer requests, each 0-3');
    assert(args.includes('--first30')&&!args.includes('--report'),'quota is for campaign trials only');
  }
  if(args.includes('--first30')&&args.includes('--report')){
    // Offline viewer. Samples every 5s, seasons in order from the first spring.
    const report={};
    for(const variant of ['base','late','far','hand','noland'])runCampaign(boot,0,variant,false,report);
    const body=Object.entries(report).map(([k,v])=>k+':'+JSON.stringify(v)).join(',\n');
    writeFileSync(new URL('../docs/first-30-data.js',import.meta.url),
      '// Generated with node tests/core.mjs --first30 --report\nconst campaigns={\n'+body+'\n};\n');
    return;
  }
  if(args.includes('--first30')){
    for(const seed of args.includes('--all')?seeds:[Number(args.find(a=>a.startsWith('--seed='))?.slice(7)||11)]){
      const variant=args.find(a=>a.startsWith('--variant='))?.slice(10)||'base';
      assert(['base','early','late','hand','far','poor','noland','slow','reload','agrarian'].includes(variant),'unknown variant '+variant);
      runCampaign(boot,seed,variant,args.includes('--verbose'),null,quota);
    }
    return;
  }
  for(const seed of args.includes('--all')?seeds:[11]){
    for(const harvest of [false,true]){
      const [hand,near,far]=Object.keys(mills).map(route=>measureMill(boot,seed,route,harvest,!args.includes('--free')));
      for(const row of [hand,near,far])console.log(JSON.stringify(row));
      if(args.includes('--free'))continue;
      assert(near.at90>hand.at90&&near.at90>far.at90);
      if(harvest){
        for(const row of [hand,near,far])assert.equal(row.rawIn,120);
        assert(near.foodIn>far.foodIn&&far.foodIn>hand.foodIn);
        assert(near.dry===0&&hand.dry>0);
      }else{
        assert(near.at60<=90&&near.labor<hand.labor&&near.labor<far.labor);
      }
    }
  }
}

// Fast contracts complement the full runs. Deliberately isolate edge cases.
function contracts(boot){
 const fresh=()=>boot(11,true);
 const close=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' != '+b);
 {
  const s=fresh(),near=s.lessonMillRoute(6,4),far=s.lessonMillRoute(-7,-10);
  assert(near&&far&&near.path.length<far.path.length);
  const footprint=s.footprintCells('mill',6,4,0);
  const inside=p=>footprint.some(t=>t.wx===p.x&&t.wz===p.z);
  assert(!near.path.some(inside)&&footprint.every(t=>!t.build));
  assert(s.lessonRouteText(near).includes((near.path.length-1)+' 格'));
  assert(!s.lessonMillRoute(12,12));
  const old=s.grid.map(t=>t.type);
  for(const t of s.grid)if(!footprint.includes(t))t.type='water';
  assert.equal(s.lessonMillRoute(6,4),null);
  s.grid.forEach((t,i)=>t.type=old[i]);
  assert.deepEqual(s.lessonMillRoute(6,4),near);
  assert(s.lessonOrder('water'));
  assert.equal(s.lessonMillRoute(6,4),null);
 }
 {
  const s=fresh(),cost=s.buildingDefs.mill.cost;
  for(const [id,,,desc] of s.p2.pages.newBuild){
   if(['house','gather','hunter','mine','blacksmith','woodcutter','watch'].includes(id))
    assert.equal(desc,s.buildingDefs[id].desc);
  }
  assert.equal(s.buildingShortage(cost),'');
  s.resources.stone=7;
  assert.equal(s.buildingShortage(cost),'石料还差 1');
  assert(s.lessonOrder('forest'));
  s.resources.wood=25;
  assert.equal(s.buildingShortage(cost),'可用木材还差 5，石料还差 1');
  assert(!s.lessonOrder('water'));
  assert.equal(s.resources.stone,7);
 }
 {
  const s=fresh(),p=s.lessonPlans.find(p=>p.id==='field15');
  const view=cells=>s.plotOutlook(cells);
  const current=view([]),first=view(s.lessonFieldCells(p));
  assert.equal(current.count,9);assert.equal(current.capacity,2);
  assert.equal(first.added,6);assert.equal(first.groups,1);
  assert.equal(first.capacity,3);assert.equal(first.yield,90);
  close(first.sowLeft,76.25);
  assert.equal(view([{x:-5,z:0,ok:true}]).groups,2,'diagonal plots do not merge');
  assert.equal(view([{x:-5,z:0,ok:true}]).capacity,3);
  assert.equal(view([{x:-5,z:1,ok:true}]).capacity,2);
  assert.equal(view([{x:-5,z:1,ok:false}]).count,9);
  const existing=s.buildings.find(b=>b.type==='plot');
  existing.active=false;
  const paused=view(s.lessonFieldCells(p));
  assert.equal(paused.paused,15);assert.equal(paused.yield,0);
  existing.active=true;
  assert.equal(existing.region.length,9,'preview did not change farm');
  assert.equal(s.plantRectangle({x:-7,z:1},{x:-7,z:2}),2);
  assert.equal(s.lessonFieldCells(p).length,4,'land already drawn counts toward target');
  assert(s.lessonOrder(p.id));assert.equal(view([]).count,15);
  assert.equal(s.lessonAcreage().queued,6);
  s.seasonTime=77;assert.equal(view([]).sowLeft,0);
  s.seasonIndex=1;s.seasonTime=0;assert.equal(view([]).sowLeft,0);
  s.lesson.stable=true;
  assert(s.lessonBook().includes('未开始'),'year 4 cannot satisfy year 5');
 }
 {
  const s=fresh(),free=boot(11);
  assert(s.paused&&s.resources.autoFarm);
  assert(!free.paused&&!free.lesson&&s.saveSlot!==free.saveSlot);
  assert.equal(s.lessonPending()[0].id,'forest');
  assert(s.lessonOrder('forest')&&!s.lessonOrder('forest'));
  assert.equal(s.lessonNextStop(),5);
  s.lessonRunToNext();
  assert(!s.paused&&s.stop===5);
  s.fast(4.95);assert(!s.paused);
  s.stepWorld(.05);assert(s.paused&&s.stop===null);
  close(s.gameTime,5);
  assert(s.lessonDelayWater(true));
  const atWater=t=>t.lessonPending().find(p=>p.id==='water').at;
  assert.equal(atWater(s),830);
  assert(s.lessonSetQuota(0));
  assert(!s.lessonPending().some(p=>p.id==='join1'));
  s.save();
  const next=fresh();next.savedRaw=s.savedRaw;next.load();
  assert(next.paused);close(next.gameTime,5);
  assert.equal(atWater(next),830);
  assert(next.lessonDelayWater(false));assert.equal(atWater(next),650);
  assert(!next.lessonPending().some(p=>p.id==='join1'));
 }
 {
  const s=fresh();
  for(const bad of [-1,1.5,4,NaN,'2'])assert(!s.lessonSetQuota(bad));
  assert(s.lessonSetQuota(3));
  assert.equal(s.welcomePlan().count,0); // 5/5 beds
  fixture(s,'house',3,4);
  s.resources.health=49.99;assert.equal(s.welcomePlan().count,0);
  s.resources.health=50;
  s.resources.food=42.95;
  s.resources.rawGrain=120;
  s.groundLots.push({kind:'food',amount:50,foodKind:'grain',source:'mill',since:0});
  assert.equal(s.welcomePlan().count,2);
  s.resources.food=42.96;assert.equal(s.welcomePlan().count,3);
  close(s.lessonSettlement().min,42.96);
  close(s.lessonSettlement().gap,16.2);
  s.seasonIndex=2;
  s.scheduledAdmission();
  close(s.resources.food,12.96);
  assert.equal(s.villagers.length,8);assert.equal(s.lesson.quota,0);
  assert.equal(s.lesson.annual.paid,30);
  assert(s.villagers.slice(-3).every(v=>v.readyAt===30&&!s.readyWorker(v)));
  assert.equal(s.lessonSettlement().delay,360);
  assert(s.lessonSetQuota(1)&&s.lesson.quotaYear===2);
  assert(s.lessonPlanDone(s.lessonPlans.find(p=>p.id==='join2')));
 }
 {
  const s=fresh();
  const amount=t=>sum(t,p=>p.amount);
  assert(s.lessonOrder('forest'));
  const hut=s.buildings.find(b=>b.type==='gather'),[a,b]=s.villagers;
  assert.equal(s.forageTicket(hut,a).length,0);
  s.seasonIndex=1;
  const trees=s.forestTrees(hut);
  assert(trees.length>=6&&trees.slice(0,6).every(i=>s.lessonProtected(i)));
  assert(trees.length===6||!s.lessonProtected(trees[6]));
  a.forage=s.forageTicket(hut,a,3);
  close(amount(a.forage),3);
  close(amount(s.forageTicket(hut,b)),6);
  s.releaseVillager(a);
  close(amount(s.forageTicket(hut,b)),9);
  // A neighbouring hut cannot use the same trunks again.
  for(const i of trees)s.lesson.forestUsed[i]=1.5;
  close(amount(s.forageTicket({...hut,x:hut.x+.01},b)),0);
  delete s.lesson.forestUsed[trees[0]];
  close(amount(s.forageTicket(hut,b)),1.5);
 }
 {
  const s=fresh();
  s.seasonIndex=2;s.seasonTime=80;
  close(s.foodHorizon(100,Infinity).cost,5*(.18+3.15));
  close(s.foodHorizon(Infinity,5*(.18+3.15)).seconds,100);
  close(s.foodHorizon(360,Infinity).cost,40.05);
  const area=s.lessonAcreage(20);
  assert.equal(area.minimum,27);assert.equal(area.short,18);close(area.need,160.2);
  s.resources.food=10;s.resources.rawGrain=248;
  assert.equal(s.storageRoom(null,{kind:'rawGrain'}),0);
  assert.equal(s.storageRoom(null,{kind:'food'}),12);
  const f=s.lessonFlow(),c=s.lessonCropEta();
  assert.equal(s.lessonAdvice({...f,edible:0},c)[0],'断粮了');
  assert.equal(s.lessonAdvice({...f,waiting:3,oldest:16},c)[0],'有粮等人搬');
  assert.equal(s.lessonAdvice(f,{...c,ripe:1})[0],'霜冻前抢收');
  s.lesson.backlogSince=-16;
  assert.equal(s.lessonAdvice(f,c)[0],'手磨赶不上收成');
  s.lesson.stallSince=-16;
  assert.equal(s.lessonAdvice(f,c)[0],'原粮没人磨');
  s.lesson.stallSince=s.lesson.backlogSince=null;
  assert.equal(s.lessonAdvice({...f,finished:4},c)[0],'成品还在路上');
 }
 {
  const s=fresh();
  assert(s.lessonOrder('tools'));
  s.resources.ore=12;
  assert(!s.lessonJobOpen({type:'mine'}));
  s.deliveries.tools=5;s.groundLots.push({kind:'tool',amount:1});
  assert.equal(s.lessonToolNeed(),0);
  assert(!s.lessonJobOpen({type:'blacksmith'}));
  const mill={kind:'food',source:'mill'};
  s.lessonReceipt(mill,8);s.fast(90);
  s.lessonReceipt(mill,8);assert.equal(s.lesson.bestWater,8);
  s.lessonReceipt(mill,8);assert.equal(s.lesson.bestWater,16);
  s.lessonReceipt(mill,1);assert.equal(s.lesson.bestWater,17);
  assert.equal(s.lessonMillReport().saved,null);
  Object.assign(s.lesson.millLog.hand,{work:200,walk:30,haul:10,food:24});
  Object.assign(s.lesson.millLog.water,{work:60,walk:30,haul:100,food:24});
  s.lesson.millLog.build=60;
  const snap=s.lessonMillReport();
  close(snap.hand.per60,600);close(snap.saved,-10);
  s.lesson.millLog.water.haul=50;
  close(snap.water.haul,100);close(s.lessonMillReport().saved,40);
 }
 console.log('lesson30 OK · saves, schedule, arrivals, forest, grain, tools, rolling deliveries');
}

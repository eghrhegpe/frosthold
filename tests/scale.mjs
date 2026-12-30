// Controlled spring workload. Extend the starting plots and flatten only the test footprint.
export function scale(boot,check,compare=false,tail=false,handoff=false){
 const totals={};
 const batch=compare==='batch',harvest=batch||compare==='reach',baseline=new Map();
 const strategies=batch?['nearest','double','triple','planned']:harvest?['nearest','reach']:compare?['nearest','edge','cost','spread','far','local','adjacent','continue']:['nearest'];
 for(const startAt of compare||tail||handoff?['home','west','east']:['home'])
 for(const strategy of strategies)
 for(const shape of [3,5,10,'compact','openU','U','overlap']){
  if(shape==='overlap'&&(harvest||strategy!=='nearest'||startAt!=='home'))continue;
  const s=boot(12345),forest=shape==='overlap';
  for(const b of s.buildings)b.active=forest?b.type==='lumber':b.type==='plot';
  s.workOptions.haul=false;
  if(forest){
   if(!s.canPlace('lumber',3,1,0))throw Error('Invalid second yard');
   s.seedBuild('lumber',3,1);
   const yards=s.buildings.filter(b=>b.active);
   s.treePositions.forEach((p,id)=>{
    if(yards.some(b=>Math.hypot(p.x-b.x,p.z-b.z)>=4.8))s.removedForest.add(id);
   });
  }else{
   const n=typeof shape==='number'?shape:10;
   // Shift large fields one row away from the hall.
   const start=n===10?2:1;
   if(start===2)for(const b of s.buildings.filter(b=>b.type==='plot'&&b.z===1)){
    s.footprintCells('plot',b.x,b.z,0)[0].build=null;
    s.buildings.splice(s.buildings.indexOf(b),1);
   }
   for(let i=0;i<n;i++)for(let z=start;z<start+n;z++){
    if(shape==='compact'&&(i>=8||z>start+6||(z===start+6&&i>=4)))continue;
    const x=(n===10?-1:-2)-i,t=s.footprintCells('plot',x,z,0)[0];
    if(t.build?.type==='plot')continue;
    if(t.build)throw Error(JSON.stringify([x,z,t.build.type]));
    if((shape==='U'||shape==='openU')&&i>=2&&i<=7&&z>3){
     t.type=shape==='U'?'rock':'grass';
     continue;
    }
    t.type='grass';
    s.seedBuild('plot',x,z);
   }
   s.rebuildPlots();
   s.toggleReserve();
  }
  const sites=s.buildings.filter(b=>b.active),crew=forest?4:Math.ceil(sites.length/5);
  if(harvest){
   s.seasonIndex=1;
   s.resources.tools=30;
   for(const b of sites)b.sown=[{start:-100,duration:12}];
  }
  const done=b=>Boolean(b.sown?.[0])!==harvest;
  const labor=new Map(),sizes=[0,0,0];
  let inPlace=0;
  while(s.villagers.length<crew)s.spawnVillager();
  const people=s.villagers.slice(-crew);
  for(const v of s.villagers)if(!people.includes(v))v.readyAt=999;
  s.countSearches();
  if(startAt!=='home'){
   const order=[...sites].sort((a,b)=>(startAt==='west'?a.x-b.x:b.x-a.x)||b.z-a.z);
   people.forEach((v,i)=>{v.x=order[i].x-.5;v.z=order[i].z-.5});
  }
  if(compare&&!forest)s.comparePlots(plotStrategy(batch?'nearest':strategy));
  const width=strategy==='double'?2:3;
  if(batch&&strategy!=='nearest')s.batchHarvest(width,strategy==='planned'?planStrips(sites,width):null);
  let earlyIdle=0,walk=0,idle=0,duplicates=0,peak=0,steps=0;
  const seen=new Set(),claims=new Map();
  let transfer;
  const trace=tail&&!forest&&!handoff;
  for(;steps<(forest?600:1100);){
   const pending=!forest&&sites.some(b=>!done(b)&&!b.workers.length);
   const before=people.map(v=>[v.x,v.z]);
   const previous=trace&&people.map(v=>v.job);
   if(harvest)for(const v of people)if(v.state==='working'){
    if(batch&&!labor.has(v.job))sizes[v.strip?.length||0]++;
    labor.set(v.job,(labor.get(v.job)||0)+1);
    const d=tileDistance(v,v.job);
    if(d>1)throw Error('Out of reach');
    if(d===1)inPlace++;
   }
   s.stepWorld(.05);steps++;
   if(trace){
    for(const [i,v] of people.entries()){
     const b=previous[i],record=claims.get(b);
     if(record&&b.sown?.[0]&&!record.end)record.end=steps;
     if(v.job!==b&&sites.includes(v.job)){
      claims.set(v.job,{worker:i+1,start:steps,walk:0,alone:0,closer:0});
     }
    }
    for(const [i,v] of people.entries()){
     const b=previous[i],record=claims.get(b);
     if(!record||record.end)continue;
     const delta=Math.hypot(v.x-before[i][0],v.z-before[i][1]);
     record.walk+=delta;
     if(delta<1e-6||claims.size!==sites.length)continue;
     const idlePeers=people.filter(w=>w!==v&&w.state==='idle');
     if(idlePeers.length)record.alone++;
     // Straight-line comparison only. No extra searches or reassignment.
     const distance=w=>Math.hypot(w.x-b.x+.5,w.z-b.z+.5);
     if(idlePeers.some(w=>distance(w)+1<distance(v)))record.closer++;
    }
   }
   const targets=new Set(),stops=new Set();
   for(const [i,v] of people.entries()){
    walk+=Math.hypot(v.x-before[i][0],v.z-before[i][1]);
    if(v.state==='idle'){idle++;if(pending)earlyIdle++}
    if(!sites.includes(v.job)||!['working','toWork'].includes(v.state))continue;
    if(harvest){
     const p=v.state==='working'?v:v.path.at(-1),stop=[p.x,p.z].join(',');
     if(stops.has(stop))throw Error('Shared station');
     stops.add(stop);
    }
    seen.add(v.job);
    const key=forest?v.treeId:v.job;
    if(key==null||targets.has(key))duplicates++;
    targets.add(key);
    if(batch)for(const t of v.strip||[]){
     if(targets.has(t)||v.strip.length>=width)duplicates++;
     targets.add(t);
     seen.add(t);
    }
   }
   // Counterfactual: one transfer after all plots are claimed, before work begins.
   if(handoff&&!forest&&!transfer&&seen.size===sites.length){
    const remaining=v=>v.path.slice(v.pathIndex).reduce((sum,p,i,path)=>{
     const prev=path[i-1]??v;
     return sum+Math.hypot(p.x-prev.x,p.z-prev.z);
    },0);
    const walking=people.filter(v=>v.state==='toWork');
    const candidates=handoff==='longest'?walking.sort((a,b)=>remaining(b)-remaining(a)).slice(0,1):walking;
    for(const v of candidates){
     const b=v.job,distance=w=>Math.hypot(w.x-b.x+.5,w.z-b.z+.5);
     const peer=people.filter(w=>w.state==='idle'&&distance(w)+1<distance(v))
      .sort((a,c)=>distance(a)-distance(c))[0];
     if(!peer)continue;
     s.releaseVillager(v);
     if(!s.assignProduction(peer,[b]))throw Error('Transfer failed');
     transfer={at:steps/20,from:people.indexOf(v)+1,to:people.indexOf(peer)+1};
     break;
    }
   }
   peak=Math.max(peak,batch?people.filter(v=>sites.includes(v.job)).length:targets.size);
   if(!forest&&sites.every(done))break;
  }
  const output=forest?s.woodOutput:sites.filter(done).length;
  if(harvest){
   const key=shape+' '+startAt,amounts=sites.map(b=>s.harvests.get(b));
   const result=JSON.stringify([batch?null:sites.map(b=>labor.get(b)),amounts,s.resources.toolWear,s.resources.tools]);
   if(strategy==='nearest')baseline.set(key,result);
   // Two full columns advance in lockstep by two tiles, leaving no adjacent work.
   const lockstep=startAt!=='home'&&(shape===10||shape==='U');
   if(strategy==='planned'&&shape===3)check('Three complete rows '+key,sizes[2]===3,{sizes});
   if(batch)check('Action coverage '+key+' '+strategy,
    sizes.reduce((n,count,i)=>n+count*(i+1),0)===sites.length&&
    [...labor.values()].every(ticks=>ticks===30),{sizes});
   check('Harvest '+key+' '+strategy,amounts.every(n=>n>0)&&baseline.get(key)===result&&
    (batch||strategy==='nearest'||lockstep?inPlace===0:inPlace>0),{inPlaceTicks:inPlace,amount:amounts.reduce((a,b)=>a+b,0)});
  }
  if(compare&&!forest){
   const t=totals[strategy]??={runs:0,seconds:0,walk:0,searches:0,costCalls:0};
   if(batch){
    t.actions=(t.actions||0)+labor.size;
    t.fullTriples=(t.fullTriples||0)+sizes[2];
   }
   t.runs++;
   t.seconds+=steps/20;
   t.walk+=walk;
   t.searches+=s.searches;
   t.costCalls+=s.costCalls;
  }
  const searches=s.searches,costCalls=s.costCalls;
  if(batch&&shape===3){
   // Same material-ready public work order after harvesting. Observe to t=60s.
   if(!s.placeBuilding('house',3,4,0,false))throw Error('House placement failed');
   const house=s.buildings.at(-1);
   house.materialsDelivered=house.materialsRequired;
   s.builderTarget=1;
   let started,work=0;
   for(let i=steps;i<1200;i++){
    s.stepWorld(.05);
    if(people.some(v=>v.job===house&&['clearingSite','building'].includes(v.state))){
     started??=(i+1)/20;
     work+=.05;
    }
    if(house.progress===1)break;
   }
   check('House '+startAt+' '+strategy,!!started&&house.progress>0,{started,work:+work.toFixed(2),progress:house.progress});
  }
  let finish;
  if(trace){
   const records=[...claims.values()];
   check('Tail accounting '+shape+' '+startAt+' '+strategy,records.length===sites.length&&
    records.every(r=>r.end>r.start)&&records.some(r=>r.end===steps));
   finish=records.map((r,i)=>({claim:i+1,worker:r.worker,start:r.start/20,end:r.end/20,
    walk:+r.walk.toFixed(2),withIdle:r.alone/20,closer:r.closer/20}))
    .filter(r=>r.claim>sites.length-crew||r.end===steps/20);
  }
  check('Scale '+shape+' '+startAt+' '+strategy,!duplicates&&searches<=(forest?30:sites.length*2)&&peak===crew&&seen.size===sites.length&&
   (forest?output>0:output===sites.length&&sites[0].region.length===sites.length),
   {transfer,finish,crew,sites:sites.length,peak,output,seconds:steps/20,walk:+walk.toFixed(2),idlePct:+(100*idle/steps/crew).toFixed(2),earlyIdleSeconds:forest?undefined:earlyIdle/20,duplicates,searches,costCalls,actions:batch?labor.size:undefined});
 }
 if(compare)console.table(totals);
}

// Bench only. All plots here have equal priority and belong to one region.
function tileDistance(v,b){return Math.abs(Math.floor(v.x)+1-b.x)+Math.abs(Math.floor(v.z)+1-b.z)}
function plotStrategy(strategy){
 return ({productionQueue,workSpots,freeStation,reachableApproach,buildingApproach},install)=>{
  if(strategy==='nearest')return;
  if(strategy==='reach'){
   install(productionQueue,(b,v)=>{
    // Only extend an ongoing harvest from a plot center, never chain across two tiles.
    if(v.state==='working'&&v.job?.type==='plot'&&b.type==='plot'&&v.job.region===b.region&&
       tileDistance(v,b)===1&&freeStation(workSpots(v),v.x,v.z)){
     const {x,z}=v;
     return {x,z,path:[{x,z}]};
    }
    return buildingApproach(b,v);
   });
   return;
  }
  const adjacent=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.z-b.z)===1;
  let route;
  install((v,...args)=>{
   const jobs=productionQueue(v,...args);
   route=null;
   if(!jobs.length||jobs.some(j=>j.job.type!=='plot'))return jobs;
   if(strategy==='spread'){
    // Only the initial assignment may detour by up to one tile.
    if(v.job?.type==='plot')return jobs;
    const occupied=jobs[0].job.region.filter(b=>b.workers.length);
    const index=jobs.findIndex(({job,d})=>d<=jobs[0].d+1&&
     occupied.every(b=>Math.abs(b.x-job.x)+Math.abs(b.z-job.z)>1));
    if(index>0)jobs.unshift(...jobs.splice(index,1));
    return jobs;
   }
   // Compare routing on entry with routing only after a local patch runs out.
   if(strategy==='adjacent'||strategy==='continue'){
    if(v.job?.type==='plot'){
     const next=jobs.findIndex(j=>adjacent(j.job,v.job));
     if(next>=0){
      if(next)jobs.unshift(...jobs.splice(next,1));
      return jobs;
     }
    }else if(strategy==='continue')return jobs;
   }
   if(strategy==='edge'){
    // Finish adjacent tips before entering a patch with many exits.
    for(const j of jobs)j.exits=adjacent(j.job,v.job??{})?
     jobs.filter(k=>adjacent(j.job,k.job)).length:Infinity;
    return jobs.sort((a,b)=>a.exits-b.exits||a.d-b.d);
   }
   // Keep adjacent work unchanged. Only compare routes for distant claims.
   if(strategy==='far'&&jobs[0].d<3)return jobs;
   if(strategy==='local'){
    if(jobs[0].d<3)return jobs;
    const busy=jobs[0].job.region.filter(b=>b.workers.some(w=>w!==v&&w.state==='working'));
    if(jobs.length>busy.length)return jobs;
    // Leave distant plots to a nearby active worker, allowing three tiles
    // for finishing the current job. No reservations or mid-trip swaps.
    return jobs.filter(({job,d})=>!busy.some(b=>Math.hypot(job.x-b.x,job.z-b.z)+3<d));
   }
   const spots=workSpots(v);
   const goals=jobs.map(item=>({item,x:item.job.x-.5,z:item.job.z-.5}))
    .filter(p=>freeStation(spots,p.x,p.z));
   route=reachableApproach(v,goals);
   return route?[route.item]:[];
  },(b,v)=>{
   if(route?.item.job!==b)return buildingApproach(b,v);
   const ap=route;
   route=null;
   return ap;
  });
 };
}

// Snapshot the ripe test plots before dispatch. Split at gaps and region boundaries.
function planStrips(sites,width){
 function split(axis,line){
  const strips=[];
  let last;
  for(const b of [...sites].sort((a,b)=>a[line]-b[line]||a[axis]-b[axis])){
   if(!last||last.region!==b.region||last[line]!==b[line]||last[axis]+1!==b[axis]||
      strips.at(-1).length===width)strips.push([]);
   strips.at(-1).push(b);
   last=b;
  }
  return strips;
 }
 const rows=split('x','z'),cols=split('z','x'),plan=new Map();
 for(const strip of rows.length<=cols.length?rows:cols){
  for(const b of strip)plan.set(b,strip);
 }
 return plan;
}

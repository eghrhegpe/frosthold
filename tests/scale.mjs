// Controlled spring workload. Extend the starting plots and flatten only the test footprint.
export function scale(boot,check){
 for(const shape of [3,5,10,'compact','openU','U','overlap']){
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
  while(s.villagers.length<crew)s.spawnVillager();
  const people=s.villagers.slice(-crew);
  for(const v of s.villagers)if(!people.includes(v))v.readyAt=999;
  s.countSearches();
  let earlyIdle=0,walk=0,idle=0,duplicates=0,peak=0,steps=0;
  const seen=new Set();
  for(;steps<(forest?600:1100);){
   const pending=!forest&&sites.some(b=>!b.sown?.[0]&&!b.workers.length);
   const before=people.map(v=>[v.x,v.z]);
   s.stepWorld(.05);steps++;
   const targets=new Set();
   for(const [i,v] of people.entries()){
    walk+=Math.hypot(v.x-before[i][0],v.z-before[i][1]);
    if(v.state==='idle'){idle++;if(pending)earlyIdle++}
    if(!sites.includes(v.job)||!['working','toWork'].includes(v.state))continue;
    seen.add(v.job);
    const key=forest?v.treeId:v.job;
    if(key==null||targets.has(key))duplicates++;
    targets.add(key);
   }
   peak=Math.max(peak,targets.size);
   if(!forest&&sites.every(b=>b.sown?.[0]))break;
  }
  const output=forest?s.woodOutput:sites.filter(b=>b.sown?.[0]).length;
  check('Scale '+shape,!duplicates&&s.searches<=(forest?30:sites.length*2)&&peak===crew&&seen.size===sites.length&&
   (forest?output>0:output===sites.length&&sites[0].region.length===sites.length),
   {crew,sites:sites.length,peak,output,seconds:steps/20,walk:+walk.toFixed(2),idlePct:+(100*idle/steps/crew).toFixed(2),earlyIdleSeconds:forest?undefined:earlyIdle/20,duplicates,searches:s.searches});
 }
}

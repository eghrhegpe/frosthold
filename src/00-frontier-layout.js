// Deterministic startup geometry; this only relocates existing tree objects,
// never increases tree/stone totals or changes the simulation RNG stream.
// Historical frontierVersion=0 worlds bypass this rule and retain their map.
function frontierRelocate(seed,w,h,cells,trees,buckets,minAnnual=60,industrial=true){
 const at=(x,z)=>x>=0&&z>=0&&x<w&&z<h?z*w+x:-1;
 const neighbors=i=>{const t=cells[i];return [at(t.x+1,t.z),at(t.x-1,t.z),at(t.x,t.z+1),at(t.x,t.z-1)].filter(j=>j>=0)};
 const hash=(k,salt)=>{let v=(seed^Math.imul(k+1,0x9e3779b1)^salt)>>>0;v=Math.imul(v^(v>>>16),0x7feb352d);v=Math.imul(v^(v>>>15),0x846ca68b);return (v^(v>>>16))>>>0};
 const dDepot=t=>Math.hypot(t.wx-1.8,t.wz-1.8), depot=at(Math.floor(w/2+1.8),Math.floor(h/2+1.8));
 const hall=new Set();for(let x=Math.floor(w/2-1.5);x<Math.floor(w/2-1.5)+3;x++)for(let z=Math.floor(h/2-1.5);z<Math.floor(h/2-1.5)+3;z++)hall.add(at(x,z));
 const count=Array(cells.length).fill(0);for(const t of trees)count[t.cell]++;
 const idx=cells.map((_,i)=>i), eligible=i=>cells[i].type!=='water'&&cells[i].type!=='rock'&&!hall.has(i)&&i!==depot;
 const outsidePlaza=i=>Math.abs(cells[i].wx)>=4.5||Math.abs(cells[i].wz)>=4.5;
 function bfs(blocked=[]){const block=new Set(blocked),dist=new Map([[depot,0]]),q=[depot];for(let n=0;n<q.length;n++)for(const i of neighbors(q[n]))if(eligible(i)&&!block.has(i)&&!dist.has(i)){dist.set(i,dist.get(q[n])+1);q.push(i)}return dist;}
 const empty=count=>idx.filter(i=>eligible(i)&&count[i]===0);
 function cleanSites(count){const clear=new Set(empty(count)),sites=[];for(let x=1;x<w;x++)for(let z=1;z<h;z++){
  const fp=[at(x-1,z-1),at(x,z-1),at(x-1,z),at(x,z)],wx=x-w/2,wz=z-h/2;
  if(!fp.every(i=>clear.has(i)))continue;
  const d=Math.hypot(wx-1.8,wz-1.8);if(d>8)continue;
  sites.push({x:wx,z:wz,fp,d});
 }return sites;}
 const near=(site,i,r)=>Math.hypot(cells[i].wx-site.x,cells[i].wz-site.z)<=r;
 const pathTo=(site,dist)=>Math.min(...site.fp.flatMap(neighbors).filter(i=>!site.fp.includes(i)&&dist.has(i)).map(i=>dist.get(i)));
 function support(site,c){
  const sites=cleanSites(c),block=new Set(site.fp),gdist=bfs(site.fp);
  for(const l of sites.filter(l=>l.fp.every(i=>!block.has(i))&&pathTo(l,gdist)<=8)){
   const inL=idx.filter(i=>c[i]&&near(l,i,4.34)&&gdist.has(i));
   if(inL.reduce((n,i)=>n+c[i],0)<12||inL.filter(i=>!near(site,i,4.5+.46)).reduce((n,i)=>n+c[i],0)<6)continue;
   const b2=new Set([...site.fp,...l.fp]),dist2=bfs([...b2]);
   for(const f of sites.filter(f=>f.fp.every(i=>!b2.has(i))&&pathTo(f,dist2)<=8)){
    const b3=new Set([...b2,...f.fp]),dist3=bfs([...b3]);
    if(pathTo(site,dist3)>8||pathTo(l,dist3)>8||pathTo(f,dist3)>8)continue;
    const farm=empty(c).filter(i=>!b3.has(i)&&dist3.has(i)&&dDepot(cells[i])<=3.5);
    if(farm.length<3)continue;
    if(!industrial)return {lumber:[l.x,l.z],woodcutter:[f.x,f.z],cleanFarmCells:farm.length};
    const availableRock=dist=>idx.filter(i=>cells[i].type==='rock'&&neighbors(i).some(j=>dist.has(j))).reduce((s,i)=>s+cells[i].rockInitial,0);
    const nearRock=dist=>idx.filter(i=>cells[i].type==='rock'&&neighbors(i).some(j=>dist.has(j)&&dist.get(j)<=10)).reduce((s,i)=>s+cells[i].rockInitial,0);
    if(availableRock(dist3)<10||nearRock(dist3)<10)continue;
    const extra=sites.filter(q=>q.fp.every(i=>!b3.has(i))&&pathTo(q,dist3)<=10);
    const mines=extra.filter(m=>idx.some(i=>cells[i].type==='rock'&&near(m,i,2)&&neighbors(i).some(j=>dist3.has(j))));
    for(const m of mines){
     const b4=new Set([...b3,...m.fp]),dist4=bfs([...b4]);
     if(pathTo(m,dist4)>10)continue;
     for(const s of extra.filter(s=>s.fp.every(i=>!b4.has(i)))){
      const b5=new Set([...b4,...s.fp]),dist5=bfs([...b5]);
      if([site,l,f,m,s].some(q=>!Number.isFinite(pathTo(q,dist5)))||pathTo(m,dist5)>10||pathTo(s,dist5)>10)continue;
      if(nearRock(dist5)<10||farm.filter(i=>!b5.has(i)&&dist5.has(i)).length<3)continue;
      return {lumber:[l.x,l.z],woodcutter:[f.x,f.z],mine:[m.x,m.z],blacksmith:[s.x,s.z],stoneAccessible:availableRock(dist5),stoneNear10:nearRock(dist5),cleanFarmCells:farm.filter(i=>!b5.has(i)&&dist5.has(i)).length};
     }
    }
   }
  }return null;
 }
 let best=null;const trials=[];
 for(const site of cleanSites(count)){
  if(site.d>6)continue;
  const dist=bfs(site.fp),route=pathTo(site,dist);if(route>6)continue;
  const within=idx.filter(i=>eligible(i)&&!site.fp.includes(i)&&dist.has(i)&&near(site,i,4.04)),inside=new Set(within);
  const capacity=c=>within.reduce((n,i)=>n+4*Math.min(1,.5*c[i]),0);
  const trial=[...count],initial=capacity(trial),moves=[];
  const slots=within.filter(i=>outsidePlaza(i)&&trial[i]<2).sort((a,b)=>Number(trial[b]>0)-Number(trial[a]>0)||hash(a,0x432165ab)-hash(b,0x432165ab));
  // Donors beyond the entire camp radius (including jitter) preserve all
  // actual quota already in the candidate circle; prefer distant surplus.
  const donors=idx.filter(i=>trial[i]>0&&!near(site,i,4.96)).sort((a,b)=>Number(dDepot(cells[b])>8)-Number(dDepot(cells[a])>8)||trial[b]-trial[a]||hash(a,0x391826df)-hash(b,0x391826df));
  let annual=initial;for(const dst of slots){while(trial[dst]<2&&annual<minAnnual){const src=donors.find(i=>trial[i]>0);if(src===undefined)break;trial[src]--;trial[dst]++;moves.push([src,dst]);annual+=2;}if(annual>=minAnnual)break;}
  if(annual<minAnnual)continue;
  const key=[route,site.d,moves.length,site.x,site.z];trials.push({site,route,key,moves,annual,initial,trial});
 }
 trials.sort((a,b)=>{for(let i=0;i<a.key.length;i++)if(a.key[i]!==b.key[i])return a.key[i]-b.key[i];return 0});
 for(const trial of trials){const reserved=support(trial.site,trial.trial);if(reserved){best={...trial,reserved};break;}}
 if(!best)return null;
 // Transfer actual existing tree records, including rotation/species/scale/ID.
 // Fit distinct per-cell centers without changing old random draws or adding entities.
 for(const [src,dst] of best.moves){const p=trees.find(t=>t.cell===src);if(!p)throw Error('relocation donor missing');const t=cells[dst],other=trees.filter(r=>r.cell===dst);
  const offsets=[[-.27,-.27],[-.27,.27],[.27,-.27],[.27,.27]];offsets.sort((a,b)=>Math.min(...other.map(o=>Math.hypot(o.x-t.wx-b[0],o.z-t.wz-b[1])))-Math.min(...other.map(o=>Math.hypot(o.x-t.wx-a[0],o.z-t.wz-a[1]))));
  p.cell=dst;p.x=t.wx+offsets[0][0];p.z=t.wz+offsets[0][1];count[src]--;count[dst]++;
 }
 for(const i of idx){if(count[i]){cells[i].type='forest';buckets[i]='forest';}else if(cells[i].type==='forest'){cells[i].type='grass';buckets[i]='grass';}}
 if(count.reduce((a,b)=>a+b,0)!==trees.length||count.some(n=>n<0||n>3))throw Error('frontier layout resource conservation failed');
 return cells.frontierLayoutPlan={mode:industrial?'five-stations':'three-stations',targetAnnual:minAnnual,conservativeAnnual:best.annual,originalAtSelectedSite:best.initial,movedTrees:best.moves.length,
  selectedCamp:[best.site.x,best.site.z],depotDistance:best.site.d,depotPathCells:best.route,reservedSupport:best.reserved,transfers:best.moves};
}
function prepareFrontierLayout(seed,w,h,cells,trees,buckets){
 const plan=frontierRelocate(seed,w,h,cells,trees,buckets,60,true);
 if(plan)return plan;
 // Sparse or unusual maps stay usable without inventing resources. A weaker
 // actual layout is disclosed instead of blocking the entire new-world screen.
 for(const minimum of [60,56,52,48]){
  const fallback=frontierRelocate(seed,w,h,cells,trees,buckets,minimum,false);
  if(fallback)return fallback;
 }
 return cells.frontierLayoutPlan={mode:'unconstrained',targetAnnual:0,conservativeAnnual:0,movedTrees:0,selectedCamp:null};
}

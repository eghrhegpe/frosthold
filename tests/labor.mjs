import assert from 'node:assert/strict';
// Compare two builds via node tests/core.mjs [prior.html] --labor --verbose
export function run(boot,spot,verbose){
 for(const name of ['starter','solo','rotation','sites','manual','rush','harvest','full','blocked']){
  const s=boot(12345),yard=s.buildings.find(b=>b.type==='lumber'),plots=s.buildings.filter(b=>b.type==='plot');
  const sites=[],idle=new Map(),missed=new Map();
  function order(type,xy=spot(s,type)){
   assert(xy&&s.placeBuilding(type,...xy,0,false),type);
   sites.push(s.buildings.at(-1));
  }
  s.countRoutes();
  if(name==='solo')s.adjustStaff(plots[0],-1);
   if(name==='rotation')s.setForestOption(yard,'plant',true);
  let taps=0;
  if(name==='manual'&&s.legacyQuotas)while(taps<3){s.addBuilder();taps++}
  if(['sites','manual','rush'].includes(name)){
   for(let i=0;i<(name==='rush'?12:6);i++)order('plot');
  }else order('house',[3,4]);
  let peak=0,backlog=0,finished,sown,allIdle=0,unexplained=0;
  const stress=['harvest','full','blocked'].includes(name);
  if(stress||name==='rush'){
   if(stress)s.toggleReserve();
   else s.seasonTime=70;
   s.seasonIndex=2;
   for(const b of plots)b.sown=[{id:'barley',start:-100,heat:999}];
  }
  if(stress){
   if(name==='full')s.resources.food=s.foodCap();
   for(let i=0;i<12;i++)s.groundLots.push({x:-3.5,z:2.5,kind:'food',foodKind:'grain',amount:4,since:0});
   if(name==='blocked'){
    const t=s.grid.find(t=>t.type==='rock'&&!t.build);
    for(const l of s.groundLots){l.x=t.wx;l.z=t.wz}
   }
  }
  if(!s.legacyQuotas&&name==='blocked')assert.match(s.quickItems('people').find(i=>i.key==='haulers').detail,/受阻/);
  if(!s.legacyQuotas&&name==='full')assert.match(s.quickItems('people').find(i=>i.key==='haulers').detail,/缺仓容/);
  const duration=name==='starter'||name==='rotation'?190:name==='solo'?90:name==='harvest'?180:60;
  for(let i=1;i<=duration*20;i++){
   if(name==='harvest'&&i===1600){order('woodcutter');finished=undefined}
   s.stepWorld(.05);
   assert(sites.every(b=>b.workers.length<=1));
   peak=Math.max(peak,s.builderCount());
   if(sites.every(b=>b.progress===1))finished??=i/20;
   if(!stress&&name!=='rush'&&plots.every(b=>b.sown?.[0]))sown??=i/20;
   if(i%20)continue;
   const waiting=s.groundLots.filter(l=>!l.worker);
   backlog+=waiting.length;
   let n=0;
   for(const v of s.villagers){
    const t=s.readyWorker(v)&&v.state==='idle'?(idle.get(v)||0)+1:0;
    idle.set(v,t);
    if(t>=10)n++;
    if(!t)missed.delete(v);
    else{
     const before=s.searches;
     const open=waiting.some(l=>s.hasRoom({...l})&&s.pickupRoute(v,l))||
      sites.some(b=>{
       if(b.progress>=1||b.active===false)return false;
       if(s.needsCarrier(b)&&s.stockpileApproach(v)&&s.siteApproach(b,v))return true;
       if(b.workers.length)return false;
       if((b.obstacleIndex||0)<(b.obstacles?.length||0))return s.clearingApproach({...b,obstacles:[...b.obstacles]},v);
       return (b.materialsDelivered||0)>=(b.materialsRequired||0)&&s.siteApproach(b,v);
      });
     s.searches=before;
     missed.set(v,open?(missed.get(v)||0)+1:0);
     if(missed.get(v)>=10)unexplained++;
    }
   }
   if(n===8)allIdle++;
   if(i===3200&&name==='starter'){
    const trees=s.treePositions.map((p,j)=>j).filter(j=>s.forestRange(yard,j));
    console.log({trees:trees.length,stumps:trees.filter(j=>s.stumps.has(j)).length,cut:trees.filter(j=>s.forestTask(yard,j)).length,room:s.storageRoom(null),lots:waiting.length,wood:s.resources.wood});
    if(!s.legacyQuotas)assert.match(s.quickItems('people').find(i=>i.key==='idle').detail,/轮伐/);
    const before=s.searches;
    assert.equal(n,8);
    assert(s.villagers.every(v=>s.readyWorker(v)&&!s.primaryPost(v)&&!s.productionQueue(v).length&&s.stockpileApproach(v)));
    assert(!s.groundLots.length&&finished&&s.storageRoom(null)>0&&!trees.some(j=>s.forestTask(yard,j)));
    if(verbose)console.table(s.villagers.map((v,id)=>({id,ready:s.readyWorker(v),state:v.state,post:s.primaryPost(v)?.type,choices:s.productionQueue(v).length,store:!!s.stockpileApproach(v),sites:sites.filter(b=>b.progress<1).length,supply:sites.some(b=>s.needsCarrier(b)),idle:idle.get(v)})));
    s.searches=before;
   }
  }
  assert.equal(unexplained,0,name);
  assert(finished&&s.lost===0,name);
  if(name==='sites'&&!s.legacyQuotas)assert(peak>2);
  if(name==='solo')assert(sown<90);
  if(name==='rotation')assert(s.saplings.size);
  if(name==='harvest')assert(s.resources.firewood>12&&s.villagers.length===8);
  if(['blocked','full'].includes(name))assert(s.groundLots.length>=12);
  console.log(name,JSON.stringify({taps,peak,finished,sown,lost:s.lost,allIdle,unexplained,backlog,remaining:s.groundLots.length,food:Math.floor(s.resources.food),fuel:Math.floor(s.resources.firewood),pop:s.villagers.length,searches:s.searches}));
 }
}

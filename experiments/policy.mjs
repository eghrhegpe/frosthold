// 独立经营策略模块：只通过 GameAPI.observe / sites / clearingSites / execute 行动。
// HISTORICAL_SCHEDULE 是原固定日程的历史基准策略；它不属于教程目录，也不读教程状态。
export const HISTORICAL_SCHEDULE = Object.freeze([
 {id:'forest',at:0,type:'gather',note:'在聚落附近建采集小屋，先补上麦熟前的口粮。'},
 {id:'home1',at:35,type:'house',count:1,note:'建第一座民居增加床位；居民会按住房、口粮和健康自然增长。'},
 {id:'field15',at:230,type:'plot',count:15,note:'在现有九格田外补到十五格，给增长的人口多留口粮。'},
 {id:'home2',at:360,type:'house',count:2,note:'第二座民居增加三张床。'},
 {id:'fuel',at:365,type:'woodcutter',note:'建劈柴场，把木材变成过冬木柴。'},
 {id:'timber',at:410,type:'lumber',count:2,note:'第二座护林小屋扩大木材来源；默认采伐与补种都开。'},
 {id:'quarry',at:480,note:'没有初始石料。先选地表岩石开采，每块 5 石；备齐水磨、矿场、铁匠铺所需 28 石。必须由居民实际采掘并运回仓储，不会直接赠送。'},
 {id:'field20',at:605,type:'plot',count:20,note:'扩到二十格田；也可以先看粮仓和搬运是否跟得上。'},
 {id:'granary',at:610,type:'granary',count:1,note:'政策合法路径：粮仓与水磨是解锁矿场、铁匠铺的建造阶段前置。'},
 {id:'water',at:650,type:'mill',count:1,note:'政策合法路径：自选水磨用于解锁分工阶段；教程不再强制这一步。'},
 {id:'home3',at:720,type:'house',count:3,note:'第三座民居，继续按口粮和健康节奏接纳新居民。'},
 {id:'iron',at:740,type:'mine',note:'先准备 10 石料，建矿场采铁，为工具和后续生产备料。'},
 {id:'home4',at:1080,type:'house',count:4,note:'第四座民居增加床位。'},
 {id:'smith',at:1090,type:'blacksmith',note:'准备 10 石料建铁匠铺，从实际矿石和木材锻造首件工具。'},
 {id:'field25',at:1320,type:'plot',count:25,note:'按人口和搬运能力扩到二十五格田。'},
 {id:'home5',at:1440,type:'house',count:5,note:'第五座民居，给聚落留出继续增长的空间。'},
 {id:'retire',at:1620,note:'第五年试着停采观察：农田、采集和仓储能否支撑聚落。'}
]);
export function historicalScheduleForVariant(variant='base'){
 let plans=HISTORICAL_SCHEDULE.map(p=>({...p}));
 if(variant==='early'){const w=plans.find(p=>p.id==='water');if(w)w.at=540;}
 else if(variant==='late'){const w=plans.find(p=>p.id==='water');if(w)w.at+=180;}
 else if(variant==='hand')plans=plans.filter(p=>!['water','granary'].includes(p.id));
 else if(variant==='noland')plans=plans.filter(p=>!p.id.startsWith('field'));
 else if(variant==='agrarian')plans=plans.filter(p=>!['iron','smith','tools'].includes(p.id));
 else if(variant==='slow')for(const p of plans)p.at+=30;
 return plans;
}
function roundCount(p){return p.count||1;}

export function createHistoricalSchedulePolicy(variant='base'){
 const plans=historicalScheduleForVariant(variant);
 const ordered=new Set();
 let quarryBatch=null;
 const byId=id=>plans.find(p=>p.id===id);
 function buildingRows(api){
  const rows=api.legalActions({sites:false,types:['build']}).actions.filter(a=>a.type==='build');
  return new Map(rows.map(r=>[r.building,r]));
 }
 function countOf(o,type){return o.buildings.filter(b=>b.type===type).length;}
 function stoneNeed(o,rows){
  let need=0;
  for(const p of plans){
   if(!['water','iron','smith'].includes(p.id)||!p.type)continue;
   if(countOf(o,p.type)>=roundCount(p))continue;
   need+=(rows.get(p.type)?.cost?.stone||0);
  }
  return need;
 }
 function done(p,o,rows){
  if(p.id==='quarry')return o.resources.stone>=stoneNeed(o,rows);
  if(p.id==='retire')return !o.buildings.some(b=>b.type==='gather'&&b.active!==false);
  if(p.type)return countOf(o,p.type)>=roundCount(p);
  return false;
 }
 function actionFor(p,api,o,rows){
  if(p.id==='retire'){
   const gather=o.buildings.filter(b=>b.type==='gather'&&b.active!==false);
   for(const b of gather){
    const r=api.execute({type:'setActive',buildingId:b.id,active:false});
    if(!r.ok)return false;
   }
   return true;
  }
  if(p.id==='quarry'){
   const need=stoneNeed(o,rows);
   const outstanding=quarryBatch&&quarryBatch.until>=o.time?quarryBatch:null;
   if(outstanding)return false;
   const count=Math.ceil(Math.max(0,need-o.resources.stone)/5);
   if(count<=0)return true;
   const sites=api.clearingSites('quarry',count);
   if(!sites.length)return false;
   const r=api.execute({type:'clearCells',tool:'quarry',cells:sites.map(({x,z})=>({x,z}))});
   if(!r.ok)return false;
   quarryBatch={until:o.time+90};
   return true;
  }
  if(p.type==='plot'){
   const remaining=Math.max(0,roundCount(p)-countOf(o,'plot'));
   if(remaining<=0)return true;
   const spots=api.sites('plot',Math.min(remaining,4096));
   if(!spots.length)return false;
   const r=api.execute({type:'buildArea',building:'plot',cells:spots.map(([x,z])=>({x,z})),rot:0});
   return !!r.ok&&(r.result?.succeeded||0)>0;
  }
  if(p.type){
   const row=rows.get(p.type);
   if(!row?.allowed)return false;
   const spots=api.sites(p.type,8);
   if(!spots.length)return false;
   const spot=spots.find(s=>s[2]===0)||spots[0];
   const r=api.execute({type:'build',building:p.type,x:spot[0],z:spot[1],rot:spot[2]});
   return !!r.ok;
  }
  return false;
 }
 return {
  id:'historical-schedule',
  variant,
  plans,
  step(api){
   const o=api.observe();
   const rows=buildingRows(api);
   for(const p of plans){
    if(o.time+1e-6<p.at||ordered.has(p.id))continue;
    if(done(p,o,rows)){ordered.add(p.id);continue;}
    if(actionFor(p,api,o,rows))ordered.add(p.id);
   }
   return o;
  },
  missed(){return plans.filter(p=>!ordered.has(p.id)).map(p=>p.id);},
  ordered(){return [...ordered];}
 };
}

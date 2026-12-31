// The coach and the regression exercise the same paid, player-issued orders.
// at is a suggested time, never an automatic trigger or an unlock.
const lessonPlans=[
 {id:'forest',at:0,type:'gather',x:-3,z:-1},
 {id:'home1',at:35,type:'house',count:1,x:3,z:4},
 {id:'join1',at:120,quota:3},
 {id:'field15',at:230,type:'plot',count:15,x:-6,z:1,x2:-5,z2:3},
 {id:'home2',at:360,type:'house',count:2,x:3,z:0},
 {id:'fuel',at:365,type:'woodcutter',x:0,z:3},
 {id:'timber',at:410,type:'lumber',count:2,x:1,z:9},
 {id:'join2',at:480,quota:3},
 {id:'field20',at:605,type:'plot',count:20,x:-6,z:4,x2:-2,z2:4},
 {id:'water',at:650,type:'mill',x:6,z:4},
 {id:'home3',at:720,type:'house',count:3,x:5,z:-2},
 {id:'iron',at:740,type:'mine',x:1,z:5},
 {id:'tools',at:750},
 {id:'join3',at:840,quota:3},
 {id:'field25',at:965,type:'plot',count:25,x:-6,z:5,x2:-2,z2:5},
 {id:'home4',at:1080,type:'house',count:4,x:6,z:0},
 {id:'smith',at:1090,type:'blacksmith',x:0,z:-3},
 {id:'join4',at:1200,quota:3},
 {id:'field30',at:1320,type:'plot',count:30,x:-7,z:1,x2:-7,z2:5},
 {id:'home5',at:1440,type:'house',count:5,x:-3,z:-4},
 {id:'retire',at:1440},
 {id:'join5',at:1560,quota:3},
 {id:'far',at:650,type:'mill',x:-7,z:-10,alternative:true}
];
function lessonPlanDone(p){
 if(p.quota)return lesson.quotaYear===Math.floor(p.at/360)+1||gameTime>=p.at+60-1e-7;
 if(p.id==='tools')return lesson.order>=6;
 if(p.id==='retire')return !buildings.some(b=>b.type==='gather'&&b.active!==false);
 return buildings.filter(b=>b.type===p.type).length>=(p.count||1);
}
// Use the same row-major subset for the marker, estimate and charged order.
function lessonFieldCells(p){
 const remaining=Math.max(0,p.count-buildings.filter(b=>b.type==='plot').length);
 return plotRectangle(p,{x:p.x2,z:p.z2}).filter(t=>t.ok).slice(0,remaining);
}
function lessonOrder(id){
 const p=lessonPlans.find(t=>t.id===id);
 if(!lesson||!p||lessonPlanDone(p))return false;
 if(p.quota)return Math.floor(p.at/360)+1===year+(seasonIndex>=2?1:0)&&lessonSetQuota(p.quota);
 if(id==='tools'){setToolOrder(6);return true}
 if(id==='retire'){
  for(const b of buildings)if(b.type==='gather')b.active=false;
  return true;
 }
 if(p.type==='plot')return plantRectangle(p,{x:p.x2,z:p.z2},lessonFieldCells(p).length)>0;
 return placeBuilding(p.type,p.x,p.z,0);
}
function lessonDelayWater(delay){
 const water=lessonPlans.find(t=>t.id==='water');
 if(!lesson||lessonPlanDone(water)||gameTime>=water.at+180)return false;
 lesson.lateWater=!!delay;
 return true;
}
function lessonPending(){
 if(lesson.result)return [];
 return lessonPlans.filter(p=>!p.alternative&&!lessonPlanDone(p)&&!lesson.skipped?.[p.id])
  .map(p=>p.id==='water'&&lesson.lateWater?{...p,at:p.at+180}:p)
  .sort((a,b)=>a.at-b.at);
}

// Stop at a decision or summer settlement, without advancing a single unpaid tick.
let lessonStopAt=null,lessonStopped=false;
function lessonNextStop(){
 const future=lessonPending().filter(p=>p.at>gameTime+1e-6);
 return Math.min(...future.map(p=>p.at),gameTime+lessonSettlement().delay,1800);
}
function lessonRunToNext(){
 if(!lesson||gameTime>=1800-1e-6)return;
 lessonStopAt=lessonNextStop();
 lessonPaused=false;
}
function lessonCheckStop(){
 if(lessonStopAt===null||gameTime<lessonStopAt-1e-6)return;
 lessonStopAt=null;
 lessonPaused=true;
 lessonStopped=true;
}

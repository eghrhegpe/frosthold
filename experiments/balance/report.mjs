import fs from 'node:fs';
import {matrix,sweep} from './matrix.mjs';
import {read,exists,id,digest} from './run.mjs';
import {summary} from './metrics.mjs';
import {gameHash} from './sim.mjs';
const rows=[],labor=[],annual=[],series=[];
for(const [set,cases] of Object.entries(matrix))for(const c of cases){
 if(!exists(c)){if(process.argv.includes('--preview'))continue;throw Error('missing '+JSON.stringify(c))}
 const r=read(c),s=summary(r),name=id(c);
 const key={id:name,set,scene:c.scene,n:s.n,option:s.option,seed:c.seed??'default'};
 rows.push({...s,...key,stores:c.stores||0,firstFrost:r.annual[0].frost,firstHarvest:r.annual[0].harvest});
 if(['base','scale','actions','storage','capacity','long'].includes(set)&&!c.seed){
  for(const a of r.annual){
   const {labour,spring,details,...rest}=a;
   annual.push({...key,...rest});
   for(const [period,obj] of Object.entries({year:labour,spring,details})){
    const sum=Object.values(obj).reduce((a,b)=>a+b,0);
    for(const [state,seconds] of Object.entries(obj))labor.push({...key,year:a.year,period,state,seconds,pct:seconds*100/sum});
   }
  }
  for(const [time,pop,food,backlog,health,wood,fuel,foodIn,yearMissing] of r.trace)series.push({...key,time,pop,food,backlog,health,wood,fuel,foodIn,yearMissing});
 }
}
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
const col=(a,k)=>a.map(x=>x[k]);
const control=r=>rows.find(b=>['base','natural'].includes(b.set)&&b.seed===r.seed&&r.scene===b.scene);
const delta=(a,k,abs=false)=>mean(a.map(r=>{const d=r[k]-control(r)[k];return abs?Math.abs(d):d}));
const ranks=[],orders=[],actions=[];
for(const scene of ['starter','build']){
 const group=rows.filter(r=>r.scene===scene);
 const ranked=[];
 for(const factor of sweep(scene)){
  const a=group.filter(r=>r.factor===factor);
  if(!a.length)continue;
  const minus=a.filter(r=>r.k<1),plus=a.filter(r=>r.k>1);
  ranked.push({scene,factor,runs:a.length,absMissing:delta(a,'missing',true),minusMissing:delta(minus,'missing'),plusMissing:delta(plus,'missing'),absEmpty:delta(a,'empty',true),absDelivered:delta(a,'foodIn',true),absHarvest:delta(a,'harvest',true),absExits:delta(a,'exits',true),absEndFood:delta(a,'food',true)});
 }
 ranks.push(...ranked.sort((a,b)=>b.absMissing-a.absMissing));
 for(const shuffle of ['natural','villagers','buildings','groundLots']){
  const a=group.filter(r=>shuffle==='natural'?['base','natural'].includes(r.set):r.shuffle===shuffle);
  if(!a.length)continue;
  const res={scene,shuffle,runs:a.length,distinct:new Set(a.map(r=>[r.foodIn,r.food,r.missing,r.empty].join())).size,starved:a.filter(r=>r.missing>1e-7).length,lost:a.filter(r=>r.exits).length};
  for(const k of ['foodIn','missing','empty','firstFrost','food','shuffles']){
   res[k+'Min']=Math.min(...col(a,k));res[k+'Max']=Math.max(...col(a,k));
  }
  orders.push(res);
 }
 for(const option of new Set(group.filter(r=>r.years===5&&!r.shuffle&&!r.factor).map(r=>r.option))){
  const a=group.filter(r=>r.years===5&&!r.shuffle&&!r.factor&&r.option===option);
  const res={scene,option:option||'base',runs:a.length,starved:a.filter(r=>r.missing>1e-7).length,lost:a.filter(r=>r.exits).length};
  for(const k of ['missing','empty','foodIn','firstFrost','food','noFuel','exits','backlog','pop'])res[k]=mean(col(a,k));
  actions.push(res);
 }
}
const fmt=x=>typeof x==='number'?+x.toFixed(5):x;
for(const [name,a] of Object.entries({runs:rows,ranks,orders,actions,annual,labor,series})){
 if(!a.length)continue;
 const keys=Object.keys(a[0]);
 const csv=[keys.join(','),...a.map(r=>keys.map(k=>fmt(r[k])).join(','))].join('\n')+'\n';
 if(!process.argv.includes('--preview'))fs.writeFileSync(new URL(name+'.csv',import.meta.url),csv);
 if(process.argv.includes(name))console.log(csv);
}
console.log(rows.length,gameHash,digest);

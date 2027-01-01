// 反事实探针：把新局全部库存清零（默认新局仍有 28 木 / 86 粮 / 12 柴，仅石/工具为 0），
// 检验「真正零资源开局」是否存在启动死锁，以及不可逆损失最早发生在何时。
// 仅用于诊断，不写回生产规则、不修改配方/产率、不重录 golden。
// 用法：node experiments/zero-resource-probe.mjs [seed=2027] [variant=stocks|bare] [policy=idle|rush|chain] [until=1080] [out.json]
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';

const seed=Number(process.argv[2]??2027),variant=process.argv[3]??'stocks',policy=process.argv[4]??'rush',until=Number(process.argv[5]??1080),out=process.argv[6];
const STOCK_KEYS=['food','flour','wood','woodReserve','stone','firewood','ore','tools','leather','clothes','bread','rawGrain','breadStock'];

function zeroRaw(seed,variant){
  const {sim}=bootGame(seed);sim.save();
  const raw=JSON.parse(sim.savedRaw),r=raw.resources;
  for(const k of STOCK_KEYS)if(k in r)r[k]=0;
  for(const t of [r.foodTypes,r.nutritionRate])if(t)for(const k of Object.keys(t))t[k]=0;
  r.health=85;r.happiness=85;
  if(variant==='bare'){raw.buildings=raw.buildings.filter(b=>b.type==='hall');raw.roads=[];raw.bridges=[];raw.groundLots=[];raw.deliveries={};}
  return JSON.stringify(raw);
}

const {sim,api}=bootGame(seed,{nativeRaw:zeroRaw(seed,variant)});
const o0=api.observe();
const initial={time:o0.time,season:o0.seasonIndex,buildings:o0.buildings.map(b=>({type:b.type,x:b.x,z:b.z})),population:o0.population.count,resources:o0.resources,tools:o0.tools};

const samples=[],events=[],actions=[];let prev=null;
const note=(kind,detail)=>{const e={t:+sim.gameTime.toFixed(2),kind,detail};events.push(e);return e};
function sample(){
  const o=api.observe();
  const row={t:+o.time.toFixed(2),year:o.year,season:o.seasonIndex,pop:o.population.count,health:+o.population.health.toFixed(2),happy:+o.population.happiness.toFixed(2),food:+o.resources.food.toFixed(2),wood:+o.resources.wood.toFixed(2),stone:+o.resources.stone.toFixed(2),fuel:+o.firewood.housingStock.toFixed(2),tools:+o.tools.stock.toFixed(2),gather:o.buildings.some(b=>b.type==='gather'&&b.progress>=1),woodcutter:o.buildings.some(b=>b.type==='woodcutter'&&b.progress>=1),plots:o.buildings.filter(b=>b.type==='plot').length,sown:sim.buildings.filter(b=>b.type==='plot'&&b.sown&&b.sown.some(Boolean)).length};
  samples.push(row);
  if(prev){
    if(prev.food>0&&row.food<=0)note('food_hit_zero',{from:prev.food});
    if(prev.health>0&&row.health<=0)note('health_zero',{});
    if(row.pop<prev.pop)note('pop_drop',{from:prev.pop,to:row.pop,health:row.health,food:row.food});
    if(row.pop>prev.pop)note('pop_grow',{from:prev.pop,to:row.pop,food:row.food});
    if(row.food>0&&prev.food<=0)note('first_food',{food:row.food});
    if(row.gather&&!prev.gather)note('gather_built',{});
    if(row.woodcutter&&!prev.woodcutter)note('woodcutter_built',{});
  }
  prev=row;return {o,row};
}
function act(a,why){const r=api.execute(a);actions.push({t:+sim.gameTime.toFixed(2),a,why,ok:!!r.ok});if(!r.ok)note('action_failed',{a,why,error:r.error});return !!r.ok}
function build(type,why){
  if(type!=='plot'&&sim.buildings.some(b=>b.type===type))return false;
  const row=api.legalActions({sites:false}).actions.find(a=>a.type==='build'&&a.building===type);
  if(!row?.allowed)return false;
  const sites=api.sites(type,32).filter(p=>sim.footprintCells(type,...p).length);
  if(!sites.length)return false;
  const [x,z,rot]=sites[0];
  return act({type:'build',building:type,x,z,rot},why);
}
function pendingClear(){return (api.observe().clearing||[]).length}
function clear(tool,n,why){
  const cells=[];
  for(const t of sim.grid){
    if(!t||t.build||t.road||t.roadSite||t.type==='water')continue;
    let q;try{q=sim.clearingQuote([t],tool)}catch(e){continue}
    if(!q||!q.jobs||!q.jobs.size)continue;
    cells.push({x:t.x,z:t.z,d:Math.hypot(t.wx,t.wz),z2:t.z,x2:t.x});
  }
  cells.sort((a,b)=>a.d-b.d||a.z2-b.z2||a.x2-b.x2);
  const chosen=cells.slice(0,n).map(({x,z})=>({x,z}));
  return chosen.length?act({type:'clearCells',tool,cells:chosen},why):false;
}

sample();
while(sim.gameTime<until-1e-6){
  if(policy!=='idle'){
    const o=api.observe(),has=t=>sim.buildings.some(b=>b.type===t&&b.progress>=1),planning=t=>sim.buildings.some(b=>b.type===t&&b.progress<1);
    const plots=o.buildings.filter(b=>b.type==='plot').length;
    if(plots<9&&sim.seasonIndex===0&&!planning('plot'))build('plot','免费耕地');
    if(policy==='rush'){
      // 零库存最快首粮：t=0 一次性排满 5 棵近树，木≥10 立刻建采集小屋（不再清树以免削掉采集半径内森林）
      if(!has('gather')&&!planning('gather')){
        if(o.resources.wood>=10)build('gather','最快首粮：采集小屋');
        else if(pendingClear()<1)clear('fell',Math.max(1,Math.ceil((10-o.resources.wood)/2)),'只补足 10 木差额');
      }
    }else if(policy==='chain'){
      const order=['gather','woodcutter','granary','mine','blacksmith'],next=order.find(t=>!has(t));
      if(next){
        const cost=api.legalActions({sites:false}).actions.find(a=>a.type==='build'&&a.building===next)?.cost||{};
        const needW=cost.wood||0,needS=cost.stone||0;
        if(o.resources.wood>=needW&&o.resources.stone>=needS){build(next,'产业链：'+next)}
        else if(pendingClear()<1){
          if(o.resources.wood<needW)clear('fell',1,'凑木：'+next);
          else if(o.resources.stone<needS)clear('quarry',Math.min(3,Math.ceil((needS-o.resources.stone)/5)),'凑石：'+next);
        }
      }
    }
  }
  const step=Math.min(10,until-sim.gameTime);
  const r=api.advance(step);if(!r.ok)throw new Error('advance failed '+JSON.stringify(r));
  sample();
}
const result={seed,variant,policy,until,initial,samples,first:{food:events.find(e=>e.kind==='first_food')?.t,popDrop:events.find(e=>e.kind==='pop_drop')?.t,gather:events.find(e=>e.kind==='gather_built')?.t},events:events.filter(e=>e.kind!=='first_food'||true),actions,
  min:{food:Math.min(...samples.map(x=>x.food)),health:Math.min(...samples.map(x=>x.health)),pop:Math.min(...samples.map(x=>x.pop)),happy:Math.min(...samples.map(x=>x.happy))},end:samples[samples.length-1],
  final:{buildings:sim.buildings.map(b=>({id:b.id,type:b.type,progress:b.progress,x:b.x,z:b.z})),stone:sim.resources.stone,tools:sim.resources.tools,deliveries:{...sim.deliveries},clearing:(api.observe().clearing||[]).length}};
if(out)fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
const popDrops=events.filter(e=>e.kind==='pop_drop');
console.log(JSON.stringify({seed,variant,policy,until,firstFood:result.first.food,firstPopDrop:result.first.popDrop,popDrops:popDrops.map(e=>[e.t,e.detail.from+'->'+e.detail.to]),minPop:result.min.pop,minFood:result.min.food,minHealth:result.min.health,foodHitZero:events.filter(e=>e.kind==='food_hit_zero').map(e=>e.t),healthZero:events.filter(e=>e.kind==='health_zero').map(e=>e.t),end:result.end,failed:events.filter(e=>e.kind==='action_failed').length}));

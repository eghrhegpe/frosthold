// R10 标准难度可玩版短场景冒烟：无头运行构建后的游戏逻辑，不进入浏览器。
// 运行：node build.mjs && node experiments/r10-playable-smoke.mjs
import assert from 'node:assert/strict';
import {boot,setup} from './balance/sim.mjs';

// 1) 5 人开局（手磨默认并行、动态农事、住宅供暖），经历 720 秒四季循环。
{
  const s=boot({factor:null});
  s.seedBuild('house',-2,-3);s.seedBuild('woodcutter',4,4);s.seedBuild('mill',6,4);
  const seasonal=[];
  for(let t=0;t<720;t+=0.5){
    s.stepWorld(0.5);
    if((t+0.5)%180===0)seasonal.push(Math.round(s.resources.food));
  }
  const mid={food:+s.resources.food.toFixed(1),firewood:+s.resources.firewood.toFixed(1),pop:s.villagers.length,seasonal};
  assert.ok(seasonal.length===4&&seasonal.some(v=>v>0),'5 人开局四季循环应产出过口粮');
  assert.ok(Number.isFinite(mid.food)&&Number.isFinite(mid.firewood),'资源必须有限');
  console.log('PASS 5 人开局 720s',mid);
}

// 2) 25 人聚落（12 栋住宅、45 畦田、1 座水磨）短时 360 秒。
{
  const t0=Date.now();
  const s=boot({factor:null});
  setup(s,{scene:'scaled',n:25,option:'mill'});
  for(let t=0;t<360;t+=0.5)s.stepWorld(0.5);
  const out={food:+s.resources.food.toFixed(1),raw:+s.resources.rawGrain.toFixed(1),pop:s.villagers.length,
    houses:s.buildings.filter(b=>b.type==='house').length,plots:s.buildings.filter(b=>b.type==='plot').length,
    mill:s.buildings.filter(b=>b.type==='mill').length,ms:Date.now()-t0};
  assert.ok(out.houses===12&&out.plots===45&&out.mill===1,'聚落初始布局应建立');
  assert.ok(out.pop>=20&&out.food>0,'25 人短跑后应仍有口粮且人口未崩');
  console.log('PASS 25 人聚落 360s',out);
}

// 3) 水磨 + 手磨并行：水磨在途缓冲 24，大厅手磨在缺口时自动补位。
{
  const s=boot({factor:null});
  s.seedBuild('mill',6,4);
  s.resources.rawGrain=240;s.resources.food=20;
  for(let t=0;t<180;t+=0.5)s.stepWorld(0.5);
  const mill=s.buildings.find(b=>b.type==='mill');
  const out={food:+s.resources.food.toFixed(1),raw:+s.resources.rawGrain.toFixed(1),millGrain:+(mill?.millGrain||0).toFixed(1),
    millWorkers:s.villagers.filter(v=>v.job?.type==='mill').length,
    hallWorkers:s.villagers.filter(v=>v.job?.type==='hall').length};
  assert.ok(out.millWorkers>=1&&out.hallWorkers>=1,'水磨与手磨应同时工作');
  assert.ok(out.millGrain<=24+1e-6,'水磨在途/机内缓冲不超过 24');
  assert.ok(out.food>20,'加工后口粮应增长');
  console.log('PASS 水磨+手磨并行 180s',out);
}

console.log('R10 标准难度可玩版冒烟：3/3 通过');

// 冬季粮食加工与供暖竞争：只读体检（25 人合法存档，固定 B48+F24；不改任何调度/生产规则）
// 用法：node experiments/winter-fuel-gate/winter-diagnose.mjs [save.json]
// 输出：默认写到 experiments/fixtures/winter-fuel-gate/winter-diagnose-<SUFFIX>[-default].json
// 环境变量：FROSTHOLD_HEAD（仓库根，默认脚本所在仓库）、OUT_DIR（输出目录）、SEED、SUFFIX、NOPATCH=1
// 依赖：先运行 node build.mjs（GameAPI 加载构建产物 frosthold-threejs.html）
import fs from 'node:fs';
import path from 'node:path';
const HERE = import.meta.dirname;
const REPO = process.env.FROSTHOLD_HEAD || path.resolve(HERE, '../..');
const OUT_DIR = process.env.OUT_DIR || path.resolve(HERE, '../fixtures/winter-fuel-gate');
const SAVE = process.argv[2] || path.resolve(HERE, '../fixtures/winter-fuel-gate/pop25-legal-save-3240.json');
const NOPATCH = process.env.NOPATCH === '1';
const CFG = NOPATCH ? { nopatch: 1 } : { breadTarget: 48, flourBuffer: 24 };

const PATCH = `
globalThis.__EXP = ${JSON.stringify(CFG)};
globalThis.__EXP_ON = false;
globalThis.__NOPATCH = ${NOPATCH};
(function(){
  if(!globalThis.__NOPATCH){
  // 与 J0/K0 完全相同的固定 B48+F24 目标覆盖（只用于控制实验变量）
  const origTarget = flourBufferTarget;
  flourBufferTarget = function(){
    if(!globalThis.__EXP_ON) return origTarget();
    if(!activeBakeryExists()) return 0;
    const committed = flourCommitted();
    if(typeof winterBakeryCanBake==='function' && seasonIndex===3 && !winterBakeryCanBake()) return committed;
    const F = globalThis.__EXP.flourBuffer;
    const stock = Math.max(0, Number(resources.flour)||0);
    if(stock >= F - 1e-9) return committed;
    return committed + (F - stock);
  };
  const origPB = productionBakeryTarget;
  productionBakeryTarget = function(){
    if(!globalThis.__EXP_ON) return origPB();
    const bread = Math.max(0, Number(resources.foodTypes?.bread)||0);
    return { stock: bread, pending: bakeryPendingBread(), target: Math.min(foodCap(), globalThis.__EXP.breadTarget), flour: p2.flour.total(), bread };
  };
  const origStopped = productionJobStopped;
  productionJobStopped = function(b, query=null){
    if(!globalThis.__EXP_ON || !b || b.type!=='bakery') return origStopped(b, query);
    const bread = (resources.foodTypes?.bread||0) + bakeryPendingBread();
    const {flour, firewood} = buildingDefs.bakery.recipe.inputs;
    return bread >= globalThis.__EXP.breadTarget - 1e-7 || !buildingInputReady(b,'flour',flour) || !buildingInputReady(b,'firewood',firewood) || !bakeryFuelReady(b, productionTargets('firewood',query).firewood.target);
  };
  }
  const num = x => Number.isFinite(Number(x)) ? Number(x) : 0;
  function groundSummary(){
    const s={};
    for(const l of groundLots){
      if(!l) continue;
      const k=l.kind||('food:'+l.foodKind)||'unknown';
      const o=s[k]||(s[k]={amount:0,unbound:0,toHouse:0,toBakery:0,toMill:0,toOther:0,n:0});
      const a=num(l.amount); o.amount+=a; o.n++;
      if(l.mill) o.toMill+=a;
      else if(!l.dest) o.unbound+=a;
      else if(l.dest.type==='bakery') o.toBakery+=a;
      else if(typeof isResidentialHeatBuilding==='function'&&isResidentialHeatBuilding(l.dest)) o.toHouse+=a;
      else o.toOther+=a;
    }
    return s;
  }
  function laborCensus(){
    const work={}, states={}, carry={};
    let idle=0, ready=0;
    for(const v of villagers){
      const st=v.state||'?'; states[st]=(states[st]||0)+1;
      if(st==='idle') idle++;
      const c=v.carry;
      if(c && num(v.carryAmount)>0) carry[c]=(carry[c]||0)+1;
      if(st==='working' && v.job){ const k=isField(v.job)?'farm':v.job.type; work[k]=(work[k]||0)+1; }
      if(!(v.readyAt>gameTime)) ready++;
    }
    return {work,states,idle,ready,carry};
  }
  function bakeryState(bk){
    if(!bk) return {exists:false};
    const {flour:needF, firewood:needFw} = buildingDefs.bakery.recipe.inputs;
    const localFlour=num(bk.inputs?.flour), localFw=num(bk.inputs?.firewood);
    const incomingFw=buildingInputIncoming(bk,'firewood'), incomingF=json1(bk,'flour');
    const bread=num(resources.foodTypes?.bread), pending=bakeryPendingBread();
    const target=globalThis.__NOPATCH ? productionBakeryTarget().target : globalThis.__EXP.breadTarget;
    const reserve=fuelCoverTarget();
    const reserveGate=typeof fuelReserveGate==='function'?fuelReserveGate():reserve;
    const housing=firewoodHousingStock();
    const fuelReady=bakeryFuelReady(bk);
    const held = globalThis.__NOPATCH ? (readyGrainFood()+pending) : (bread+pending);
    const targetMet = held >= target-1e-7;
    let lim=1, lf={}; try{ lim=jobLimit(bk, lf, {}); }catch(e){}
    const openNow = productionJobOpen(bk, null, {});
    const reason = targetMet ? 'targetMet'
      : !bakeryHasFoodRoom() ? 'outputFull'
      : localFlour < needF ? 'noLocalFlour'
      : localFw < needFw ? 'noLocalFirewood'
      : !fuelReady ? 'fuelReserveLock'
      : (!openNow || lim<=0) ? ('jobClosed:'+(lf.code||'limit'))
      : 'open';
    return {exists:true,id:bk.id,active:bk.active!==false,localFlour,localFw,incomingFw,incomingF:incomingF,
      roomFw:buildingInputRoom(bk,'firewood'),roomF:buildingInputRoom(bk,'flour'),
      bread,pending,breadHeld:bread+pending,target,reserve,reserveGate,housing,fuelReady,
      inputReadyFlour:localFlour>=needF, inputReadyFw:localFw>=needFw,
      foodRoom:bakeryHasFoodRoom(), stopped:productionJobStopped(bk), openNow, lim, limitCode:lf.code||null, targetMet, reason,
      workers:(bk.workers||[]).length, working:(bk.workers||[]).filter(w=>w&&w.state==='working').length,
      crewIds:(bk.workers||[]).map(w=>w&&w.id)};
    function json1(bb,key){
      const e=buildingInputEntry(bb,key); if(!e) return 0;
      return buildingInputIncoming(bb,key);
    }
  }
  function millState(m){
    if(!m) return {exists:false};
    let f={}; let lim=1;
    try{ lim=jobLimit(m,f,{}); }catch(e){}
    const stock=num(resources.flour);
    const committed=flourCommitted();
    const target=flourBufferTarget();
    const rawAvail=millableGrain();
    const enough=(typeof globalThis.__EXP.flourBuffer==='number' && globalThis.__NOPATCH!==true) ? stock>=globalThis.__EXP.flourBuffer-1e-9 : committed>=target-1e-9;
    const reason = enough ? 'bufferStockFull'
      : rawAvail<=1e-9 ? 'noMillableGrain'
      : committed>=target-1e-9 ? 'committedFull'
      : lim<=0 ? ('jobLimit:'+(f.code||'0'))
      : 'open';
    return {exists:true,id:m.id,millGrain:num(m.millGrain),workers:(m.workers||[]).length,
      working:(m.workers||[]).filter(w=>w&&w.state==='working').length,lim,limitCode:f.code||null,
      stock,committed,target,rawAvail,millGrainPipeline:millGrainPipeline(),reason};
  }
  function woodcutterState(){
    const ws=buildings.filter(b=>b&&b.type==='woodcutter'&&b.progress>=1&&!b.removed);
    let hed=0,reserve=0,need=0,localWood=0,inWood=0,workers=0,working=0,limSum=0,reached=0;
    for(const b of ws){
      const f={}; let lim=1; try{lim=jobLimit(b,f,{});}catch(e){}
      try{stockReached(b,f);}catch(e){}
      workers+=(b.workers||[]).length; working+=(b.workers||[]).filter(w=>w&&w.state==='working').length;
      limSum+=lim; if(f.reached) reached++;
      localWood+=num(b.inputs?.wood); inWood+=buildingInputIncoming(b,'wood');
      try{ need+=woodcutterOrderNeed(b); }catch(e){}
    }
    return {n:ws.length,workers,working,limSum,reached,localWood,inWood,
      stock:heatingFuelSupply(),target:woodcutterAutoStopTarget(),
      cover:fuelCoverTarget(),gate:typeof fuelReserveGate==='function'?fuelReserveGate():fuelCoverTarget(),procReserve:firewoodProcessingReserve(),orderNeed:need,
      globalWood:num(resources.wood)};
  }
  GameAPI.__diag = {
    enable(){ globalThis.__EXP_ON=true; return true; },
    snap(tag){
      const bks=buildings.filter(b=>b&&b.type==='bakery'&&b.progress>=1&&!b.removed);
      const ms=buildings.filter(b=>b&&b.type==='mill'&&b.progress>=1&&!b.removed);
      const bk=bks[0]||null, m=ms[0]||null;
      const resList=buildings.filter(b=>b&&!b.removed&&b.progress>=1&&typeof isResidentialHeatBuilding==='function'&&isResidentialHeatBuilding(b));
      let houseRate=0,houseLocal=0,houseOcc=0,houseN=0,inHouse=0;
      const houses=[];
      for(const b of resList){
        const r=buildingHeatRate(b);
        if(r>0){ houseN++; houseRate+=r; houseOcc+=b.occupants||0; }
        houseLocal+=num(b.inputs?.firewood);
        if(b.type==='house'||b.type==='stoneHouse') inHouse+=b.occupants||0;
        if(b.type==='house'||b.type==='stoneHouse'||b.type==='hall'||b.type==='dorm')
          houses.push({id:b.id,type:b.type,occ:b.occupants||0,local:+num(b.inputs?.firewood).toFixed(2),rate:+(r||0).toFixed(4)});
      }
      const gs=groundSummary();
      const heatRate=housingHeatRate(), heatMult=housingHeatMultiplier();
      const remain=Math.max(0,90-seasonTime);
      const labor=laborCensus();
      const foodTypes={...resources.foodTypes};
      return {
        tag, t:+gameTime.toFixed(2), seasonIndex, seasonTime:+seasonTime.toFixed(2), remain:+remain.toFixed(1),
        year:typeof year==='number'?year:null,
        pop:villagers.length, housed:houseOcc, homeless:Math.max(0,villagers.length-houseOcc),
        foodCap:typeof foodCap==='function'?foodCap():null,
        grain:num(resources.foodTypes?.grain), bread:num(resources.foodTypes?.bread),
        veg:num(resources.foodTypes?.vegetable), protein:num(resources.foodTypes?.protein), fruit:num(resources.foodTypes?.fruit),
        food:num(resources.food), foodTypes,
        flourStock:num(resources.flour), flourLocalTotal:buildingInputTotal('flour'), pendingFlour:pendingFlourAmount(),
        readyGrainFood:readyGrainFood(), readyFoodReserve:readyFoodReserve(), millable:millableGrain(),
        flourCommitted:flourCommitted(), flourBufferTarget:flourBufferTarget(), millGrainPipeline:millGrainPipeline(),
        firewoodGlobal:num(resources.firewood), firewoodTotalPhysical:fuelStockIncludingTransit(),
        firewoodBuildings:buildingInputTotal('firewood'), firewoodHousingStock:firewoodHousingStock(),
        heatingSupply:heatingFuelSupply(), fuelCoverTarget:fuelCoverTarget(),
        fuelReserveGate:typeof fuelReserveGate==='function'?fuelReserveGate():fuelCoverTarget(), firewoodProcessingReserve:firewoodProcessingReserve(),
        wood:num(resources.wood), stone:num(resources.stone), tools:num(resources.tools), ore:num(resources.ore),
        toolWear:num(resources.toolWear), clothes:num(resources.clothes), baked:num(resources.breadBaked),
        flourUsed:num(resources.flourUsed), bakeryFuelUsed:num(resources.bakeryFuelUsed),
        woodcutProduced:typeof resources.firewoodProduced==='number'?resources.firewoodProduced:null,
        firewoodBurnedHouse:typeof resources.firewoodBurned==='number'?resources.firewoodBurned:null,
        heatRate:+heatRate.toFixed(5), heatMult:+heatMult.toFixed(3),
        winterNeedTotal:+(heatRate*heatMult*90).toFixed(2), winterNeedRemain:+(heatRate*heatMult*remain).toFixed(2),
        houses, houseRate:+houseRate.toFixed(5), houseLocal:+houseLocal.toFixed(2), houseCount:houseN,
        ground:gs,
        bakery:bakeryState(bk), mill:millState(m), woodcutter:woodcutterState(),
        labor,
        sites:buildings.filter(b=>b&&!b.removed&&b.progress<1).length
      };
    }
  };
})();
`;

const { bootGame } = await import(REPO + '/experiments/game-api.mjs');
const SEED = Number(process.env.SEED || 2027);
const h = bootGame(SEED, { challenge: true, tutorial: false, nativeRaw: fs.readFileSync(SAVE, 'utf8'), experimentPatch: PATCH });
const { api, sim } = h;
const D = api.__diag;
const o0 = api.observe();
const t0 = sim.gameTime;
D.enable();

// 春→秋：只做 1s 粗采样（观察进入冬季前的库存/人口轨迹）
const coarse = [D.snap('coarse')];
while (sim.gameTime < t0 + 270 - 1e-9) {
  const dt = Math.min(1, t0 + 270 - sim.gameTime);
  const r = api.advance(dt); if (!r.ok) { console.log('advance fail', r.error); process.exit(1); }
  if (coarse.length===0 || sim.gameTime - coarse[coarse.length-1].t >= 0.999) coarse.push(D.snap('coarse'));
}
// 冬：0.5s 细采样
const winter = [D.snap('winter')];
for (let i = 0; i < 180; i++) {
  const r = api.advance(0.5); if (!r.ok) { console.log('advance fail', r.error); break; }
  winter.push(D.snap('winter'));
}
const SUF = process.env.SUFFIX || '25';
fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT = path.join(OUT_DIR, 'winter-diagnose-' + SUF + (NOPATCH ? '-default' : '') + '.json');
fs.writeFileSync(OUT, JSON.stringify({ cfg: CFG, save: path.basename(SAVE), t0, coarse, winter }));

// ---------- 控制台摘要 ----------
const W = winter, A = W[0], B = W[W.length - 1];
console.log(`archive: year ${A.year}, t ${A.t} → ${B.t} (winter 90s), pop ${A.pop} → ${B.pop}, housed ${A.housed} → ${B.housed}, foodCap ${A.foodCap}`);
console.log(`winter start (t=${A.t}): firewood global=${A.firewoodGlobal.toFixed(1)} total=${A.firewoodTotalPhysical.toFixed(1)} housingPool=${A.firewoodHousingStock.toFixed(1)} heatingSupply=${A.heatingSupply.toFixed(1)} coverTarget=${A.fuelCoverTarget.toFixed(2)} reserve=${A.firewoodProcessingReserve.toFixed(1)} | houses ${A.houseCount} local=${A.houseLocal.toFixed(1)} rate=${A.heatRate} needWinter=${A.winterNeedTotal} | grain=${A.grain.toFixed(1)} flour=${A.flourStock.toFixed(1)}+${A.flourLocalTotal.toFixed(1)}+${A.pendingFlour.toFixed(1)} bread=${A.bread.toFixed(1)} ready=${A.readyGrainFood.toFixed(1)} | bakery: ${JSON.stringify(A.bakery)} | mill: ${JSON.stringify(A.mill)}`);
console.log(`winter end: grain=${B.grain.toFixed(1)} flour=${B.flourStock.toFixed(1)} localF=${B.bakery.localFlour} bread=${B.bread.toFixed(1)} bakedΔ=${(B.baked-A.baked).toFixed(0)} flourUsedΔ=${(B.flourUsed-A.flourUsed).toFixed(0)} bakeryFuelUsedΔ=${(B.bakeryFuelUsed-A.bakeryFuelUsed).toFixed(1)} food=${B.food.toFixed(1)} | firewood global=${B.firewoodGlobal.toFixed(1)} total=${B.firewoodTotalPhysical.toFixed(1)} housingPool=${B.firewoodHousingStock.toFixed(1)} | wood=${B.wood.toFixed(1)}`);

// 冬季时间线：每 5 秒
console.log('\n== 冬季时间线（每 5s） ==');
console.log('t     pop 粮→  粉(库/楼) 包   即食  | 柴: 全局/总/池 储备门槛 缺口  | 房内柴  | 面包房: 理/工 本地粉/柴 开?  | 水磨: 工 grain 粉Target | 劈柴场 工/岗 目标 reached | 在途柴→房/→包 无主柴');
for(const s of W){
  if(Math.abs((s.t - A.t) % 5) > 0.01 && s !== W[W.length-1]) continue;
  const fw=s.ground.firewood||{amount:0};
  const inHouse=(fw.toHouse||0), toBk=(fw.toBakery||0), unbound=(fw.unbound||0);
  console.log(`${(s.t-A.t).toFixed(0).padStart(3)} ${String(s.pop).padStart(2)}  ${s.grain.toFixed(0).padStart(3)}→ ${s.flourStock.toFixed(1).padStart(4)}/${s.flourLocalTotal.toFixed(1).padStart(3)} ${s.bread.toFixed(0).padStart(3)} ${s.readyGrainFood.toFixed(0).padStart(4)} | ${s.firewoodGlobal.toFixed(1).padStart(4)}/${s.firewoodTotalPhysical.toFixed(1).padStart(4)}/${s.firewoodHousingStock.toFixed(1).padStart(4)} ${s.fuelCoverTarget.toFixed(1).padStart(4)} ${(s.firewoodHousingStock-s.fuelCoverTarget).toFixed(1).padStart(5)} | ${s.houseLocal.toFixed(1).padStart(4)} | ${s.bakery.reason.padEnd(16)} ${s.bakery.working}/${s.bakery.workers} 本地 ${s.bakery.localFlour.toFixed(1)}/${s.bakery.localFw.toFixed(0)} | ${s.mill.working}/${s.mill.workers} mg${s.mill.millGrain.toFixed(0)} ${s.mill.reason.padEnd(16)} | ${s.woodcutter.working}/${s.woodcutter.workers} ${s.woodcutter.stock.toFixed(1)}/${s.woodcutter.target.toFixed(1)} | ${inHouse.toFixed(1)}/${toBk.toFixed(1)}/${unbound.toFixed(1)}`);
}

// 冬季汇总：状态时长、劳动时间
const dur = {};
for(const s of W) dur[s.bakery.reason]=(dur[s.bakery.reason]||0)+0.5;
console.log('\n== 冬季面包房阻塞原因时长(秒) ==', dur);
const mdur = {};
for(const s of W){ const r=s.mill.reason.replace(/jobLimit:.*/,'jobLimit'); mdur[r]=(mdur[r]||0)+0.5; }
console.log('== 冬季水磨状态时长(秒) ==', mdur);
const wd = {}; let bakeWork=0, millWork=0, wcWork=0, wcOpen=0, bOpen=0, mOpen=0;
let carryFirewoodSec=0, carryFlourSec=0, carryOtherSec=0, carryGrainSec=0, idleSec=0;
let fuelGapSec=0, bakeryOpenBakeSec=0, bakeryOpenNoCrewSec=0, bakeryFuelLockSec=0, bakeryNoLocalFwSec=0, bakeryNoLocalFlourSec=0;
const laborWork={}; const carryByKind={};
for(const s of W){
  for(const [k,v] of Object.entries(s.labor.work)){ laborWork[k]=(laborWork[k]||0); }
  const wc=s.labor.work.woodcutter||0, bw=s.labor.work.bakery||0, mw=s.labor.work.mill||0;
  for(const [k,v] of Object.entries(s.labor.work)){ wd[k]=(wd[k]||0)+v*0.5; }
  bakeWork+=bw*0.5; millWork+=mw*0.5; wcWork+=wc*0.5;
  idleSec+=s.labor.idle*0.5;
  for(const [k,v] of Object.entries(s.labor.carry)) carryByKind[k]=(carryByKind[k]||0)+v*0.5;
  const fw=s.labor.carry.firewood||0; const fl=s.labor.carry.flour||0; const gr=s.labor.carry.grain||0;
  carryFirewoodSec+=fw*0.5; carryFlourSec+=fl*0.5; carryGrainSec+=gr*0.5;
  if(s.firewoodHousingStock < s.fuelCoverTarget-1e-9) fuelGapSec+=0.5;
  if(s.bakery.reason==='fuelReserveLock'||s.bakery.reason==='open') fuelGapSec+=0; // counted below
  if(s.bakery.reason==='fuelReserveLock') bakeryFuelLockSec+=0.5;
  if(s.bakery.reason==='noLocalFirewood') bakeryNoLocalFwSec+=0.5;
  if(s.bakery.reason==='noLocalFlour') bakeryNoLocalFlourSec+=0.5;
  if(s.bakery.reason==='open'&&s.bakery.workers===0) bakeryOpenNoCrewSec+=0.5;
  if(s.bakery.reason==='open'&&s.bakery.working>0) bakeryOpenBakeSec+=0.5;
  if(s.mill.workers>0&&s.mill.reason.startsWith('open')) mOpen+=0.5;
  if(s.bakery.reason==='open') bOpen+=0.5;
}
console.log('== 冬季劳动时间(人秒) ==', Object.fromEntries(Object.entries(wd).map(([k,v])=>[k,+v.toFixed(1)])));
console.log(`  其中 工人数: ${A.pop} 总可用; 空闲人秒 ${idleSec.toFixed(0)}; 搬运携带人秒 ${JSON.stringify(Object.fromEntries(Object.entries(carryByKind).map(([k,v])=>[k,+v.toFixed(0)])))}`);
console.log(`  面包房: open ${bOpen}s, 其中烘焙中 ${bakeryOpenBakeSec}s, open无工 ${bakeryOpenNoCrewSec}s; fuelReserveLock ${bakeryFuelLockSec}s; 本地无柴 ${bakeryNoLocalFwSec}s; 本地无粉 ${bakeryNoLocalFlourSec}s; 供暖池<门槛 总时长 ${fuelGapSec.toFixed(0)}s`);
console.log('  冬季水磨加工: 面粉库存', A.flourStock.toFixed(1), '→', B.flourStock.toFixed(1), '; 面粉楼内库存', A.flourLocalTotal.toFixed(1), '→', B.flourLocalTotal.toFixed(1), '; 磨工工时', millWork.toFixed(0), 's; 烘焙工时', bakeWork.toFixed(0), 's; 劈柴工时', wcWork.toFixed(0), 's');
console.log('  冬季即食口粮: ', A.food.toFixed(1), '→', B.food.toFixed(1), '; 原粮', A.grain.toFixed(1),'→',B.grain.toFixed(1), '; 面包', A.bread.toFixed(1),'→',B.bread.toFixed(1), '; 面粉', A.flourStock.toFixed(1)+A.flourLocalTotal.toFixed(1),'→',(B.flourStock+B.flourLocalTotal).toFixed(1));
const wc0=A.woodcutter, wc1=B.woodcutter;
console.log('  劈柴场: start stock/target', wc0.stock.toFixed(1),'/',wc0.target.toFixed(1),'reached',wc0.reached,'orderNeed',wc0.orderNeed.toFixed(1),'→ end stock/target', wc1.stock.toFixed(1),'/',wc1.target.toFixed(1),'reached',wc1.reached,'orderNeed',wc1.orderNeed.toFixed(1),'| global wood', A.wood.toFixed(1),'→',B.wood.toFixed(1));
// 之前春夏秋概览
const c0=coarse[0], c1=coarse[coarse.length-1];
console.log('\n== 春→秋概览 ==');
console.log(`t=${c0.t} pop=${c0.pop} 粮${c0.grain.toFixed(0)} 粉${c0.flourStock.toFixed(0)} 包${c0.bread.toFixed(0)} 即食${c0.food.toFixed(0)} 柴${c0.firewoodTotalPhysical.toFixed(1)} 木${c0.wood.toFixed(0)} 工具${c0.tools.toFixed(0)}`);
console.log(`t=${c1.t} pop=${c1.pop} 粮${c1.grain.toFixed(0)} 粉${c1.flourStock.toFixed(0)} 包${c1.bread.toFixed(0)} 即食${c1.food.toFixed(0)} 柴${c1.firewoodTotalPhysical.toFixed(1)} 木${c1.wood.toFixed(0)} 工具${c1.tools.toFixed(0)} | 全年 baked ${c1.baked.toFixed(0)} flourUsed ${c1.flourUsed.toFixed(0)} wood ${c1.wood.toFixed(0)}→${B.wood.toFixed(0)}`);
console.log('houses@winterStart:', JSON.stringify(A.houses));
console.log('ground@winterStart:', JSON.stringify(A.ground));
console.log('ground@winterEnd:', JSON.stringify(B.ground));

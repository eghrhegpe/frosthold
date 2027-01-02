// Historical/scenario-specific GameAPI policy, extracted from autonomous-5-11.mjs.
// Preserved for its existing mechanism and tool-chain experiments, not current default growth.
// Optional sustainable mode adds resource-chain/season guards; old defaults are unchanged.
const round=(v,d=1)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
function buildingsOf(o, type) { return o.buildings.filter(b => b.type === type); }
function completeOf(o, type) { return o.buildings.filter(b => b.type === type && b.complete && b.active !== false).length; }
function pendingOf(o, type) { return o.buildings.filter(b => b.type === type && !b.complete).length; }

export function makeAgent(api, policy, horizon) {
  const log = [];
  const notes = [];
  const noteAt = {};
  const note = (key, reason) => {
    const t = api.observe().time;
    if (t - (noteAt[key] ?? -1e9) < 120) return;
    noteAt[key] = t;
    notes.push({ t: round(t), reason });
  };
  let legalCacheTime = null, legalCache = null;
  const act = (action, reason) => {
    const before=policy.sustainable?api.observe():null;
    const r = api.execute(action);
    // Reservations and management state may change before the clock advances.
    if (r.ok) { legalCache = null; legalCacheTime = null; }
    const o = api.observe();
    log.push({ t: round(o.time), action, ok: r.ok, error: r.error || '', reason, pop: o.population.count, food: o.resources.food, wood: o.resources.wood });
    if(policy.sustainable)Object.assign(log.at(-1),{receipt:r,before:{food:before.resources.food,wood:before.resources.wood,stone:before.resources.stone,pop:before.population.count}});
    return r.ok;
  };
  function legalActionsCached() {
    const t = api.observe().time;
    if (!legalCache || legalCacheTime !== t) {
      legalCacheTime = t;
      legalCache = api.legalActions({ sites: false }).actions;
    }
    return legalCache;
  }
  function legalBuild(type) {
    return legalActionsCached().find(a => a.type === 'build' && a.building === type) || null;
  }
  function tryBuild(type, reasonPrefix) {
    const b = legalBuild(type);
    if (!b || !b.allowed) return false;
    const spots = api.sites(type, policy.sustainable&&type==='gather'?24:1);
    if(policy.sustainable&&type==='gather'){
      const o=api.observe(), existing=buildingsOf(o,'gather');
      const ranked=spots.map(p=>({p,capacity:api.explain({building:'gather',x:p[0],z:p[1],rot:p[2]}).building?.forage?.seasonCapacity||0,
        separate:existing.every(b=>Math.hypot(b.x-p[0],b.z-p[1])>=6)})).sort((a,b)=>Number(b.separate)-Number(a.separate)||b.capacity-a.capacity);
      if(ranked.length)spots.splice(0,spots.length,...ranked.map(r=>r.p));
    }
    if (!spots.length) return false;
    const [x, z, rot] = spots[0];
    return act({ type: 'build', building: type, x, z, rot }, `${reasonPrefix}（${b.label} ${b.cost.wood || 0}木${b.cost.stone ? ' ' + b.cost.stone + '石' : ''}；选址 ${x},${z}）`);
  }
  const cleared=new Set();let nextClear=0;
  function clear(tool,count,o){
    if(o.time<nextClear||count<=0)return false;
    const all=api.clearingSites(tool,64);
    // clearingSites uses grid indices; the true fixed default map is 22x22.
    // Keep manual wood sources away from existing forestry/gather footprints.
    const protectedHuts=o.buildings.filter(b=>['gather','lumber','hunter'].includes(b.type));
    const candidates=all.filter(c=>!cleared.has(c.x+','+c.z)&&(tool!=='fell'||
      protectedHuts.every(b=>Math.hypot(c.x-10.5-b.x,c.z-10.5-b.z)>5.3)));
    const cells=candidates.slice(0,count).map(({x,z})=>({x,z}));
    if(!cells.length)return false;
    if(!act({type:'clearCells',tool,cells},tool==='quarry'?'下一合法产业缺石，先做少量实物采石':'下一工程缺木，只清理采集/护林圈外地块'))return false;
    for(const c of cells)cleared.add(c.x+','+c.z);
    nextClear=o.time+45;return true;
  }
  function sustainableStep(o,{gatherDone,woodDone,plots,foodSafe,fireRisk}){
    const pending=o.buildings.some(b=>!b.complete);
    const food=o.resources.food,pop=o.population.count,season=o.seasonIndex;
    const demand=o.needs.annualFoodDemand,secure=o.needs.foodOutlook.safe&&food>=Math.max(42,demand*.7);
    const fuel=o.firewood.housingStock,targetFuel=o.firewood.winterTarget;
    const cutter=o.buildings.find(b=>b.type==='woodcutter'&&b.complete&&b.active);
    if(!gatherDone||!woodDone){note('starter','等待口粮/取暖来源完工');return false;}
    if(cutter&&o.firewood.shortfall>2&&season===3&&cutter.priority<3)
      return act({type:'setPriority',buildingId:cutter.id,priority:3},'冬季住宅实际供货紧张，优先劈柴');
    if(pending){note('pending','等待真实工地完工，保留现有生产劳力');return false;}
    // Spring sowing must precede maturity; expand only if forecast needs it or before planned growth.
    const targetPlots=Math.min(policy.maxPlots,Math.ceil(Math.max(demand,policy.targetPopulation*8.01)/6)+3);
    if(season===0&&plots<targetPlots&&o.labor.idle>=1&&(o.resources.food<demand*2||pop<policy.targetPopulation)){
      if(tryBuild('plot','春播窗口内预留足量田地，不把秋冬临时加田当本季粮'))return true;
    }
    if(!secure&&gatherDone<2&&o.resources.wood>=10&&o.labor.idle>=1){
      if(tryBuild('gather','粮食预测不足，选另一具实际林食额度的位置'))return true;
    }
    if(o.storage.utilization>=policy.granaryUtil&&tryBuild('granary','实际仓容紧张，补仓后再扩田'))return true;
    if(!secure||season===3&&fuel<targetFuel*.45){note('risk','暂停扩房与重工业，先留口粮和冬储');return false;}
    // Tool chain driven by the current missing building and legal material costs, not time.
    const next=!buildingsOf(o,'mine').length?'mine':!buildingsOf(o,'blacksmith').length?'blacksmith':null;
    if(next){
      const row=legalBuild(next),cost=row?.cost||{};
      if(row?.allowed&&tryBuild(next,'口粮安全，补齐当前缺失的工具产业链'))return true;
      if(o.resources.stone<(cost.stone||0)&&o.labor.idle>=1&&clear('quarry',Math.min(2,Math.ceil(((cost.stone||0)-o.resources.stone)/5)),o))return true;
      if(o.resources.wood<(cost.wood||0)&&o.labor.idle>=1&&clear('fell',1,o))return true;
      note('industry','工具产业等待合法选址/实际材料交付');return false;
    }
    // Renewable timber remains the default. Add a second forestry building only when wood reserve is constrained;
    // do not cut the protected gather range to hide a shortage.
    if(o.resources.wood<18&&buildingsOf(o,'lumber').length<2&&o.labor.idle>=2&&tryBuild('lumber','补长期木材再生与生产空间'))return true;
    if(pop<policy.targetPopulation&&pop>=o.population.cap-1&&o.tools.stock>0&&foodSafe&&season<2){
      const nextFuel=targetFuel+4; // conservative reserve before one extra normal house
      if(cutter&&fuel<nextFuel){
        const want=Math.ceil(nextFuel);
        if(cutter.stopAt!==want)return act({type:'setStopAt',buildingId:cutter.id,value:want},'扩屋前先预留新增住宅冬柴');
      }else if(tryBuild('house','人口接近现有容量、已造出工具、粮食预测与新增冬柴安全'))return true;
    }
    if(o.resources.wood<20&&o.labor.idle>=1&&clear('fell',1,o))return true;
    note('steady','现有供给与目标优先，等待实际生产/入库');return false;
  }
  function step() {
    const o = api.observe();
    const t = o.time;
    if (t >= horizon - 1e-6) return false;
    const ex = api.explain();
    const fireRisk = o.firewood.shortfall > 1e-6;
    const foodSafe = o.needs.foodOutlook.safe && o.resources.food >= policy.houseMinFood;
    const foodCover = o.needs.foodCoverageSeconds ?? 0;
    const plots = buildingsOf(o, 'plot').length;
    const gatherDone = completeOf(o, 'gather');
    const woodDone = completeOf(o, 'woodcutter');
    const housesDone = completeOf(o, 'house');
    const housesPending = pendingOf(o, 'house');

    // 1) 先把非季节口粮和冬季木柴来源立起来：按当前缺口决定，不写死顺序。
    if (gatherDone === 0 && pendingOf(o, 'gather') === 0 && (woodDone > 0 || o.resources.wood >= 10)) {
      if (tryBuild('gather', `口粮年需求 ${round(o.needs.annualFoodDemand)}、现库存 ${round(o.resources.food)}，且无已完工采集小屋：先补非季节口粮来源`)) return true;
    }
    if (woodDone === 0 && pendingOf(o, 'woodcutter') === 0 && (gatherDone > 0 || o.resources.wood >= 15)) {
      if (tryBuild('woodcutter', `冬季木柴目标 ${round(o.firewood.winterTarget)}、现库存 ${round(o.firewood.housingStock)}，且无已完工劈柴场：先补木柴来源`)) return true;
    }

    // Sustainable policy: one currently legal action per observation. No fixed construction schedule.
    // A cooldown prevents duplicate clearing while the player-visible queued cells are in transit.
    if(policy.sustainable)return sustainableStep(o,{gatherDone,woodDone,plots,foodSafe,fireRisk});
    // 2) 扩房：只有口粮展望安全、木柴不紧缺、没有在途民居时才扩张。
    const maxHouses = policy.maxHouses ?? 2;
    if (housesDone + housesPending < maxHouses && housesPending === 0) {
      const nearlyFull = o.population.count >= o.population.cap - 1 || housesDone >= 1;
      const needHouse = o.population.count < 11 && (o.population.count >= o.population.cap - 1 || (housesDone === 1 && o.population.count >= (policy.house2Pop ?? 7)));
      if (gatherDone > 0 && woodDone > 0 && nearlyFull && needHouse) {
        if (!foodSafe) note('house_food', `暂缓扩建：口粮展望${o.needs.foodOutlook.safe ? '安全' : '不安全'}（预测最低 ${round(o.needs.foodOutlook.minStock)}）、库存 ${round(o.resources.food)}，低于扩房门槛 ${policy.houseMinFood}`);
        else if (fireRisk) note('house_fire', `暂缓扩建：木柴 ${round(o.firewood.housingStock)} 低于冬季目标 ${round(o.firewood.winterTarget)}`);
        else if (tryBuild('house', `人口 ${o.population.count}/${o.population.cap}、口粮展望安全（${round(o.needs.foodOutlook.minStock)} 最低）、木柴覆盖 ${round(o.firewood.coverage)} 倍：可扩房`)) return true;
      }
    }

    // 3) 仓容：粮食余量接近上限且粮仓已解锁时才扩仓。
    const hasGranaryPending = pendingOf(o, 'granary') + pendingOf(o, 'barn') > 0;
    if (o.storage.utilization >= policy.granaryUtil) {
      const g = legalBuild('granary');
      if (g?.allowed && hasGranaryPending === 0) {
        if (tryBuild('granary', `食物仓容利用 ${Math.round(o.storage.utilization * 100)}%，接近满仓：提前扩仓`)) return true;
      } else if (!g?.allowed) note('granary_wait', `仓容利用 ${Math.round(o.storage.utilization * 100)}% 但暂不能扩仓：${g?.blockReason || g?.shortage || '条件不足'}`);
    }

    // 4) 口粮余量变薄或进入 8 人后，用空闲劳动力扩田（0 木成本，受阶段解锁约束）。
    const maxPlots = policy.maxPlots ?? 15;
    const wantMorePlots = gatherDone > 0 && woodDone > 0 && plots < maxPlots && o.labor.idle >= 2 && (foodCover < policy.fieldCoverageTrigger || o.population.count >= 8);
    if (wantMorePlots && pendingOf(o, 'plot') < (policy.maxPendingPlots ?? 2)) {
      if (tryBuild('plot', `口粮覆盖 ${round(foodCover)} 秒、人口 ${o.population.count}、空闲 ${o.labor.idle} 人：用空闲劳动力扩田（当前 ${plots}/${maxPlots} 格）`)) return true;
    }

    // 5) 工具：工具库存低于需工具岗位且已解锁矿场/铁匠铺时补工具链。
    if (o.tools.posts > 0 && o.tools.stock < o.tools.posts && legalBuild('mine')?.allowed) {
      if (tryBuild('mine', `工具 ${o.tools.stock} 低于需工具岗位 ${o.tools.posts}：补铁矿来源`)) return true;
    }
    if (o.tools.posts > 0 && o.tools.stock < o.tools.posts && legalBuild('blacksmith')?.allowed) {
      if (tryBuild('blacksmith', `工具 ${o.tools.stock} 低于需工具岗位 ${o.tools.posts}：补铁匠铺`)) return true;
    }
    return false;
  }
  return { step, log, notes };
}

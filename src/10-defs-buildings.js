// 世界基线与存档槽在 00-scenario.js 统一声明；这里只定义建筑数据。
const MINERAL_RADIUS=8;
const WELL_CISTERN_VARIANT='cistern';
const WATCH_STATS={wooden:{label:'木质哨塔',range:6,dps:1.5},stone:{label:'石基哨塔',range:9,dps:3},high:{label:'高层石塔',range:12,dps:3}};
const RAID_WOLF_HP=16,RAID_WOLF_SPEED=.35,RAID_BREACH_RADIUS=1.2,RAID_TARGET_X=0,RAID_TARGET_Z=0;
function watchTier(variant){return variant==='high'?'high':variant==='stone'?'stone':'wooden'}
function watchStatsFor(target){const variant=typeof target==='string'?target:target?.variant;return WATCH_STATS[watchTier(variant)]}
function watchLabelForVariant(variant){return watchStatsFor(variant).label}
function raidSpawnPoint(){return {x:-(HALF_W-1),z:0}}
function watchPathCoverage(x,z,range){
 const spawn=raidSpawnPoint(),dx=RAID_TARGET_X-spawn.x,dz=RAID_TARGET_Z-spawn.z,L=Math.hypot(dx,dz);
 const pathLen=Math.max(0,L-RAID_BREACH_RADIUS);
 if(!(pathLen>0)||!(L>0))return null;
 const ux=dx/L,uz=dz/L,rx=x-spawn.x,rz=z-spawn.z,proj=rx*ux+rz*uz,perp2=Math.max(0,rx*rx+rz*rz-proj*proj),half=range*range-perp2;
 if(half<=0)return null;
 const q=Math.sqrt(half),start=Math.max(0,proj-q),end=Math.min(pathLen,proj+q);
 return end>start?{start,end}:null;
}
function watchCombinedDamage(intervals,targetHp=RAID_WOLF_HP){
 const events=[];
 for(const it of intervals){events.push({pos:it.start,delta:it.dps});events.push({pos:it.end,delta:-it.dps});}
 events.sort((a,b)=>a.pos-b.pos||b.delta-a.delta);
 let dps=0,prev=0,damage=0,killDist=null,i=0;
 while(i<events.length){
  const pos=events[i].pos,span=pos-prev;
  if(span>0&&dps>0){
   const add=dps*span/RAID_WOLF_SPEED;
   if(killDist===null&&damage+add>=targetHp)killDist=prev+(targetHp-damage)*RAID_WOLF_SPEED/dps;
   damage+=add;
  }
  while(i<events.length&&events[i].pos===pos){dps+=events[i].delta;i++;}
  prev=pos;
 }
 return {totalDamage:damage,killSec:killDist===null?null:killDist/RAID_WOLF_SPEED};
}
function watchInterceptForecast(x,z,target,others=[]){
 const tier=watchTier(typeof target==='string'?target:target?.variant),st=WATCH_STATS[tier];
 const own=watchPathCoverage(x,z,st.range);
 const effectiveSec=own?(own.end-own.start)/RAID_WOLF_SPEED:0,damage=effectiveSec*st.dps;
 const intervals=own?[{...own,dps:st.dps}]:[];
 let otherDamage=0,supportTowers=0;
 for(const o of others||[]){
  if(!o||o.active===false||(o.progress!==undefined&&o.progress<1))continue;
  const ox=Number(o.x),oz=Number(o.z);
  if(!Number.isFinite(ox)||!Number.isFinite(oz))continue;
  const os=watchStatsFor(o),cov=watchPathCoverage(ox,oz,os.range);
  if(!cov)continue;
  supportTowers++;
  otherDamage+=(cov.end-cov.start)/RAID_WOLF_SPEED*os.dps;
  intervals.push({...cov,dps:os.dps});
 }
 const combined=watchCombinedDamage(intervals),totalDamage=combined.totalDamage,intercept=totalDamage>=RAID_WOLF_HP;
 return {tier,label:st.label,range:st.range,dps:st.dps,effectiveSec,damage,remainingHp:Math.max(0,RAID_WOLF_HP-totalDamage),intercept,killSec:intercept?combined.killSec:null,entrySec:own?own.start/RAID_WOLF_SPEED:null,totalDamage,soloIntercept:damage>=RAID_WOLF_HP,otherDamage,supportTowers};
}
function watchInterceptText(x,z,target,others=[]){
 const f=watchInterceptForecast(x,z,target,others);
 if(f.intercept){
  if(!f.soloIntercept&&f.supportTowers>0)return `单塔不足，配合现有 ${f.supportTowers} 座哨塔可拦截（约 ${f.killSec.toFixed(1)} 秒）`;
  if(f.supportTowers>0)return `预计可拦截狼群（约 ${f.killSec.toFixed(1)} 秒，含现有 ${f.supportTowers} 座哨塔）`;
  return `预计可拦截狼群（约 ${f.killSec.toFixed(1)} 秒）`;
 }
 if(f.supportTowers>0)return `预计无法拦截（含现有 ${f.supportTowers} 座哨塔合计伤害 ${f.totalDamage.toFixed(1)}/${RAID_WOLF_HP}，狼群剩余生命 ${f.remainingHp.toFixed(1)}）`;
 return `预计无法拦截（预计伤害 ${f.damage.toFixed(1)}/${RAID_WOLF_HP}，狼群剩余生命 ${f.remainingHp.toFixed(1)}）`;
}
const ROAD_SPEED_MULT=1.35,STONE_ROAD_SPEED_MULT=1.65,STONE_ROAD_TRAVEL_COST=1/STONE_ROAD_SPEED_MULT;
// 居民基础步行速度：空手/前往取货 1.35，载货返程/送工地 1.15（道路倍率在此之上相乘）。
const WALK_SPEED_EMPTY=1.35,WALK_SPEED_LOADED=1.15;
// 石路只铺新陆地格；存在石路时 A* 启发式降到石路单位成本以下，保持可采纳。
let hasStoneRoad=false;
const depotCenter={x:1.8,z:1.8};
const fieldSurface={half:1.42,top:.14};
const buildingDefs={mill:{label:"水磨",cost:{wood:5,stone:4},w:2,d:2,desc:"邻水建造。安排一名磨工，将原粮磨成面粉（不可直接食用，供面包房烘焙）。",jobs:1},granary:{label:'粮仓',cost:{wood:5},w:2,d:2,storageCapacity:120,desc:'搬运者会就近选择有空位的粮仓或中央堆场。',jobs:0},plot:{walkCost:1.6,label:'单格耕地',cost:{wood:1},w:1,d:1,desc:'四邻连片；春季整季播种，入秋成熟后需在窗口内抢收。用工按当季播种/抢收量动态估算，工具越好用时越短。',jobs:1},house:{label:'民居',beds:3,cost:{wood:7},w:2,d:2,desc:'人口上限 +3，并吸引新居民入住',jobs:0,heatBase:0.036,insulation:1},
 stoneHouse:{label:'石基住宅',cost:{wood:7,stone:8},w:2,d:2,beds:5,desc:'整栋冬季柴耗与普通民居相同。',jobs:0,insulation:1},farm:{walkCost:1.6,label:'农田',cost:{wood:9},w:3,d:3,desc:'全田种植，行间可抄近路。先清障再整地，春播秋收',jobs:2},lumber:{label:'护林小屋',cost:{wood:4},w:2,d:2,desc:'可采伐成树，也能补种树桩、经营林地',jobs:2},woodcutter:{label:'劈柴场',cost:{wood:4},w:2,d:2,desc:'把木材劈成木柴，冬季取暖用',jobs:1},gather:{label:'采集小屋',cost:{wood:3},w:2,d:2,desc:'在森林旁采集食物，半径内共享季节再生额度，每批最多1粮',jobs:2},watch:{label:WATCH_STATS.wooden.label,cost:{wood:9},w:2,d:2,desc:'自动射击靠近聚落的狼群（无需守卫），可原地升级为石基哨塔与高层石塔',jobs:0},hall:{label:'议事厅',cost:{},w:3,d:3,desc:'聚落中心；空闲居民可手磨原粮成面粉（不可直接食用）。',jobs:1,heatBase:0.06,insulation:1},barn:{label:'仓库',cost:{wood:8,stone:5},w:3,d:3,storageCapacity:30,desc:'',jobs:0},market:{label:'市集',cost:{wood:7,stone:3},w:3,d:3,desc:'3×3 市集，默认 2 名小贩，可增至 3 名，用手推车快速搬运待收物资。',jobs:2},tradingPost:{label:'贸易站',cost:{wood:9,stone:8},w:3,d:3,desc:'3×3 贸易站，安排 1 名商人。商队驻留时可按固定报价批量交换木、石、食物、皮革、衣物与工具；未建成时旅商仍按原规则到访。',jobs:1}};
buildingDefs.warehouse={label:'工业堆场',cost:{wood:8,stone:5},w:3,d:3,storage:{capacity:60,accepts:['wood','stone','ore']},desc:'3×3 区域仓储，容量 60；储存木材、石材、矿石，三种物资可分别开关接收。关闭接收不影响已有库存的取用；无需岗位。',jobs:0};
// 当前世界只有 V2 实体材料价格：建筑定义中的 cost 即权威价格，不再有旧定义+启动覆盖。
// The first frontier shelter is one legal player order, not an initial
// asset. It still needs a worker and uses normal shared forest food capacity.
// All subsequent gather orders pay their ordinary v2 price.
function frontierCampAvailable(){return strictFrontierEnabled()&&resources.frontierCampUsed===false}
function configureMaterialBuildingCosts(){
 for(const [type,d] of Object.entries(buildingDefs)){
  if(!d.cost||typeof d.cost!=='object')throw new Error('建筑缺少实体材料价格：'+type);
 }
 p2.materialPrices={version:MATERIAL_ECONOMY_VERSION};
 if(strictFrontierEnabled()){
  const permanentCost={...buildingDefs.gather.cost};
  Object.defineProperty(buildingDefs.gather,'cost',{enumerable:true,configurable:false,get(){return frontierCampAvailable()?{wood:0}:permanentCost}});
 }
 for(const row of p2.pages.newBuild)row[2]=buildCostText(row[0]);
}
// R10 住宅热负荷：heatBase 是“有人入住时整栋”的每秒柴耗（90s 冬季口径；木屋 0.036/s = 3.24/冬，
// 即旧口径 3 床×0.012），insulation 是保温系数。石基与木屋同体量，基础热负荷相同。是否供暖只看入住状态，不再按床位数线性乘算。
const apartmentHouseDef={...buildingDefs.house,label:'三层公寓',beds:9,heatBase:0.06,
 desc:'人口上限 +9。占地仍为 2×2，整栋基础柴耗 5.4 柴/冬。'};
buildingDefs.stoneHouse.heatBase=buildingDefs.house.heatBase;
buildingDefs.stoneHouse.desc=`人口上限 +${buildingDefs.stoneHouse.beds}。${buildingDefs.stoneHouse.desc}`;
buildingDefs.house.desc=`人口上限 +${buildingDefs.house.beds}，并吸引新居民入住`;
buildingDefs.barn.desc=`3×3 独立仓库，无需岗位。每座完工后新增一处 ${buildingDefs.barn.storageCapacity} 容量的独立食物仓，全村食物上限同步 +${buildingDefs.barn.storageCapacity}。`;
function houseCapacity(b){return resolveBuilding(b.type,houseVariant(b)).definition.beds}
// 住宅变体：石基住宅 type 仍是 house，变体是建筑自身持久字段 b.variant（兼容旧内存态 b.stone）。
function houseVariant(b){if(!b)return undefined;return b.variant||(b.stone===true?'stone':undefined)}
// 原地升级只更换模型和变体，不更换建筑对象、占地或库存引用。
const stoneUpgradeCost=(buildingDefs.stoneHouse.cost.stone||0)-(buildingDefs.house.cost.stone||0);
const granaryUpgrade={action:'upgradeGranary',variant:'raised',label:'高架粮仓',stone:5,capacityBonusPct:50,
 workLabel:'粮仓扩建',duringWork:'照常收发'};
const houseUpgrade={action:'upgradeHouse',variant:'stone',label:buildingDefs.stoneHouse.label,stone:stoneUpgradeCost,
 workLabel:'石基改造',duringWork:'可正常居住'};
const blacksmithUpgrade={action:'upgradeBlacksmith',variant:'sortingRack',label:'分料架铁匠铺',stone:2,refill:{ore:4,wood:2},
 workLabel:'分料架改造',duringWork:'照常锻造'};
const marketUpgrade={action:'upgradeMarket',variant:'coveredStalls',label:'有棚市集',stone:2,radius:9,
 workLabel:'市集加棚',duringWork:'维持原覆盖'};
const bakeryUpgrade={action:'upgradeBakery',variant:'coveredPrep',label:'备料面包房',stone:2,refill:{flour:4},
 workLabel:'面包房加棚',duringWork:'照常烘焙'};
const apartmentUpgrade={action:'upgradeApartment',variant:'apartment',label:apartmentHouseDef.label,stone:10,
 workLabel:'公寓加建',duringWork:'保留原有床位'};
const millUpgrade={action:'upgradeMill',variant:'twinMillstones',label:'双磨盘水磨',stone:4,cycleMultiplier:.8,
 workLabel:'水磨改造',duringWork:'照常磨面'};
const woodcutterUpgrade={action:'upgradeWoodcutter',variant:'dryingRack',label:'架空柴棚',stone:3,cycleMultiplier:.8,
 workLabel:'柴棚改造',duringWork:'照常劈柴'};
const tailorUpgrade={action:'upgradeTailor',variant:'displayBay',label:'展衣裁缝铺',stone:2,cycleMultiplier:.8,
 workLabel:'裁缝铺改造',duringWork:'照常缝制'};
const fisherUpgrade={action:'upgradeFisher',variant:'netShelter',label:'理网渔夫小屋',stone:3,cycleMultiplier:.8,
 workLabel:'理网棚改造',duringWork:'按原工时生产'};
const mineUpgrade={action:'upgradeMine',variant:'bracedShaft',label:'支护矿场',stone:4,cycleMultiplier:.8,
 workLabel:'矿道支护',duringWork:'按原工时生产'};
const stonePitUpgrade={action:'upgradeStonePit',variant:'derrickYard',label:'吊架采石场',stone:3,cycleMultiplier:.8,
 workLabel:'吊架改造',duringWork:'按原工时生产'};
const gatherUpgrade={action:'upgradeGather',variant:'sortingShelf',label:'分拣采集小屋',stone:2,cycleMultiplier:.8,
 workLabel:'分拣架改造',duringWork:'照常采集'};
const lumberUpgrade={action:'upgradeLumber',variant:'seedlingYard',label:'育苗护林小屋',stone:3,saplingSeasonReduction:1,
 workLabel:'苗床改造',duringWork:'按原周期补种'};
function lumberSaplingSeasonReduction(b){
 return b?.variant===lumberUpgrade.variant?lumberUpgrade.saplingSeasonReduction:0;
}
const hunterUpgrade={action:'upgradeHunter',variant:'hideFrame',label:'晾皮狩猎小屋',stone:3,leatherPerBonus:4,
 workLabel:'晾皮架改造',duringWork:'照常狩猎'};
const watchUpgrade={action:'upgradeWatch',variant:'stone',from:'wooden',to:'stone',label:WATCH_STATS.stone.label,stone:5,
 workLabel:'石基加固',duringWork:'维持木质哨塔的射程与伤害'};
const watchHighUpgrade={action:'upgradeWatchHigh',variant:'high',from:'stone',to:'high',label:WATCH_STATS.high.label,stone:6,
 workLabel:'塔身加高',duringWork:'维持石基哨塔的射程与伤害'};
const buildingUpgrades={__proto__:null,house:houseUpgrade,granary:granaryUpgrade,blacksmith:blacksmithUpgrade,market:marketUpgrade,bakery:bakeryUpgrade,
 mill:millUpgrade,woodcutter:woodcutterUpgrade,tailor:tailorUpgrade,fisher:fisherUpgrade,mine:mineUpgrade,stonePit:stonePitUpgrade,gather:gatherUpgrade,lumber:lumberUpgrade,hunter:hunterUpgrade,watch:watchUpgrade};
const buildingUpgradeActions=[...Object.values(buildingUpgrades),apartmentUpgrade,watchHighUpgrade].map(upgrade=>upgrade.action);
function buildingCycleMultiplier(b){
 const upgrade=buildingUpgrades[b?.type];
 return upgrade&&upgrade.variant===b.variant?upgrade.cycleMultiplier??1:1;
}
// 升级变体的单次补料量：普通批次 = entry.batch；升级后按 refill 覆写（容量与开工所需 need 不变）。
function buildingUpgradeRefill(type,variant,key,batch){
 const upgrade=buildingUpgrades[type];
 if(upgrade&&variant===upgrade.variant)return upgrade.refill?.[key]??batch;
 return batch;
}
const granaryCapacity=buildingDefs.granary.storageCapacity;
buildingDefs.granary.desc=`本仓可储存合计 ${granaryCapacity} 原粮、面粉与即食口粮。${buildingDefs.granary.desc}`;
function granaryCapacityFor(variant){
 return variant===granaryUpgrade.variant?Math.round(granaryCapacity*(1+granaryUpgrade.capacityBonusPct/100)):granaryCapacity;
}
function buildingUpgrade(b){
 if(!b||b.removed||b.frontierCamp||!(b.progress>=1))return null;
 if(b.type==='watch'){
  const tier=watchTier(b.variant);
  return tier==='wooden'?watchUpgrade:tier==='stone'?watchHighUpgrade:null;
 }
 if(b.type==='well')return b.variant?null:(buildingUpgrades.well??null);
 const variant=houseVariant(b);
 if(b.type==='house'&&variant===houseUpgrade.variant)return apartmentUpgrade;
 if(variant)return null;
 return buildingUpgrades[b.type]??null;
}
function buildingUpgradeEffect(upgrade){
 if(upgrade.from&&upgrade.to&&WATCH_STATS[upgrade.from]&&WATCH_STATS[upgrade.to]){
  const a=WATCH_STATS[upgrade.from],b=WATCH_STATS[upgrade.to];
  if(a.range!==b.range&&a.dps===b.dps)return `射程 ${a.range} → ${b.range} 格（每秒伤害维持 ${b.dps}）`;
  return `射程 ${a.range} → ${b.range} 格，每秒伤害 ${a.dps} → ${b.dps}`;
 }
 if(upgrade.leatherPerBonus)return `每产出 ${upgrade.leatherPerBonus} 份猎获皮革，额外回收 1 份`;
 if(upgrade.saplingSeasonReduction)return `新补种苗木提前 ${upgrade.saplingSeasonReduction} 季成材`;
 if(upgrade.cycleMultiplier)return `每批作业时间缩短 ${Math.round((1-upgrade.cycleMultiplier)*100)}%`;
 if(upgrade.action==='upgradeWell')return `灌溉半径 ${upgrade.fromRadius} → ${upgrade.radius} 格（灌溉工时与产量倍率不变）`;
 if(upgrade===apartmentUpgrade)return `床位 ${buildingDefs.stoneHouse.beds} → ${apartmentHouseDef.beds} 人，占地仍为 2×2`;
 if(upgrade===bakeryUpgrade)return `单次面粉补料 ${BUILDING_BUFFERS.bakery.batch} → ${upgrade.refill.flour}`;
 if(upgrade===granaryUpgrade)return `仓容 +${upgrade.capacityBonusPct}%（${granaryCapacity} → ${granaryCapacityFor(upgrade.variant)}）`;
 if(upgrade===marketUpgrade)return `在岗覆盖半径 ${MARKET_RADIUS} → ${upgrade.radius} 格`;
 if(upgrade===blacksmithUpgrade)return '单次补料 1 炉 → 2 炉（铁矿石 2 → 4、木材 1 → 2）';
 return `床位 ${buildingDefs.house.beds} → ${buildingDefs.stoneHouse.beds} 人`;
}
// 升级页的前后对比行：与 buildingUpgradeEffect 共用同一组定义，界面不再自己推导数值。
function buildingUpgradeRows(upgrade){
 if(upgrade.from&&upgrade.to&&WATCH_STATS[upgrade.from]&&WATCH_STATS[upgrade.to]){
  const a=WATCH_STATS[upgrade.from],b=WATCH_STATS[upgrade.to];
  return [{label:'射程',from:String(a.range),to:String(b.range),unit:'格'},{label:'每秒伤害',from:String(a.dps),to:String(b.dps),unit:''}];
 }
 if(upgrade.leatherPerBonus)return [{label:`每 ${upgrade.leatherPerBonus} 份猎获皮革的总产出`,from:String(upgrade.leatherPerBonus),to:String(upgrade.leatherPerBonus+1),unit:'份'}];
 if(upgrade.saplingSeasonReduction)return ['oak','pine'].map(species=>{
  const tree=treeSpecies[species];
  return {label:tree.label+'成材',from:String(tree.saplingSeasons),to:String(tree.saplingSeasons-upgrade.saplingSeasonReduction),unit:'季'};
 });
 if(upgrade.cycleMultiplier)return [{label:'每批作业工时',from:'100',to:String(upgrade.cycleMultiplier*100),unit:'%'}];
 if(upgrade.action==='upgradeWell')return [{label:'灌溉半径',from:String(upgrade.fromRadius),to:String(upgrade.radius),unit:'格'}];
 if(upgrade===apartmentUpgrade)return [
  {label:'床位',from:String(buildingDefs.stoneHouse.beds),to:String(apartmentHouseDef.beds),unit:'人'},
  {label:'整冬基础柴耗',from:(buildingDefs.stoneHouse.heatBase*FARM_SEASON_SECONDS).toFixed(2),to:(apartmentHouseDef.heatBase*FARM_SEASON_SECONDS).toFixed(2),unit:'柴'}
 ];
 if(upgrade===bakeryUpgrade)return [{label:'单次面粉补料',from:String(BUILDING_BUFFERS.bakery.batch),to:String(upgrade.refill.flour),unit:''}];
 if(upgrade===marketUpgrade)return [{label:'在岗覆盖半径',from:String(MARKET_RADIUS),to:String(upgrade.radius),unit:'格'}];
 if(upgrade===granaryUpgrade)return [{label:'仓容',from:String(granaryCapacity),to:String(granaryCapacityFor(upgrade.variant)),unit:''}];
 if(upgrade===blacksmithUpgrade)return [{label:'单次补料',from:'1 炉（2 矿 + 1 木）',to:'2 炉（4 矿 + 2 木）',unit:''}];
 return [{label:'床位',from:String(buildingDefs.house.beds),to:String(buildingDefs.stoneHouse.beds),unit:'人'}];
}
function finishBuildingUpgrade(b){
 markDispatchDirty('finishBuildingUpgrade');
 const upgrade=buildingUpgrade(b);
 const mesh=makeBuilding(b.type,b.x,b.z,b.rot,1,upgrade.variant);
 world.remove(b.mesh);world.remove(b.site);
 b.mesh=mesh;b.site=null;b.variant=upgrade.variant;b.stage='complete';
 delete b.upgradeProgress;
 if(b.type==='mill')delete b._wheelMeshes;
 world.add(mesh);shadowDirty=true;
 if(typeof markChannelNetworkDirty==='function'&&(b.type==='well'||b.type==='waterwheel'||b.type==='channel'))markChannelNetworkDirty('upgrade:'+b.type);
 message(`${upgrade.label}完工，${buildingUpgradeEffect(upgrade)}。`);
}
// 旧存档兼容边界：读档时一次性把历史表达（type:'stoneHouse' 或 b.stone=true）
// 归一化为规范身份（type + variant），之后运行时只认规范字段；未知类型/变体直接报错，不静默回退。
function normalizeSavedBuilding(b){
 if(!b||typeof b!=='object')return b;
 let variant=b.variant;
 if(b.stone===true){
  if(variant===undefined||variant===null||variant==='')variant='stone';
  else if(variant!=='stone')throw new Error(`建筑身份冲突：${b.type} 的 variant=${variant} 与旧字段 stone=true 表达不同身份`);
 }
 const resolved=resolveBuilding(b.type,variant);
 const out={...b,type:resolved.canonicalType,variant:resolved.variant||undefined};
 if(out.upgradeProgress!==undefined&&(!buildingUpgrade(out)||!Number.isFinite(out.upgradeProgress)||out.upgradeProgress<0||out.upgradeProgress>=1))throw new Error('原地升级进度无效');
 // 旧版可直接下单石基住宅，允许这类在建工地读档后继续施工。
 if(resolved.variantMeta?.upgradeOnly&&!resolved.variantMeta.legacyConstruction&&!(out.progress>=1))throw new Error('升级变体必须是已完工建筑');
 if(out.type!=='hunter'||out.variant!==hunterUpgrade.variant||!Number.isFinite(out.hideRecovery)
   ||out.hideRecovery<0||out.hideRecovery>=hunterUpgrade.leatherPerBonus)delete out.hideRecovery;
 delete out.stone;
 return out;
}
function residentialHeatSpec(b){
 if(!b)return null;
 const def=resolveBuilding(b.type,houseVariant(b)).definition;
 if(typeof def.heatBase!=='number')return null;
 const heatBase=def.heatBase,insulation=typeof def.insulation==='number'?def.insulation:1;
 return {heatBase,insulation};
}
// 住宅燃料：只有真正供暖的住宅（民居/议事厅/宿舍，且已入住）才有本地柴垛。
// 容量按整冬热负荷向上取到 2 柴的整数倍，避免柴垛大到等于第二个全村仓库。
const HEAT_RESIDENTIAL_TYPES=new Set(['house','hall','dorm']);
function isResidentialHeatBuilding(b){return !!(b&&HEAT_RESIDENTIAL_TYPES.has(b.type));}
function residentialFuelCapacity(b){
 if(!isResidentialHeatBuilding(b))return 0;
 const spec=residentialHeatSpec(b);
 if(!spec)return 0;
 const season=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
 const winterNeed=spec.heatBase*spec.insulation*season;
 return Math.max(2,Math.ceil(winterNeed/2-1e-9)*2);
}
// 由保温系数派生 UI 文案，避免“约降 40%”在定义/探针/面板各写一份。
function insulationText(b){
 const spec=residentialHeatSpec(b);
 if(!spec||spec.insulation>=1)return '';
 return `冬季柴耗约降 ${Math.round((1-spec.insulation)*100)}%`;
}
// 建筑身份契约：ID 必须是有限数值、全村唯一，且一经分配不得因拆除最高编号建筑而回收复用。
// 单调序列 buildingIdSeq 随存档保存；读档时与现存建筑最大 ID 取大值恢复。
let buildingIdSeq=0;
function nextBuildingId(list=buildings){
 let max=Number.isFinite(buildingIdSeq)?buildingIdSeq:0;
 for(const b of list||[])if(Number.isFinite(b?.id)&&b.id>max)max=b.id;
 buildingIdSeq=max+1;
 return buildingIdSeq;
}
function ensureUniqueBuildingIds(list){
 const used=new Set();
 let max=0;
 for(const b of list||[])if(Number.isFinite(b?.id)&&b.id>max)max=b.id;
 let next=max+1;
 for(const b of list||[]){
  if(!b||typeof b!=='object')continue;
  if(!Number.isFinite(b.id)||used.has(b.id))b.id=next++;
  used.add(b.id);
 }
 return list;
}
function buildingIdsUnique(list=buildings){
 const seen=new Set();
 for(const b of list||[]){
  if(!Number.isFinite(b?.id)||seen.has(b.id))return false;
  seen.add(b.id);
 }
 return true;
}
let roleCaps={};
let resources={food:strictFrontierEnabled()?0:86,flour:0,wood:strictFrontierEnabled()?0:7,woodReserve:0,stone:0,firewood:strictFrontierEnabled()?0:12,...(strictFrontierEnabled()?{frontierCampUsed:false}:{})},deliveries={food:0,flour:0,wood:0,stone:0,firewood:0},builderTarget=2,seasonIndex=0,year=1,seasonTime=0,gameSpeed=1,mode='select',rotation=0,preview=null,selected=null,buildings=[],villagers=[],elapsed=0,raidTimer=150,raid=null,gameTime=0,popTimer=12,effects=[];
function meshOffset(type,rot=0){const def=buildingDefs[type],w=rot%2?def.d:def.w,d=rot%2?def.w:def.d;return [w%2?-.5:0,d%2?-.5:0]/* world-space offset: tiles are centred on half-integers, so an odd-sized footprint (hall/farm 3x3) ends up centred half a cell toward -x/-z of the integer placement point; shift the mesh by the same amount so walls line up with the tiles they occupy */}
// Shared geometry caches: every building/villager/road reuses the same BufferGeometry + material objects instead of allocating a new one per mesh (fewer GPU buffers, fewer shader state switches).
const _boxGeoCache=new Map(),_coneGeoCache=new Map(),_edgesGeoCache=new Map(),_siteGeoCache=new Map();
function boxGeo(w,h,d){const k=w+'|'+h+'|'+d;let g=_boxGeoCache.get(k);if(!g){g=new THREE.BoxGeometry(w,h,d);_boxGeoCache.set(k,g)}return g}
function coneGeo(r,h){const k=r+'|'+h;let g=_coneGeoCache.get(k);if(!g){g=new THREE.ConeGeometry(r,h,4);g.rotateY(Math.PI/4);_coneGeoCache.set(k,g)}return g}
function addRoadMesh(t){
 if(t.bridge){
  // 桥梁（P3）：水面保持可行走，道路以木桥面+四角桩呈现；不复制水面地形实例，不修改 tile.type。
  const g=new THREE.Group();g.userData={road:true,bridge:true};
  const deck=new THREE.Mesh(boxGeo(.98,.08,.98),mats.road);deck.position.y=.09;deck.castShadow=true;deck.receiveShadow=true;g.add(deck);
  for(const sx of [-1,1])for(const sz of [-1,1]){const post=new THREE.Mesh(boxGeo(.075,.24,.075),mats.wood);post.position.set(sx*.43,.16,sz*.43);post.castShadow=true;g.add(post)}
  for(const s of [-1,1]){const beam=new THREE.Mesh(boxGeo(.98,.05,.07),mats.wood);beam.position.set(0,.02,s*.31);beam.castShadow=true;g.add(beam)}
  g.position.set(t.wx,t.y,t.wz);world.add(g);t.roadMesh=g;return g;
 }
 if(t.roadStone){
  const g=new THREE.Group();g.userData={road:true,stone:true};
  const slab=new THREE.Mesh(boxGeo(.94,.055,.94),mats.roadStone);slab.position.y=.028;slab.receiveShadow=true;slab.castShadow=true;g.add(slab);
  for(const sx of [-1,1])for(const sz of [-1,1]){const seam=new THREE.Mesh(boxGeo(.035,.012,.86),mats.dark);seam.position.set(sx*.31,.061,0);seam.receiveShadow=true;g.add(seam)}
  g.position.set(t.wx,t.y,t.wz);world.add(g);t.roadMesh=g;return g;
 }
 const m=new THREE.Mesh(boxGeo(.92,.035,.92),mats.road);m.position.set(t.wx,t.y+.025,t.wz);m.receiveShadow=true;world.add(m);t.roadMesh=m;return m}
const _plainConeCache=new Map();function plainConeGeo(r,h){const k='p'+r+'|'+h;let g=_plainConeCache.get(k);if(!g){g=new THREE.ConeGeometry(r,h,4);_plainConeCache.set(k,g)}return g}
// 配色/共享材质与各建筑模型在 src/buildings/ 下（core/palette.js、core/materials.js、parts/*、<分类>/*.js）；
// 这些模块随 buildings 子树在本文件之后、11-p2-hooks.js 之前加载，makeBuilding 运行时可见。
function makeBuilding(type,x,z,rot=0,progress=1,variant){const resolved=resolveBuilding(type,variant);const canonicalType=resolved.canonicalType,def=resolved.definition,modelVariant=resolved.variant||undefined;const g=new THREE.Group(),[ox,oz]=meshOffset(resolved.defKey,rot);g.position.set(x+ox,heightAt(x+ox,z+oz),z+oz);g.rotation.y=rot*Math.PI/2;g.userData={type:canonicalType,x,z,rot,progress,ox,oz,variant:modelVariant};const wood=mats.wood,roof=canonicalType==='hall'?mats.roofBlue:mats.roof;function box(w,h,d,mat,px,py,pz){let m=new THREE.Mesh(boxGeo(w,h,d),mat);m.position.set(px,py,pz);m.castShadow=true;m.receiveShadow=true;g.add(m);return m}function roofMesh(w,h,d,mat,px,py,pz){let geo=coneGeo(Math.max(w,d)*.76,h);let m=new THREE.Mesh(geo,mat);m.scale.z=d/w;m.position.set(px,py,pz);m.castShadow=true;m.userData.stage='roof';g.add(m)}
function roofPart(m){m.userData.stage='roof';return m}
// 双坡顶零件已抽到 src/buildings/parts/roofs.js（createGable）。默认材质按当前楼栋捕获：
// hall 的瓦是 roofBlue，其余是 mats.roof——与旧内联闭包的默认参数完全一致。
const gable=createGable({g,box,roofPart,wood,roof,mats});
// 模型分派：建筑注册表是唯一来源（阶段 4 起全部建筑都在 src/buildings/ 注册；p2.meshes 旧扩展点已移除）。
// 漏注册在函数入口就抛错（见上），不再静默回退到通用小屋；基础市集显式复用通用小屋。
resolved.model(g,{box,roofMesh,roofPart,gable,wood,roof,mats,x,z,rot,progress,variant:modelVariant,type:canonicalType,def});
// footprint outline / entrance marker (cached EdgesGeometry + shared line material)
const _ek=def.w+'|'+def.d;let _eg=_edgesGeoCache.get(_ek);if(!_eg){_eg=new THREE.EdgesGeometry(boxGeo(def.w,.025,def.d));_edgesGeoCache.set(_ek,_eg)}const outline=new THREE.LineSegments(_eg,mats.outline);outline.position.y=.035;g.add(outline);return g}
function cellAt(x,z){let gx=Math.floor(x+HALF_W),gz=Math.floor(z+HALF_H);return grid.find(t=>t.x===gx&&t.z===gz)}
function footprintCells(type,x,z,rot){const d=buildingDefs[type],w=rot%2?d.d:d.w,dep=rot%2?d.w:d.d;let arr=[];for(let ix=0;ix<w;ix++)for(let iz=0;iz<dep;iz++){let wx=Math.floor(x+HALF_W-w/2)+ix,wz=Math.floor(z+HALF_H-dep/2)+iz;arr.push(wx<0||wx>=GRID_W||wz<0||wz>=GRID_H?undefined:grid[wz*GRID_W+wx])}return arr}
// 统一空间占用规则（P0）：建筑/道路/资源/水域的关系只由这一张表和 spaceCompatReason 定义，
// 不在各建筑类型里散落道路判断。树木与可清障岩石的“清障后允许”由建筑与道路的清障流程执行。
const SPACE_RULES={
 building:{building:'forbid',road:'forbid',tree:'clear',rock:'clear',water:'forbid'},
 road:{building:'forbid',road:'allow',tree:'clear',rock:'clear',water:'forbid'},
 bridge:{building:'forbid',road:'allow',tree:'clear',rock:'forbid',water:'allow'},
};
const SPACE_REASONS={
 building:{building:'与已有建筑或工地重叠',road:'道路上不能建造',water:'不能建在水域上'},
 road:{building:'道路不能穿过建筑或工地',water:'道路不能穿过水域'},
};
function buildingSpaceKind(type){return buildingDefs[type]?.spaceKind||'building'}
const DEPOT_SEAL_TEXT='会把中央堆场围死：施工期间堆场周围没有任何可走的交付格（至少留一条能走到堆场的通道）';
let worldSpatialDiagnostics={count:0,items:[],truncated:false,checkedAt:null};
// 旧存档空间冲突诊断（P1）：只读扫描并记录，不修改建筑/道路坐标，也不阻止读档。
// 新放置由 SPACE_RULES 拦截；这里专门把历史存档中已经存在的重叠显性化，供 HUD/总览提示玩家处理。
function diagnoseWorldSpatialConflicts(){
 const items=[],seen=new Set(),owners=new Map();
 const push=(kind,message,cell,buildingsOnCell=[],extra={})=>{
  const key=[kind,cell?cell.x:'',cell?cell.z:'',buildingsOnCell.map(b=>b.id||'').join(',')].join('|');
  if(seen.has(key))return;
  seen.add(key);
  items.push({kind,message,x:cell?cell.wx:null,z:cell?cell.wz:null,buildingIds:buildingsOnCell.map(b=>b.id).filter(Boolean),...extra});
 };
 const label=b=>buildingDefs[b.type]?.label||b.type;
 for(const b of buildings){
  if(!b||!buildingDefs[b.type])continue;
  let cells=[];try{cells=footprintCells(b.type,b.x,b.z,b.rot||0)}catch(e){continue}
  for(const t of cells){
   if(!t)continue;
   const key=t.x+','+t.z;
   const prev=owners.get(key);
   if(prev&&prev!==b)push('building-over-building',`建筑重叠：${label(prev)} 与 ${label(b)} 占用同一格 (${t.wx},${t.wz})`,t,[prev,b]);
   else owners.set(key,b);
   if(t.road)push('building-over-road',`建筑压道路：${label(b)} 覆盖道路 (${t.wx},${t.wz})`,t,[b]);
   if(t.type==='water')push('building-on-water',`建筑压水域：${label(b)} 位于水域 (${t.wx},${t.wz})`,t,[b]);
  }
 }
 for(const t of grid){
  if(t.road&&t.type==='water'&&!t.bridge)push('road-on-water',`道路穿过水域 (${t.wx},${t.wz})`,t,[]);
 }
 if(typeof depotSealedNow==='function'&&depotSealedNow())push('depot-sealed','中央堆场被围死：没有任何可走的交付格，搬运工走不到堆场、全村的货都送不进去（拆掉堵住堆场周围通道的建筑）',null,[]);
 if(typeof buildingServiceAccessDiagnostic==='function'){
  for(const b of buildings){
   if(!b||b.removed||!buildingDefs[b.type])continue;
   const diag=buildingServiceAccessDiagnostic(b);
   if(diag)push('building-access-blocked',diag.message,null,[b],{blockedGroups:diag.groups});
  }
 }
 worldSpatialDiagnostics={count:items.length,items:items.slice(0,20),truncated:items.length>20,checkedAt:Date.now()};
 return worldSpatialDiagnostics;
}
function spaceCompatReason(kind,t,ignore=null){
 if(!t)return '超出地图边界';
 const territoryWhy=typeof territoryPlacementReason==='function'?territoryPlacementReason(t):'';
 if(territoryWhy)return territoryWhy;
 const rule=SPACE_RULES[kind]||SPACE_RULES.building;
 if(t.type==='water'&&rule.water==='forbid')return SPACE_REASONS[kind]?.water||'不能占用水域';
 if(t.build&&t.build!==ignore&&rule.building==='forbid')return SPACE_REASONS[kind]?.building||'与已有建筑或工地重叠';
 if((t.road||t.roadSite)&&rule.road==='forbid')return t.roadSite?'与在建道路重叠，请等待完工':SPACE_REASONS[kind]?.road||'与已有道路重叠';
 if(t.type==='rock'&&rule.rock==='forbid')return SPACE_REASONS[kind]?.rock||'需要先清理岩石';
 return '';
}
function placeBlockReason(type,x,z,rot){
 if(type==='stoneHouse')return '石基住宅只能由民居原地升级获得';
 const cells=footprintCells(type,x,z,rot);
 if(!cells.length||cells.some(t=>!t))return '超出地图边界';
 const kind=buildingSpaceKind(type);
 for(const t of cells){const why=spaceCompatReason(kind,t);if(why)return why}
 if(cells.some(t=>t.x===Math.floor(depotCenter.x+HALF_W)&&t.z===Math.floor(depotCenter.z+HALF_H)))return '这里被中央堆场占用';
 if(type==='mill'&&!cells.some(c=>grid.some(t=>t.type==='water'&&Math.abs(t.x-c.x)+Math.abs(t.z-c.z)===1)))return '水磨需要紧邻水域';
 if(type==='waterwheel'&&!cells.some(c=>grid.some(t=>t.type==='water'&&Math.abs(t.x-c.x)+Math.abs(t.z-c.z)===1)))return '河岸水车需要紧邻实际水域（河岸）';
 if(type==='channel'){
  let standing=null;
  for(const c of cells){
   if(c.type==='water')return '水渠不能占用或跨越水域';
   if(c.build)return '水渠不能占用建筑或工地';
   if(c.road||c.roadSite)return '水渠不能占用道路';
   if(c.type==='rock')return '水渠不能占用岩石';
   if(c.clearing||(typeof excavations!=='undefined'&&excavations.some(q=>q.t===c)))return '水渠不能占用正在清理的树石';
   if(!standing&&typeof standingTrees==='function')standing=standingTrees();
   if(standing&&standing.has(c))return '水渠不能占用树木';
  }
 }
 if(type==='gather'&&forestHabitatCount(x,z)<3)return '采集小屋需要附近有至少 3 片森林';
 let heights=cells.map(c=>c.y);
 if(Math.max(...heights)-Math.min(...heights)>.42)return '地面坡度过大（高差超过 0.42）';
 if(p2.placeRules[type]&&!p2.placeRules[type](x,z,rot,cells))return Object.hasOwn(MINERAL_DEPOSITS,type)?`${MINERAL_RADIUS} 格内没有剩余地下${MINERAL_DEPOSITS[type].label}`:'选址不满足该建筑的条件';
 // 堆场围死检查放最后：它是唯一需要连通性判定的规则，前面的廉价规则已经筛掉大多数候选。
 const sealWhy=depotSealReason(type,x,z,rot,cells);if(sealWhy)return sealWhy;
 if(typeof approachSealReason==='function'){const accessWhy=approachSealReason(type,x,z,rot,cells);if(accessWhy)return accessWhy}
 return '';
}
function canPlace(type,x,z,rot){return !placeBlockReason(type,x,z,rot)}
function makeConstructionSite(type,x,z,rot){const def=buildingDefs[type],g=new THREE.Group(),[ox,oz]=meshOffset(type,rot);g.position.set(x+ox,heightAt(x+ox,z+oz)+.035,z+oz);g.rotation.y=rot*Math.PI/2;const w=def.w,d=def.d;const k=w+'|'+d;let c=_siteGeoCache.get(k);if(!c){const padGeo=new THREE.PlaneGeometry(w,d);const pts=[[-w/2,0,-d/2],[w/2,0,-d/2],[w/2,0,d/2],[-w/2,0,d/2],[-w/2,0,-d/2]].map(v=>new THREE.Vector3(...v));c={padGeo,lineGeo:new THREE.BufferGeometry().setFromPoints(pts),stakeGeo:new THREE.CylinderGeometry(.035,.045,.55,5)};_siteGeoCache.set(k,c)}const pad=new THREE.Mesh(c.padGeo,mats.sitePad);pad.rotation.x=-Math.PI/2;g.add(pad);g.add(new THREE.Line(c.lineGeo,mats.siteLine));for(const [sx,sz] of [[-1,-1],[1,-1],[1,1],[-1,1]]){const stake=new THREE.Mesh(c.stakeGeo,mats.wood);stake.position.set(sx*w*.46,.27,sz*d*.46);g.add(stake)}
 // The group already rotates the local footprint. Rails sit on its four edges.
 for(const sign of [-1,1]){
  const front=new THREE.Mesh(boxGeo(w,.13,.1),mats.wood);
  front.position.set(0,.43,sign*d/2);g.add(front);
  const side=new THREE.Mesh(boxGeo(.1,.13,d),mats.wood);
  side.position.set(sign*w/2,.43,0);g.add(side);
 }
 return g}
// 批量查询只在本轮调度或面板刷新内复用索引。保留任务引用，派工变化立即可见。
function indexSiteClearing(){
 const index=new Map();
 for(const q of excavations){
  const b=q.t.build;
  if(!b)continue;
  if(!index.has(b))index.set(b,[]);
  index.get(b).push(q);
 }
 return index;
}
function getSiteWorkState(b,index){
 const automaticRemaining=Math.max(0,(b.obstacles?.length||0)-(b.obstacleIndex||0));
 let manualRemaining=0,manualAssigned=0;
 for(const q of index?(index.get(b)||[]):excavations){
  if(q.t.build!==b)continue;
  manualRemaining++;
  if(q.worker)manualAssigned++;
 }
 const pending=automaticRemaining+manualRemaining>0;
 const clearing={automaticRemaining,manualRemaining,manualAssigned,pending};
 const required=b.materialsRequired||0,delivered=b.materialsDelivered||0,inTransit=b.materialsInTransit||0;
 const materials={required,delivered,inTransit,remaining:remainingWood(b),ready:delivered>=required};
 materials.awaitingArrival=!materials.ready&&materials.remaining===0;
 const phase=b.upgradeProgress!=null?'building':b.progress>=1?'complete':pending?'clearing':materials.ready?'building':'materials';
 const paused=b.active===false,enabled=!paused&&!b.removed&&phase!=='complete';
 return {phase,paused,clearing,materials,canClear:enabled&&automaticRemaining>0,
  canDeliver:enabled&&phase==='materials'&&materials.remaining>0,canConstruct:enabled&&phase==='building'};
}
// stage 仅兼容旧存档。判断施工条件始终读取实时状态。
function syncSiteStage(b){
 if(b&&!b.removed&&b.progress<1)b.stage=getSiteWorkState(b).phase;
}
function remainingWood(b){return Math.max(0,(b.materialsRequired||0)-(b.materialsDelivered||0)-(b.materialsInTransit||0))}
function reservedWood(except=null){return buildings.reduce((n,b)=>n+(b!==except&&b.progress<1?remainingWood(b):0),0)}
// Preview, blueprint and placement all subtract wood promised to other sites.
function buildingShortage(cost){
 const needs=[];
 const wood=(cost.wood||0)-woodPolicy.available();
 if(wood>0)needs.push('可用木材还差 '+Math.ceil(wood));
 if(cost.stone>industrialStockTotal('stone'))needs.push('石料还差 '+Math.ceil(cost.stone-industrialStockTotal('stone')));
 if(cost.food>resources.food)needs.push('口粮还差 '+Math.ceil(cost.food-resources.food));
 return needs.join('，');
}
// New construction and public preflight share the existing people switch.
function buildingFeatureBlockReason(type){
 if(type!=='school'&&type!=='dorm')return '';
 if(typeof p2!=='undefined'&&p2&&typeof p2.peopleEnabled==='function'&&p2.peopleEnabled())return '';
 return (type==='school'?'学校':'宿舍')+'是实验功能，当前默认关闭';
}
function placeBuilding(type,x,z,rot,free=false,batch=false,variant){
 // R10-E：石基住宅是民居的扩容变体（type 仍为 house，b.variant='stone'），
 // 这样床位/家庭/入住/拆除等所有按 type==='house' 的判定无需分叉；变体随建筑自身存档。
 // 身份、定义、占地、名称全部从 resolveBuilding 的同一结果派生。
 const resolvedPlace=resolveBuilding(type,variant);
 if(resolvedPlace.variantMeta?.upgradeOnly){message('该变体只能通过原地升级获得。');return false}
 const buildType=resolvedPlace.canonicalType,buildVariant=resolvedPlace.variant||undefined,def=resolvedPlace.definition;
 const initialCamp=buildType==='gather'&&!free&&frontierCampAvailable();
 const stoneVariant=buildVariant==='stone';
 if(!canPlace(buildType,x,z,rot)){message('这里无法建造：'+placeBlockReason(buildType,x,z,rot)+'。');return false}
 const featureBlock=buildingFeatureBlockReason(buildType);
 if(featureBlock){message(featureBlock+'；可在控制台执行 p2.peopleEnable() 开启。');return false}
const cost=def.cost||{};const shortage=!free&&buildingShortage(cost);if(shortage){message(shortage+'。');return false}if(!free){const stoneCost=Math.max(0,Number(cost.stone)||0);if(stoneCost>0)industrialSpendCentralFirst('stone',stoneCost);p2.food.consume(cost.food||0)}
 const cells=footprintCells(buildType,x,z,rot);
 const reserved=new Set(excavations.map(q=>q.t));
 const unassigned=cells.filter(t=>!reserved.has(t));
 const cellIds=new Set(unassigned.map(t=>t.z*GRID_W+t.x));clearRegrowth(cellIds);const treeIds=treePositions.map((p,i)=>({p,i})).filter(o=>cellIds.has(o.p.cell)&&!removedForest.has(o.i)).map(o=>o.i);const rockTiles=unassigned.filter(t=>t.type==='rock');const obstacles=[...treeIds.map(i=>({kind:'tree',id:i,progress:0})),...rockTiles.map(t=>({kind:'rock',id:t.z*GRID_W+t.x,t,progress:0,expectedRemaining:surfaceRockRemaining(t)}))];const requiredWood=def.cost.wood||0;let b={id:nextBuildingId(buildings),type:buildType,x,z,rot,progress:0,inputs:{},...(buildType==='lumber'?{forestCut:true,forestPlant:SCENARIO.policies.forestry.defaultPlant}:{}),occupants:(buildType==='house'||buildType==='hall'||buildType==='dorm')?0:undefined,variant:buildVariant,...(initialCamp?{frontierCamp:true}:{}),stage:'clearing',obstacles,obstacleIndex:0,clearProgress:0,mesh:makeBuilding(buildType,x,z,rot,0,buildVariant),site:makeConstructionSite(buildType,x,z,rot),workers:[],deliveryWorkers:[],materialsRequired:requiredWood,materialsDelivered:0,materialsInTransit:0,active:true,priority:1,staffLimit:def.jobs||0};world.add(b.mesh);world.add(b.site);shadowDirty=true;buildings.push(b);if(buildType==='warehouse')industrialWarehouseNormalize(b);
 cells.forEach(t=>t.build=b);invalidateWalkConnectivity('placeBuilding');syncSiteStage(b);if(initialCamp)resources.frontierCampUsed=true;if(batch)return true;clearDropFootprint();message(`${def.label}施工场已划定。劳动力将先清理占地内的树木和岩石，再配送材料并逐步建造。`);refreshHUD();return true}
function clearRegrowth(cellIds){
for(const id of stumps)if(cellIds.has(treePositions[id].cell))stumps.delete(id);
for(const id of saplings.keys())if(cellIds.has(treePositions[id].cell)){
 saplings.delete(id);removedForest.delete(id);removeTreeInstance(id);
}
}

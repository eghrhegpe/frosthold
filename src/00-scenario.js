import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
// 场景配置（Scenario）：一套统一模拟引擎 + 每局一份场景参数。
// 原则见 docs/scenario-config.md：场景只声明 起始条件 / 环境事件 / 经营政策 / 功能 / 引导，
// 不复制人口、粮食、林业、采集、建造等模拟公式。?first30 是五年挑战教学场景，其余入口是自由经营。
// 模拟引擎只读 policies / environment / features 中的参数，不读场景 id。
const SCENARIO_DEFS={
 free:{
  id:'free',label:'自由经营',saveSlot:'frosthold-three-save',
  starting:{layout:'default',defaultAutoFarm:false},
  environment:{events:{raids:true}},
  policies:{
   forestry:{
    defaultPlant:true,                // 新建护林小屋默认开启补种；已有建筑/存档里的玩家选择优先
    cutPlan:'spatial',                // 采伐规划：spatial 按树木 ID 预留并消耗采伐令牌；legacy 为旧配额规划
   },
   immigration:{mode:'growth'}, // growth 自然增长：住房/口粮(≥20 且预测期内不断粮)/健康 达标后按 20 s 定时接纳 1 人
   forage:{                           // 公共林食账本：采集小屋与狩猎小屋共享每棵树每季的额度
    perTreeSeasonYield:1.5,
    perBuildingSeasonCap:null,        // 单屋每季上限；null = 不设上限
    firstSeasonAvailable:true,        // 第 1 年春天即可采集
    reserveOnAssign:false,            // 派工途中不预留树（走到才扣额度）
    protectForageTrees:false,         // 采集/狩猎屋旁 6 棵树禁止采伐
   },
   labor:{
    fixedPosts:true,                  // 固定伐木岗（workOptions.posts）
    autoFarmHarvest:true,             // 固定农职在秋收窗口可中断去抢收
    teachingRelief:false,             // 教学救济优先队列（默认关，保持自由经营原有派工顺序）
    idleRetryInterval:0,              // 空闲派工失败后的额外重试上限；0 = 不额外限流（保持原有每 tick 尝试）
   },
   production:{                        // 统一生产目标口径（缺口公式见 47-production-targets.js）
    toolTarget:'cap',                  // 工具目标：cap 补满工具岗位容量；order 按场景订单件数
    fuel:{perPerson:0,reserve:0,housingHeat:true,trackWinterRemaining:false,includePlannedArrivals:false,ceil:false},
   },
   storage:{
    depotRawGrainBuffer:0,            // 中央堆场为成品口粮交付保留的容量（原粮不能占）
    millOutputHeadroom:12,            // 全局为磨坊成品保留的容量余量 = waterBatch(6) × waterOutputWait(2)，契约见 T35
   },
  },
  features:{family:true,buildSequence:true,yearbook:true,wildlife:false}, // 家庭实验/阶段建议/年度回顾
  guidance:{mode:'free-play',catalog:'default'},
 },
 'five-year':{
  id:'five-year',label:'五年挑战',saveSlot:'frosthold-first30-v1',
  starting:{layout:'challenge',defaultAutoFarm:true},
  environment:{events:{raids:false}},
  policies:{
   forestry:{defaultPlant:false,cutPlan:'legacy'},
   immigration:{mode:'scheduled',arrivalSeason:2}, // 夏末（换季进入秋季时）按配额接人；仍走同一个 admissionPlan + spawnVillager
   forage:{perTreeSeasonYield:1.5,perBuildingSeasonCap:9,firstSeasonAvailable:false,reserveOnAssign:true,protectForageTrees:true},
   labor:{fixedPosts:false,autoFarmHarvest:false,teachingRelief:true,idleRetryInterval:0.5},
   production:{toolTarget:'order',fuel:{perPerson:0.012,reserve:4,housingHeat:false,trackWinterRemaining:true,includePlannedArrivals:true,ceil:true}},
   storage:{
    depotRawGrainBuffer:12,           // 五年挑战：中央堆场为成品口粮预留 12 容量
    millOutputHeadroom:12,            // 生产链容量要求（两场景同值，不是场景差异）；契约见 T35
   },
  },
  features:{family:false,buildSequence:false,yearbook:false,wildlife:false},
  guidance:{mode:'five-year',catalog:'challenge'},
 },
};
const SCENARIO_ID=/(?:^|[?&])first30(?:=1)?(?:&|$)/.test(typeof location!=='undefined'&&location.search||'')?'five-year':'free';
const SCENARIO=SCENARIO_DEFS[SCENARIO_ID];
// 玩家入口：自由经营/五年挑战默认关闭野生动物；在地址后加 ?wildlife=1 开启鹿群区域种群。
const WILDLIFE_QUERY=/(?:^|[?&])wildlife(?:=1)?(?:&|$)/.test(typeof location!=='undefined'&&location.search||'');
if(WILDLIFE_QUERY)SCENARIO.features.wildlife=true;
// 兼容旧代码里的布尔量：只在没有进入具体规则分支的地方继续使用。
const first30=SCENARIO_ID==='five-year';
const saveSlot=SCENARIO.saveSlot;

// ---- 世界实例启动配置（P0：地图种子参数化与存档世界身份）----
// 页面启动顺序：00-scenario.js → 00-scene.js。这里先解析当前入口的存档槽，
// 读取已保存世界的种子/身份；没有存档时才把 ?seed=N 当作新世界种子。
const WORLD_DEFAULT_SEED=719, WORLD_DEFAULT_WIDTH=22, WORLD_DEFAULT_HEIGHT=22;
function parseWorldSeed(raw){
 const n=Number(raw);
 return Number.isInteger(n)&&n>=0&&n<=0xffffffff?n>>>0:null;
}
function readBootSave(slot){
 try{const raw=localStorage.getItem(slot);const d=raw?JSON.parse(raw):null;return d&&typeof d==='object'?d:null}catch(e){return null}
}
let worldInstanceSeq=0;
function makeWorldInstanceId(seed){
 worldInstanceSeq++;
 return `world-${(seed>>>0).toString(36)}-${Date.now().toString(36)}-${worldInstanceSeq.toString(36)}`;
}
const WORLD_BOOT=(()=>{
 const search=typeof location!=='undefined'&&location.search||'';
 const fresh=/(?:^|[?&])new(?:=1)?(?:&|$)/.test(search);
 const m=search.match(/(?:^|[?&])seed=(\d+)(?:&|$)/);
 const querySeed=m?parseWorldSeed(m[1]):null;
 const saved=fresh?null:readBootSave(saveSlot);
 const savedWorld=saved&&saved.world&&typeof saved.world==='object'?saved.world:null;
 const savedSeed=savedWorld?parseWorldSeed(savedWorld.seed):null;
 let seed=WORLD_DEFAULT_SEED;
 if(savedSeed!==null)seed=savedSeed;
 else if((fresh||!saved)&&querySeed!==null)seed=querySeed;
 const width=savedWorld&&Number.isInteger(savedWorld.width)?savedWorld.width:WORLD_DEFAULT_WIDTH;
 const height=savedWorld&&Number.isInteger(savedWorld.height)?savedWorld.height:WORLD_DEFAULT_HEIGHT;
 const savedId=savedWorld&&typeof savedWorld.id==='string'&&savedWorld.id?savedWorld.id:null;
 return {seed,width,height,id:savedId||makeWorldInstanceId(seed),fresh,hadSave:!!saved};
})();
let freshBootConsumed=false;
// 新世界启动参数只消费一次：进入游戏后把 ?new=1 从地址栏拿掉（保留 seed），
// 这样玩家之后刷新页面是加载已有世界，而不是再次清档重建。种子仍留在地址里，
// 首次自动保存前的刷新也能回到同一张地图。
function consumeFreshBootQuery(){
 if(!WORLD_BOOT.fresh||freshBootConsumed)return;
 freshBootConsumed=true;
 if(typeof history==='undefined'||!history.replaceState||typeof location==='undefined')return;
 try{
  const kept=String(location.search||'').replace(/^\?/,'').split('&').filter(p=>p&&p!=='new'&&p!=='new=1');
  const cleaned=kept.length?'?'+kept.join('&'):'';
  history.replaceState(null,'',(location.pathname||'')+cleaned+(location.hash||''));
 }catch(e){}
}

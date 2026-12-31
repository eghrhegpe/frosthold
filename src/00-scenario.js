import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
// 世界基线（唯一一套）：世界创建、经济、生态与模拟规则只有这一份。
// 五年挑战是附加在世界存档上的任务对象（见 48-first-30.js），只记录目标、成绩与教学提示；
// 它不改地图初始化、存档槽、人口/林食/生产/劳动规则，也不因进入或离开任务切换世界。
const SCENARIO={
 id:'free',label:'自由经营',saveSlot:'frosthold-three-save',
 starting:{},
 environment:{events:{raids:true}},
 policies:{
  forestry:{defaultPlant:true},
  immigration:{mode:'growth'}, // 自然增长：住房/口粮/健康达标后按 20 s 定时接纳 1 人
  forage:{perTreeSeasonYield:1.5}, // 公共林食账本：每棵树每季 1.5 粮，采集/狩猎共享
  labor:{fixedPosts:true,autoFarmHarvest:true},
  production:{fuel:{housingHeat:true}},
  storage:{millOutputHeadroom:12},
 },
 features:{family:true,buildSequence:true,yearbook:true,wildlife:false},
 guidance:{mode:'free-play',catalog:'default'},
};
// 玩家入口：默认关闭野生动物；在地址后加 ?wildlife=1 开启鹿群区域种群。
const WILDLIFE_QUERY=/(?:^|[?&])wildlife(?:=1)?(?:&|$)/.test(typeof location!=='undefined'&&location.search||'');
if(WILDLIFE_QUERY)SCENARIO.features.wildlife=true;
const saveSlot=SCENARIO.saveSlot;
const LEGACY_CHALLENGE_SLOT='frosthold-first30-v1';
const BOOT_CHALLENGE_QUERY=/(?:^|[?&])first30(?:=1)?(?:&|$)/.test(typeof location!=='undefined'&&location.search||'');
const BOOT_LEGACY_QUERY=/(?:^|[?&])legacy=(?:first30|1)(?:&|$)/.test(typeof location!=='undefined'&&location.search||'');
// 任务是否附加在当前世界；由 48-first-30.js 的 attach/detach 在运行时切换。
let first30=false;
// 读档失败的页面不能继续模拟或写入统一槽，必须重新加载干净页面。
let persistenceLoadBlocked=false;

// ---- 世界实例启动配置（P0：地图种子参数化与存档世界身份）----
// 页面启动顺序：00-scenario.js → 00-scene.js。所有入口共用同一个存档槽；
// 若统一槽还没有存档，而玩家从旧挑战入口进入且旧挑战槽仍存在，则只读载入旧世界并在下次保存时写入统一槽。
const WORLD_DEFAULT_SEED=719, WORLD_DEFAULT_WIDTH=22, WORLD_DEFAULT_HEIGHT=22;
function parseWorldSeed(raw){
 const n=Number(raw);
 return Number.isInteger(n)&&n>=0&&n<=0xffffffff?n>>>0:null;
}
function parseStoredWorld(raw){
 // 只有真的缺键才是空档；"null"、损坏 JSON、数组、空壳都不是新世界。
 if(raw===null)return null;
 const d=JSON.parse(raw);
 const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
 if(!object(d)||!object(d.resources)||!Array.isArray(d.buildings)||!d.buildings.length)
  throw new Error('存档缺少有效的世界资源或建筑列表');
 if(d.world!==undefined){
  if(!object(d.world))throw new Error('存档世界元数据无效');
  if(d.world.seed!==undefined&&(!Number.isInteger(d.world.seed)||d.world.seed<0||d.world.seed>0xffffffff))throw new Error('存档世界种子无效');
  if((d.world.width!==undefined&&d.world.width!==WORLD_DEFAULT_WIDTH)||(d.world.height!==undefined&&d.world.height!==WORLD_DEFAULT_HEIGHT))
   throw new Error('存档地图尺寸不受当前版本支持');
 }
 return d;
}
let worldInstanceSeq=0;
let bootSaveSlot=saveSlot;
function makeWorldInstanceId(seed){
 worldInstanceSeq++;
 return `world-${(seed>>>0).toString(36)}-${Date.now().toString(36)}-${worldInstanceSeq.toString(36)}`;
}
const WORLD_BOOT=(()=>{
 const search=typeof location!=='undefined'&&location.search||'';
 const fresh=/(?:^|[?&])new(?:=1)?(?:&|$)/.test(search);
 const m=search.match(/(?:^|[?&])seed=(\d+)(?:&|$)/);
 const querySeed=m?parseWorldSeed(m[1]):null;
 let saved=null,fromLegacy=false,error=null;
 try{
  const raw=localStorage.getItem(saveSlot);
  // URL 本身不是删除授权。明确重置后，统一槽已经由按钮清空。
  if(fresh&&raw!==null)throw new Error('新世界链接不能覆盖已有存档，请先恢复现有世界或明确重置');
  saved=parseStoredWorld(raw);
  if(!saved&&!fresh&&(BOOT_CHALLENGE_QUERY||BOOT_LEGACY_QUERY)){
   bootSaveSlot=LEGACY_CHALLENGE_SLOT;
   const legacy=parseStoredWorld(localStorage.getItem(LEGACY_CHALLENGE_SLOT));
   if(legacy){saved=legacy;fromLegacy=true;}else bootSaveSlot=saveSlot;
  }
 }catch(e){error=String(e?.message||e);saved=null;}
 const savedWorld=saved&&saved.world&&typeof saved.world==='object'?saved.world:null;
 const savedSeed=savedWorld?parseWorldSeed(savedWorld.seed):null;
 let seed=WORLD_DEFAULT_SEED;
 if(savedSeed!==null)seed=savedSeed;
 else if((fresh||!saved)&&querySeed!==null)seed=querySeed;
 const width=savedWorld&&Number.isInteger(savedWorld.width)?savedWorld.width:WORLD_DEFAULT_WIDTH;
 const height=savedWorld&&Number.isInteger(savedWorld.height)?savedWorld.height:WORLD_DEFAULT_HEIGHT;
 const savedId=savedWorld&&typeof savedWorld.id==='string'&&savedWorld.id?savedWorld.id:null;
 return {seed,width,height,id:savedId||makeWorldInstanceId(seed),fresh,hadSave:!!saved,fromLegacy,error};
})();
let freshBootConsumed=false;
// 新世界启动参数只消费一次：进入游戏后把 ?new=1 从地址栏拿掉（保留 seed），
// 这样玩家之后刷新页面是加载已有世界，而不是再次清档重建。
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
// 任务附加/解除后把 ?first30 从地址栏移除；任务状态随世界存档恢复，不再靠 URL 选世界。
function cleanChallengeQuery(){
 if(typeof history==='undefined'||!history.replaceState||typeof location==='undefined')return;
 try{
  const kept=String(location.search||'').replace(/^\?/,'').split('&').filter(p=>p&&p!=='first30'&&p!=='first30=1');
  const cleaned=kept.length?'?'+kept.join('&'):'';
  history.replaceState(null,'',(location.pathname||'')+cleaned+(location.hash||''));
 }catch(e){}
}

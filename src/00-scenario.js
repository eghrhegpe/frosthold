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

// ---- 世界实例启动配置（P0：地图种子参数化与存档世界身份）----
// 页面启动顺序：00-scenario.js → 00-scene.js。所有入口共用同一个存档槽；
// 若统一槽还没有存档，而玩家从旧挑战入口进入且旧挑战槽仍存在，则只读载入旧世界并在下次保存时写入统一槽。
const WORLD_DEFAULT_SEED=719, WORLD_DEFAULT_WIDTH=22, WORLD_DEFAULT_HEIGHT=22;
const WORLD_INDEX_KEY='frosthold-worlds-v1';
const WORLD_ARCHIVE_PREFIX='frosthold-world-';
function parseWorldSeed(raw){
 const n=Number(raw);
 return Number.isInteger(n)&&n>=0&&n<=0xffffffff?n>>>0:null;
}
function parseWorldId(raw){
 try{const s=decodeURIComponent(String(raw||''));return /^[A-Za-z0-9_-]{1,160}$/.test(s)?s:null}catch(e){return null}
}
function worldArchiveKey(id){return WORLD_ARCHIVE_PREFIX+id}
function readStorageRaw(key){try{return localStorage.getItem(key)}catch(e){return null}}
function writeStorageRaw(key,value){try{localStorage.setItem(key,value);return true}catch(e){return false}}
function removeStorageRaw(key){try{localStorage.removeItem(key);return true}catch(e){return false}}
function parseWorldSave(raw){try{const d=raw?JSON.parse(raw):null;return d&&typeof d==='object'?d:null}catch(e){return null}}
function readBootSave(slot){return parseWorldSave(readStorageRaw(slot))}
function emptyWorldRegistry(){return {version:1,activeId:null,worlds:[]}}
function readWorldRegistry(){
 const d=parseWorldSave(readStorageRaw(WORLD_INDEX_KEY));
 if(!d||typeof d!=='object')return emptyWorldRegistry();
 const seen=new Set(),worlds=[];
 for(const raw of Array.isArray(d.worlds)?d.worlds:[]){
  if(!raw||typeof raw!=='object')continue;
  const id=parseWorldId(raw.id);if(!id||seen.has(id))continue;
  const seed=parseWorldSeed(raw.seed);
  seen.add(id);
  worlds.push({
   id,seed:seed===null?WORLD_DEFAULT_SEED:seed,
   width:Number.isInteger(raw.width)?raw.width:WORLD_DEFAULT_WIDTH,
   height:Number.isInteger(raw.height)?raw.height:WORLD_DEFAULT_HEIGHT,
   name:typeof raw.name==='string'&&raw.name?raw.name:undefined,
   createdAt:Number.isFinite(raw.createdAt)?raw.createdAt:0,
   updatedAt:Number.isFinite(raw.updatedAt)?raw.updatedAt:0,
   year:Number.isInteger(raw.year)?raw.year:1,
   seasonIndex:Number.isInteger(raw.seasonIndex)?raw.seasonIndex:0,
   population:Number.isInteger(raw.population)?raw.population:5,
   challenge:!!raw.challenge,
  });
 }
 return {version:1,activeId:parseWorldId(d.activeId),worlds};
}
function writeWorldRegistry(reg){
 const out={version:1,activeId:parseWorldId(reg?.activeId),worlds:(reg?.worlds||[]).filter(w=>parseWorldId(w?.id)).map(w=>({
  id:w.id,seed:w.seed>>>0,width:w.width|0,height:w.height|0,...(w.name?{name:w.name}:{}),
  createdAt:w.createdAt||0,updatedAt:w.updatedAt||0,year:w.year||1,seasonIndex:w.seasonIndex||0,
  population:Number.isInteger(w.population)?w.population:5,challenge:!!w.challenge,
 }))};
 return writeStorageRaw(WORLD_INDEX_KEY,JSON.stringify(out));
}
function upsertWorldEntry(reg,entry){
 if(!reg||!entry||!parseWorldId(entry.id))return null;
 const i=reg.worlds.findIndex(w=>w.id===entry.id), old=i>=0?reg.worlds[i]:null;
 const merged={
  ...entry,
  ...(old?.name&&!entry.name?{name:old.name}:{}),
  createdAt:old?.createdAt||entry.createdAt||Date.now(),
  updatedAt:Math.max(old?.updatedAt||0,entry.updatedAt||0),
 };
 if(i>=0)reg.worlds[i]=merged;else reg.worlds.push(merged);
 return merged;
}
function worldEntryFromSave(d,fallback={}){
 const w=d&&d.world&&typeof d.world==='object'?d.world:{};
 const id=parseWorldId(w.id)||parseWorldId(fallback.id);if(!id)return null;
 const now=Date.now();
 const seed=parseWorldSeed(w.seed), fallbackSeed=parseWorldSeed(fallback.seed);
 return {
  id,
  seed:seed===null?(fallbackSeed===null?WORLD_DEFAULT_SEED:fallbackSeed):seed,
  width:Number.isInteger(w.width)?w.width:(Number.isInteger(fallback.width)?fallback.width:WORLD_DEFAULT_WIDTH),
  height:Number.isInteger(w.height)?w.height:(Number.isInteger(fallback.height)?fallback.height:WORLD_DEFAULT_HEIGHT),
  name:fallback.name,
  createdAt:Number.isFinite(fallback.createdAt)?fallback.createdAt:now,
  updatedAt:Number.isFinite(d?.savedAt)?d.savedAt:(Number.isFinite(fallback.updatedAt)?fallback.updatedAt:now),
  year:Number.isInteger(d?.year)?d.year:(Number.isInteger(fallback.year)?fallback.year:1),
  seasonIndex:Number.isInteger(d?.seasonIndex)?d.seasonIndex:(Number.isInteger(fallback.seasonIndex)?fallback.seasonIndex:0),
  population:Number.isInteger(d?.population)?d.population:(Number.isInteger(fallback.population)?fallback.population:5),
  challenge:!!(d?.challenge||d?.lesson||fallback.challenge),
 };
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
 const wm=search.match(/(?:^|[?&])world=([^&]+)(?:&|$)/);
 const queryWorldId=wm?parseWorldId(wm[1]):null;
 const reg=readWorldRegistry();
 let switched=false,worldMissing=false;
 // 普通 ?world=<id> 是世界切换入口：先保存当前活动槽到归档，再把目标世界放入唯一活动槽。
 if(queryWorldId&&!fresh){
  const activeRaw=readStorageRaw(saveSlot), activeDoc=parseWorldSave(activeRaw);
  const activeId=parseWorldId(activeDoc?.world?.id)||reg.activeId;
  if(queryWorldId!==activeId){
   if(activeRaw&&activeId){
    if(writeStorageRaw(worldArchiveKey(activeId),activeRaw)){const e=worldEntryFromSave(activeDoc,{id:activeId});if(e)upsertWorldEntry(reg,e)}
   }
   const targetRaw=readStorageRaw(worldArchiveKey(queryWorldId));
   if(targetRaw&&writeStorageRaw(saveSlot,targetRaw)){
    removeStorageRaw(worldArchiveKey(queryWorldId));
    const td=parseWorldSave(targetRaw);const te=worldEntryFromSave(td,{id:queryWorldId});if(te)upsertWorldEntry(reg,te);
    reg.activeId=queryWorldId;switched=true;
   }else worldMissing=true;
  }else if(activeId){reg.activeId=activeId}
  writeWorldRegistry(reg);
 }
 // 新建/重置世界：?new=1 会丢弃活动槽里的旧状态；除了显式重置同一 world id 外，先把旧世界归档保留。
 if(fresh){
  const rawNow=readStorageRaw(saveSlot), docNow=parseWorldSave(rawNow);
  const oldId=parseWorldId(docNow?.world?.id)||reg.activeId;
  if(rawNow&&oldId&&oldId!==queryWorldId){
   if(writeStorageRaw(worldArchiveKey(oldId),rawNow)){const e=worldEntryFromSave(docNow,{id:oldId});if(e)upsertWorldEntry(reg,e)}
  }
 }
 let saved=fresh?null:readBootSave(saveSlot);
 let fromLegacy=false;
 if(!saved&&!fresh&&!queryWorldId&&(BOOT_CHALLENGE_QUERY||BOOT_LEGACY_QUERY)){
  const legacy=readBootSave(LEGACY_CHALLENGE_SLOT);
  if(legacy){saved=legacy;fromLegacy=true;bootSaveSlot=LEGACY_CHALLENGE_SLOT;}
 }
 const savedWorld=saved&&saved.world&&typeof saved.world==='object'?saved.world:null;
 const savedSeed=savedWorld?parseWorldSeed(savedWorld.seed):null;
 const resetEntry=fresh&&queryWorldId?reg.worlds.find(w=>w.id===queryWorldId):null;
 let seed=WORLD_DEFAULT_SEED;
 if(savedSeed!==null)seed=savedSeed;
 else if(querySeed!==null&&(fresh||!saved))seed=querySeed;
 else if(resetEntry&&parseWorldSeed(resetEntry.seed)!==null)seed=resetEntry.seed>>>0;
 const width=savedWorld&&Number.isInteger(savedWorld.width)?savedWorld.width:(resetEntry?.width||WORLD_DEFAULT_WIDTH);
 const height=savedWorld&&Number.isInteger(savedWorld.height)?savedWorld.height:(resetEntry?.height||WORLD_DEFAULT_HEIGHT);
 let id=parseWorldId(savedWorld?.id);
 if(!id&&fresh&&queryWorldId)id=queryWorldId;
 if(!id&&!fresh&&!saved&&!fromLegacy&&reg.activeId){
  const cand=reg.worlds.find(w=>w.id===reg.activeId);
  if(cand&&(cand.seed>>>0)===(seed>>>0))id=cand.id;
 }
 if(!id)id=makeWorldInstanceId(seed);
 const existing=reg.worlds.find(w=>w.id===id);
 const entry=worldEntryFromSave(saved,{
  id,seed,width,height,createdAt:existing?.createdAt||Date.now(),updatedAt:existing?.updatedAt||Date.now(),
  year:existing?.year??1,seasonIndex:existing?.seasonIndex??0,population:existing?.population??5,
  challenge:existing?.challenge??false,
 });
 if(entry){entry.seed=seed;entry.width=width;entry.height=height;upsertWorldEntry(reg,entry)}
 reg.activeId=id;writeWorldRegistry(reg);
 return {seed,width,height,id,fresh,hadSave:!!saved,fromLegacy,worldQuery:!!queryWorldId,switched,worldMissing};
})();
let freshBootConsumed=false;
// 启动参数只消费一次：进入游戏后把 ?new=1 与世界切换用的 ?world= 从地址栏拿掉，保留 seed/其它开关，
// 这样玩家之后刷新页面是加载当前活动世界，而不是再次清档或重复切换。
function consumeFreshBootQuery(){
 if((!WORLD_BOOT.fresh&&!WORLD_BOOT.worldQuery)||freshBootConsumed)return;
 freshBootConsumed=true;
 if(typeof history==='undefined'||!history.replaceState||typeof location==='undefined')return;
 try{
  const kept=String(location.search||'').replace(/^\?/,'').split('&').filter(p=>p&&p!=='new'&&p!=='new=1'&&!p.startsWith('world='));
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

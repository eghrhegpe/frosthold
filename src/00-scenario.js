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
  forage:{perTreeSeasonYield:.5,perCellSeasonYield:1}, // 成树生食额度与地格生态承载量，采集全村共享；历史存档森林式狩猎兼容，新世界默认鹿群
  labor:{fixedPosts:true,autoFarmHarvest:true},
  production:{fuel:{housingHeat:true}},
  storage:{millOutputHeadroom:12},
 },
 features:{family:true,yearbook:true,wildlife:true},
 guidance:{mode:'free-play',catalog:'default'},
};
// 新世界统一采用真实鹿群；历史存档的模式由持久化恢复，不由地址栏切换。
const saveSlot=SCENARIO.saveSlot;
const LEGACY_CHALLENGE_SLOT='frosthold-first30-v1';
const BOOT_CHALLENGE_QUERY=/(?:^|[?&])first30(?:=1)?(?:&|$)/.test(typeof location!=='undefined'&&location.search||'');
const BOOT_LEGACY_QUERY=/(?:^|[?&])legacy=(?:first30|1)(?:&|$)/.test(typeof location!=='undefined'&&location.search||'');
// 任务是否附加在当前世界；由 48-first-30.js 的 attach/detach 在运行时切换。
let first30=false;
// 读档失败的页面不能继续模拟或写入统一槽，必须重新加载干净页面。
let persistenceLoadBlocked=false;

// ---- 世界实例启动配置（P0/P1：地图种子参数化、世界身份与多世界目录）----
// 页面启动顺序：00-scenario.js → 00-scene.js。当前激活世界仍使用统一槽 `frosthold-three-save`，
// 其他世界归档在 `frosthold-world-v1:<id>`；目录 `frosthold-worlds-v1` 记录世界列表与最近激活 id。
// 这样旧存档/旧测试仍从统一槽恢复，同时多个世界可以独立保存、切换和继续经营。
const WORLD_DEFAULT_SEED=719, WORLD_DEFAULT_WIDTH=36, WORLD_DEFAULT_HEIGHT=36;
const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;
// 地形生成版本：历史存档缺省 version 1（旧 F 生成器），36 地图默认 version 2（F3 径向森林）；
// version 3（F4 世界坐标空间场）仅在显式指定 terrain=f4 / terrainVersion=3 时启用，第一阶段只开放 22/44。
const TERRAIN_VERSION_LEGACY=1, TERRAIN_VERSION_F3=2, TERRAIN_VERSION_F4=3;
const F4_GAME_SIZES=Object.freeze([22,44]), F4_DEFAULT_SIZE=22;
// F4 领土身份固定为 11×11 世界坐标块；初始拥有中央四块。列表顺序与 ownedTerritories() 一致。
const F4_INITIAL_TERRITORY_COORDS=Object.freeze([[-1,-1],[0,-1],[-1,0],[0,0]]);
function validTerrainVersion(v){return v===TERRAIN_VERSION_LEGACY||v===TERRAIN_VERSION_F3||v===TERRAIN_VERSION_F4?v:null}
function defaultTerrainVersion(w,h){return (Number(w)>=36||Number(h)>=36)?TERRAIN_VERSION_F3:TERRAIN_VERSION_LEGACY}
function savedTerrainVersion(d){
 const w=d?.world;
 if(!w||!Object.hasOwn(w,'terrainVersion'))return TERRAIN_VERSION_LEGACY;
 const v=w.terrainVersion;
 if(v!==TERRAIN_VERSION_LEGACY&&v!==TERRAIN_VERSION_F3&&v!==TERRAIN_VERSION_F4)throw new Error('存档地形生成版本不受支持');
 return v;
}
function validWorldDimension(v){return Number.isInteger(v)&&v>=WORLD_MIN_SIZE&&v<=WORLD_MAX_SIZE}
function validWorldDimensions(w,h){return validWorldDimension(w)&&validWorldDimension(h)}
function validF4GameDimensions(w,h){return Number.isInteger(w)&&Number.isInteger(h)&&w===h&&F4_GAME_SIZES.includes(w)}
function validateSavedF4Territories(d){
 const list=d?.world?.territories;
 if(list===undefined)return; // 旧 F4 存档没有该字段：读档时默认中央四块
 if(!Array.isArray(list))throw new Error('存档 F4 领土列表无效');
 const width=d.world.width,height=d.world.height;
 if(!validF4GameDimensions(width,height))throw new Error('存档 F4 地图尺寸不受支持（仅支持 22×22 或 44×44）');
 const half=width/F4Terrain.TERRITORY_SIZE/2,seen=new Set();
 for(const item of list){
  if(!Array.isArray(item)||item.length!==2||!Number.isInteger(item[0])||!Number.isInteger(item[1]))throw new Error('存档 F4 领土坐标无效');
  const [tx,tz]=item;
  if(tx<-half||tx>=half||tz<-half||tz>=half)throw new Error('存档 F4 领土坐标超出地图范围');
  const key=tx+','+tz;if(seen.has(key))throw new Error('存档 F4 领土列表存在重复');seen.add(key);
 }
 const initial=F4_INITIAL_TERRITORY_COORDS;
 for(const [tx,tz] of initial)if(!seen.has(tx+','+tz))throw new Error('存档 F4 领土缺少初始领土');
 const queue=initial.map(([x,z])=>[x,z]),visited=new Set(initial.map(([x,z])=>x+','+z));
 while(queue.length){
  const [x,z]=queue.shift();
  for(const [nx,nz] of [[x+1,z],[x-1,z],[x,z+1],[x,z-1]]){
   const key=nx+','+nz;if(seen.has(key)&&!visited.has(key)){visited.add(key);queue.push([nx,nz])}
  }
 }
 if(visited.size!==seen.size)throw new Error('存档 F4 领土必须与初始领土四邻相连');
}
function terrainSupportsDimensions(v,w,h){return v===TERRAIN_VERSION_F4?validF4GameDimensions(w,h):validWorldDimensions(w,h)}
function terrainDimensionError(v,w,h){
 return v===TERRAIN_VERSION_F4?`F4 地形仅支持 22×22 或 44×44（收到 ${w}×${h}）`:`地图尺寸必须为 ${WORLD_MIN_SIZE}~${WORLD_MAX_SIZE} 的整数（收到 ${w}×${h}）`;
}
const WORLD_STORE_KEY='frosthold-worlds-v1';
const WORLD_ARCHIVE_PREFIX='frosthold-world-v1:';
function parseWorldSeed(raw){
 const n=Number(raw);
 return Number.isInteger(n)&&n>=0&&n<=0xffffffff?n>>>0:null;
}
function parseStoredWorld(raw){
 // 只有真的缺键才是空档；"null"、损坏 JSON、数组、空壳都不是新世界。
 if(raw===null)return null;
 // 原生读档传字符串；内存快照恢复允许传已解析的对象（调用方负责持有独立副本）。
 const d=typeof raw==='string'?JSON.parse(raw):raw;
 const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
 if(!object(d)||!object(d.resources)||!Array.isArray(d.buildings)||!d.buildings.length)
  throw new Error('存档缺少有效的世界资源或建筑列表');
 if(d.world!==undefined){
  if(!object(d.world))throw new Error('存档世界元数据无效');
  if(d.world.seed!==undefined&&(!Number.isInteger(d.world.seed)||d.world.seed<0||d.world.seed>0xffffffff))throw new Error('存档世界种子无效');
  const tv=savedTerrainVersion(d);
  const hasW=d.world.width!==undefined,hasH=d.world.height!==undefined;
  if((hasW||hasH)&&tv===TERRAIN_VERSION_F4){
   if(!validF4GameDimensions(d.world.width,d.world.height))throw new Error('存档 F4 地图尺寸不受支持（仅支持 22×22 或 44×44）');
  }else if((hasW&&!validWorldDimension(d.world.width))||(hasH&&!validWorldDimension(d.world.height))){
   throw new Error(`存档地图尺寸不受当前版本支持（支持 ${WORLD_MIN_SIZE}~${WORLD_MAX_SIZE}）`);
  }
  if(tv===TERRAIN_VERSION_F4)validateSavedF4Territories(d);
 }
 savedMaterialVersion(d);savedFrontierVersion(d);savedTerrainVersion(d);
 return d;
}
// Material units belong to the world, not a player toggle.
function savedMaterialVersion(d){
 // V1 材料经济已移除：只接受 V2。旧 V1 存档在解析阶段明确拒绝，不混入现行模拟。
 const v=d?.world?.materialVersion;
 if(v!==2)throw new Error('仅支持实体材料 V2 存档，V1 经济模式已移除');
 return 2;
}
function savedFrontierVersion(d){
 const w=d?.world;
 if(!w||!Object.hasOwn(w,'frontierVersion'))return 0;
 const v=w.frontierVersion;
 if(v!==0&&v!==1)throw new Error('存档开局与地图规则版本不受支持');
 return v;
}
// Cold saves rebuild the world at startup; in-process restores may only target the already
// allocated grid. Archive ID/name are slot metadata, not part of simulation compatibility.
// Unknown rules throw via the existing readers; known but different identities are reported.
function worldIdentityMismatch(d,active,hot=false){
 const label=hot?'快照':'存档',w=d.world||{};
 const mismatch=(field,error)=>({ok:false,code:'worldMismatch',field,error});
 for(const [field,read,name] of [['materialVersion',savedMaterialVersion,'材料单位'],['frontierVersion',savedFrontierVersion,'开局地图'],['terrainVersion',savedTerrainVersion,'地形生成版本']]){
  const actual=read(d),expected=active[field];
  if(actual!==expected)return mismatch(field,`${label}${name}与当前世界不一致（${actual} ≠ ${expected}）`);
 }
 // A missing seed in a historical native save means the world chosen at boot. Preserve
 // the snapshot-v1 seed semantics (its stored uint32 is compared unconditionally).
 if((hot||Number.isInteger(w.seed))&&(w.seed>>>0)!==(active.seed>>>0))return mismatch('seed',`${label}世界种子 ${w.seed} 与当前${hot?'世界':'地图'}种子 ${active.seed} 不一致`);
 const width=w.width??active.width,height=w.height??active.height;
 if(width!==active.width||height!==active.height)return mismatch('dimensions',`${label}地图尺寸 ${width}×${height} 与当前世界 ${active.width}×${active.height} 不一致`);
 return null;
}
let worldInstanceSeq=0;
function makeWorldInstanceId(seed){
 worldInstanceSeq++;
 return `world-${(seed>>>0).toString(36)}-${Date.now().toString(36)}-${worldInstanceSeq.toString(36)}`;
}
function worldArchiveKey(id){return WORLD_ARCHIVE_PREFIX+String(id);}
function readWorldStore(){
 let parsed=null;
 try{const raw=localStorage.getItem(WORLD_STORE_KEY);parsed=raw?JSON.parse(raw):null}catch(e){}
 if(!parsed||typeof parsed!=='object')parsed={};
 const worlds=Array.isArray(parsed.worlds)?parsed.worlds
  .filter(w=>w&&typeof w.id==='string'&&w.id&&parseWorldSeed(w.seed)!==null)
  .map(w=>{
   const tv=validTerrainVersion(w.terrainVersion)??defaultTerrainVersion(w.width,w.height);
   const ok=terrainSupportsDimensions(tv,w.width,w.height);
   const fallback=tv===TERRAIN_VERSION_F4?F4_DEFAULT_SIZE:WORLD_DEFAULT_WIDTH;
   return {...w,seed:parseWorldSeed(w.seed),terrainVersion:tv,width:ok?w.width:fallback,height:ok?w.height:(tv===TERRAIN_VERSION_F4?F4_DEFAULT_SIZE:WORLD_DEFAULT_HEIGHT)};
  }):[];
 const activeId=typeof parsed.activeId==='string'&&worlds.some(w=>w.id===parsed.activeId)?parsed.activeId:null;
 return {version:1,activeId,worlds};
}
function writeWorldStore(store){
 try{localStorage.setItem(WORLD_STORE_KEY,JSON.stringify({version:1,activeId:store.activeId||null,worlds:store.worlds||[]}))}catch(e){}
}
function nextWorldName(store){
 const used=new Set((store.worlds||[]).map(w=>w.name));
 let n=1;while(used.has(`世界 ${n}`))n++;
 return `世界 ${n}`;
}
function upsertWorldRecord(store,rec){
 const idx=store.worlds.findIndex(w=>w.id===rec.id);
 const now=Date.now();
 if(idx>=0){
  const prev=store.worlds[idx];
  store.worlds[idx]={...prev,...rec,
   name:rec.name||prev.name||nextWorldName(store),
   createdAt:prev.createdAt||rec.createdAt||now};
  return store.worlds[idx];
 }
 const out={createdAt:now,updatedAt:now,year:1,gameTime:0,population:0,buildings:0,challenge:false,hasSave:false,...rec,
  name:rec.name||nextWorldName(store)};
 store.worlds.push(out);
 return out;
}
// 从真实存档同步目录摘要：不复制整份存档，只记录列表展示需要的最小元数据。
function syncWorldSaveMeta(data){
 if(!data||!data.world||typeof data.world.id!=='string'||!data.world.id)return;
 const store=readWorldStore();
 const id=data.world.id;
 const prev=store.worlds.find(w=>w.id===id);
 const seed=parseWorldSeed(data.world.seed);
 upsertWorldRecord(store,{
  id,materialVersion:savedMaterialVersion(data),frontierVersion:savedFrontierVersion(data),terrainVersion:savedTerrainVersion(data),
  name:(typeof data.world.name==='string'&&data.world.name)?data.world.name:(prev?.name||nextWorldName(store)),
  seed:seed===null?(prev?.seed??WORLD_DEFAULT_SEED):seed,
  width:validWorldDimension(data.world.width)?data.world.width:(prev?.width??WORLD_DEFAULT_WIDTH),
  height:validWorldDimension(data.world.height)?data.world.height:(prev?.height??WORLD_DEFAULT_HEIGHT),
  updatedAt:Number.isFinite(data.savedAt)?data.savedAt:Date.now(),
  savedAt:Number.isFinite(data.savedAt)?data.savedAt:null,
  hasSave:true,
  year:Number.isFinite(data.year)?data.year:1,
  gameTime:Number.isFinite(data.gameTime)?data.gameTime:0,
  population:Number.isFinite(data.population)?data.population:0,
  buildings:Array.isArray(data.buildings)?data.buildings.length:0,
  challenge:!!(data.challenge||data.lesson),
 });
 store.activeId=id;
 writeWorldStore(store);
}
function ensureBootWorldRecord(store,saved,meta){
 const id=meta.id;
 const prev=store.worlds.find(w=>w.id===id);
 const name=meta.name||prev?.name||nextWorldName(store);
 if(saved){
  upsertWorldRecord(store,{
   id,seed:meta.seed,width:meta.width,height:meta.height,name,materialVersion:meta.materialVersion,frontierVersion:meta.frontierVersion,terrainVersion:meta.terrainVersion,
   updatedAt:Number.isFinite(saved.savedAt)?saved.savedAt:Date.now(),
   savedAt:Number.isFinite(saved.savedAt)?saved.savedAt:null,
   hasSave:true,
   year:Number.isFinite(saved.year)?saved.year:1,
   gameTime:Number.isFinite(saved.gameTime)?saved.gameTime:0,
   population:Number.isFinite(saved.population)?saved.population:0,
   buildings:Array.isArray(saved.buildings)?saved.buildings.length:0,
   challenge:!!(saved.challenge||saved.lesson),
  });
 }else{
  upsertWorldRecord(store,{id,seed:meta.seed,width:meta.width,height:meta.height,name,materialVersion:meta.materialVersion,frontierVersion:meta.frontierVersion,terrainVersion:meta.terrainVersion,hasSave:false});
 }
 store.activeId=id;
 return name;
}
function listWorlds(){return readWorldStore();}
let bootSaveSlot=saveSlot;
const WORLD_BOOT=(()=>{
 const search=typeof location!=='undefined'&&location.search||'';
 const fresh=/(?:^|[?&])new(?:=1)?(?:&|$)/.test(search);
 const m=search.match(/(?:^|[?&])seed=(\d+)(?:&|$)/);
 const querySeed=m?parseWorldSeed(m[1]):null;
 const wm=search.match(/(?:^|[?&])world=([^&]+)(?:&|$)/);
 let queryWorldId=null;
 if(wm){try{queryWorldId=decodeURIComponent(wm[1])}catch(e){queryWorldId=wm[1]}}
 const tm=search.match(/(?:^|[?&])terrain=([^&]+)(?:&|$)/);
 let queryTerrain=null,queryTerrainError=null;
 if(tm){
  let raw='';try{raw=decodeURIComponent(tm[1]).toLowerCase()}catch(e){raw=String(tm[1]).toLowerCase()}
  if(raw==='f4'||raw==='3')queryTerrain=TERRAIN_VERSION_F4;
  else if(raw==='f3'||raw==='2')queryTerrain=TERRAIN_VERSION_F3;
  else queryTerrainError=`未知地形版本：${raw}（可选 f4）`;
 }
 let queryDims=null;
 {
  const sm=search.match(/(?:^|[?&])size=(\d+)(?:&|$)/);
  const qw=search.match(/(?:^|[?&])w=(\d+)(?:&|$)/);
  const qh=search.match(/(?:^|[?&])h=(\d+)(?:&|$)/);
  if(sm||qw||qh){
   queryDims={
    width:qw?Number(qw[1]):(sm?Number(sm[1]):null),
    height:qh?Number(qh[1]):(sm?Number(sm[1]):null),
   };
  }
 }
 function defaultsFor(tv){return tv===TERRAIN_VERSION_F4?{width:F4_DEFAULT_SIZE,height:F4_DEFAULT_SIZE}:{width:WORLD_DEFAULT_WIDTH,height:WORLD_DEFAULT_HEIGHT}}
 function dimsFor(tv,dims,fallback){
  const base=fallback&&terrainSupportsDimensions(tv,fallback.width,fallback.height)?fallback:defaultsFor(tv);
  if(!dims)return {width:base.width,height:base.height};
  const width=dims.width==null?base.width:dims.width,height=dims.height==null?base.height:dims.height;
  if(!terrainSupportsDimensions(tv,width,height))return {error:terrainDimensionError(tv,width,height)};
  return {width,height};
 }
 let saved=null,fromLegacy=false,error=null;
 try{
  const raw=localStorage.getItem(saveSlot);
  // URL 本身不是删除授权；明确新建/重置后，统一槽已由按钮保存归档并清空。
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
 const store=readWorldStore();
 let seed=WORLD_DEFAULT_SEED,width=WORLD_DEFAULT_WIDTH,height=WORLD_DEFAULT_HEIGHT,id=null,name=null,materialVersion=2,frontierVersion=1,terrainVersion=TERRAIN_VERSION_LEGACY;
 if(!error&&!saved&&!fresh){
  const activeRec=store.activeId?store.worlds.find(w=>w.id===store.activeId):null;
  if(activeRec){
   seed=activeRec.seed;id=activeRec.id;name=activeRec.name;materialVersion=2;frontierVersion=activeRec.frontierVersion===1?1:0;
   terrainVersion=validTerrainVersion(activeRec.terrainVersion)??defaultTerrainVersion(activeRec.width,activeRec.height);
   const dd=dimsFor(terrainVersion,null,{width:activeRec.width,height:activeRec.height});
   width=dd.width;height=dd.height;
  }
 }
 if(saved){
  materialVersion=2;frontierVersion=savedFrontierVersion(saved);
  if(savedSeed!==null)seed=savedSeed;
  terrainVersion=savedTerrainVersion(saved);
  const base=defaultsFor(terrainVersion);
  width=savedWorld&&terrainSupportsDimensions(terrainVersion,savedWorld.width??base.width,savedWorld.height??base.height)?(savedWorld.width??base.width):base.width;
  height=savedWorld&&terrainSupportsDimensions(terrainVersion,savedWorld.width??base.width,savedWorld.height??base.height)?(savedWorld.height??base.height):base.height;
  id=savedWorld&&typeof savedWorld.id==='string'&&savedWorld.id?savedWorld.id:makeWorldInstanceId(seed);
  name=savedWorld&&typeof savedWorld.name==='string'&&savedWorld.name?savedWorld.name:null;
 }else if(error){
  if(querySeed!==null)seed=querySeed;
  if(id===null)id=makeWorldInstanceId(seed);
 }else if(fresh){
  const rec=queryWorldId?store.worlds.find(w=>w.id===queryWorldId):null;
  if(rec){
   seed=rec.seed;id=rec.id;name=rec.name;materialVersion=2;frontierVersion=rec.frontierVersion===1?1:0;
   terrainVersion=validTerrainVersion(rec.terrainVersion)??defaultTerrainVersion(rec.width,rec.height);
   const dd=dimsFor(terrainVersion,null,{width:rec.width,height:rec.height});
   width=dd.width;height=dd.height;
  }else{
   seed=querySeed!==null?querySeed:WORLD_DEFAULT_SEED;
   if(queryTerrainError)error=queryTerrainError;
   else{
    const probeW=queryDims&&queryDims.width!=null?queryDims.width:WORLD_DEFAULT_WIDTH;
    const probeH=queryDims&&queryDims.height!=null?queryDims.height:WORLD_DEFAULT_HEIGHT;
    terrainVersion=queryTerrain??defaultTerrainVersion(probeW,probeH);
    const dd=dimsFor(terrainVersion,queryDims,null);
    if(dd.error){error=dd.error;const fb=defaultsFor(terrainVersion);width=fb.width;height=fb.height;}else{width=dd.width;height=dd.height;}
   }
   id=makeWorldInstanceId(seed);
  }
 }else if(id===null){
  if(querySeed!==null)seed=querySeed;
  if(queryTerrainError)error=queryTerrainError;
  else{
   const probeW=queryDims&&queryDims.width!=null?queryDims.width:WORLD_DEFAULT_WIDTH;
   const probeH=queryDims&&queryDims.height!=null?queryDims.height:WORLD_DEFAULT_HEIGHT;
   terrainVersion=queryTerrain??defaultTerrainVersion(probeW,probeH);
   const dd=dimsFor(terrainVersion,queryDims,null);
   if(dd.error){error=dd.error;const fb=defaultsFor(terrainVersion);width=fb.width;height=fb.height;}else{width=dd.width;height=dd.height;}
  }
  id=makeWorldInstanceId(seed);
 }
 if(!error){
  name=ensureBootWorldRecord(store,saved,{id,seed,width,height,name,materialVersion,frontierVersion,terrainVersion});
  writeWorldStore(store);
 }
 return {seed,width,height,id,name,materialVersion,frontierVersion,terrainVersion,fresh,hadSave:!!saved,fromLegacy,error};
})();
const MATERIAL_ECONOMY_VERSION=2;
const FRONTIER_VERSION=WORLD_BOOT.frontierVersion;
const TERRAIN_VERSION=WORLD_BOOT.terrainVersion;
function strictFrontierEnabled(){return FRONTIER_VERSION===1}
let freshBootConsumed=false;
// 新世界启动参数只消费一次：进入游戏后把 ?new=1 与临时 world 参数从地址栏拿掉（保留 seed），
// 这样玩家之后刷新页面是加载已有世界，而不是再次清档重建。
function consumeFreshBootQuery(){
 if(!WORLD_BOOT.fresh||freshBootConsumed)return;
 freshBootConsumed=true;
 if(typeof history==='undefined'||!history.replaceState||typeof location==='undefined')return;
 try{
  const kept=String(location.search||'').replace(/^\?/,'').split('&').filter(p=>p&&!/^(new|world|w|h|size)(=|$)/.test(p));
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

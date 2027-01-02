// Node 无头宿主：加载构建产物里的真实游戏模块，并暴露核心 GameAPI（observe/legalActions/execute/advance/explain）。
// 浏览器里同一个 GameAPI 由 src/61-game-api.js 挂到 globalThis；这里只负责提供 DOM/Three 的最小桩，不实现任何玩法规则。
import fs from 'node:fs';
import vm from 'node:vm';
import {instrumentLaborSource} from './labor-ledger.mjs';
import {compileScript} from './vm-compile-cache.mjs';

const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');

function makeStub() {
  const target = function () {};
  return new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
      if (p in t) return t[p];
      // These Three.js methods are void writes; skipping the unused return
      // Proxy avoids per-matrix allocation without dropping pose/state writes.
      if (p === 'setMatrixAt' || p === 'setColorAt' || p === 'updateMatrixWorld' || p === 'updateMatrix') {
        const noop = () => {}; t[p] = noop; return noop;
      }
      const v = makeStub(); t[p] = v; return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); }, construct() { return makeStub(); }, has() { return true; },
  });
}

const HOOK = `
globalThis.__sim = {
  get territory(){return territorySnapshot()},
  get api(){return globalThis.GameAPI}, get scenario(){return SCENARIO}, get worldBoot(){return WORLD_BOOT}, get terrainVersion(){return TERRAIN_VERSION}, get materialVersion(){return MATERIAL_ECONOMY_VERSION}, get frontierVersion(){return FRONTIER_VERSION}, strictFrontierEnabled,
  get resources(){return resources}, get buildings(){return buildings}, get villagers(){return villagers},
  get grid(){return grid}, get deliveries(){return deliveries}, get gameTime(){return gameTime},
  get year(){return year}, get seasonIndex(){return seasonIndex}, get seasonTime(){return seasonTime}, get raid(){return raid}, get raidTimer(){return raidTimer}, set raidTimer(v){raidTimer=v}, get watchRange(){return watchStatsFor('stone').range}, get watchDps(){return watchStatsFor('stone').dps}, get WATCH_STATS(){return WATCH_STATS}, watchStatsFor, watchTier, watchLabelForVariant, watchInterceptForecast, watchInterceptText,
  get p2(){return p2}, get buildingDefs(){return buildingDefs}, get cropDefinitions(){return cropDefinitions}, get groundLots(){return groundLots}, get popCap(){return popCap}, get foodCap(){return foodCap},
  get toolUsingWorker(){return toolUsingWorker}, get productionToolAction(){return productionToolAction},
  reservedFood, reservedFoodScan, reserveFoodStore, withTickDispatchCache, markDispatchDirty,
  industrialReservedIndexInvalidate, industrialReservedIndexEnsure, industrialReservedIndexAddLot, industrialReservedIndexRemoveLot, leaveLot,
  storageFacts, buildStorageFacts, storageLocalRoom, storageLocalRoomScan, storageGlobalUsed, storageGlobalUsedScan,
  storageGlobalLeft, storageGlobalRoomForLot, storageGlobalRoomForLotScan, storageRoom, storageRoomScan,
  storageCanStoreLot, storageCanStoreLotScan, hasRoom, hasRoomScan, granaries, granariesScan,
  storedFood, storedFoodScan, storedFlour, storedFlourScan, foodCap, foodCapScan,
  offerPickup, offerPickupScan, pickupQueue, pickupQueueScan, pickupEligibleLots, pickupEligibleLotsScan, foodLotBacklog, foodLotBacklogScan,
  collectLot, millGrainTotal, millGrainTotalScan, millSupplyGlobalReady, workingMills,
  buildingInputSupplyCandidates, offerBuildingInputSupply, residentialFuelCandidates, productionCandidates,
  chooseIdleTask, publishTasks, taskOffers, idleTaskPublicEmpty, idleProductionRegionEmpty,
  get P2_SERVICE_TYPES(){return P2_SERVICE_TYPES}, get P2_NO_TOOL_POST_TYPES(){return P2_NO_TOOL_POST_TYPES}, get P2_NO_TOOL_WEAR_TYPES(){return P2_NO_TOOL_WEAR_TYPES},
  industryProducers, industryRecipeOf, industryResourceSupply, industryToolConsumerTypes,
  // Test-only synchronous call counting on the real GameAPI implementation.
  measureObserveQuery(fn){
    const observe=gameApiObserve,explain=gameApiExplainFromObservation;
    const calls={observe:0,explain:0};
    gameApiObserve=function(...args){calls.observe++;return observe.apply(this,args)};
    gameApiExplainFromObservation=function(...args){calls.explain++;return explain.apply(this,args)};
    const start=performance.now();
    try{return {result:fn(),calls,elapsedMs:performance.now()-start};}
    finally{gameApiObserve=observe;gameApiExplainFromObservation=explain;}
  },
  // Test-only instrumentation for real query dispatch; restores all functions before returning.
  measureLegalQuery(options){
    const orig={site:gameApiSiteScan,clear:gameApiClearingCount,management:gameApiBuildingActionDescriptors,frost:p2.frost.quote};
    const calls={site:0,clear:0,management:0,frost:0};
    gameApiSiteScan=function(...args){calls.site++;return orig.site.apply(this,args)};
    gameApiClearingCount=function(...args){calls.clear++;return orig.clear.apply(this,args)};
    gameApiBuildingActionDescriptors=function(...args){calls.management++;return orig.management.apply(this,args)};
    p2.frost.quote=function(...args){calls.frost++;return orig.frost.apply(this,args)};
    const start=performance.now();
    try{return {result:GameAPI.legalActions(options),calls,elapsedMs:performance.now()-start};}
    finally{gameApiSiteScan=orig.site;gameApiClearingCount=orig.clear;gameApiBuildingActionDescriptors=orig.management;p2.frost.quote=orig.frost;}
  },
  get savedRaw(){return localStorage.getItem(saveSlot)}, get forestProbe(){return globalThis.__forestProbe}, get experimentProbe(){return globalThis.__experimentProbe}, set routeSeed(v){seed=v},
  get saveSlot(){return saveSlot},
  get r2PickupHooks(){return globalThis.__r2PickupHooks},
  marketYieldFactor, save, load, placeBuilding, canPlace, placeBlockReason, buildingShortage, footprintCells, stepWorld, seedBuild, rebuildPlots, spawnVillager, assignIdle, stockpileApproach, storageRoom,
  totalGrain, totalFlour, goalState, readyWorker, roleWorkers, jobLimit, productionTargets, flourBufferTarget, adjustStaff, plantedTreeSlot, buildingInputTotal,
  flourCommitted, forestWork, availableFieldBed,
  get treeRecords(){return treePositions}, get removedTrees(){return removedForest}, get saplingIds(){return saplings}, get stumps(){return stumps},
  lumberApproach, forestryPlan, forestMatureIn, forestReservedIds,
  forestTrees, forageLeft, forageTicket, forageDebit, regularForageTake, forageSeasonState, removeTreeInstance,
  forageRangeStats, foragePolicy, siteFacts, showWorkRange, setMode, get rangeOverlay(){return rangeOverlay}, makeBuilding, getBuildingVariants, resolveBuilding, buildingInfo, buildingDetails, siteStatTiles, buildingUpgradeRows, buildingUpgradeEffect, buildingUpgradeHint, buildingUpgrade,
  reachableApproach, invalidateWalkConnectivity, ensureWalkConnectivity, walkBlockReason, finishRoadTile,
  makeConstructionSite, updateBuildingConstructionVisual, syncSiteStage,
  prepareNearCompleteBuildings,
  get clearedRock(){return clearedRock}, get cropBeds(){return buildings.filter(isField).flatMap(b=>Array.from({length:farmBeds(b)},(_,bed)=>({buildingId:b.id,crop:fieldCropId(b),bed,stage:cropStage(b.sown?.[bed]),batchId:b.sown?.[bed]?.batchId??null})))},
  get lesson(){return typeof lesson!=='undefined'?lesson:null}, get paused(){return typeof lessonPaused!=='undefined'?lessonPaused:false},
  get stop(){return typeof lessonStopAt!=='undefined'?lessonStopAt:null}, lessonGoals, lessonFlow, lessonCropEta, lessonGrainView,
  get lessonReady(){(typeof lessonFlow==='function')&&(typeof lessonGoals==='function')},
  installLaborEvents(probe){
    const originalDrop=dropGoods, originalFinish=finishLot, originalSow=sowBed, originalFrost=frostFields;
    dropGoods=function(v,b,...args){
      const idBefore=groundLotSeq, sourceJob=v.job;
      const result=originalDrop.call(this,v,b,...args);
      const created=groundLots.filter(l=>l.id>idBefore);
      probe.drop(v,b,sourceJob,created,args);
      return result;
    };
    finishLot=function(v){
      const lot=v.lot, before=lot?{id:lot.id,kind:lot.kind,amount:lot.amount,source:lot.source,fx:lot.fx,fz:lot.fz,foodKind:lot.foodKind,destId:lot.dest?.id??null,destType:lot.dest?.type??null,millId:lot.mill?.id??null}:null;
      const received={...deliveries};
      const result=originalFinish.call(this,v);
      probe.finishLot(v,before,lot&&groundLots.includes(lot)?lot.amount:0,received,deliveries);
      return result;
    };
    sowBed=function(b,bed){const result=originalSow(b,bed);probe.sow(b,bed);return result;};
    frostFields=function(){const before=buildings.filter(isField).flatMap(b=>(b.sown||[]).filter(Boolean).map(c=>({buildingId:b.id,batchId:c.batchId??null,crop:c.id??'barley',stage:cropStage(c)})));const lost=originalFrost();probe.frost(lost,before);return lost;};
  },
  get rotation(){return rotation}, set rotation(v){rotation=v},
  getSiteWorkState, indexSiteClearing, clearingQuote, CLEAR_TREE_WOOD, queueClearJob, removeBoulder, completeSurfaceRock, surfaceRockRemaining, generateWorldTerrain, offerBuildingInputLot, demolishTilesQuote, applyDemolishTiles, get excavations(){return excavations},
  industrialWarehouseStats, industrialPickSource, industrialBindDestination, industrialWarehouseTake, industrialSpendCentralFirst, industrialInputSupplyAmount, industrialWarehouseRoom, industrialWarehouseReservedTotal, industrialWarehouseReservedByKind, buildingDetails, offerSiteSupply, reserveLot,
  demolitionBlockReason(b,opts){return demolitionBlockReason(b,opts)}, demolishBuildingCore, buildingDemolishWoodRefund,
  fisheryStats, fisheryBatchYield, fisheryWaterTiles, fisheryRawWaterTiles, fisherWaterCount,
  inspectDemolitionForTest(b){inspect(b);setSiteView('remove');return {pauseDisabled:$('siteToggle').disabled===true,disabled:$('demolish').disabled===true,hidden:$('openRemoval').hidden===true,text:$('removeHint').textContent};},
  clickDemolitionForTest(){return $('demolish').onclick();},
  withDemolitionReasonForTest(b,reason,fn){const original=demolitionBlockReason;demolitionBlockReason=(target,opts)=>target===b?reason:original(target,opts);try{return fn();}finally{demolitionBlockReason=original;}},
  productionJobOpen, productionJobStopped,
  productionQueue, assignProduction, buildingApproach, buildingAccessCells, workSpots,
  nearestWalkableCell, workerStartComponent, resetWorkStationIndex,
  stepVillagers, farmActionDuration, sowBed, shiftStation, sendVillager, releaseVillager, finishLot, seedBuild, advanceProductionClock,
  setSeasonForWorkTest(value){seasonIndex=value}, setTimeForWorkTest(value){gameTime=value}, setSeasonTimeForWorkTest(value){seasonTime=value},
  setSavedRawForWorkTest(value){localStorage.setItem(saveSlot,value)},
  plotRectangle, plantRectangle, pave, roadLand, roadQuote, roadPath, travelCost, removeRoadTile, roadPriceWood, roadPriceStone, cancelRoadJobAt, moveAlongPath, depotGeometry, depotSealReason, depotCriticalDeliveryCells, depotSealedNow, depotGuardState, get GRID_W(){return GRID_W}, get GRID_H(){return GRID_H}, get HALF_W(){return HALF_W}, get HALF_Z(){return HALF_H}, get depotCenter(){return depotCenter}, get hasStoneRoad(){return hasStoneRoad}, get roadJobs(){return roadJobs},
};
// Test-only construction-state fixture.  It only rewrites already-placed seed
// buildings into the same material/build phases used by a real placement; it
// does not change costs, recipes, staffing, priorities, or the production loop.
function prepareNearCompleteBuildings(count, options={}) {
  const requested=Number(count)||0;
  if (!Number.isInteger(requested) || requested <= 0) return {requested:0, selected:[], skipped:0};
  const requiredWoodOf=(b)=>Number(buildingDefs?.[b.type]?.cost?.wood)||0;
  const eligible=buildings.filter((b)=>!b.removed && b.progress>=1 && b.upgradeProgress==null && requiredWoodOf(b)>0);
  if (requested > eligible.length) {
    throw new Error('nearComplete=' + requested + ' exceeds ' + eligible.length + ' completed buildings with wood cost');
  }
  const byType=new Map();
  for (const b of eligible) {
    if (!byType.has(b.type)) byType.set(b.type, []);
    byType.get(b.type).push(b);
  }
  // Interleave types so a burst is not just one building category.  The order
  // is still deterministic and independent of runtime randomness.
  const ordered=[];
  for (let row=0; ; row++) {
    let added=false;
    for (const list of byType.values()) {
      if (row < list.length) {
        ordered.push(list[row]);
        added=true;
        if (ordered.length >= requested) break;
      }
    }
    if (!added || ordered.length >= requested) break;
  }
  if (ordered.length !== requested) throw new Error('could not interleave ' + requested + ' construction sites');

  const carrierFraction=Number.isFinite(Number(options.carrierFraction)) ? Number(options.carrierFraction) : 0.55;
  const materialRatio=Number.isFinite(Number(options.materialRatio)) ? Number(options.materialRatio) : 0.35;
  const nearProgress=Number.isFinite(Number(options.progress)) ? Number(options.progress) : 0.72;
  const carrierCount=Math.round(requested*Math.min(1,Math.max(0,carrierFraction)));
  const selected=[];
  const typeCounts={};
  let requiredTotal=0, deliveredTotal=0, remainingTotal=0;
  for (let i=0;i<ordered.length;i++) {
    const b=ordered[i];
    const required=requiredWoodOf(b);
    const carrier=i<carrierCount;
    const delivered=carrier
      ? Math.max(0, Math.min(required-1, Math.floor(required*Math.min(0.99,Math.max(0,materialRatio)))))
      : required;
    if (b.site) world.remove(b.site);
    b.progress=nearProgress;
    b.materialsRequired=required;
    b.materialsDelivered=delivered;
    b.materialsInTransit=0;
    b.obstacles=[];
    b.obstacleIndex=0;
    b.clearProgress=0;
    b.workers=[];
    b.deliveryWorkers=[];
    b.active=true;
    b._r6NearComplete=true;
    b._r6FixtureMode=carrier?'awaiting-final-materials':'materials-ready-building';
    b.site=makeConstructionSite(b.type,b.x,b.z,b.rot);
    world.add(b.site);
    updateBuildingConstructionVisual(b);
    syncSiteStage(b);
    selected.push({id:b.id,type:b.type,required,delivered,remaining:required-delivered,progress:b.progress,stage:b.stage,mode:b._r6FixtureMode});
    typeCounts[b.type]=(typeCounts[b.type]||0)+1;
    requiredTotal+=required;
    deliveredTotal+=delivered;
    remainingTotal+=required-delivered;
  }
  return {
    requested,
    selectedCount:selected.length,
    carrierCount,
    builderCount:requested-carrierCount,
    typeCounts,
    requiredTotal,
    deliveredTotal,
    remainingTotal,
    progress:nearProgress,
    materialRatio,
    carrierFraction,
    selected,
  };
}
const __r2OriginalPickupRoute=pickupRoute;
const __r2OriginalReserveLot=reserveLot;
globalThis.__r2PickupHooks={
 setRoute(fn){ pickupRoute=fn; },
 setReserve(fn){ reserveLot=fn; },
 reset(){ pickupRoute=__r2OriginalPickupRoute; reserveLot=__r2OriginalReserveLot; },
};`;

export function bootGame(seed = 11, options = {}) {
  const worldSeed = Number.isFinite(Number(seed)) ? (Number(seed) >>> 0) : 11;
  const els = new Map(), store = new Map();
  // Optional synthetic, previously saved world supplied by the caller; real native load still validates it.
  if(options.nativeRaw!=null){const data=JSON.parse(options.nativeRaw);if(data.world?.seed!==worldSeed)throw Error('native root seed mismatch');store.set('frosthold-three-save',options.nativeRaw);}
  if(options.legacyMaterialFixture===true||options.historicalFrontierFixture===true){
    if(options.nativeRaw!=null||options.search!=null)throw Error('historical fixture needs a separate fresh world fixture');
    if(options.legacyMaterialFixture===true)throw new Error('V1 材料经济已移除，测试夹具不能再启动 legacyMaterialFixture');
    store.set('frosthold-worlds-v1',JSON.stringify({version:1,activeId:'historical-frontier-fixture',worlds:[{id:'historical-frontier-fixture',seed:worldSeed,width:22,height:22,name:'Historical opening fixture',materialVersion:2,frontierVersion:0,hasSave:false}]}));
  }
  const search=options.historicalFrontierFixture===true?'?new=1&world=historical-frontier-fixture&seed='+worldSeed+'&tutorial=0'+(options.challenge||options.first30?'&first30=1':''):options.search!=null?String(options.search):(options.nativeRaw!=null?`?seed=${worldSeed}`:`?new=1&seed=${worldSeed}${options.first30||options.challenge?'&first30=1':''}${options.tutorial===false?'&tutorial=0':''}${options.searchSuffix||''}`);
  const location = { search, pathname: '/', hash: '', reload() {} };
  const doc = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; }, querySelector() { return null; },
    createElement() { return makeStub(); }, addEventListener() {}, body: makeStub(),
  };
  let rngState = worldSeed >>> 0;
  const math = Object.create(Math);
  math.random = () => { rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0; return rngState / 4294967296; };
  const sandbox = {
    console, Math: math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }), innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location, history: { replaceState(_s, _t, url) { const q = String(url).split('#')[0]; location.search = q.includes('?') ? q.slice(q.indexOf('?')) : ''; } },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document: doc, THREE: makeStub(), OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  let source=options.ledger?instrumentLaborSource(gameSrc):gameSrc;
  if(options.ledger)sandbox.__laborProbe=options.ledger;
  if(typeof options.variantPatch==='function'){
    const anchor='// 新世界统一采用真实鹿群；';
    if(!source.includes(anchor))throw new Error('variantPatch 锚点缺失：SCENARIO 定义位置已变化');
    source=source.replace(anchor,'(__variantPatch(SCENARIO));\n'+anchor);
    sandbox.__variantPatch=options.variantPatch;
  }
  // Experimental-only source instrumentation (e.g. forestry density/rotation probes).
  // The transform runs inside the Node sandbox before the game module executes and
  // never touches the built HTML or production rules.
  if(typeof options.sourcePatch==='function')source=options.sourcePatch(source,sandbox);
  if(typeof options.experimentPatch==='string')source += '\n' + options.experimentPatch + '\n';
  compileScript(source + '\n' + HOOK, { filename: 'tianyuan-game-module.js' }).runInContext(sandbox);
  const sim = sandbox.__sim;
  if (!sim || !sim.api) throw new Error('构建产物中未找到 GameAPI；请先执行 node build.mjs');
  if(options.ledger){options.ledger.attach(sim);sim.installLaborEvents(options.ledger);}
  return { sim, api: sim.api, snapshot: sandbox.GameSnapshot, worldSeed };
}

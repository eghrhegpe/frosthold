// Deterministic, public-only observation projections for Arena. Never inspect sim,
// issue an action, or call a model. Input is one real public observeAndExplain pair.
import {compactStatus,compactTerritory} from './play-session.mjs';

export const ARENA_OBSERVATION_VERSION=2;
export const OBSERVATION_MODES=['compact','legacy','full','detail'];
const pick=(x,keys)=>Object.fromEntries(keys.filter(k=>x&&x[k]!==undefined).map(k=>[k,x[k]]));
const rounded=(n,d=2)=>Number.isFinite(n)?Number(n.toFixed(d)):null;

export function legacyArenaObservation(api,pair){
  const raw=pair.observation;
  // Precisely the old Arena projection, not the older play-cli's narrower status.
  return {...compactStatus(api,pair,{includeTerritory:false}),materialVersion:raw.materialVersion,frontierVersion:raw.frontierVersion,frontierCampAvailable:raw.frontierCampAvailable,
    frontierLayout:raw.frontierLayout,clearing:raw.clearing,fields:raw.fields,roads:raw.roads,
    buildings:raw.buildings.map(b=>({id:b.id,type:b.type,label:b.label,x:b.x,z:b.z,rot:b.rot,progress:b.progress,complete:b.complete,active:b.active,priority:b.priority,staffLimit:b.staffLimit,jobLimit:b.jobLimit,crew:b.crew,status:b.status,stopAt:b.stopAt,crop:b.crop,sown:b.sown,materials:b.materials,forage:b.forage,fishery:b.fishery,hunting:b.hunting,forestCut:b.forestCut,forestPlant:b.forestPlant,plantSpecies:b.plantSpecies}))};
}
function building(b){
  const o=pick(b,['id','type','x','z','rot','progress','complete','active','priority','staffLimit','maxJobs','jobLimit','crew','variant','upgradeProgress','beds','storageCapacity','fieldId','crop','sown','fallow','manual','frontierCamp','forestCut','forestPlant','plantSpecies','stopAt']);
  // A completed site still may be stopped/paused. Its staffing and global issue
  // codes remain visible. For an unfinished site keep the real work phase/status.
  if(!b.complete){
    o.status=b.status;
    if(b.work)o.phase=b.work.phase;
    o.materials=b.materials??(b.work?.materials&&pick(b.work.materials,['required','delivered','inTransit','remaining']));
    if(b.work?.clearing?.pending)o.siteClearing=pick(b.work.clearing,['automaticRemaining','manualRemaining','manualAssigned']);
  }
  if(b.forage)o.forage=pick(b.forage,['forestCells','matureTrees','seasonCapacity','seasonUsed','seasonRemaining']);
  if(b.fishery)o.fishery=pick(b.fishery,['seasonCapacity','seasonRemaining','batchYield','ready','sharedWaterCells']);
  if(b.hunting)o.hunting={...pick(b.hunting,['mode','ready','placeable','reason']),
    ...(b.hunting.groups?{groups:b.hunting.groups.map(g=>pick(g,['id','population','capacity','harvestable','floor']))}:{}),
    ...(b.hunting.forage?{forage:pick(b.hunting.forage,['forestCells','matureTrees','seasonCapacity','seasonRemaining'])}:{})};
  return o;
}
function arrived(window){
  if(!window)return null;
  // The public production window expresses delivery rates per 360 sim seconds.
  // Re-express as approximate deposited quantity in the same observed window,
  // not a new inventory, forecast, or a quantity usable for placement.
  return {start:window.windowStart,end:window.windowEnd,seconds:rounded(window.windowSeconds),
    received:Object.fromEntries(Object.entries(window.deliveredPerYear).map(([k,n])=>[k,rounded(n*window.windowSeconds/360)]))};
}
function issues(rows){
  const out={};
  // Codes/severity retained, repetitive prose remains under explain/detail.
  for(const issue of rows||[]){
    const list=out[issue.severity]??(out[issue.severity]=[]);
    list.push(issue.buildingId===undefined?issue.code:{code:issue.code,buildingId:issue.buildingId});
  }
  return out;
}
function task(t){
  const o=pick(t,['x','z','kind','roadSite','trees','wood','stone','progress','workTime']);
  if(t.worker)o.worker=t.worker.state;
  return o;
}
function roads(r){
  return {...pick(r,['built','bridges','pendingSites']),
    ...(r.jobs?.length?{jobs:r.jobs.map(j=>({...pick(j,['x','z','bridge','progress','workTime','cost']),...(j.worker?{worker:j.worker.state}:{})}))}:{})};
}
export function arenaObservationV2(pair){
  const o=pair.observation;
  return {
    schemaVersion:ARENA_OBSERVATION_VERSION,revision:o.revision,time:o.time,year:o.year,season:o.season,seasonIndex:o.seasonIndex,seasonTime:o.seasonTime,seasonRemainingSeconds:rounded(Math.max(0,90-o.seasonTime)),
    ...compactTerritory(o),
    materialVersion:o.materialVersion,frontierVersion:o.frontierVersion,frontierCampAvailable:o.frontierCampAvailable,
    // Site still comes from the published frontier layout. Other layout/map data
    // is directly queryable in full mode, never fabricated from hidden grid state.
    ...(o.frontierCampAvailable&&o.frontierLayout?{frontierCampSite:o.frontierLayout.selectedCamp}:{}),
    population:{...pick(o.population,['count','cap','ready','health','happiness']),growthBlock:o.population.growthBlock.code,...(o.population.growthBlock.gate?{growthGate:o.population.growthBlock.gate}:{})},
    resources:{...o.resources},wood:{...o.wood},needs:o.needs,
    firewood:{...o.firewood,productionStock:o.production.targets?.firewood?.stock},
    tools:pick(o.tools,['posts','cap','planCoverage','actualUsers','actualCoverage','actualMult','toolWear','wearRemainingToLoss']),
    storage:pick(o.storage,['used','cap']),
    labor:pick(o.labor,['working','traveling','idle','settling','assigned','planned']),
    arrivals:arrived(o.production.observed),
    ...(o.activeRaid?{activeRaid:o.activeRaid}:{}),
    ...(o.frost&&(o.frost.beds>0||o.seasonIndex===2)?{frost:pick(o.frost,['allowed','code','beds','wood','hitAt','loss'])}:{}),
    buildings:o.buildings.map(building),
    issues:issues(pair.explanation.issues),
    recentEvents:o.events.slice(-4).map(e=>pick(e,['t','type','cause','amount'])),
    clearing:o.clearing.map(task),roads:roads(o.roads),
  };
}
export function observationSchema(mode){
  return {compact:'frosthold-arena-observation-v2',legacy:'frosthold-arena-compact-v1',full:'GameAPI.observe',detail:'GameAPI.observeAndExplain'}[mode];
}
export function projectArenaObservation(api,pair,mode='compact'){
  if(mode==='compact')return arenaObservationV2(pair);
  if(mode==='legacy')return legacyArenaObservation(api,pair);
  if(mode==='full')return pair.observation;
  if(mode==='detail')return {...pair.observation,explanation:pair.explanation};
  throw Error('unknown observation mode');
}

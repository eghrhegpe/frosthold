// Experiment-only directional access-point runtime.
//
// Shared geometry contract (injected into the Node experiment host only):
//   buildingAccessCells  : local access points -> rotated grid cells, intersected with
//                          the footprint's exterior edge-boundary (∂F).
//   buildingAccessFacts  : geometry + terrain blockers only (no occupancy, no path cost).
//   buildingAccessChoose : runtime selection with freeStation occupancy + reachableApproach.
//
// Modes (only applied to `opts.building`, default mill):
//   off : production behaviour, no wrapper
//   A   : legacy "any reachable footprint edge" (recorded, not changed)
//   B   : prefer rotated access face(s), fall back to other edges when allowed
//   C   : only rotated access face(s); no geometry for the purpose -> null (never legacy)
//   D   : prefer role-matched cells, but compare pathCost + penalty against allowed
//         other edges; accessFallback=false makes other edges geometrically illegal.
//
// No src/ or built HTML is modified. The production entry point stays
// buildingApproach(); a source rename preserves the legacy body for fallback.

export const ACCESS_MODES = Object.freeze(['off', 'A', 'B', 'C', 'D']);
export const DEFAULT_ACCESS_POINTS = Object.freeze({mill: [{x: 0, z: 1.5, role: 'cargo'}]});

export function accessRuntimeSource() {
  return `(function(){
 if(globalThis.__buildingAccess)return;
 const CARGO_ROLES=['cargo','input','output','storage'];
 const cfg={mode:'off',building:'mill',points:[],fallbackPenalty:3};
 function normPoints(pts){return (Array.isArray(pts)?pts:[]).map(p=>({x:Number(p.x)||0,z:Number(p.z)||0,role:p.role||'cargo',roles:Array.isArray(p.roles)?p.roles.slice():null,penalty:Number.isFinite(Number(p.penalty))?Number(p.penalty):0}))}
 function pointRoles(p){if(Array.isArray(p.roles)&&p.roles.length)return p.roles.slice();return [p.role||'cargo']}
 function matchPurpose(roles,purpose){
  if(!purpose||purpose==='*')return true;
  if(purpose==='cargo')return roles.some(r=>CARGO_ROLES.includes(r));
  if(['input','output','storage'].includes(purpose))return roles.includes(purpose)||roles.includes('cargo');
  return roles.includes(purpose);
 }
 function snapAxis(v){
  const lo=Math.floor(v),hi=lo+1,dl=Math.abs(v-lo),dh=Math.abs(v-hi),m=Math.min(dl,dh),out=[];
  if(Math.abs(dl-m)<1e-9)out.push(lo);
  if(Math.abs(dh-m)<1e-9&&hi!==lo)out.push(hi);
  return out;
 }
 function footprintSet(b){
  const def=buildingDefs[b.type];if(!def)return {set:new Set(),W:0,D:0};
  const rot=(((b.rot||0)%4)+4)%4,w=rot%2?def.d:def.w,d=rot%2?def.w:def.d;
  const x0=Math.floor(b.x+HALF_W-w/2),z0=Math.floor(b.z+HALF_H-d/2),set=new Set();
  for(let ix=0;ix<w;ix++)for(let iz=0;iz<d;iz++){
   const gx=x0+ix,gz=z0+iz;if(gx>=0&&gz>=0&&gx<GRID_W&&gz<GRID_H)set.add(gz*GRID_W+gx);
  }
  return {set,w,d};
 }
 function boundaryCells(b){
  const {set:foot}=footprintSet(b),bset=new Set();
  for(const k of foot){
   const gx=k%GRID_W,gz=(k-gx)/GRID_W;
   for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const x=gx+dx,z=gz+dz;if(x<0||z<0||x>=GRID_W||z>=GRID_H)continue;
    const nk=z*GRID_W+x;if(foot.has(nk)||!grid[nk])continue;bset.add(nk);
   }
  }
  return [...bset].sort((a,b)=>a-b).map(k=>{const gx=k%GRID_W,gz=Math.floor(k/GRID_W),t=grid[k];return {gx,gz,x:t.wx,z:t.wz}});
 }
 function rawCells(b){
  const def=buildingDefs[b.type],pts=def&&def.accessPoints;if(!pts||!pts.length)return [];
  const rot=(((b.rot||0)%4)+4)%4,[ox,oz]=meshOffset(b.type,rot);
  const cx=b.x+ox,cz=b.z+oz,th=rot*Math.PI/2,c=Math.cos(th),s=Math.sin(th);
  const boundary=new Set(boundaryCells(b).map(q=>q.gz*GRID_W+q.gx)),map=new Map();
  for(const p of pts){
   const xw=cx+p.x*c+p.z*s,zw=cz-p.x*s+p.z*c;
   const xs=snapAxis(xw+HALF_W-.5),zs=snapAxis(zw+HALF_H-.5);
   for(const gx of xs)for(const gz of zs){
    if(gx<0||gz<0||gx>=GRID_W||gz>=GRID_H)continue;
    const k=gz*GRID_W+gx;if(!boundary.has(k)||!grid[k])continue;
    let cell=map.get(k);
    if(!cell){const t=grid[k];cell={gx,gz,x:t.wx,z:t.wz,roles:new Set(),penalty:Infinity};map.set(k,cell)}
    for(const role of pointRoles(p))cell.roles.add(role);
    if(Number.isFinite(Number(p.penalty)))cell.penalty=Math.min(cell.penalty,Number(p.penalty));
   }
  }
  return [...map.values()].sort((a,b)=>a.gz-b.gz||a.gx-b.gx).map(c=>{
   const roles=[...c.roles].sort();
   return {gx:c.gx,gz:c.gz,x:c.x,z:c.z,roles,role:roles[0]||'cargo',penalty:Number.isFinite(c.penalty)?c.penalty:0};
  });
 }
 function cellsFor(b,purpose){return rawCells(b).filter(c=>matchPurpose(c.roles,purpose));}
 function facts(b,purpose){
  const mark=c=>{const ok=walkable(c.gx,c.gz);return {...c,walkable:ok,blocked:!ok}};
  return {type:b.type,rot:(((b.rot||0)%4)+4)%4,purpose:purpose||'*',
   hasAccessDef:!!(buildingDefs[b.type]&&buildingDefs[b.type].accessPoints&&buildingDefs[b.type].accessPoints.length),
   cells:cellsFor(b,purpose).map(mark),boundary:boundaryCells(b).map(mark)};
 }
 function decorate(ap,kind,penalty){
  if(!ap)return null;
  ap._accessKind=kind;ap._accessPenalty=Number(penalty)||0;
  ap._accessScore=(Number(ap.pathCost)||0)+ap._accessPenalty;
  return ap;
 }
 function choose(b,v,mode,purpose,spotsOverride){
  const def=buildingDefs[b.type],pts=def&&def.accessPoints;
  if(!pts||!pts.length)return null;
  const spots=spotsOverride||workSpots(v);
  const boundary=boundaryCells(b),freeAll=boundary.filter(c=>freeStation(spots,c.x,c.z));
  if(!mode||mode==='off'||mode==='A'){
   return decorate(reachableApproach(v,freeAll),'any',0);
  }
  const geom=cellsFor(b,purpose);
  if(!geom.length)return null;
  const matched=new Set(geom.map(c=>c.gz*GRID_W+c.gx));
  const preferred=reachableApproach(v,geom.filter(c=>freeStation(spots,c.x,c.z)));
  const prefAp=decorate(preferred,'preferred',preferred?preferred.penalty:0);
  if(preferred&&(mode==='B'||mode==='C'))return prefAp;
  if(mode==='C')return null;
  if(mode==='B'){
   if(def.accessFallback===false)return null;
   return decorate(reachableApproach(v,freeAll.filter(c=>!matched.has(c.gz*GRID_W+c.gx))),'fallback',0);
  }
  if(mode==='D'){
   if(def.accessFallback===false)return prefAp;
   const fbPenalty=Number.isFinite(Number(def.accessFallbackPenalty))?Number(def.accessFallbackPenalty):Number(cfg.fallbackPenalty);
   const other=freeAll.filter(c=>!matched.has(c.gz*GRID_W+c.gx));
   const fbAp=decorate(reachableApproach(v,other),'fallback',fbPenalty);
   if(prefAp&&(!fbAp||prefAp._accessScore<=fbAp._accessScore))return prefAp;
   return fbAp||prefAp||null;
  }
  return prefAp||decorate(reachableApproach(v,freeAll),'fallback',0);
 }
 globalThis.__buildingAccess={
  configure(next){if(!next)return;if(next.mode)cfg.mode=String(next.mode);if(next.building)cfg.building=String(next.building);if(next.points)cfg.points=normPoints(next.points);if(Number.isFinite(Number(next.fallbackPenalty)))cfg.fallbackPenalty=Number(next.fallbackPenalty)},
  config(){return {mode:cfg.mode,building:cfg.building,points:cfg.points.slice(),fallbackPenalty:cfg.fallbackPenalty}},
  boundaryCells,cellsFor,facts,choose,matchPurpose,
  _internals:{rawCells,footprintSet,snapAxis}
 };
})();`;
}

export function prepareAccessPointSource(src, sandbox, opts = {}) {
  const mode = String(opts.mode || 'off');
  if (!ACCESS_MODES.includes(mode)) throw new Error(`unknown access mode: ${mode}`);
  if (mode === 'off') return src;
  const anchor = 'function buildingApproach(b,v){';
  if (!src.includes(anchor)) throw new Error('buildingApproach anchor missing');
  if (!src.includes('function __buildingApproachLegacy(')) {
    src = src.replace(anchor, 'function __buildingApproachLegacy(b,v,purpose){');
  }
  if (sandbox) sandbox.__accessPointMode = mode;
  return src;
}

export function accessPointPatch(opts = {}) {
  const mode = String(opts.mode || 'off');
  if (!ACCESS_MODES.includes(mode)) throw new Error(`unknown access mode: ${mode}`);
  const building = String(opts.building || 'mill');
  const points = opts.points || DEFAULT_ACCESS_POINTS[building] || [];
  const cfg = {mode, building, points, fallbackPenalty: Number.isFinite(Number(opts.fallbackPenalty)) ? Number(opts.fallbackPenalty) : 3};
  const runtime = accessRuntimeSource();
  const setup = `
globalThis.__buildingAccess.configure(${JSON.stringify(cfg)});
globalThis.__accessStats={calls:0,frontOk:0,fallback:0,otherEdge:0,blocked:0,frontOnlyNull:0,emptyGeom:0,dFallback:0,trace:[]};
${mode !== 'off' ? `
const __accessBaseDef=buildingDefs[${JSON.stringify(building)}];
if(__accessBaseDef){__accessBaseDef.accessPoints=${JSON.stringify(points)};${opts.fallbackAllowed === false ? '__accessBaseDef.accessFallback=false;' : ''}${Number.isFinite(Number(opts.fallbackPenalty)) ? `__accessBaseDef.accessFallbackPenalty=${Number(opts.fallbackPenalty)};` : ''}}
` : ''}
`;
  const expose = `globalThis.__experimentProbe=globalThis.__experimentProbe||{};Object.assign(globalThis.__experimentProbe,{cellsFor:(b,purpose)=>globalThis.__buildingAccess.cellsFor(b,purpose),facts:(b,purpose)=>globalThis.__buildingAccess.facts(b,purpose),boundaryCells:b=>globalThis.__buildingAccess.boundaryCells(b),approach:buildingApproach,legacy:typeof __buildingApproachLegacy==='function'?__buildingApproachLegacy:null,stats:()=>({...globalThis.__accessStats})});`;
  if (mode === 'off') {
    return runtime + setup + `\n${expose}\n`;
  }
  const wrapper = `
function buildingApproach(b,v,purpose){
 const m=globalThis.__buildingAccess.config(),s=globalThis.__accessStats;
 if(!b||b.type!==m.building)return __buildingApproachLegacy(b,v,purpose);
 s.calls++;
 const front=globalThis.__buildingAccess.cellsFor(b,purpose);
 const kOf=ap=>ap?Math.floor(ap.z+HALF_H)*GRID_W+Math.floor(ap.x+HALF_W):-1;
 const tr={t:typeof gameTime==='number'?Math.round(gameTime*10)/10:null,b:[b.x,b.z,b.rot||0],purpose:purpose||'*',from:[Math.round((v&&v.x||0)*10)/10,Math.round((v&&v.z||0)*10)/10],front:front.map(f=>[f.gx,f.gz])};
 const log=(kind,ap)=>{if(s.trace.length>=80)return;tr.kind=kind;tr.to=ap?[ap.x,ap.z]:null;tr.pathCost=ap&&Number.isFinite(ap.pathCost)?Math.round(ap.pathCost*1000)/1000:null;tr.penalty=ap&&Number.isFinite(ap._accessPenalty)?ap._accessPenalty:null;tr.frontEnd=ap?front.some(f=>f.gz*GRID_W+f.gx===kOf(ap)):false;s.trace.push(tr)};
 if(m.mode==='A'){
  const ap=__buildingApproachLegacy(b,v,purpose);
  if(!ap){s.blocked++;log('blocked',null);return ap}
  const k=kOf(ap);
  if(front.some(f=>f.gz*GRID_W+f.gx===k)){s.frontOk++;log('front',ap)}else{s.otherEdge++;log('otherEdge',ap)}
  return ap;
 }
 if(!front.length){
  s.emptyGeom++;
  if(m.mode==='C'||m.mode==='D'){s.blocked++;if(m.mode==='C')s.frontOnlyNull++;log('emptyGeom',null);return null}
 }
 const ap=globalThis.__buildingAccess.choose(b,v,m.mode,purpose);
 if(!ap){s.blocked++;if(m.mode==='C')s.frontOnlyNull++;log('blocked',null);return null}
 const kind=ap._accessKind||'preferred';
 if(kind==='preferred'){s.frontOk++;log('front',ap)}
 else if(kind==='fallback'){s.fallback++;if(m.mode==='D')s.dFallback++;log(m.mode==='D'?'dFallback':'fallback',ap)}
 else{s.otherEdge++;log('otherEdge',ap)}
 return ap;
}
`;
  return runtime + setup + wrapper + `\n${expose}\n`;
}

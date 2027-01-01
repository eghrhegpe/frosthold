// Experiment-only directional access-point runtime.
//
// Geometry/cells/facts are delegated to the production module src/10b-building-access.js
// (footprintCells-based ∂F, per-role rules and per-purpose penalties). This file only
// keeps the A/B/C/D research switches on top:
//   off : production behaviour, no wrapper
//   A   : legacy "any reachable footprint edge" (recorded, not changed)
//   B   : prefer rotated access face(s), fall back to other edges when allowed
//   C   : only rotated access face(s); no geometry for the purpose -> null (never legacy)
//   D   : prefer role-matched cells, compare pathCost + penalty against other edges;
//         accessFallback=false makes other edges geometrically illegal.
//
// No src/ or built HTML is modified. The production entry point stays
// buildingApproach(); a source rename preserves the legacy body for fallback.

export const ACCESS_MODES = Object.freeze(['off', 'A', 'B', 'C', 'D']);
export const DEFAULT_ACCESS_POINTS = Object.freeze({mill: [{x: 0, z: 1.5, role: 'cargo'}]});

export function accessRuntimeSource() {
  return `(function(){
 if(globalThis.__buildingAccess)return;
 const cfg={mode:'off',building:'mill',points:[],fallbackPenalty:3};
 function normPoints(pts){return (Array.isArray(pts)?pts:[]).map(p=>{const raw=p.preferencePenalty!==undefined?p.preferencePenalty:p.penalty;const pref=Number(raw);return {x:Number(p.x)||0,z:Number(p.z)||0,role:p.role||'cargo',roles:Array.isArray(p.roles)?p.roles.slice():null,preferencePenalty:Number.isFinite(pref)?Math.max(0,pref):0}})}
 function decorate(ap,kind){
  if(!ap)return null;
  ap._accessKind=kind;
  const pref=Number(Number.isFinite(Number(ap.preferencePenalty))?ap.preferencePenalty:(Number.isFinite(Number(ap.penalty))?ap.penalty:0));
  ap._accessPreferencePenalty=pref;
  ap._accessPenalty=pref;
  ap._accessScore=(Number(ap.pathCost)||0)+pref;
  return ap;
 }
 function choose(b,v,mode,purpose,spotsOverride){
  const def=buildingDefs[b.type],pts=def&&def.accessPoints;
  if(!pts||!pts.length)return null;
  const spots=spotsOverride||workSpots(v);
  const boundary=buildingAccessBoundaryCells(b),freeAll=boundary.filter(c=>freeStation(spots,c.x,c.z));
  if(!mode||mode==='off'||mode==='A')return decorate(reachableApproach(v,freeAll),'any');
  const geom=buildingAccessCells(b,purpose);
  if(!geom.length)return null;
  const matched=new Set(geom.map(c=>c.gz*GRID_W+c.gx));
  const freeGeom=geom.filter(c=>freeStation(spots,c.x,c.z));
  const prefAp=decorate(reachableApproach(v,freeGeom,null,null,
   a=>Number(Number.isFinite(Number(a.preferencePenalty))?a.preferencePenalty:a.penalty)||0),'preferred');
  if(mode==='C')return prefAp;
  if(mode==='B'){
   if(prefAp)return prefAp;
   if(def.accessFallback===false)return null;
   return decorate(reachableApproach(v,freeAll.filter(c=>!matched.has(c.gz*GRID_W+c.gx))),'fallback');
  }
  if(mode==='D'){
   if(def.accessFallback===false)return prefAp;
   const fbPenalty=Number.isFinite(Number(def.accessFallbackPenalty))?Number(def.accessFallbackPenalty):Number(cfg.fallbackPenalty);
   const other=freeAll.filter(c=>!matched.has(c.gz*GRID_W+c.gx)).map(c=>({...c,preferencePenalty:fbPenalty,penalty:fbPenalty}));
   const fbAp=decorate(reachableApproach(v,other,null,null,
    a=>Number(Number.isFinite(Number(a.preferencePenalty))?a.preferencePenalty:a.penalty)||0),'fallback');
   if(prefAp&&(!fbAp||prefAp._accessScore<=fbAp._accessScore+1e-12))return prefAp;
   return fbAp||prefAp||null;
  }
  return decorate(reachableApproach(v,freeAll),'fallback');
 }
 globalThis.__buildingAccess={
  configure(next){if(!next)return;if(next.mode)cfg.mode=String(next.mode);if(next.building)cfg.building=String(next.building);if(next.points)cfg.points=normPoints(next.points);if(Number.isFinite(Number(next.fallbackPenalty)))cfg.fallbackPenalty=Number(next.fallbackPenalty)},
  config(){return {mode:cfg.mode,building:cfg.building,points:cfg.points.slice(),fallbackPenalty:cfg.fallbackPenalty}},
  boundaryCells:b=>buildingAccessBoundaryCells(b),
  cellsFor:(b,purpose)=>buildingAccessCells(b,purpose),
  facts:(b,purpose)=>buildingAccessFacts(b,purpose),
  matchPurpose:matchAccessPurpose,
  choose,
  _internals:{snapAxis:buildingAccessSnapAxis}
 };
})();`;
}

export function prepareAccessPointSource(src, sandbox, opts = {}) {
  const mode = String(opts.mode || 'off');
  if (!ACCESS_MODES.includes(mode)) throw new Error(`unknown access mode: ${mode}`);
  if (mode === 'off') return src;
  const anchor = src.includes('function buildingApproach(b,v,purpose){')
    ? 'function buildingApproach(b,v,purpose){'
    : 'function buildingApproach(b,v){';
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
  const legacyExpr = mode === 'off' ? 'null' : '(b,v)=>buildingLegacyApproach(b,v)';
  const expose = `globalThis.__experimentProbe=globalThis.__experimentProbe||{};Object.assign(globalThis.__experimentProbe,{cellsFor:(b,purpose)=>globalThis.__buildingAccess.cellsFor(b,purpose),facts:(b,purpose)=>globalThis.__buildingAccess.facts(b,purpose),boundaryCells:b=>globalThis.__buildingAccess.boundaryCells(b),approach:buildingApproach,legacy:${legacyExpr},stats:()=>({...globalThis.__accessStats})});`;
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
  const ap=buildingLegacyApproach(b,v);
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

// Experiment-only in-memory directional access-point probe for one building type.
//
// Modes (only applied to `opts.building`, default mill — a stand-in logistics
// building until the industrial warehouse prototype exists):
//   off : production behaviour, no wrapper
//   A   : legacy "any reachable footprint edge" (recorded, not changed)
//   B   : prefer the rotated front access face; fall back to legacy edges
//   C   : only the rotated front access face (other edges are unreachable)
//
// No src/ or built HTML is modified. The production entry point stays
// buildingApproach(); a source rename preserves the legacy body for fallback.

export const DEFAULT_ACCESS_POINTS = Object.freeze({mill:[{x:0,z:1.5,role:'cargo'}]});

export function prepareAccessPointSource(src, sandbox, opts = {}) {
  const mode = String(opts.mode || 'off');
  if (!['off', 'A', 'B', 'C'].includes(mode)) throw new Error(`unknown access mode: ${mode}`);
  if (mode === 'off') return src;
  const anchor = 'function buildingApproach(b,v){';
  if (!src.includes(anchor)) throw new Error('buildingApproach anchor missing');
  if (!src.includes('function __buildingApproachLegacy(')) {
    src = src.replace(anchor, 'function __buildingApproachLegacy(b,v){');
  }
  if (sandbox) sandbox.__accessPointMode = mode;
  return src;
}

export function accessPointPatch(opts = {}) {
  const mode = String(opts.mode || 'off');
  const building = String(opts.building || 'mill');
  const points = opts.points || DEFAULT_ACCESS_POINTS[building] || [];
  const cfg = {mode, building, points};
  const helper = `
globalThis.__accessExp=${JSON.stringify(cfg)};
globalThis.__accessStats={calls:0,frontOk:0,fallback:0,otherEdge:0,blocked:0,frontOnlyNull:0,trace:[]};
function __accessSnapAxis(v){
 const lo=Math.floor(v),hi=lo+1,dl=Math.abs(v-lo),dh=Math.abs(v-hi),m=Math.min(dl,dh),out=[];
 if(Math.abs(dl-m)<1e-9)out.push(lo);
 if(Math.abs(dh-m)<1e-9&&hi!==lo)out.push(hi);
 return out;
}
function __accessPointCells(b){
 const def=buildingDefs[b.type];const pts=def&&def.accessPoints||[];if(!pts.length)return [];
 const W=GRID_W,H=GRID_H,rot=(b.rot||0)%4,[ox,oz]=meshOffset(b.type,rot);
 const cx=b.x+ox,cz=b.z+oz,th=rot*Math.PI/2,c=Math.cos(th),s=Math.sin(th),seen=new Set(),out=[];
 for(const p of pts){
  const xw=cx+p.x*c+p.z*s,zw=cz-p.x*s+p.z*c;
  const xs=__accessSnapAxis(xw+HALF_W-.5),zs=__accessSnapAxis(zw+HALF_H-.5);
  for(const gx of xs)for(const gz of zs){
   if(gx<0||gz<0||gx>=W||gz>=H)continue;
   const k=gz*W+gx;if(seen.has(k)||!grid[k])continue;
   seen.add(k);const t=grid[k];out.push({x:t.wx,z:t.wz,gx,gz,role:p.role||'cargo'});
  }
 }
 return out;
}
const __accessBaseDef=buildingDefs[${JSON.stringify(building)}];
if(${JSON.stringify(mode !== 'off')}&&__accessBaseDef)__accessBaseDef.accessPoints=${JSON.stringify(points)};
`;
  if (mode === 'off') {
    return helper + `
globalThis.__experimentProbe={cellsFor:__accessPointCells,approach:buildingApproach,legacy:typeof __buildingApproachLegacy==='function'?__buildingApproachLegacy:null,stats:()=>({...globalThis.__accessStats})};
`;
  }
  const wrapper = `
function buildingApproach(b,v){
 const m=globalThis.__accessExp,s=globalThis.__accessStats;
 if(!b||b.type!==m.building)return __buildingApproachLegacy(b,v);
 s.calls++;
 const front=__accessPointCells(b),kOf=ap=>ap?Math.floor(ap.z+HALF_H)*GRID_W+Math.floor(ap.x+HALF_W):-1;
 const tr={t:typeof gameTime==='number'?Math.round(gameTime*10)/10:null,b:[b.x,b.z,b.rot||0],from:[Math.round((v&&v.x||0)*10)/10,Math.round((v&&v.z||0)*10)/10],front:front.map(f=>[f.gx,f.gz])};
 const log=(kind,ap)=>{if(s.trace.length>=80)return;tr.kind=kind;tr.to=ap?[ap.x,ap.z]:null;tr.pathCost=ap&&Number.isFinite(ap.pathCost)?Math.round(ap.pathCost*1000)/1000:null;tr.frontEnd=ap?front.some(f=>f.gz*GRID_W+f.gx===kOf(ap)):false;s.trace.push(tr)};
 if(m.mode==='A'){
  const ap=__buildingApproachLegacy(b,v);
  if(!ap){s.blocked++;log('blocked',null);return ap}
  const k=kOf(ap);
  if(front.some(f=>f.gz*GRID_W+f.gx===k)){s.frontOk++;log('front',ap)}else{s.otherEdge++;log('otherEdge',ap)}
  return ap;
 }
 if(!front.length)return __buildingApproachLegacy(b,v);
 const fap=reachableApproach(v,front);
 if(fap){s.frontOk++;log('front',fap);return fap}
 if(m.mode==='B'){
  const ap=__buildingApproachLegacy(b,v);
  if(ap){s.fallback++;log('fallback',ap)}else{s.blocked++;log('blocked',null)}
  return ap;
 }
 s.blocked++;s.frontOnlyNull++;log('blocked',null);
 return null;
}
globalThis.__experimentProbe={cellsFor:__accessPointCells,approach:buildingApproach,legacy:typeof __buildingApproachLegacy==='function'?__buildingApproachLegacy:null,stats:()=>({...globalThis.__accessStats})};
`;
  return helper + wrapper;
}

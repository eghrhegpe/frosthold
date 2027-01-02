// F3 world-generation source patch for experiments only (no production rules).
// Copied verbatim from wilderness-generation-survey branch commit 24f3c87:
// experiments/wilderness-variants.mjs. The source study used C2 calibration:
// near alpha 0.6, outer alpha 1.0, transition cover 0.40, outer cover 0.45.
// P6 only adds this provenance header; the generated terrain patch is unchanged.
import assert from 'node:assert/strict';
export const F3_PARAMS=Object.freeze({scale:2.6,trans:0.40,outer:0.45,alphaNear:0.6,alphaOuter:1.0});
const noiseCode=scale=>`
 const f2hash=(ix,iz)=>{let h=(Math.imul(ix|0,374761393)+Math.imul(iz|0,668265263)+Math.imul(worldSeed>>>0,1442695041))|0;h=Math.imul(h^(h>>>13),1274126177);h^=h>>>16;return (h>>>0)/4294967296};
 const f2val=(x,z)=>{const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz,sx=fx*fx*(3-2*fx),sz=fz*fz*(3-2*fz);const a=f2hash(ix,iz),b=f2hash(ix+1,iz),c=f2hash(ix,iz+1),d=f2hash(ix+1,iz+1);return (a+(b-a)*sx)*(1-sz)+(c+(d-c)*sx)*sz};
 const f2noise=(x,z)=>{let n=0,amp=1,tot=0;const fr=[1,2.03,4.1];for(let o=0;o<3;o++){const f=fr[o]/${scale};n+=f2val(x*f+(worldSeed%97)*0.31+o*17.3,z*f+(worldSeed%89)*0.37+o*9.7)*amp;tot+=amp;amp*=.5}return n/tot};
 const f2u=(x,z)=>{const ix=Math.round(x*2),iz=Math.round(z*2);let h=(Math.imul(ix|0,668265263)+Math.imul(iz|0,2246822519)+Math.imul((worldSeed>>>0)^0x9e3779b9,3266489917))|0;h=Math.imul(h^(h>>>15),2246822519);h^=h>>>13;return (h>>>0)/4294967296};
`;
const postNoise=(an,ao,trans,outer)=>`const zoneTotal=[0,0];for(const t of cells){if(t.type==='water')continue;const rr=Math.hypot(t.wx,t.wz);if(rr<=6.2||(Math.abs(t.wx)<4.5&&Math.abs(t.wz)<4.5))continue;zoneTotal[rr<=11.2?0:1]++;}for(const band of [0,1]){const frac=band===0?${trans}:${outer};const k=Math.round(zoneTotal[band]*frac);const alpha=band===0?${an}:${ao};const raw=cells.filter(t=>t._cand&&t._band===band).sort((a,b)=>b._noise-a._noise||a.z-b.z||a.x-b.x);const n=raw.length;for(let i=0;i<n;i++){const q=n>1?(n-1-i)/(n-1):0.5;raw[i]._score=alpha*q+(1-alpha)*raw[i]._rand;}raw.sort((a,b)=>b._score-a._score||a.z-b.z||a.x-b.x);for(let i=0;i<Math.min(k,n);i++){const t=raw[i];t.type='forest';buckets[t.z*width+t.x]='forest';}}for(const t of cells){delete t._cand;delete t._band;delete t._noise;delete t._rand;delete t._score;}`;
export function makeF3SourcePatch(size,params=F3_PARAMS){
 const terrain=`const rr=Math.hypot(wx,wz);if(plaza)type='grass';else if(waterCorner)type='water';else if(r<.08)type='rock';else if(rr<=6.2)type='grass';else{cand=true;candBand=rr<=11.2?0:1;candNoise=f2noise(wx,wz);candRand=f2u(wx,wz);}`;
 const treePrep="const rr=Math.hypot(t.wx,t.wz);const nTreesForCell=rr<=11.2?2:3;";
 const terrainFn=`function generateWorldTerrain(worldSeed,width,height,frontierVersion=FRONTIER_VERSION){
 let state=(worldSeed>>>0);
 const next=()=>{state=(state*1664525+1013904223)>>>0;return state/4294967296};
 const hw=width/2,hh=height/2;
${noiseCode(params.scale)}
 const cells=[],buckets=[];
 for(let z=0;z<height;z++)for(let x=0;x<width;x++){
  const wx=x-hw+.5,wz=z-hh+.5,r=next();let type='grass';let cand=false,candBand=0,candNoise=0,candRand=0;
  const plaza=Math.abs(wx)<4.5&&Math.abs(wz)<4.5;
  const waterCorner=(x<3&&z<7)||(x>=width-4&&z>=height-7);
  ${terrain}
  const y=heightAt(wx,wz);const t={x,z,wx,wz,type,build:null,road:false,bridge:false,roadSite:false,y,_cand:cand,_band:candBand,_noise:candNoise,_rand:candRand};
  cells.push(t);buckets.push(type==='water'?'water':type==='forest'?'forest':(type==='rock'||r>.5)?'grass':'grass2');
 }
 ${postNoise(params.alphaNear,params.alphaOuter,params.trans,params.outer)}
 const trees=[],allTreeSlots=[];
 for(const t of cells)if(t.type==='forest'){
  ${treePrep}
  for(let k=0;k<3;k++){
   const id=allTreeSlots.length;
   allTreeSlots.push({keep:k<${treePrep?'nTreesForCell':'resourceCellCount(worldSeed,t.z*width+t.x,0x7cd4e223)'},id,species:'oak',x:t.wx+(next()-.5)*.65,z:t.wz+(next()-.5)*.65,s:.75+next()*.55,cell:t.z*width+t.x,ageSeasons:8,health:1,state:'mature',planted:false,renderSlot:id});
  }
 }
 for(const p of allTreeSlots){p.rot=next()*6.28;if(p.keep){delete p.keep;p.id=p.renderSlot=trees.length;trees.push(p)}}
 for(const t of cells)if(t.type==='rock'){t.rockInitial=t.rockRemaining=resourceCellCount(worldSeed,t.z*width+t.x,0x4af321b2);const oldCount=4+Math.floor(next()*3);for(let k=0;k<oldCount*8;k++)next();}
 const shoreDraws=Math.max(1,Math.round(width*height/484*90));
 for(let i=0;i<shoreDraws*6;i++)next();
 if(false&&frontierVersion===1)prepareFrontierLayout(worldSeed,width,height,cells,trees,buckets);
 return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};
}`;
 return src=>{
  if(size>36){
   const a='const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;';
   assert.equal(src.split(a).length,2,'world max constant not found');
   src=src.replace(a,'const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=128;');
  }
  const a=src.indexOf('function generateWorldTerrain('),b=src.indexOf('function createWorld(',a);
  assert.ok(a>=0&&b>a,'terrain function not found');
  return src.slice(0,a)+terrainFn+'\n'+src.slice(b);
 };
}

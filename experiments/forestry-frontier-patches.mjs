// Research-only exact source patches. All arms start with identical generated
// resources and run actual GameAPI/worker loops. No production defaults edited.
import assert from 'node:assert/strict';
export const ARM_NAMES=['current','slots6','established-token'];
export function forestryResearchPatch(arm,source){
 assert.ok(ARM_NAMES.includes(arm),arm);
 const sub=(a,b)=>{assert.equal(source.split(a).length,2,'missing/ambiguous source anchor: '+a.slice(0,120));source=source.replace(a,b)};
 if(arm==='slots6'){
  sub('const treeCapacity=originalTreeCount+grid.length;', 'const treeCapacity=entityMaterialsEnabled()?Math.max(originalTreeCount+grid.length,grid.length*6):originalTreeCount+grid.length;');
  sub(" function plantedTreeSlot(cell,species='oak'){\n  if(plantedTreeIds.has(cell))return plantedTreeIds.get(cell);",` function plantedTreeSlot(cell,species='oak'){
  if(entityMaterialsEnabled()){
   const t=grid[cell];if(!forestLand(t))return null;
   const history=treePositions.filter(p=>p.cell===cell),occupied=history.filter(p=>!removedForest.has(p.id)||stumps.has(p.id)||saplings.has(p.id));
   if(occupied.length>=6)return null;
   const sp=treeSpecies[species]?species:'oak';
   let rec=history.find(p=>removedForest.has(p.id)&&!stumps.has(p.id)&&!saplings.has(p.id));
   if(!rec){
    if(history.length>=6||treePositions.length>=treeCapacity)return null;
    const offsets=[[-.34,-.28],[-.34,0],[-.34,.28],[.34,-.28],[.34,0],[.34,.28],[0,-.36],[0,.36],[0,0]];
    const spacing=off=>Math.min(...history.map(p=>Math.hypot(p.x-t.wx-off[0],p.z-t.wz-off[1])));
    offsets.sort((a,b)=>spacing(b)-spacing(a));
    const id=treeIdSeq++,off=offsets[0];rec={id,species:sp,x:t.wx+off[0],z:t.wz+off[1],s:0,cell,ageSeasons:0,health:1,state:'sapling',planted:true,renderSlot:treePositions.length,rot:0};treePositions.push(rec);treeById.set(id,rec);
   }
   rec.species=sp;rec.s=.96*(treeSpecies[sp].scale||1);rec.ageSeasons=0;rec.health=1;rec.state='sapling';rec.growLeft=treeSpecies[sp].saplingSeasons||6;rec.planted=true;
   removedForest.add(rec.id);saplings.set(rec.id,rec.growLeft);treeInst.count=trunkInst.count=treePositions.length;forestPositionsVersion++;landscapeSeason=-1;
   return rec.id;
  }
  if(plantedTreeIds.has(cell))return plantedTreeIds.get(cell);`);
  sub("if(id<0)return plant&&!(occupied?occupied.has(~id):treePositions.some((p,i)=>p.cell===~id&&(!removedForest.has(i)||stumps.has(i)||saplings.has(i))))?'plant':'';",`if(id<0){const count=occupied?occupied.get(~id)||0:treePositions.filter(p=>p.cell===~id&&(!removedForest.has(p.id)||stumps.has(p.id)||saplings.has(p.id))).length;return plant&&count<(entityMaterialsEnabled()?6:1)?'plant':'';}`);
  sub('const options={cut,plant},occupied=plant?new Set():null;', 'const options={cut,plant},occupied=plant?new Map():null;');
  sub('if(occupied&&(!removedForest.has(id)||stumps.has(id)||saplings.has(id)))occupied.add(p.cell);','if(occupied&&(!removedForest.has(p.id)||stumps.has(p.id)||saplings.has(p.id)))occupied.set(p.cell,(occupied.get(p.cell)||0)+1);');
  sub("const rec=treeRecord(id),sp=treeSpecies[rec?.species]||treeSpecies.oak,dur=sp.saplingSeasons||6;","const rec=treeRecord(id);if(!rec){releaseVillager(v);return false}const sp=treeSpecies[rec.species]||treeSpecies.oak,dur=sp.saplingSeasons||6;");
  sub('if(removedForest.has(p.id))hideTreeRenderSlot(p);\n else if(saplings.has(p.id))drawRegrowth(p.id,saplings.get(p.id));','if(saplings.has(p.id))drawRegrowth(p.id,saplings.get(p.id));\n else if(removedForest.has(p.id))hideTreeRenderSlot(p);');
  sub('restoredTreeSeq=Math.max(Number.isFinite(d.treeIdSeq)?d.treeIdSeq:0,normalizedTrees.reduce((m,t)=>Math.max(m,t.id+1),0));',`if(entityMaterialsEnabled()){
    const count=new Map();for(const p of normalizedTrees){const n=(count.get(p.cell)||0)+1;if(n>6)throw Error('experimental planting slot cap');count.set(p.cell,n);}
    if(normalizedTrees.length>treeCapacity)throw Error('experimental tree capacity');
    if(d.treeIdSeq!=null&&(!Number.isSafeInteger(d.treeIdSeq)||d.treeIdSeq!==normalizedTrees.length))throw Error('experimental tree ID sequence');
   }
   restoredTreeSeq=Math.max(Number.isFinite(d.treeIdSeq)?d.treeIdSeq:0,normalizedTrees.reduce((m,t)=>Math.max(m,t.id+1),0));`);
 }
 if(arm==='established-token'){
  // Established actual entities (mature, stump, growing) are counted, not
  // hypothetical vacant cells. The reserve and burst and 540s denominator
  // remain identical; this isolates the numerator from loss of mature trees.
  sub('function forestCutBudget(b,period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b))){',`function forestEstablishedIn(b){return treePositions.filter(p=>(!removedForest.has(p.id)||stumps.has(p.id)||saplings.has(p.id))&&forestRange(b,p.id)).length;}
function forestCutBudget(b,period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestEstablishedIn(b))){`);
  sub('const period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b));','const period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestEstablishedIn(b));');
  sub('forestCutBudget(b,(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,mature))','forestCutBudget(b)');
  // Settle at ordinary dt before forestry jobs/land transitions: no
  // retrospective windfall when a new slot is actually planted.
  sub(' gameTime+=dt;',` gameTime+=dt;
 for(const b of buildings)if(b.type==='lumber'&&b.progress>=1&&b.active!==false&&!b.removed)forestCutBudget(b);`);
 }
 // Passive event witnesses for exactly the existing real work callbacks.
 sub('function lumberWork(v,b){',`globalThis.__forestProbe={events:[],claims:[]};
function lumberWork(v,b){`);
 sub('drawRegrowth(id,dur);\n  releaseVillager(v);return;',`drawRegrowth(id,dur);
  globalThis.__forestProbe.events.push({t:gameTime,kind:'plant',id,cell:rec.cell,species:rec.species,left:dur,building:b.id});
  releaseVillager(v);return;`);
 sub("dropGoods(v,b,'wood',entityMaterialsEnabled()?1:+(treeLumberYield(rec)*mult).toFixed(2));return true;",`dropGoods(v,b,'wood',entityMaterialsEnabled()?1:+(treeLumberYield(rec)*mult).toFixed(2));
 globalThis.__forestProbe.events.push({t:gameTime,kind:'cut',id:rec.id,cell:rec.cell,species:rec.species,building:b.id});return true;`);
 sub('function forestCutSpend(b){if(b.forestCutTokens>=1)b.forestCutTokens-=1;b.forestCutClock=gameTime;}',`function forestCutSpend(b){if(b.forestCutTokens>=1){b.forestCutTokens-=1;globalThis.__forestProbe.claims.push({t:gameTime,building:b.id,after:b.forestCutTokens});}b.forestCutClock=gameTime;}`);
 sub("if(p){p.growLeft=0;p.state='mature';p.ageSeasons=(p.ageSeasons||0)+1}","if(p){p.growLeft=0;p.state='mature';p.ageSeasons=(p.ageSeasons||0)+1;globalThis.__forestProbe.events.push({t:gameTime,kind:'mature',id,cell:p.cell,species:p.species});}");
 return source;
}

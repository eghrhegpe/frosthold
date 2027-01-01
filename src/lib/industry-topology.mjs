// Pure industry topology: recipes, producer lookup, dependency edges and cycles.
// No world state, DOM or Three.js reads here — callers pass the building
// definitions, crop definitions and tool-consumer types they already own.
// build.mjs inlines this module into the single HTML module scope (exports stripped),
// and Node tests import it directly, so browser and tests share one implementation.

export const INDUSTRY_GROUPS={
 tools:{id:'tools',label:'工具产业',target:'tools',unit:'件'},
 food:{id:'food',label:'粮食产业',target:'food',unit:'口粮'},
 heating:{id:'heating',label:'供暖产业',target:'firewood',unit:'木柴'},
 clothes:{id:'clothes',label:'服装产业',target:'clothes',unit:'件'},
};

export const INDUSTRY_RESOURCE_LABELS={food:'口粮',grain:'原粮',flour:'面粉',bread:'面包',vegetable:'蔬菜',protein:'蛋白',fruit:'水果',wood:'木材',firewood:'木柴',stone:'石料',ore:'铁矿石',tools:'工具',leather:'皮革',clothes:'成衣'};

export const INDUSTRY_EDIBLE=new Set(['food','grain','bread','vegetable','protein','fruit']);

export const INDUSTRY_BASE_RESOURCES=['tools','ore','wood','food','grain','flour','bread','firewood','leather','clothes','stone'];

export function industryRound(v){return Number.isFinite(v)?Math.round(v*100)/100:v;}
export function industryResourceLabel(id){return INDUSTRY_RESOURCE_LABELS[id]||id;}

export function topologyRecipeOf(type,{defs,crops=null,defaultCropId='barley'}={}){
 const def=defs&&defs[type];if(!def)return null;
 if(type==='plot'||type==='farm'){
  const crop=crops?crops[defaultCropId]:null;
  if(!crop)return null;
  const goods=crop.goods==='rawGrain'?'grain':(crop.foodKind||crop.goods);
  return {inputs:{},outputs:{[goods]:Number(crop.yield)||0}};
 }
 if(!def.recipe)return null;
 return {inputs:{...(def.recipe.inputs||{})},outputs:{...(def.recipe.outputs||{})}};
}

export function topologyProducers(resource,{defs}={}){
 const out=[];
 for(const type of Object.keys(defs||{})){
  const recipe=topologyRecipeOf(type,{defs});if(!recipe)continue;
  let amount=0;
  if(resource==='food'){
   for(const [k,v] of Object.entries(recipe.outputs))if(INDUSTRY_EDIBLE.has(k))amount+=Number(v)||0;
  }else{
   amount=Number(recipe.outputs[resource])||0;
  }
  if(amount>0)out.push({type,amount,recipe});
 }
 return out;
}

export function topologyFindCycles({defs,crops=null,defaultCropId='barley',toolConsumerTypes=[],wearLimit=40,groups=INDUSTRY_GROUPS}={}){
 const cycles=[],seen=new Set(),consumers=new Set(toolConsumerTypes);
 function visit(resource,path){
  if(path.includes(resource)){
   const start=path.indexOf(resource),cycle=[...path.slice(start),resource],key=cycle.join('>');
   if(!seen.has(key)){seen.add(key);cycles.push(cycle);}
   return;
  }
  if(path.length>8)return;
  const next=[...path,resource];
  for(const producer of topologyProducers(resource,{defs})){
   for(const input of Object.keys(producer.recipe.inputs))visit(input,next);
   if(consumers.has(producer.type))visit('tools',next);
  }
 }
 for(const g of Object.values(groups))visit(g.target,[]);
 return cycles;
}

// Topology-only half of the industry graph: node ids/labels/jobs/recipes, input/output/
// tool_use edges, sorted resource ids and cycles. Callers add world state
// (built/pending/active counts, stock) themselves.
export function topologyGraph({defs,crops=null,defaultCropId='barley',toolConsumerTypes=[],wearLimit=40,groups=INDUSTRY_GROUPS}={}){
 const types=Object.keys(defs||{}).filter(t=>topologyRecipeOf(t,{defs,crops,defaultCropId}));
 const resources=new Set(INDUSTRY_BASE_RESOURCES);
 const nodes=[],edges=[];
 for(const type of types){
  const recipe=topologyRecipeOf(type,{defs,crops,defaultCropId});
  nodes.push({id:type,label:defs[type].label,jobs:defs[type].jobs||0,recipe});
  for(const [res,qty] of Object.entries(recipe.inputs)){resources.add(res);edges.push({from:res,to:type,kind:'input',qty:industryRound(qty)});}
  for(const [res,qty] of Object.entries(recipe.outputs)){resources.add(res);edges.push({from:type,to:res,kind:'output',qty:industryRound(qty)});}
 }
 for(const type of toolConsumerTypes){
  resources.add('tools');
  edges.push({from:'tools',to:type,kind:'tool_use',qty:industryRound(1/(wearLimit||40)),wearLimit:wearLimit||40});
 }
 return {
  buildings:nodes,
  edges,
  resources:[...resources].sort(),
  cycles:topologyFindCycles({defs,crops,defaultCropId,toolConsumerTypes,wearLimit,groups}),
 };
}

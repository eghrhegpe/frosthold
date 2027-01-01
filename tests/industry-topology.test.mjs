// Pure industry-topology module contracts: direct Node import, no world/DOM/Three dependency.
// Run: node tests/industry-topology.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {INDUSTRY_GROUPS,INDUSTRY_EDIBLE,industryRound,topologyRecipeOf,topologyProducers,topologyGraph} from '../src/lib/industry-topology.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
let passed=0;
const test=(name,fn)=>{fn();console.log('PASS',name);passed++;};

const defs={
 blacksmith:{label:'铁匠铺',jobs:2,recipe:{inputs:{ore:2},outputs:{tools:1}}},
 mine:{label:'矿场',jobs:2,recipe:{inputs:{},outputs:{ore:1}}},
 bakery:{label:'面包房',jobs:2,recipe:{inputs:{flour:2},outputs:{bread:3}}},
 mill:{label:'磨坊',jobs:1,recipe:{inputs:{grain:2},outputs:{flour:2}}},
 plot:{label:'耕地',jobs:2},
 farm:{label:'农田',jobs:2,recipe:{inputs:{},outputs:{}}},
 house:{label:'民居',jobs:0},
};
const crops={barley:{label:'大麦',goods:'rawGrain',yield:6,maturity:90}};

test('recipe lookup is pure: defs/crops passed in, missing recipe returns null, plot maps rawGrain to grain',()=>{
 assert.deepEqual(topologyRecipeOf('plot',{defs,crops,defaultCropId:'barley'}),{inputs:{},outputs:{grain:6}});
 assert.equal(topologyRecipeOf('plot',{defs,crops:null,defaultCropId:'barley'}),null);
 assert.equal(topologyRecipeOf('house',{defs,crops}),null);
 assert.deepEqual(topologyRecipeOf('blacksmith',{defs}),{inputs:{ore:2},outputs:{tools:1}});
 const edit={...defs,blacksmith:{...defs.blacksmith,recipe:{inputs:{wood:1},outputs:{tools:2}}}};
 assert.deepEqual(topologyRecipeOf('blacksmith',{defs:edit}).outputs,{tools:2},'no hidden second recipe table');
});

test('producer lookup derives from recipe outputs only, counting all edible outputs for food',()=>{
 assert.deepEqual(topologyProducers('tools',{defs}).map(p=>p.type),['blacksmith']);
 const edible={...defs,orchard:{label:'果园',jobs:2,recipe:{inputs:{},outputs:{grain:4,vegetable:2,wood:9}}}};
 assert.equal(topologyProducers('food',{defs:edible}).find(p=>p.type==='orchard').amount,6);
 assert.deepEqual(topologyProducers('clothes',{defs}),[]);
});

test('topology graph builds nodes, input/output/tool_use edges and cycles from the same data',()=>{
 const topo=topologyGraph({defs,crops,defaultCropId:'barley',toolConsumerTypes:['blacksmith'],wearLimit:40});
 assert.deepEqual(topo.buildings.map(n=>n.id),['blacksmith','mine','bakery','mill','plot','farm']);
 assert.ok(topo.edges.some(e=>e.from==='ore'&&e.to==='blacksmith'&&e.kind==='input'&&e.qty===2));
 assert.ok(topo.edges.some(e=>e.from==='plot'&&e.to==='grain'&&e.kind==='output'&&e.qty===6));
 const toolEdge=topo.edges.find(e=>e.from==='tools'&&e.to==='blacksmith'&&e.kind==='tool_use');
 assert.equal(toolEdge.qty,industryRound(1/40));assert.equal(toolEdge.wearLimit,40);
 assert.ok(topo.cycles.some(c=>c.join('>')==='tools>tools'),'tool wear closes a tools cycle');
 assert.deepEqual(topo.resources,['bread','clothes','firewood','flour','food','grain','leather','ore','stone','tools','wood']);
 assert.ok(INDUSTRY_EDIBLE.has('bread')&&!INDUSTRY_EDIBLE.has('wood'));
 assert.equal(INDUSTRY_GROUPS.food.target,'food');
});

test('module source has no world, DOM or Three.js references and loads without the bundle',()=>{
 const src=fs.readFileSync(path.join(here,'../src/lib/industry-topology.mjs'),'utf8').replace(/\/\/.*$/gm,'');
 for(const bad of ['document','window','THREE','localStorage','buildingDefs','gameTime','villagers','groundLots','p2']){
  assert.ok(!new RegExp('\\b'+bad+'\\b').test(src),'pure module must not reference '+bad);
 }
});
console.log(`INDUSTRY TOPOLOGY CONTRACTS ${passed}/${passed} passed`);

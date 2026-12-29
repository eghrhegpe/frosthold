import {hash} from './sim.mjs';
export const matrix={};
const sizes=[5,10,20,40];
const withOptions=(c,options)=>options.map(option=>({...c,option}));
matrix.scale=sizes.flatMap(n=>['fixed','scaled'].map(scene=>({scene,n})));
matrix.base=[{scene:'starter'},{scene:'build'}];
matrix.actions=[
  ...withOptions({scene:'starter'},['paidWatch','paidMill','paidBoth','paidGather','peace','noLumber','reserve','haul']),
  ...withOptions({scene:'build'},['noHouse','noCutter','hand','reserve','builder','haul','pauseCutter','peace','noLumber'])
];
matrix.capacity=[20,40].flatMap(n=>withOptions({scene:'scaled',n},['stock','two','four']));

// Same terrain and starting residents. These seeds change the post-setup RNG only.
export const seeds=[null,101,202,303,404,505,606,707,808];
export const paired=(c,seed)=>seed==null?c:{...c,seed};
const scenes=['starter','build'];
const shared=['maturity','yield','ration','cold','wolf','raidGap','speed','carrySpeed',
  'work','fieldWork','pickup','wood','fuel','wear'];
export const sweep=scene=>[...shared,...(scene==='build'?['millTime','settler','growthGate','ready']:['hallTime'])];
matrix.natural=seeds.slice(1).flatMap(seed=>scenes.map(scene=>({scene,seed})));
// Take 24 distinct initial five-person permutations, selected without looking at outcomes.
const orders=Array.from({length:28},(_,i)=>i+1).filter(i=>![13,19,20,25].includes(i))
  .map(i=>parseInt(hash('order'+i).slice(0,8),16));
matrix.orders=orders.flatMap(orderSeed=>scenes.flatMap(scene=>['villagers','buildings','groundLots']
  .map(shuffle=>({scene,shuffle,orderSeed}))));
matrix.sweep=seeds.flatMap(seed=>scenes.flatMap(scene=>sweep(scene).flatMap(factor=>[.9,1.1]
  .map(k=>paired({scene,factor,k},seed)))));

matrix.repeats=seeds.slice(1).flatMap(seed=>matrix.actions.map(c=>paired(c,seed)));
matrix.long=[null,101,202].flatMap(seed=>[
  ...[{},...withOptions({},['paidMill','paidWatch','paidBoth','paidGather'])].map(x=>({scene:'starter',years:10,...x})),
  {scene:'build',years:10},{scene:'build',years:10,option:'reserve'}
].map(c=>paired(c,seed)));
matrix.scaleRepeats=[101,202].flatMap(seed=>[20,40].flatMap(n=>[{},...withOptions({},['stock','two'])]
  .map(x=>({scene:'scaled',n,seed,...x}))));
matrix.storage=[1,2,3,5].flatMap(stores=>['','four'].flatMap(option=>[86,240].map(reserveFood=>({scene:'scaled',n:40,stores,option,reserveFood}))));

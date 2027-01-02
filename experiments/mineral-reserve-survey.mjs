// Run npm run build first. The harness loads the generated game.
// hall8 is a geographic sample around the hall, independent of ownership.
import {bootGame} from './game-api.mjs';

const seeds = Array.from({length:20}, (_, i) => i + 1);
const experimentPatch = `
  globalThis.__experimentProbe={survey(){
    const hall=buildings.find(b=>b.type==='hall');
    const regions={map:()=>true,hall8:t=>(t.wx-hall.x)**2+(t.wz-hall.z)**2<=64};
    if(TERRAIN_VERSION===TERRAIN_VERSION_F4)regions.owned=tileInOwnedTerritory;
    const result=Object.fromEntries(Object.entries(regions).map(([region,filter])=>{
      const cells=grid.filter(filter),land=cells.filter(t=>t.type!=='water').length;
      return [region,{land,legacyStone:15*land,surface:cells.reduce((n,t)=>n+surfaceRockRemaining(t),0)}];
    }));
    for(const type of ['stonePit','mine']){
      const deposit=MINERAL_DEPOSITS[type],current={...deposit};
      const baseline=type==='stonePit'?{units:15,radius:5}:{units:30,radius:8};
      const placeRule=p2.placeRules[type];
      // The footprint and approach rules are identical in both configurations.
      // Evaluate those once, then enforce the real deposit rule for each comparison.
      let anchors;
      try{
        delete p2.placeRules[type];
        anchors=grid.filter(gameApiSiteAnchor).map(t=>({wx:Math.round(t.wx),wz:Math.round(t.wz)}))
          .filter(t=>canPlace(type,t.wx,t.wz,0));
      }finally{p2.placeRules[type]=placeRule;}
      for(const [version,config] of [['baseline',baseline],['current',current]]){
        Object.assign(deposit,config);
        const sites=anchors.map(t=>({...t,stock:mineralStock(type,t.wx,t.wz)})).filter(t=>t.stock>0);
        for(const [region,filter] of Object.entries(regions)){
          const row=result[region],key=type+'_'+version+'_';
          const stocks=sites.filter(filter).map(t=>t.stock).sort((a,b)=>a-b);
          row[key+'total']=grid.filter(filter).reduce((n,t)=>n+mineralRemaining(type,t),0);
          row[key+'sites']=stocks.length;
          if(stocks.length){
            row[key+'min']=stocks[0];
            row[key+'median']=(stocks[Math.floor((stocks.length-1)/2)]+stocks[Math.floor(stocks.length/2)])/2;
            row[key+'max']=stocks.at(-1);
          }
        }
      }
      Object.assign(deposit,current);
    }
    return result;
  }};
`;

for(const size of [22,36,44]){
  const samples=seeds.map(seed=>{
    const f4=size===44?'&terrain=f4':'';
    const {sim}=bootGame(seed,{experimentPatch,search:`?new=1&seed=${seed}&size=${size}&tutorial=0${f4}`});
    if(sim.grid.length!==size*size||sim.worldBoot.error)throw Error(`Failed to boot ${size} seed ${seed}`);
    return sim.experimentProbe.survey();
  });
  for(const region of Object.keys(samples[0])){
    const rows=samples.map(sample=>sample[region]);
    const summary=Object.fromEntries([...new Set(rows.flatMap(Object.keys))].map(key=>{
      const values=rows.map(row=>row[key]).filter(Number.isFinite).sort((a,b)=>a-b);
      return [key,values.length?[values[0],(values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2,values.at(-1)]:null];
    }));
    console.log(size,region,JSON.stringify(summary));
  }
}

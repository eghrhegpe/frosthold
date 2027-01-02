// Run npm run build before the survey. The harness loads the generated game.
// hall8 is a geographic sample around the hall, independent of territory ownership.
import {bootGame} from './game-api.mjs';

const seeds = Array.from({length:20}, (_, i) => i + 1);
const experimentPatch = `
  globalThis.__experimentProbe={survey(){
    const center=buildings.find(b=>b.type==='hall');
    const local=t=>(t.wx-center.x)**2+(t.wz-center.z)**2<=64;
    const result={};
    for(const region of ['map','hall8']){
      const cells=region==='map'?grid:grid.filter(local);
      const row=result[region]={land:cells.filter(t=>t.type!=='water').length, legacyStone:15*cells.filter(t=>t.type!=='water').length,
        surface:cells.reduce((n,t)=>n+(t.rockRemaining||0),0)};
      for(const type of ['stonePit','mine']){
        const deposit=MINERAL_DEPOSITS[type];
        const current={...deposit};
        const baseline=type==='stonePit'?{units:15,radius:5}:{units:30,radius:8};
        for(const [version,config] of [['baseline',baseline],['current',current]]){
          Object.assign(deposit,config);
          const stocks=grid.filter(gameApiSiteAnchor).map(t=>({wx:Math.round(t.wx),wz:Math.round(t.wz)}))
            .filter(t=>(region==='map'||local(t))&&canPlace(type,t.wx,t.wz,0))
            .map(t=>mineralStock(type,t.wx,t.wz)).sort((a,b)=>a-b);
          const key=type+'_'+version+'_';
          row[key+'total']=cells.reduce((n,t)=>n+mineralRemaining(type,t),0);
          row[key+'sites']=stocks.length;
          if(stocks.length){
            row[key+'min']=stocks[0];
            row[key+'median']=(stocks[Math.floor((stocks.length-1)/2)]+stocks[Math.floor(stocks.length/2)])/2;
            row[key+'max']=stocks.at(-1);
          }
        }
        Object.assign(deposit,current);
      }
    }
    return result;
  }};
`;

for(const size of [22,36]){
  const samples=seeds.map(seed=>{
    const {sim}=bootGame(seed,{experimentPatch,search:`?new=1&seed=${seed}&size=${size}&tutorial=0`});
    return sim.experimentProbe.survey();
  });
  for(const region of ['map','hall8']){
    const rows=samples.map(sample=>sample[region]);
    const summary=Object.fromEntries([...new Set(rows.flatMap(Object.keys))].map(key=>{
      const values=rows.map(row=>row[key]).filter(Number.isFinite).sort((a,b)=>a-b);
      return [key,values.length?[values[0],(values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2,values.at(-1)]:null];
    }));
    console.log(size,region,JSON.stringify(summary));
  }
}

// Static UI smoke on the real embedded document, not a browser/visual test.
// The small fake DOM and canvas validate control paths and raw selection semantics;
// they never create survey data or claim the rendered image looks correct.
import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const file=process.argv[2];assert.ok(file,'usage: node experiments/spatial-survey-preview-check.mjs generated.html');const html=fs.readFileSync(file,'utf8');
const json=html.match(/<script type="application\/json" id="survey-data">([\s\S]*?)<\/script>/)?.[1],source=html.match(/<script id="survey-ui">([\s\S]*?)<\/script>/)?.[1];assert.ok(json&&source);
let draws=0;const canvasContext=new Proxy({}, {get(o,p){return o[p]??(o[p]=()=>{draws++;});}});
class Element{constructor(tag='div'){this.tag=tag;this.children=[];this.style={};this._value='';this._text='';this.width=this.height=760;this.hidden=false;this.events={};this.attributes={};}get textContent(){return this._text+this.children.map(x=>x.textContent).join('');}set textContent(v){this._text=String(v??'');this.children=[];if(this.tag==='select')this._value='';}get options(){return this.children;}get value(){return this._value;}set value(v){this._value=String(v);}append(...v){for(const x of v){this.children.push(x);if(this.tag==='select'&&this.children.length===1)this._value=x.value;}}setAttribute(k,v){this.attributes[k]=String(v);}getContext(){return canvasContext;}addEventListener(k,v){this.events[k]=v;}getBoundingClientRect(){return {left:0,top:0,width:760,height:760};}}
const els=new Map(),selIds=new Set(['world','source','population','scenario','flow','layer','metric','rotation','dimension']);for(const m of html.matchAll(/\bid="([^"]+)"/g))els.set(m[1],new Element(selIds.has(m[1])?'select':m[1]==='map'?'canvas':'div'));
for(const [id,opts] of [['rotation',['any','0','1','2','3']],['dimension',['resource','access','net']],['flow',['resident','cargo']]])for(const x of opts){const o=new Element('option');o.value=x;els.get(id)?.append(o);}
els.get('survey-data').textContent=json;const context=vm.createContext({document:{getElementById(id){assert.ok(els.has(id),id);return els.get(id);},createElement(tag){return new Element(tag);}},console});vm.runInContext(source,context);
const originals=JSON.parse(json);let warehouseRows=0;const close=(a,b)=>assert.ok(Math.abs(a-b)<.004,`${a} != ${b}`);
for(const map of originals){const l=map.layers?.warehouse;if(!l?.sites?.length)continue;assert.equal(l.status,'experimental');assert.equal(l.coverage,'sampled');assert.ok(map.source.evidenceSource?.head,'historical route evidence source required');const N=l.lotIds.length;assert.equal(new Set(l.lotIds).size,N);assert.equal(l.lotPositions.length,N);assert.equal(l.baselineDepot.length,N);const total=l.baselineDepot.reduce((n,x)=>n+(x??0),0);for(const s of l.sites){const w=s.warehouse;assert.equal(w.outputToWh.length,N);assert.equal(w.postBuildDepot.length,N);close(w.centralLoadedSeconds,total);close(w.idealWarehouseLoadedSeconds,w.outputToWh.reduce((n,x)=>n+(x??0),0));close(w.conditionalLoadedDelta,total-w.idealWarehouseLoadedSeconds);const lost=l.lotIds.filter((_,i)=>l.baselineDepot[i]!=null&&w.postBuildDepot[i]===null);assert.equal(w.lostDepotRoutes,lost.length);assert.deepEqual(w.lostDepotLotIds,lost);assert.equal(w.actualWarehouseStock,0);assert.equal(w.actualSource,'central');assert.equal(s.netBenefit,null);assert.ok(s.reason?.netBenefit,'unknown net benefit must carry reason');warehouseRows++;}}
const results=vm.runInContext(`(()=>{let checks=0,canonical=0,warehouseClicks=0,counts={};for(let mi=0;mi<maps.length;mi++){worldSel.value=String(mi);mapUpdate();const m=selectedMap();for(const k of Object.keys(m.layers||{})){layerSel.value=k;layerUpdate();const rows=siteRows(m,k),layerCounts=counts[k]??={};if(k==='warehouse')for(const row of rows){const cell=m.grid.find(c=>Math.round(c.wx)===row.x&&Math.round(c.wz)===row.z);rotSel.value=String(row.rot);selectCell(cell.cell);if(model.byCell.get(cell.cell)?.s!==row||!$('detail').textContent.includes('逐批路线边界')||!$('detail').textContent.includes('批 #'+m.layers.warehouse.lotIds[0])||!$('detail').textContent.includes('完整产业链净收益'))throw Error('warehouse selection/detail mismatch '+row.id);warehouseClicks++;}for(const dim of ['resource','access','net']){dimensionSel.value=dim;metricUpdate();const opts=[...metricSel.options].map(o=>o.value);for(const key of opts.filter(Boolean)){metricSel.value=key;redraw();const metric=model.metric;if(!metric||!metric.unit)throw Error('missing metric units '+key);const row=rows.find(s=>typeof get(s,key)==='number')??rows[0];if(row){const cell=m.grid.find(c=>Math.round(c.wx)===row.x&&Math.round(c.wz)===row.z);if(cell){rotSel.value=String(row.rot);selectCell(cell.cell);if(model.byCell.get(cell.cell)?.s!==row)throw Error('wrong clicked candidate '+row.id);if(row.legalRotations?.some(t=>t!==row.rot)){rotSel.value=String(row.legalRotations.find(t=>t!==row.rot));redraw();if(model.byCell.get(cell.cell)?.s!==row)throw Error('canonical rotation failed '+row.id);canonical++;}rotSel.value='any';}}checks++;}layerCounts[dim]=(layerCounts[dim]??0)+opts.filter(Boolean).length;}}}return {maps:maps.length,metricSelections:checks,canonicalRotations:canonical,warehouseClicks,counts};})()`,context,{timeout:120000});
 const studyResults=vm.runInContext(`(()=>{
  if(typeof studies==='undefined')return {studies:0};
  const counts={studies:studies.length,populations:0,scenarios:0,footprintCells:0,entryClicks:0,blockedClicks:0,outsideEntries:0,roadClicks:0};
  if(!studies.length)return counts;
  const check=(ok,msg)=>{if(!ok)throw Error(msg)};
  const detail=()=>$('detail').textContent;
  const click=k=>{
   const g=model.geom;
   canvas.events.pointerdown({clientX:g.ox+(k%g.w+.5)*g.cell,clientY:g.oz+(Math.floor(k/g.w)+.5)*g.cell});
   check(selection===k,'shared canvas selected wrong study cell '+k);
  };
  sourceSel.value='study';sourceSel.onchange();
  check($('layerControl').hidden&&!$('scenarioControl').hidden,'study control visibility');
  check(worldSel.options.length===studies.length,'study seed list mismatch');
  for(let mi=0;mi<studies.length;mi++){
   worldSel.value=String(mi);worldSel.onchange();
   const study=studies[mi],p=study.parameters;
   check(model.m===study&&worldSel.options[mi].textContent.includes('seed '+p.seed),'study seed selector mismatch');
   check(popSel.options.length===p.pops.length,'population list mismatch');
   for(const layout of study.layouts){
    popSel.value=String(layout.pop);popSel.onchange();counts.populations++;
    check(model.layout===layout&&scenarioSel.options.length===layout.scenarios.length,'population/scenario selection mismatch');
    for(const s of layout.scenarios){
     scenarioSel.value=s.id;scenarioSel.onchange();counts.scenarios++;
     check(model.scenario===s&&selection===null,'scenario selection must replace model and clear selection');
     const summary=$('studySummary').textContent;
     check(summary.includes(s.label)&&summary.includes(s.summary.residentSteps+' 人·步')&&summary.includes(s.summary.cargoSteps+' 趟·步'),'study summary units or values missing');
     if(s.summary.meanResidentSteps===null)check(summary.includes('平均居民步数未知'),'null mean must stay unknown');
     const footprint=new Map();
     for(const [i,[x,z,rot]] of layout.buildings.entries()){
      const [w,d]=rot%2?[p.d,p.w]:[p.w,p.d];
      for(let dz=0;dz<d;dz++)for(let dx=0;dx<w;dx++)footprint.set((z+dz)*p.size+x+dx,i);
     }
     for(const [k,item] of model.byCell)check(item.building===(footprint.get(k)??null),'incorrect actual footprint cell '+k);
     counts.footprintCells+=footprint.size;
     const sampleBuilding=footprint.keys().next().value;
     if(sampleBuilding!==undefined){click(sampleBuilding);check(detail().includes('公寓原始记录')&&detail().includes(layout.buildings[0][3]+' 人'),'missing building raw detail');}
     for(const e of s.entries){
      if(e[0]===null){counts.outsideEntries++;check(summary.includes('地图外入口（不可达，未绘入地图）'),'missing out-of-map entry');continue;}
      check(model.byCell.get(e[0]).entries.includes(e),'entry indexed at wrong cell');
     }
     for(const status of [true,false]){
      const e=s.entries.find(e=>e[0]!==null&&e[4]===status);
      if(!e)continue;
      click(e[0]);counts.entryClicks++;if(!status)counts.blockedClicks++;
      check(detail().includes('入口原始记录')&&detail().includes(status?'入口可达':'入口不可达')&&detail().includes(e[2]+' 人')&&detail().includes(e[3]+' 趟'),'entry detail lost status/weights');
     }
     for(const flow of ['resident','cargo']){
      flowSel.value=flow;flowSel.onchange();
      let max=0;for(const sx of layout.scenarios)for(const r of sx.routes)max=Math.max(max,r[flow==='cargo'?3:2]);
      check($('metricInfo').textContent.includes('0–'+max+(flow==='cargo'?' 趟':' 人')),'wrong comparison scale or unit');
      for(const r of s.routes)check(model.byCell.get(r[0]).road===r,'road indexed at wrong cell');
      const r=s.routes.find(r=>r[flow==='cargo'?3:2]>0)??s.routes[0];
      if(r){click(r[0]);counts.roadClicks++;check(detail().includes('道路原始记录')&&detail().includes('道路居民负荷'+r[2]+' 人')&&detail().includes('道路搬运负荷'+r[3]+' 趟'),'road detail lost weights');}
     }
    }
   }
  }
  if(maps.length){
   sourceSel.value='survey';sourceSel.onchange();
   check(!$('layerControl').hidden&&$('scenarioControl').hidden&&$('studySummary').hidden,'native state not restored');
   check(maps.includes(model.m)&&worldSel.options.length===maps.length,'native dataset not restored');
  }
  return counts;
 })()`,context,{timeout:120000});
 assert.ok(results.maps+studyResults.studies===originals.length&&originals.length>0&&draws>0);console.log(JSON.stringify({...results,...(studyResults.studies?{study:studyResults}:{}),warehouseArithmeticRows:warehouseRows,canvasCalls:draws,scope:'fake DOM/canvas semantic smoke; no browser, FPS or visual claim'}));

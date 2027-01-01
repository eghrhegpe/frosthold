// Local, offline measurement viewer. Never calculates simulated yields or scores.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const args=process.argv.slice(2),out=args.find(x=>x.startsWith('--out='))?.slice(6)||'spatial-survey-preview.html';
const inputs=args.filter(x=>!x.startsWith('--'));
assert.ok(inputs.length,'usage: node experiments/spatial-survey-preview.mjs data22.json data36.json --out=/tmp/survey.html');
const all=[];
const studySchema='frosthold-apartment-access-v1';
function checkStudy(d,file){
  const {parameters:p,map,layouts}=d, fail=msg=>`${file} apartment access: ${msg}`;
  const int=(value,min=0)=>Number.isSafeInteger(value)&&value>=min;
  assert.ok(p&&int(p.seed)&&int(p.size,1)&&int(p.w,1)&&int(p.d,1)&&int(p.beds,1)&&int(p.hallBeds)&&int(p.blockWidth,1),fail('parameters'));
  const size=p.size, cell=k=>int(k)&&k<size*size;
  assert.ok(Array.isArray(p.pops)&&p.pops.length&&p.pops.every(v=>int(v,1))&&new Set(p.pops).size===p.pops.length,fail('populations'));
  for(const [key,pattern] of [['terrain',/^[B+~#=.]+$/],['forest',/^[f.]+$/]])assert.ok(Array.isArray(map?.[key])&&map[key].length===size&&map[key].every(r=>typeof r==='string'&&r.length===size&&pattern.test(r)),fail(key+' coverage/encoding'));
  assert.ok(Array.isArray(map.depotRing)&&map.depotRing.every(cell),fail('depot ring'));
  assert.ok(Array.isArray(layouts)&&layouts.length===p.pops.length&&new Set(layouts.map(l=>l.pop)).size===p.pops.length,fail('layout coverage'));
  for(const {pop,buildings,scenarios} of layouts){
    assert.ok(p.pops.includes(pop)&&Array.isArray(buildings),fail('layout population/buildings'));
    for(const b of buildings){
      assert.ok(Array.isArray(b)&&b.length===4,fail('building tuple'));
      const [x,z,rot,residents]=b, w=rot%2?p.d:p.w, h=rot%2?p.w:p.d;
      assert.ok(int(x)&&int(z)&&int(rot)&&rot<=3&&x+w<=size&&z+h<=size&&int(residents)&&residents<=p.beds,fail('building footprint/rotation/residents'));
    }
    assert.ok(Array.isArray(scenarios)&&scenarios.length===3&&new Set(scenarios.map(s=>s.id)).size===3,fail('scenario coverage'));
    for(const {id,label,summary,entries,routes} of scenarios){
      assert.ok(['single','dual','service'].includes(id)&&typeof label==='string'&&summary?.pop===pop&&summary.placedBuildings===buildings.length,fail('scenario label/summary'));
      for(const k of ['footprintCells','routeCells','newRoadCells','residentSteps','peakEntranceResidentLoad','peakRoadResidentLoad','cargoTripsServed','cargoTripsUnserved','extraCargoRoadCells','cargoSteps','residentsUnserved'])assert.ok(int(summary[k]),fail('summary '+k));
      assert.ok(summary.meanResidentSteps===null||Number.isFinite(summary.meanResidentSteps)&&summary.meanResidentSteps>=0,fail('summary meanResidentSteps'));
      assert.ok(Array.isArray(entries)&&Array.isArray(routes),fail('entries/routes'));
      for(const e of entries)assert.ok(Array.isArray(e)&&e.length===6&&(e[0]===null||cell(e[0]))&&int(e[1])&&e[1]<buildings.length&&int(e[2])&&int(e[3])&&typeof e[4]==='boolean'&&(e[0]!==null||!e[4])&&Array.isArray(e[5])&&e[5].every(role=>typeof role==='string'),fail('entry tuple'));
      for(const r of routes)assert.ok(Array.isArray(r)&&r.length===4&&cell(r[0])&&(r[1]===-1||cell(r[1]))&&int(r[2])&&int(r[3]),fail('route tuple'));
    }
  }
}
for(const file of inputs){const doc=JSON.parse(fs.readFileSync(file,'utf8'));const maps=Array.isArray(doc)?doc:Array.isArray(doc.maps)?doc.maps:[doc];for(const d of maps){if(d.schema===studySchema){checkStudy(d,file);all.push(d);continue;}assert.equal(d.schema,'frosthold-spatial-survey-v1',file+' schema');const w=d.world?.width,h=d.world?.height;assert.ok(Number.isInteger(w)&&w>0&&Number.isInteger(h)&&h>0);assert.equal(d.grid?.length,w*h,file+' map coverage');const seen=new Set(),anchors=new Set();for(const [i,c] of d.grid.entries()){assert.equal(c.cell,i,file+' row-major order');assert.ok(Number.isInteger(c.cell)&&c.cell>=0&&c.cell<w*h);assert.equal(c.x,c.cell%w);assert.equal(c.z,Math.floor(c.cell/w));assert.ok(Number.isFinite(c.wx)&&Number.isFinite(c.wz));assert.ok(!seen.has(c.cell),'duplicate cell');seen.add(c.cell);anchors.add(Math.round(c.wx)+','+Math.round(c.wz));}for(const [layer,entry] of Object.entries(d.layers||{})){const ss=Array.isArray(entry)?entry:entry?.sites;if(!Array.isArray(ss)){assert.ok(entry&&typeof entry==='object'&&typeof entry.status==='string',layer+' unknown layer must declare status');continue;}const rotations=new Set();for(const s of ss){assert.ok(Number.isFinite(s.x)&&Number.isFinite(s.z)&&anchors.has(s.x+','+s.z),layer+' world anchor must map to a real grid cell');assert.ok(Number.isInteger(s.rot)&&s.rot>=0&&s.rot<=3,layer+' rotation');if(s.legalRotations!=null)assert.ok(Array.isArray(s.legalRotations)&&s.legalRotations.includes(s.rot),layer+' canonical rotation must belong to legal rotations');for(const rot of s.legalRotations??[s.rot]){assert.ok(Number.isInteger(rot)&&rot>=0&&rot<=3,layer+' legal rotation');const key=s.x+','+s.z+','+rot;assert.ok(!rotations.has(key),layer+' duplicate canonical/rotation '+key);rotations.add(key);}if(s.footprint!=null){assert.ok(Array.isArray(s.footprint));for(const k of s.footprint)assert.ok(Number.isInteger(k)&&k>=0&&k<w*h,layer+' footprint cell');}}}all.push(d);}}
const json=JSON.stringify(all).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const template=fs.readFileSync(new URL('./spatial-survey-preview-template.html',import.meta.url),'utf8');assert.equal(template.split('SURVEY_DATA_SLOT').length,2,'one data slot');
const html=template.replace('SURVEY_DATA_SLOT',()=>json);const script=html.match(/<script id="survey-ui">([\s\S]*?)<\/script>/)[1];new vm.Script(script,{filename:'spatial-survey-viewer.js'});
const embedded=JSON.parse(html.match(/<script type="application\/json" id="survey-data">([\s\S]*?)<\/script>/)[1]);assert.deepEqual(embedded,all,'embedded data must preserve exactly the provided observations');
fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});fs.writeFileSync(out,html,'utf8');
console.log(JSON.stringify({output:out,bytes:Buffer.byteLength(html),maps:all.filter(d=>d.schema!==studySchema).map(d=>({seed:d.world.seed,width:d.world.width,height:d.world.height,grid:d.grid.length,layers:Object.fromEntries(Object.entries(d.layers||{}).map(([k,v])=>[k,Array.isArray(v)?v.length:Array.isArray(v.sites)?v.sites.length:v.status]))})),...(all.some(d=>d.schema===studySchema)?{studies:all.filter(d=>d.schema===studySchema).map(d=>({seed:d.parameters.seed,size:d.parameters.size,pops:d.parameters.pops,scenarios:d.layouts.map(l=>l.scenarios.length)}))}:{}),roundtrip:true,syntax:true}));

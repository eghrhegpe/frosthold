import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {gzipSync,gunzipSync} from 'node:zlib';
import {hash,gameHash} from './sim.mjs';
import {simulate,summary} from './metrics.mjs';

const here=fileURLToPath(new URL('.',import.meta.url));
export const digest=hash(gameHash+['sim.mjs','metrics.mjs'].map(f=>fs.readFileSync(path.join(here,f),'utf8').replace(/^\uFEFF/,'').replace(/\r/g,'')).join(''));
export const cache=path.join(os.tmpdir(),'frosthold-balance',digest.slice(0,16));
export const id=c=>hash(JSON.stringify(c,Object.keys(c).sort())).slice(0,16);
const file=c=>path.join(cache,id(c)+'.json.gz');
export const exists=c=>fs.existsSync(file(c));
export const read=c=>JSON.parse(gunzipSync(fs.readFileSync(file(c))));
export async function run(cases,jobs=8){
  fs.mkdirSync(cache,{recursive:true});
  const queue=[...new Map(cases.map(c=>[id(c),c])).values()].filter(c=>!exists(c));
  const start=Date.now(),count=queue.length;
  console.log(cache,count,'pending');
  let done=0;
  await Promise.all(Array.from({length:Math.min(jobs,count)},()=>new Promise((resolve,reject)=>{
    const w=new Worker(new URL(import.meta.url));
    let active;
    function next(){
      if(!queue.length){w.terminate().then(resolve);return}
      active=queue.shift();
      w.postMessage(active);
    }
    w.on('message',({s,sec})=>{
      console.log(++done+'/'+count,JSON.stringify(active),'pop',s.pop,'in',+s.foodIn.toFixed(1),'missing',+s.missing.toFixed(2),'empty',+s.empty.toFixed(1),sec+'s');
      next();
    });
    w.on('error',err=>{console.error('failed',active);reject(err)});
    next();
  })));
  console.log('all done',(Date.now()-start)/1e3,'s');
}
if(!isMainThread){
  parentPort.on('message',c=>{
    const t=Date.now(),result=simulate(c);
    const tmp=file(c)+'.'+process.pid+'.tmp';
    fs.writeFileSync(tmp,gzipSync(JSON.stringify(result)));
    fs.renameSync(tmp,file(c));
    parentPort.postMessage({s:summary(result),sec:((Date.now()-t)/1000).toFixed(2)});
  });
}else if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {matrix}=await import('./matrix.mjs');
  const sets=process.argv.slice(2);
  const cases=(sets.length?sets:Object.keys(matrix)).flatMap(k=>{
    if(!matrix[k])throw Error('choose from '+Object.keys(matrix));
    return matrix[k];
  });
  await run(cases,Number(process.env.JOBS||8));
}


"""Real Chromium/SwiftShader frame timing for F3 64x64 forest rendering.
Compares: original full-batch InstancedMesh (frustumCulled=false, shadows on),
8x8-cell and 16x16-cell chunked InstancedMeshes with per-chunk frustum culling,
and diagnostic tree shadows off. Only experiment HTML copy is modified at runtime.
"""
import argparse, hashlib, json, pathlib, sys, time
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tests'))
import harness

def sha(p): return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
def frames(page,ms=2500):
    return page.evaluate('''ms=>new Promise(resolve=>{
      const start=performance.now(),ts=[];let done=false,raf=0;const f=window.__frost;
      const finish=()=>{if(done)return;done=true;cancelAnimationFrame(raf);const d=ts.slice(1).map((t,i)=>t-ts[i]),s=[...d].sort((a,b)=>a-b),sum=d.reduce((a,b)=>a+b,0);
        resolve({frames:ts.length,wallMs:performance.now()-start,intervals:d.length,meanMs:d.length?sum/d.length:null,p50Ms:s.length?s[Math.floor((s.length-1)*.5)]:null,p95Ms:s.length?s[Math.floor((s.length-1)*.95)]:null,approxFps:sum>0?1000*d.length/sum:null,simTime:f.gameTime,render:{...f.renderer.info.render},memory:{...f.renderer.info.memory}});};
      function loop(t){ts.push(t);if(performance.now()-start>=ms)finish();else raf=requestAnimationFrame(loop)}
      raf=requestAnimationFrame(loop);setTimeout(finish,ms+1000);
    })''',ms)

APPLY='''([mode,chunk])=>{
 const f=window.__frost, scene=f.scene, trees=f.treePositions;
 const originals=[];scene.traverse(o=>{if(o.isInstancedMesh&&o.count===trees.length&&o.geometry&&o.material)originals.push(o)});
 if(originals.length!==2)throw new Error('expected 2 tree InstancedMeshes, got '+originals.length);
 if(mode==='noshadow'){for(const o of originals)o.castShadow=false;return {originals:originals.length,chunks:0};}
 if(mode==='original')return {originals:originals.length,chunks:0};
 const size=chunk;const half=f.worldMeta.width/2;
 const maps=[];
 for(const orig of originals){
  const arr=orig.instanceMatrix.array,groups=new Map();
  for(let i=0;i<trees.length;i++){
   const p=trees[i],slot=p.renderSlot??i;
   const k=Math.floor((p.x+half)/size)+','+Math.floor((p.z+half)/size);
   let g=groups.get(k);if(!g){g={count:0,mats:[]};groups.set(k,g)}
   g.mats.push(slot);
  }
  for(const [key,g] of groups){
   const IM=orig.constructor;const m=new IM(orig.geometry,orig.material,g.mats.length);m.isInstancedMesh=true;
   for(let j=0;j<g.mats.length;j++)m.instanceMatrix.array.set(arr.subarray(g.mats[j]*16,(g.mats[j]+1)*16),j*16);
   m.instanceMatrix.needsUpdate=true;m.frustumCulled=true;m.castShadow=orig.castShadow;m.receiveShadow=orig.receiveShadow;m.name='bench-chunk-'+key;
   if(m.computeBoundingSphere)m.computeBoundingSphere();
   orig.parent.add(m);maps.push(m);
  }
  orig.visible=false;
 }
 window.__benchChunks=maps;
 return {originals:originals.length,chunks:maps.length,chunkMeshesWithShadow:maps.filter(m=>m.castShadow).length};
}'''

def run(browser,url,out,mode,chunk):
 ctx=browser.new_context(viewport={'width':1280,'height':800},device_scale_factor=1)
 page=ctx.new_page();errs=[]
 page.on('pageerror',lambda e:errs.append(str(e)))
 res={'mode':mode,'chunk':chunk}
 try:
  t=time.perf_counter();page.goto(url,wait_until='load',timeout=60000);res['navMs']=(time.perf_counter()-t)*1000
  page.wait_for_function("window.__frost && document.getElementById('loading').classList.contains('hide') && window.__frostReady",timeout=60000)
  page.evaluate('window.__frost.gameSpeed=0')
  page.wait_for_timeout(300)
  res['gl']=page.evaluate('''()=>{const r=window.__frost.renderer,g=r.getContext(),e=g.getExtension('WEBGL_debug_renderer_info');return {renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER),vendor:e?g.getParameter(e.UNMASKED_VENDOR_WEBGL):g.getParameter(g.VENDOR),version:g.getParameter(g.VERSION),contextLost:g.isContextLost()}}''')
  res['camera']=page.evaluate('''()=>{const f=window.__frost;return {position:f.camera.position.toArray(),target:f.controls.target.toArray(),distance:f.camera.position.distanceTo(f.controls.target)}}''')
  res['trees']=page.evaluate('window.__frost.treePositions.length')
  res['applied']=page.evaluate(APPLY,[mode,chunk])
  page.wait_for_timeout(400)
  res['frames']=frames(page,2500)
  res['heap']=page.evaluate('''()=>performance.memory?{used:performance.memory.usedJSHeapSize,total:performance.memory.totalJSHeapSize,limit:performance.memory.jsHeapSizeLimit}:null''')
  shot=out/(f"render-{mode}"+(f"-{chunk}" if chunk else "")+".png")
  page.screenshot(path=str(shot),timeout=30000);res['screenshot']=str(shot);res['screenshotBytes']=shot.stat().st_size
  res['errors']=errs
 except Exception as e:
  res['error']=str(e);res['errors']=errs
 finally:ctx.close()
 return res

def main():
 ap=argparse.ArgumentParser();ap.add_argument('--html',required=True);ap.add_argument('--out',required=True);args=ap.parse_args()
 out=pathlib.Path(args.out).resolve();out.mkdir(parents=True,exist_ok=True)
 html=pathlib.Path(args.html).resolve()
 anchor='const bootWorld=createWorld({seed:WORLD_BOOT.seed,width:WORLD_BOOT.width,height:WORLD_BOOT.height,id:WORLD_BOOT.id});'
 base=html.read_text(encoding='utf-8');assert base.count(anchor)==1
 base=base.replace(anchor,'const __benchStart=performance.now();'+anchor+'window.__benchTerrainMs=performance.now()-__benchStart;')
 copy=out/'bench.html';copy.write_text(base,encoding='utf-8')
 server,url=harness.serve(copy)
 report={'html':str(html),'htmlSha256':sha(html),'viewport':[1280,800],'dpr':1,'note':'headless Chromium SwiftShader CPU WebGL; relative frame timing only, not a real-device GPU/mobile claim','runs':[]}
 try:
  with sync_playwright() as pw:
   browser,first=harness.launch(pw,1280,800);first.close();report['browser']=browser.version
   try:
    for mode,chunk in [('original',0),('chunk',8),('chunk',16),('noshadow',0)]:
     r=run(browser,url+'?new=1&seed=719&size=64&tutorial=0',out,mode,chunk);report['runs'].append(r)
     (out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
     print(json.dumps({'mode':mode,'chunk':chunk,'fps':r.get('frames',{}).get('approxFps'),'p95':r.get('frames',{}).get('p95Ms'),'calls':r.get('frames',{}).get('render',{}).get('calls'),'chunks':r.get('applied',{}).get('chunks'),'error':r.get('error')}),flush=True)
   finally:browser.close()
 finally:
  server.shutdown();server.server_close()

if __name__=="__main__":main()

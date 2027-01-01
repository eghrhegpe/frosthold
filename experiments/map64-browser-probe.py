"""Real Three.js/Chromium comparison: native 22 and experimental 64 (only size gate).
Run: python experiments/map64-browser-probe.py --out /absolute/artifact/dir
Requires built official HTML, vendored Three and Playwright's existing harness.
Screenshots/served files/results live outside tracked source. No resource/actor injection.
"""
import argparse, hashlib, json, pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tests'))
import harness

def replace_once(s,a,b):
    assert s.count(a)==1, a
    return s.replace(a,b)

def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def git(*args): return subprocess.check_output(['git',*args],cwd=ROOT,text=True).strip()
def cam(page): return page.evaluate('''() => {const f=window.__frost;return {position:f.camera.position.toArray(),target:f.controls.target.toArray(),distance:f.camera.position.distanceTo(f.controls.target)}}''')
def timed(fn):
    t=time.perf_counter();v=fn();return v,(time.perf_counter()-t)*1000

def frames(page, ms=3200):
    # Actual timestamps, independent of the game's FPS display (which clamps dt).
    return page.evaluate('''ms=>new Promise(resolve=>{
      const start=performance.now(),ts=[];let done=false,raf=0;const f=window.__frost;
      const finish=()=>{if(done)return;done=true;cancelAnimationFrame(raf);const d=ts.slice(1).map((t,i)=>t-ts[i]),sorted=[...d].sort((a,b)=>a-b),sum=d.reduce((a,b)=>a+b,0);
        resolve({frames:ts.length,wallMs:performance.now()-start,intervals:d.length,meanMs:d.length?sum/d.length:null,p50Ms:sorted.length?sorted[Math.floor((sorted.length-1)*.5)]:null,p95Ms:sorted.length?sorted[Math.floor((sorted.length-1)*.95)]:null,approxFps:sum>0?1000*d.length/sum:null,simTime:f.gameTime,displayFps:document.body.dataset.fps??null,render:{...f.renderer.info.render}})};
      function loop(t){ts.push(t);if(performance.now()-start>=ms)finish();else raf=requestAnimationFrame(loop)}
      raf=requestAnimationFrame(loop);setTimeout(finish,ms+1000);
    })''',ms)

def heap(cdp,page):
    try: value=cdp.send('Runtime.getHeapUsage')
    except Exception as e: value={'unavailable':str(e)}
    return {'cdp':value,'performanceMemory':page.evaluate('''()=>performance.memory?{used:performance.memory.usedJSHeapSize,total:performance.memory.totalJSHeapSize,limit:performance.memory.jsHeapSizeLimit}:null''')}

def state(page):
    return page.evaluate('''()=>{const f=window.__frost,o=GameAPI.observe();return {t:o.time,world:{...f.worldMeta},grid:f.grid.length,treeRecords:f.treePositions.length,removed:f.removedForest.size,rocks:f.grid.reduce((a,t)=>a+(t.rockRemaining||0),0),pop:o.population.count,health:o.population.health,resources:o.resources,deliveries:{...f.deliveries},buildings:o.buildings.map(b=>({id:b.id,type:b.type,x:b.x,z:b.z,complete:b.complete,progress:b.progress})),camp:o.frontierCampAvailable,layout:o.frontierLayout,clearing:o.clearing,error:f.worldBoot.error,ready:window.__frostReady===true}}''')

def open_game(ctx,url):
    page=ctx.new_page();errs=[];console=[];page.on('pageerror',lambda e:errs.append(str(e)));page.on('console',lambda m:console.append({'type':m.type,'text':m.text}) if m.type in ('error','warning') else None)
    _,nav=timed(lambda:page.goto(url,wait_until='load',timeout=60000));_,ready=timed(lambda:page.wait_for_function("window.__frost && document.getElementById('loading').classList.contains('hide') && window.__frostReady",timeout=60000));
    return page,errs,console,nav,ready

def screenshot(page,out,name):
    p=out/f'{name}.png';page.screenshot(path=str(p),timeout=30000);return {'file':p.name,'sha256':sha(p),'bytes':p.stat().st_size}

def run(browser,url,size,output):
    result={'size':size,'seed':11,'experimental':size==64,'screenshots':[], 'stage':'open'}
    ctx=browser.new_context(viewport={'width':1280,'height':800},device_scale_factor=1)
    try:
      page,errors,console,nav,ready=open_game(ctx,url+f'?new=1&seed=11&size={size}&tutorial=0');cdp=ctx.new_cdp_session(page)
      result.update(navMs=nav,readyAfterLoadMs=ready,terrainMs=page.evaluate('window.__mapBrowserTerrainMs'),url=page.url,gl=page.evaluate('''()=>{const r=window.__frost.renderer,g=r.getContext(),ext=g.getExtension('WEBGL_debug_renderer_info');return {renderer:ext?g.getParameter(ext.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER),vendor:ext?g.getParameter(ext.UNMASKED_VENDOR_WEBGL):g.getParameter(g.VENDOR),version:g.getParameter(g.VERSION),maxTexture:g.getParameter(g.MAX_TEXTURE_SIZE),canvas:[r.domElement.width,r.domElement.height],dpr:devicePixelRatio,three:window.__mapBrowserThreeRevision,contextLost:g.isContextLost()}}'''))
      init=state(page);result['initial']=init;assert init['grid']==size*size and init['world']['width']==size and init['pop']==5 and init['camp'] and init['t']==0 and init['error'] is None and all(x==0 for x in init['resources'].values()),init
      result['heapInitial']=heap(cdp,page);result['staticFrames']=frames(page);result['screenshots'].append(screenshot(page,output,f'{size}-boot'))
      result['stage']='real-camera-input';before=cam(page)
      # Orbit from an unobstructed map point, then wheel zoom. DOM input, not camera mutation.
      assert page.evaluate("document.elementFromPoint(680,365)===window.__frost.renderer.domElement")
      page.mouse.move(680,365);page.mouse.down();page.mouse.move(750,390,steps=5);page.mouse.up();page.wait_for_timeout(400);orbit=cam(page)
      page.mouse.wheel(0,-500);page.wait_for_timeout(400);zoom=cam(page)
      assert sum(abs(a-b) for a,b in zip(before['position'],orbit['position']))>.05,(before,orbit)
      assert zoom['distance']<orbit['distance']-.1,(orbit,zoom)
      result['camera']={'before':before,'orbit':orbit,'zoom':zoom}
      result['stage']='ui-placement';camp=init['layout']['selectedCamp'];assert camp
      # Actual build page and actual mode entry, then screen pointer preview + click.
      _,panel_ms=timed(lambda:page.locator('button[data-page="build"]').first.click(timeout=15000))
      btn=page.locator('#pageContent [data-mode="gather"]').first
      assert btn.is_visible(),page.locator('#pageContent').inner_text(timeout=3000)[:1000]
      btn.click(timeout=10000)
      assert page.evaluate("window.__frost.mode==='gather'")
      p=page.evaluate('''([x,z])=>window.__mapBrowserProject(x,z)''',camp)
      hit=page.evaluate('''([x,y])=>document.elementFromPoint(x,y)===window.__frost.renderer.domElement''',p);assert hit,(camp,p)
      t0=time.perf_counter();page.mouse.move(*p);page.wait_for_function('''([x,z])=>{const p=window.__frost.preview;return p&&p.visible&&p.userData.x===x&&p.userData.z===z}''',arg=camp,timeout=15000);preview_ms=(time.perf_counter()-t0)*1000
      preview=page.evaluate('''()=>{const p=window.__frost.preview;return {x:p.userData.x,z:p.userData.z,issue:p.userData.issue,status:document.getElementById('status').textContent}}''');assert not preview['issue'],preview
      result['screenshots'].append(screenshot(page,output,f'{size}-preview'))
      t0=time.perf_counter();page.mouse.click(*p);page.wait_for_function('''()=>window.__frost.buildings.some(b=>b.type==='gather')''',timeout=15000);click_ms=(time.perf_counter()-t0)*1000
      result['placement']={'camp':camp,'pixel':p,'panelRoundtripMs':panel_ms,'previewRoundtripMs':preview_ms,'clickRoundtripMs':click_ms,'preview':preview,'order':page.evaluate('''()=>{const b=window.__frost.buildings.find(b=>b.type==='gather');return {id:b.id,x:b.x,z:b.z,required:b.materialsRequired}}''')};assert result['placement']['order']['required']==0
      result['stage']='legal-clearing-and-delivery';advance1,dt1=timed(lambda:page.evaluate('GameAPI.advance(20)'));assert advance1['ok'],advance1
      cells=page.evaluate('''()=>{const f=window.__frost,c=f.buildings.find(b=>b.type==='gather'),depot=[1.8,1.8],chosen=[];for(const q of GameAPI.clearingSites('fell',64)){const t=f.grid[q.z*f.worldMeta.width+q.x];if(Math.hypot(t.wx-c.x,t.wz-c.z)<=4.8)continue;const p=f.findPath(...depot,t.wx,t.wz);if(!p.length)continue;chosen.push({...q,pathCells:p.length-1});if(chosen.length===3)break;}return chosen}''');assert len(cells)==3,cells
      clear=page.evaluate('''cells=>GameAPI.execute({type:'clearCells',tool:'fell',cells:cells.map(({x,z})=>({x,z}))})''',cells);assert clear['ok'],clear
      advance2,dt2=timed(lambda:page.evaluate('GameAPI.advance(70)'));assert advance2['ok'],advance2
      final=state(page);quoted=sum(c['wood'] for c in cells);assert final['t']==90 and final['pop']==5 and final['deliveries']['wood']>=quoted and final['deliveries']['food']>0 and not final['clearing'],final
      result['operation']={'clearCells':cells,'quotedWood':quoted,'advanceWallMs':dt1+dt2,'actualTicks':1800,'final':final};result['screenshots'].append(screenshot(page,output,f'{size}-operated'))
      result['stage']='native-save-and-reload';saved=page.evaluate('''()=>{const f=window.__frost;const ok=f.save(),raw=localStorage.getItem(f.saveSlot);return {ok,bytes:new TextEncoder().encode(raw).length,world:JSON.parse(raw).world,gameTime:JSON.parse(raw).gameTime,population:JSON.parse(raw).population,trees:JSON.parse(raw).trees.length}}''');assert saved['ok'],saved
      _,reload_ms=timed(lambda:page.reload(wait_until='load',timeout=60000));page.wait_for_function("window.__frost && document.getElementById('loading').classList.contains('hide') && window.__frostReady",timeout=60000)
      reloaded=state(page);keys=['t','world','grid','treeRecords','removed','rocks','pop','resources','deliveries','buildings','clearing'];diff={k:[final[k],reloaded[k]] for k in keys if final[k]!=reloaded[k]};assert not diff,diff
      result['saveReload']={'saved':saved,'reloadWallMs':reload_ms,'compared':keys,'diff':diff,'reloaded':reloaded};result['screenshots'].append(screenshot(page,output,f'{size}-reload'))
      result['heapReloaded']=heap(cdp,page)
      result['stage']='running-frames';page.keyboard.press('Space');assert page.evaluate('window.__frost.gameSpeed')==1
      result['runningFrames']=frames(page);page.keyboard.press('Space');assert page.evaluate('window.__frost.gameSpeed')==0
      result['errors']=errors;result['console']=console;assert not errors,errors;assert not page.evaluate('window.__frost.renderer.getContext().isContextLost()')
      result['stage']='complete';return result
    except Exception as e:
      result['error']=str(e)
      try: result['observedAfterError']=state(page);result['screenshots'].append(screenshot(page,output,f'{size}-failure'))
      except Exception as sub: result['failureEvidenceError']=str(sub)
      try: result['errors']=errors;result['console']=console
      except Exception: pass
      return result
    finally:ctx.close()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--out',required=True);parser.add_argument('--size',type=int,choices=[22,64]);args=parser.parse_args();out=pathlib.Path(args.out).resolve();out.mkdir(parents=True,exist_ok=True)
    html=ROOT/'frosthold-threejs.html';base=html.read_text(encoding='utf-8');assert (ROOT/'tests/vendor/three.module.js').is_file(),'vendored real Three required; do not silently switch rendering implementation'
    # Same read-only timing marks for both. Pause playback at module end before the first render tick;
    # this is the harness pause equivalent, not a game-state/resource adjustment.
    anchor='const bootWorld=createWorld({seed:WORLD_BOOT.seed,width:WORLD_BOOT.width,height:WORLD_BOOT.height,id:WORLD_BOOT.id});'
    common=replace_once(base,anchor,'const __mapBrowserStart=performance.now();'+anchor+'window.__mapBrowserTerrainMs=performance.now()-__mapBrowserStart;')
    harness.HOOK+='''\nwindow.__mapBrowserThreeRevision=THREE.REVISION;gameSpeed=0;$('speed').textContent='⏸ 已暂停';window.__mapBrowserProject=(x,z)=>{camera.updateMatrixWorld();const v=new THREE.Vector3(x,heightAt(x,z)-.08,z).project(camera),r=renderer.domElement.getBoundingClientRect();return [r.left+(v.x+1)*r.width/2,r.top+(1-v.y)*r.height/2]};\n'''
    artifacts=out/'html';artifacts.mkdir(exist_ok=True);servers=[];urls={}
    sizes=[args.size] if args.size else [22,64]
    for size in sizes:
      copy=artifacts/f'frosthold-{size}.html';copy.write_text(common if size==22 else replace_once(common,'const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;','const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=64;'),encoding='utf-8');server,url=harness.serve(copy);servers.append(server);urls[size]=url
    report={'head':git('rev-parse','HEAD'),'tree':git('rev-parse','HEAD^{tree}'),'htmlSHA256':sha(html),'viewport':[1280,800],'dpr':1,'note':'local original page + real vendored Three, harness pause/read-only marks; only experimental 64 raises dimension validation, not production support','runs':[]}
    try:
      with sync_playwright() as pw:
        try: browser,first=harness.launch(pw,1280,800)
        except Exception as error:
          report['status']='blocked-before-navigation';report['browserLaunchError']=str(error)
          (out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
          print(json.dumps({'status':report['status'],'error':str(error).splitlines()[0]},ensure_ascii=False),flush=True)
          raise
        first.close();report['browser']=browser.version
        try:
          for size in sizes:
            r=run(browser,urls[size],size,out);report['runs'].append(r);(out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps({'size':size,'stage':r['stage'],'error':r.get('error'),'frames':r.get('staticFrames'),'gl':r.get('gl')},ensure_ascii=False),flush=True)
        finally:browser.close()
    finally:
      for s in servers:s.shutdown();s.server_close()
    report['status']='complete' if len(report['runs'])==len(sizes) and all(r['stage']=='complete' for r in report['runs']) else 'incomplete'
    (out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    if report['status']!='complete':sys.exit(1)
if __name__=='__main__':main()

"""Run after node build.mjs. Exercise every building definition in the shared inspector."""
import first30_browser as ui

harness = ui.harness
harness.HOOK += """
window.projectTile = (x,z) => {
 controls.update();camera.updateMatrixWorld();
 const t=cellAt(x-.5,z-.5);
 const p=new THREE.Vector3(x-.5,t?t.y-.08:0,z-.5).project(camera);
 const r=renderer.domElement.getBoundingClientRect();
 return [r.left+(p.x+1)*r.width/2,r.top+(1-p.y)*r.height/2];
};
window.checkDetails=()=>{
 const b={type:'barn',progress:1,foodStock:11,flourStock:0,workers:[]};
 const check=(expected,actual)=>{if(!actual.includes(expected))throw Error(expected+' / '+actual)};
 check('已存 11.0 / 30',buildingInfo(b).detail);
 Object.assign(b,{type:'house',progress:0,obstacles:[{kind:'rock',progress:.5}],materialsRequired:12,
                  materialsDelivered:3,materialsInTransit:4});
 if(buildingInfo(b).progress!==.5)throw Error('clearing progress');
 b.obstacleIndex=1;
 check('还需派送 5 木材',buildingInfo(b).detail);
 if(buildingInfo(b).progress!==.25)throw Error('materials progress');
 b.materialsDelivered=12;
 check('主体施工',buildingInfo(b).state);
 Object.assign(b,{type:'blacksmith',progress:1,active:false});
 check('已暂停',buildingInfo(b).state);
 check('可采伐',buildingInfo(buildings.find(t=>t.type==='lumber')).detail);
 const previous=activePage;
 activePage='build';
 renderPage();
 if(!$('pageContent').textContent.trim())throw Error('建造页为空');
 closePage();
 activePage=previous;
};
window.inspectAll = () => Object.keys(buildingDefs).map(type=>{
 const b=buildings.find(b=>b.type===type) || {type,x:0,z:0,progress:1,workers:[],sown:[],staffLimit:1};
 for(const progress of [.4,1]){
  inspect({...b,progress});
  const visible=id=>!!$(id).offsetHeight;
  if($('inspectTitle').textContent!==buildingDefs[type].label ||
    visible('inspectProgress')!==(progress<1) ||
    visible('forestControls')!==(progress===1 && type==='lumber') ||
    visible('cropControls')!==(progress===1 && (type==='plot' || type==='farm')) ||
    !visible('siteData') ||
    $('inspect').scrollWidth>$('inspect').clientWidth)throw Error(type+' '+progress);
 }
 return type;
});
window.lumberPoint=()=>{
 const t=grid.find(t=>t.build?.type==='lumber');
 return projectTile(t.x-HALF+1,t.z-HALF+1);
};
window.plotPoint=()=>{
 const t=grid.find(t=>t.build?.type==='plot');
 return projectTile(t.x-HALF+1,t.z-HALF+1);
};
"""
if __name__ == '__main__':
    server, url = harness.serve(ui.ROOT / 'frosthold-threejs.html')
    try:
        with ui.sync_playwright() as pw:
            browser, ctx = harness.launch(pw, 1360, 800)
            page = ctx.new_page()
            page.set_default_timeout(6000)
            page.goto(url)
            page.wait_for_function('!!window.inspectAll')
            page.evaluate('checkDetails()')
            page.mouse.click(*page.evaluate('lumberPoint()'))
            page.click('#sitePriority [data-priority="2"]')
            assert page.get_attribute('#sitePriority [data-priority="2"]', 'aria-checked') == 'true'
            assert page.evaluate('window.__frost.selected.priority') == 2
            page.click('#siteToggle')
            assert page.get_attribute('#siteToggle', 'aria-checked') == 'false'
            page.click('#siteToggle')
            assert page.get_attribute('#siteToggle', 'aria-checked') == 'true'
            fp = page.get_attribute('#forestPlant', 'aria-checked')
            page.click('#forestPlant')
            assert page.get_attribute('#forestPlant', 'aria-checked') != fp
            if page.get_attribute('#forestPlant', 'aria-checked') != 'true':
                page.click('#forestPlant')
            assert page.get_attribute('#forestPlant', 'aria-checked') == 'true'
            fc = page.get_attribute('#forestCut', 'aria-checked')
            page.click('#forestCut')
            assert page.get_attribute('#forestCut', 'aria-checked') != fc
            if page.get_attribute('#forestCut', 'aria-checked') != 'true':
                page.click('#forestCut')
            page.click('#forestPine')
            assert page.get_attribute('#forestPine', 'aria-checked') == 'true'
            assert page.get_attribute('#forestOak', 'aria-checked') == 'false'
            page.click('#forestOak')
            assert page.get_attribute('#forestOak', 'aria-checked') == 'true'
            assert page.locator('#sitePlantPine,#sitePlantOak,#sitePlant').count() == 0
            page.click('#siteData')
            assert page.get_attribute('#siteData', 'aria-expanded') == 'true'
            assert page.locator('#inspectDetail').is_visible()
            page.click('#closeInspect')
            page.mouse.click(*page.evaluate('plotPoint()'))
            assert page.locator('#siteCrop').count() == 0
            assert page.locator('#cropControls').is_visible()
            page.click('#siteData')
            assert page.locator('#inspect [role="radiogroup"][aria-label="作物品种"]').count() == 1
            page.click('#cropBeans')
            assert page.get_attribute('#cropBeans', 'aria-checked') == 'true'
            assert page.get_attribute('#cropBarley', 'aria-checked') == 'false'
            page.click('#cropBarley')
            assert page.get_attribute('#cropBarley', 'aria-checked') == 'true'
            for width, height in [(1360,800),(360,740),(320,568)]:
                page.set_viewport_size(dict(width=width,height=height))
                print(width, page.evaluate('inspectAll()'))
            # Close the first page before testing ?wildlife=1 persistence: its 5 s autosave
            # could otherwise overwrite the saved world (features.wildlife=false) mid-check.
            page.close()
            wp = ctx.new_page()
            wp.goto(url + '?wildlife=1', wait_until='load', timeout=60000)
            wp.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
            wild = wp.evaluate("() => { const r=window.__frost.scene.getObjectByName('wildlife-herds'); return {root:!!r,count:r?r.children.length:0}; }")
            assert wild['root'] and wild['count'] == 6, wild
            print('wildlife visual', wild)
            wp.evaluate('() => window.__frost.save()')
            wp.close()
            dp = ctx.new_page()
            dp.goto(url, wait_until='load', timeout=60000)
            dp.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
            wildDefault = dp.evaluate("() => { const r=window.__frost.scene.getObjectByName('wildlife-herds'); return {root:!!r,count:r?r.children.length:0}; }")
            assert wildDefault['root'] and wildDefault['count'] == 6, wildDefault
            print('wildlife default-url reload', wildDefault)
            dp.close()
            browser.close()
    finally:
        server.shutdown()

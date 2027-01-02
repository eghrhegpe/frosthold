"""S50: 共享建筑检查面板、护林预览、建造目录与默认开局布局的浏览器契约。"""
import harness
from audit import check, step_check, ScenarioStepFailed, launch

READY = 'window.__frost && document.getElementById("loading").classList.contains("hide")'

harness.HOOK += """
window.ensureSeed = (...types) => {
 const F = window.__frost;
 for (const type of types) if (!F.buildings.some(b => b.type === type)) {
  for (const t of F.grid) { if (t && t.type !== 'water' && !t.build && !t.road) { try { if (F.canPlace(type, t.x, t.z, 0)) { F.seedBuild(type, t.x, t.z); break; } } catch (e) {} } }
 }
 F.refreshHUD?.(); F.renderPage?.();
 return types.every(type => F.buildings.some(b => b.type === type));
};
"""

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
 let info=buildingInfo(b);
 if(info.state!=='等待清障'||info.progress!==null)throw Error('clearing state '+JSON.stringify({state:info.state,progress:info.progress}));
 b.obstacleIndex=1;
 info=buildingInfo(b);
 check('还需派送 5 木材',info.detail);
 if(info.state!=='等待材料'||info.progress!==.25)throw Error('materials progress '+JSON.stringify({state:info.state,progress:info.progress}));
 b.materialsDelivered=12;
 check('主体施工',buildingInfo(b).state);
 Object.assign(b,{type:'blacksmith',progress:1,active:false});
 check('已暂停',buildingInfo(b).state);
 check('可采伐',buildingInfo(buildings.find(t=>t.type==='lumber')).detail);
 // 已备料、待配送、在途和真正短缺不能都由中央库存解释。与真实派工使用同一建筑状态。
 for(const [type,key,name] of [['woodcutter','wood','木材'],['tailor','leather','皮革']]){
  const b={type,x:0,z:0,progress:1,workers:[],inputs:{[key]:2},staffLimit:1,stopAt:1000},before=resources[key];
  const delivery={dest:b,kind:key,amount:2,worker:{}}, expect=(state,limit)=>{
   if(buildingInfo(b).state!==state||jobLimit(b)!==limit)throw Error(type+' inspect/limit: '+buildingInfo(b).state+' / '+jobLimit(b));
  };
  try{
   resources[key]=0;expect('等待派工',1);
   b.inputs[key]=0;expect('缺'+name,0);
   resources[key]=100;expect('等待'+name+'送达',0);
   resources[key]=0;groundLots.push(delivery);expect(name+'配送中',0);
  }finally{
   const i=groundLots.indexOf(delivery);if(i>=0)groundLots.splice(i,1);
   resources[key]=before;
  }
 }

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
  const upgrade=progress===1&&buildingUpgrade(b);
  setInspectTab('info');
  if($('inspectTitle').textContent!==buildingDefs[type].label ||
     visible('inspectProgress')!==(progress<1) ||
     $('inspectTabUpgrade').hidden===!!upgrade ||
     !visible('inspectStats') ||
     document.querySelectorAll('#inspectStats .statTile').length<1 ||
     $('inspectText').textContent.trim().length<1 ||
     $('inspectTabs').hidden ||
     $('inspect').scrollWidth>$('inspect').clientWidth)throw Error(type+' '+progress);
  setInspectTab('settings');
  if(visible('forestControls')!==(progress===1 && type==='lumber') ||
    visible('cropControls')!==(progress===1 && (type==='plot' || type==='farm')) ||
     $('inspect').scrollWidth>$('inspect').clientWidth)throw Error(type+' settings '+progress);
  if(upgrade){
   setInspectTab('upgrade');
   if(!visible('inspectPaneUpgrade')||
      document.getElementById('upgradeTo').textContent!==upgrade.label||
      Number($('upgradeCost').textContent)!==upgrade.stone||
      $('upgradeEffect').textContent!==`开始${upgrade.workLabel}`||
      $('upgradeDuring').textContent!==upgrade.duringWork||
      $('upgradeRows').textContent.indexOf(buildingUpgradeRows(upgrade)[0].to)<0||
      $('upgradeBuilding').disabled!==(b.active===false||resources.stone<upgrade.stone)||
      $('inspect').scrollWidth>$('inspect').clientWidth)throw Error(type+' upgrade offer');
  }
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

harness.HOOK += """
window.foresterPreview=()=>{
 const b=buildings.find(b=>b.type==='lumber');
 setMode('lumber');
 const footprint=new Set(footprintCells('lumber',b.x,b.z,0));
 const work=forestryCandidates(b,{cut:true,plant:true,footprint});
 return {text:showWorkRange(b.x,b.z),n:work.cut.length,m:work.plant.length};
};
"""


def new_page(browser, url, width, height, mobile=False, wait_js=None):
    ctx = browser.new_context(
        viewport={"width": width, "height": height},
        is_mobile=mobile,
        has_touch=mobile,
    )
    page = ctx.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function(wait_js or READY, timeout=30000)
    page.wait_for_timeout(200)
    return ctx, page, errors


def scenario(pw, url):
    print("\n=== S50 shared inspector, forester, build catalog and starter layout ===")
    b, _ = launch(pw, 1360, 800)
    try:
        # ---- inspect_browser.py ----
        ctx, page, errors = new_page(b, url, 1360, 800, wait_js="!!window.inspectAll")
        with step_check("S50.1 shared buildingInfo reports clearing/material/building/paused details on current site-state contract"):
            assert page.evaluate("ensureSeed('lumber')")
            page.evaluate('checkDetails()')

        with step_check("S50.2 lumber/plot inspector controls keep switches, single crop radiogroup and all building definitions overflow-free at 3 viewports"):
            assert page.evaluate("ensureSeed('lumber','plot')")
            page.mouse.click(*page.evaluate('lumberPoint()'))
            page.wait_for_timeout(150)
            assert page.locator('#inspectStats .statTile').count() >= 2 and page.locator('#inspectText').is_visible(), 'A stats/info'
            assert page.locator('#siteData,#inspectDetail').count() == 0, 'B no siteData'
            page.click('#inspectTabSettings')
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
            assert page.locator('#staffSetting').is_visible() and page.locator('#targetRow').is_visible(), 'C staff/target '+str({'staff':page.locator('#staffSetting').is_visible(),'target':page.locator('#targetRow').is_visible()})
            page.click('#closeInspect')
            page.mouse.click(*page.evaluate('plotPoint()'))
            page.wait_for_timeout(150)
            assert page.locator('#siteCrop').count() == 0
            assert page.locator('#inspectStats').is_visible() and not page.locator('#cropControls').is_visible(), 'D plot default'
            page.click('#inspectTabSettings')
            assert page.locator('#cropControls').is_visible(), 'E crop visible'
            assert page.locator('#inspect [role="radiogroup"][aria-label="作物品种"]').count() == 1
            page.click('#cropBeans')
            assert page.get_attribute('#cropBeans', 'aria-checked') == 'true'
            assert page.get_attribute('#cropBarley', 'aria-checked') == 'false'
            page.click('#cropBarley')
            assert page.get_attribute('#cropBarley', 'aria-checked') == 'true'
            placed = page.evaluate("""() => { const F=window.__frost; F.setMode('select');
              Object.assign(F.resources,{wood:200,stone:120,firewood:60,food:120});
              for(const t of F.grid){ if(t&&!t.road&&!t.build&&t.type!=='water'&&F.placeBuilding('house',t.x,t.z,0)){ break; } }
              let h=null;
              for(let i=0;i<4;i++){ F.fast(60); h=F.buildings.find(b=>b.type==='house'&&b.progress>=1); if(h)break; }
              if(h)F.inspect(h);
              return h?{ok:true,progress:h.progress}:{ok:false}; }""")
            page.wait_for_timeout(150)
            assert placed.get('ok') and page.locator('#inspectTabUpgrade').is_visible(), ('F upgrade tab', placed)
            page.click('#inspectTabUpgrade')
            assert page.locator('#inspectPaneUpgrade').is_visible() and page.locator('#inspectPaneInfo').is_hidden(), 'G upgrade pane'
            assert page.inner_text('#upgradeTo') == '石基住宅' and '3 人' in page.inner_text('#upgradeRows') and '5 人' in page.inner_text('#upgradeRows'), 'H upgrade rows '+page.inner_text('#upgradeRows')
            assert page.get_attribute('#upgradeBuilding', 'data-ready') in ('0', '1'), 'I ready'
            assert page.locator('#upgradeBuilding #upgradeNote').count() == 0, 'J upgrade note outside CTA'
            assert page.locator('#upgradeDecision #upgradeNote').is_visible(), 'K upgrade decision visible'
            assert page.inner_text('#upgradeReadiness').strip(), 'L upgrade readiness'
            assert '完工后' not in page.inner_text('#upgradeBuilding'), 'M CTA only action and cost'
            # 工业堆场：概况三层（主牌/仓储占用/接收状态）+ 次级诊断；接收开关归设置页
            assert page.evaluate("""() => { const F=window.__frost; let b=F.buildings.find(x=>x.type==='warehouse');
              if(!b){ for(const t of F.grid){ if(t && t.type!=='water' && !t.build && !t.road && F.canPlace('warehouse',t.x,t.z,0)){ F.seedBuild('warehouse',t.x,t.z); b=F.buildings.at(-1); break; } } }
              if(!b) return false; F.inspect(b); return true; }"""), 'N warehouse seed/inspect'
            page.click('#inspectTabInfo')
            page.wait_for_timeout(80)
            wh = page.evaluate("""() => { const q=s=>document.querySelector(s); const cells=sel=>[...document.querySelectorAll(sel+' .infoCell')].map(e=>({label:e.querySelector('small')?.textContent.trim(),value:e.querySelector('b')?.textContent.trim(),sub:e.querySelector('em')?.textContent.trim()||'',off:e.classList.contains('off')}));
              return {title:q('#inspectTitle')?.textContent.trim(), tiles:[...document.querySelectorAll('#inspectStats .statTile')].map(e=>e.querySelector('small')?.textContent.trim()),
                tileText:q('#inspectStats')?.textContent.replace(/\\s+/g,' ').trim(), breakdownTitle:q('#inspectBreakdownTitle')?.textContent.trim(),
                breakdownVisible:!!q('#inspectBreakdown')?.offsetParent, breakdown:cells('#inspectBreakdownRows'),
                receivingTitle:q('#inspectReceivingTitle')?.textContent.trim(), receiving:cells('#inspectReceivingRows'),
                detail:q('#inspectText')?.textContent.trim(), diagnostics:q('#inspectDiagnosticsBody')?.textContent.trim(),
                metaHidden:!!q('#inspectMeta')?.hidden, controlsVisible:!!q('#warehouseControls')?.offsetParent}; }""")
            assert wh['title'] == '工业堆场' and wh['tiles'] == ['占地', '状态', '容量'], ('O warehouse tiles', wh)
            assert '3×3' in wh['tileText'] and '已建成' in wh['tileText'] and '60' in wh['tileText'], ('P warehouse tile values', wh)
            assert wh['breakdownVisible'] and wh['breakdownTitle'] == '仓储占用' and [r['label'] for r in wh['breakdown']] == ['木材', '石料', '矿石'], ('Q warehouse breakdown', wh)
            assert wh['receivingTitle'] == '接收物资' and [r['value'] for r in wh['receiving']] == ['接收中', '接收中', '接收中'], ('R warehouse receiving', wh)
            assert '在「设置」' in wh['detail'] and '在途预留' not in wh['detail'], ('S primary detail stays concise', wh)
            assert '在途预留' in wh['diagnostics'] and '剩余容量' in wh['diagnostics'] and '外围可走' in wh['diagnostics'], ('T diagnostics secondary', wh)
            assert wh['metaHidden'] and not wh['controlsVisible'], ('U settings separated from overview', wh)
            page.click('#inspectTabSettings')
            page.wait_for_timeout(80)
            assert page.locator('#warehouseControls').is_visible(), 'V warehouse switches belong to settings'
            page.click('#warehouseToggles [data-warehouse-kind="ore"]')
            page.wait_for_timeout(80)
            recv_after = page.evaluate("""() => [...document.querySelectorAll('#inspectReceivingRows .infoCell')].map(e=>({label:e.querySelector('small')?.textContent.trim(),value:e.querySelector('b')?.textContent.trim(),off:e.classList.contains('off')}))""")
            assert recv_after[2] == {'label': '矿石', 'value': '已停收', 'off': True}, ('W overview reflects receive setting', recv_after)
            page.click('#warehouseToggles [data-warehouse-kind="ore"]')
            page.wait_for_timeout(80)
            for width, height in [(1360, 800), (360, 740), (320, 568)]:
                page.set_viewport_size(dict(width=width, height=height))
                page.evaluate('inspectAll()')

        with step_check("S50.3 new-world default renders six representative deer and keeps them on reload"):
            page.close()
            wp = ctx.new_page()
            wp.goto(url, wait_until='load', timeout=60000)
            wp.wait_for_function(READY, timeout=30000)
            wild = wp.evaluate("() => { const r=window.__frost.scene.getObjectByName('wildlife-herds'); return {root:!!r,count:r?r.children.length:0}; }")
            assert wild['root'] and wild['count'] == 6, wild
            wp.evaluate('() => window.__frost.save()')
            wp.close()
            dp = ctx.new_page()
            dp.goto(url, wait_until='load', timeout=60000)
            dp.wait_for_function(READY, timeout=30000)
            wildDefault = dp.evaluate("() => { const r=window.__frost.scene.getObjectByName('wildlife-herds'); return {root:!!r,count:r?r.children.length:0}; }")
            assert wildDefault['root'] and wildDefault['count'] == 6, wildDefault
            dp.close()
            assert not errors, errors
        ctx.close()

        # ---- forester_browser.py ----
        ctx, page, errors = new_page(b, url, 390, 706, mobile=True, wait_js="!!window.foresterPreview")
        with step_check("S50.4 forester preview matches work-range text and all four cut/plant switch combinations persist correctly"):
            page.evaluate('window.__frost.gameSpeed=0')
            assert page.evaluate("ensureSeed('lumber')")
            preview = page.evaluate('window.foresterPreview()')
            assert preview['n'] and preview['m'], preview
            assert f"成树 {preview['n']} 棵" in preview['text'] and f"可种植 {preview['m']} 处" in preview['text'], preview
            page.evaluate("() => { const f=window.__frost; f.setMode('select'); f.inspect(f.buildings.find(b=>b.type==='lumber')); }")
            page.locator('#inspectTabSettings').tap(); page.wait_for_timeout(80)
            cut = page.locator('#forestCut')
            plant = page.locator('#forestPlant')
            assert '护林小屋' in page.locator('#inspectTitle').inner_text()
            if cut.get_attribute('aria-checked') != 'true':
                cut.tap()
            if plant.get_attribute('aria-checked') != 'true':
                plant.tap()
            assert cut.get_attribute('aria-checked') == 'true' and plant.get_attribute('aria-checked') == 'true'
            plant.tap()
            assert cut.get_attribute('aria-checked') == 'true' and plant.get_attribute('aria-checked') == 'false'
            assert page.evaluate("JSON.parse(localStorage.getItem('frosthold-three-save')).buildings.some(b=>b.type==='lumber'&&b.forestCut&&!b.forestPlant)")
            assert page.locator('#forestOak').is_disabled() and page.locator('#forestPine').is_disabled()
            saved = page.evaluate("window.__frost.selected.plantSpecies || 'oak'")
            page.evaluate("document.getElementById('forestPine').click()")
            assert page.evaluate("window.__frost.selected.plantSpecies || 'oak'") == saved
            assert '种植已关闭' in page.get_attribute('#forestSpecies', 'title')
            plant.tap()
            assert not page.locator('#forestOak').is_disabled() and not page.locator('#forestPine').is_disabled()
            page.locator('#forestPine').tap()
            assert page.locator('#forestPine').get_attribute('aria-checked') == 'true'
            assert page.locator('#forestOak').get_attribute('aria-checked') == 'false'
            cut.tap()
            assert cut.get_attribute('aria-checked') == 'false' and plant.get_attribute('aria-checked') == 'true'
            assert page.evaluate("JSON.parse(localStorage.getItem('frosthold-three-save')).buildings.some(b=>b.type==='lumber'&&!b.forestCut&&b.forestPlant)")
            plant.tap()
            assert page.locator('#forestOak').is_disabled() and page.locator('#forestPine').is_disabled()
            assert '种植已关闭' in page.get_attribute('#forestSpecies', 'title')
            assert not errors, errors
        ctx.close()

        # ---- build_catalog.py ----
        with step_check("S50.5 mobile build catalog shows all building cards, shortage hints, no quickInfo/unlockGuide, and enters build mode"):
            ctx, page, errors = new_page(b, url, 360, 640, mobile=True)
            try:
                state = "({wood, stone, reserve}) => { const f=window.__frost; Object.assign(f.resources,{wood,stone,woodReserve:reserve}); f.renderPage(); }"
                nav = page.locator('#navPages [data-page="build"]')
                tab = lambda key: page.locator(f'[data-category="{key}"]')
                card = lambda key: page.locator(f'[data-build-card="{key}"]')
                for width, height in [(360, 640), (390, 706), (430, 850)]:
                    page.set_viewport_size({'width': width, 'height': height})
                    nav.tap()
                    page.evaluate(state, {'wood': 0, 'stone': 0, 'reserve': 0})
                    tab('village').tap()
                    assert card('house').is_disabled() and '人口上限 +3' in card('house').inner_text()
                    assert not card('stoneHouse').count() and not page.locator('[data-build="stoneHouse"]').count()
                    assert card('watch').is_disabled() and '9 木材' in card('watch').inner_text()
                    tab('logistics').tap()
                    assert card('granary').is_disabled() and '仓容 +120' in card('granary').inner_text()
                    assert not page.locator('#quickInfo,.unlockGuide,[data-quick="sites"]').count()
                    assert page.locator('#toolMore').is_visible()
                    for group, keys in [('food', ('gather', 'hunter', 'plot', 'mill', 'bakery')),
                                        ('production', ('lumber', 'woodcutter', 'stonePit', 'mine')),
                                        ('logistics', ('road', 'granary', 'barn', 'warehouse')),
                                        ('trade', ('market',)),
                                        ('land', ('quarry', 'fell', 'clearLand'))]:
                        tab(group).tap()
                        for key in keys:
                            assert card(key).is_visible(), (width, key)
                        assert page.eval_on_selector('#pageContent', 'e=>e.scrollWidth<=e.clientWidth')
                    tab('food').tap()
                    assert card('plot').is_disabled() and '+8原粮 · 按季' in card('plot').inner_text()
                    assert card('gather').is_enabled() and '0 木材（首座营地，仅一次）' in card('gather').inner_text()
                    page.evaluate(state, {'wood': 100, 'stone': 20, 'reserve': 0})
                    assert card('plot').is_enabled() and card('hunter').is_enabled() and '4 木材' in card('hunter').inner_text()
                    assert '2 面粉 + 1 木柴 → +3面包' in card('bakery').inner_text()
                    card('hunter').tap()
                    assert not page.locator('#pagePanel').is_visible()
                    assert page.locator('body').get_attribute('data-build-mode') == 'hunter'
                    page.locator('#mobileCancel').tap()
                    assert page.locator('body').get_attribute('data-build-mode') == 'select'
                    page.locator('#navPages [data-page="overview"]').tap()
                assert not errors, errors
            finally:
                ctx.close()

        # ---- starter_layout.py ----
        ctx, page, errors = new_page(b, url, 390, 706, mobile=True)
        with step_check("S50.6 new zero-inventory world starts with a zero-material hall blueprint, no free layout, legal forest sites and save/load roundtrip"):
            state = page.evaluate('''() => {
              const f = window.__frost;
              f.gameSpeed = 0;
              const roads = f.grid.filter(t => t.road).length;
              const initial = f.buildings.map(b => [b.type, b.progress]);
              const types = f.buildings.map(b => b.type).sort();
              const forestSites = ['gather','woodcutter'].map(type => {
                for (const t of f.grid) {
                  if (!t || t.type === 'water' || t.road || t.build) continue;
                  try {
                    if (f.canPlace(type, t.x, t.z, 0) && f.footprintCells(type, t.x, t.z, 0).every(c => c.type === 'grass' && !c.road && !c.build)) return {type, legal:true};
                  } catch (e) {}
                }
                return {type, legal:false};
              });
              const sitesLegal = forestSites.every(s => s.legal);
              f.save();
              const saved = JSON.parse(localStorage.getItem('frosthold-three-save'));
              f.load();
              return {
                roads, initial, types, sitesLegal,
                savedBuildings: saved.buildings.map(b => b.type),
                afterTypes: f.buildings.map(b => b.type).sort(),
                afterHall: f.buildings.find(b => b.type === 'hall')?.progress,
                afterRoads: f.grid.filter(t => t.road).length,
                wood: f.resources.wood, stone: f.resources.stone, food: f.resources.food
              };
            }''')
            assert state['roads'] == 0, state
            assert state['types'] == ['hall'], state
            hall_progress = dict(state['initial']).get('hall')
            assert hall_progress is not None and hall_progress < 1, state
            assert state['sitesLegal'], state
            assert state['savedBuildings'] == ['hall'] and state['afterTypes'] == ['hall'] and state['afterRoads'] == 0, state
            assert state['afterHall'] is not None and state['afterHall'] < 1, state
            assert state['wood'] == 0 and state['stone'] == 0 and state['food'] == 0, state
            assert not errors, errors
        ctx.close()
    except ScenarioStepFailed:
        pass

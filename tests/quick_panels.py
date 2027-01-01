import harness
from playwright.sync_api import sync_playwright

server,url=harness.serve("frosthold-threejs.html")
with sync_playwright() as pw:
    browser,_=harness.launch(pw)
    try:
        p=browser.new_page(viewport={"width":360,"height":740},is_mobile=True,has_touch=True)
        p.set_default_timeout(8000)
        errors=[]
        p.on("pageerror",lambda e: (print(e), errors.append(str(e))))
        p.goto(url)
        p.evaluate("window.__frost.resources.wood=72")  # fund two houses
        tap=lambda sel:p.locator(sel).tap()
        tap('#navPages [data-page="build"]')
        assert not p.locator('.quickIcons [data-quick="stage"],[data-quick="haul"],[data-quick="rotate"]').count()
        tap('#toolMore')
        tap('[data-action="work:haul"]')
        assert '生产者自运' in p.inner_text('[data-action="work:haul"]')
        tap('#toolMore')
        assert p.locator('[data-build-card="house"]').evaluate('b=>b.scrollHeight<=b.clientHeight && b.textContent.includes("民居") && b.textContent.includes("25 木材")')
        tap('[data-build-card="house"]')
        assert p.locator('body').get_attribute('data-build-mode')=='house'
        for _ in range(2):
            for x,y in [(85,320),(270,380),(90,450),(180,280),(240,450),(130,380)]:
                p.touchscreen.tap(x,y)
                if p.is_visible('#mobileConfirm') and p.is_enabled('#mobileConfirm'):
                    break
            tap('#mobileConfirm')
            assert p.is_disabled('#mobileConfirm')
            assert p.locator('body').get_attribute('data-build-mode')=='house'
        tap('#navPages [data-page="economy"]')
        tap('[data-quick="food"]')
        p.wait_for_timeout(1100)
        assert '口粮' in p.inner_text('#economyDetail')
        assert '储存上限' in p.inner_text('#economyDetail') and '库存' in p.inner_text('#economyDetail')
        assert '口粮（含原粮/面包等即食）' in p.inner_text('#economyDetail') and not p.locator('#economyDetail [data-action^="page:"]').count()
        assert p.eval_on_selector('#pageContent','e=>e.scrollWidth<=e.clientWidth')
        p.locator('#pagePanel').screenshot(path='_serve/econ.png')
        assert p.is_visible('#economyDetail') and not p.locator('#quickInfo').count()
        tap('[data-quick="farm"]')
        before=p.inner_text('.quickInfo strong')
        tap('[data-action="reserve"]')
        assert before!=p.inner_text('.quickInfo strong')
        tap('#navPages [data-page="land"]')
        assert not p.is_visible('#quickInfo')
        assert not p.locator('#pageContent [data-mode]').count()
        tap('#pageContent [data-open-build-group="land"]')
        assert p.is_visible('[data-category="land"][aria-pressed="true"]')
        tap('[data-build-card="road"]')
        assert p.locator('body').get_attribute('data-build-mode')=='road'
        tap('#navPages [data-page="people"]')
        tap('[data-quick="builder"]')
        assert '每处工地 1 人' in p.inner_text('#quickInfo')
        assert not p.locator('[data-action^="builder:"],[data-action^="haulers:"]').count()
        tap('[data-quick="lumber"]')
        tap('[data-action="cap:lumber:-1"]')
        p.wait_for_timeout(1100)
        assert p.is_visible('#quickInfo')
        assert p.inner_text('[data-quick="lumber"] small').endswith('/1')
        tap('[data-action="cap:lumber:reset"]')
        assert p.inner_text('[data-quick="lumber"] small').endswith('/∞')
        p.set_viewport_size({"width":1280,"height":800})
        p.reload()
        # 聚落不再为居民和资源保留中转卡。
        assert p.locator('[data-quick-page="overview"] [data-quick]').count()==6
        assert p.locator('.settlementQuickGroup h3').all_text_contents()==['概况','地图显示']
        for key,label in [('health','健康'),('mood','幸福'),('completed','已完工'),('construction','施工中'),('crops','作物显示'),('grid','堆场点阵')]:
            assert p.locator(f'[data-quick="{key}"] span').inner_text()==label
        assert p.locator('.settlementChallenge [data-lesson]').count()==1
        assert p.locator('#pageTitle svg path').get_attribute('d')==p.locator('#navPages [data-page="overview"] svg path').get_attribute('d')
        p.click('[data-quick="completed"]')
        assert p.locator('#quickInfo [data-inspect]').count()>0
        assert p.locator('#quickInfo').is_visible()
        p.click('#navPages [data-page="people"]')
        assert '人口 / 住房容量' in p.inner_text('.quickPopulation') and '空闲' in p.inner_text('.quickPopulation')
        assert not p.is_visible('#quickInfo')
        assert p.is_visible('[data-quick="lumber"]')
        # 总览快捷盘可直接切换两个显示开关，aria-pressed 与图标开/关同步。
        p.click('#navPages [data-page="overview"]')
        for key in ('crops','grid'):
            icon=p.locator('[data-quick="'+key+'"]')
            before=icon.inner_text()
            icon.click()
            btn=p.locator('#quickInfo [data-action="work:'+key+'"]')
            assert btn.is_visible()
            pressed=btn.get_attribute('aria-pressed')
            btn.click()
            assert btn.get_attribute('aria-pressed')!=pressed
            assert icon.inner_text()!=before
        # 建造页快捷盘与完整作业页都不再出现这两个显示开关。
        p.click('#navPages [data-page="build"]')
        assert p.locator('[data-quick="crops"]').count()==0
        assert p.locator('[data-quick="grid"]').count()==0
        p.evaluate("document.getElementById('toolMore').click()")
        assert p.locator('#pageContent [data-action="work:crops"]').count()==0
        assert p.locator('#pageContent [data-action="work:grid"]').count()==0
        assert p.locator('#pageContent b', has_text='作物显示').count()==0
        assert p.locator('#pageContent b', has_text='露天堆场点阵').count()==0
        p.evaluate("document.getElementById('toolMore').click()")
        # 总览完整页底部有独立「显示设置」区，listCard 可点击切换并回写状态。
        p.click('#navPages [data-page="overview"]')
        p.evaluate("document.getElementById('toolMore').click()")
        assert p.locator('#pageContent .pageSection', has_text='显示设置').count()==1
        assert p.locator('#pageContent [data-action="work:crops"]').count()==1
        assert p.locator('#pageContent [data-action="work:grid"]').count()==1
        crops_btn=p.locator('#pageContent [data-action="work:crops"]')
        pressed=crops_btn.get_attribute('aria-pressed')
        crops_btn.click()
        assert crops_btn.get_attribute('aria-pressed')!=pressed
        crops_btn.click()
        assert crops_btn.get_attribute('aria-pressed')==pressed
        p.evaluate("document.getElementById('toolMore').click()")
        for panel,key in [('land','quarry'),('economy','wood')]:
            p.click('#navPages [data-page="'+panel+'"]')
            assert not p.is_visible('#quickInfo')
            p.click('[data-quick="'+key+'"]')
            p.wait_for_timeout(1100)
            if key=='quarry':
                assert not p.locator('#quickInfo [data-mode]').count()
                assert p.is_visible('#pageContent [data-open-build-group="land"]')
            else:
                assert p.is_visible('#economyDetail') and '库存' in p.inner_text('#economyDetail')
        p.click('#navPages [data-page="people"]')
        p.click('#pageTopic')
        assert '招工' in p.inner_text('#pageHelp')
        p.keyboard.press('Escape')
        p.click('[data-quick="builder"]')
        assert '正在施工' in p.inner_text('.quickInfo strong') and '每处工地 1 人' in p.inner_text('#quickInfo')
        p.click('[data-mobile-details="true"]')
        people_text=p.inner_text('#pageContent')
        assert '每处工地 1 人' in people_text and '暂不能上岗' in people_text and '合计' in people_text
        assert '同时施工工地上限' not in people_text and '全局控制' not in people_text
        assert p.locator('#pageContent [data-villager]').count()>=5
        p.click('#navPages [data-page="build"]')
        p.click('#navPages [data-page="people"]')
        assert p.is_visible('[data-quick="lumber"]')
        p.click('[data-quick="lumber"]')
        p.click('[data-action="cap:lumber:-1"]')
        p.reload()
        p.click('#navPages [data-page="people"]')
        p.click('[data-quick="lumber"]')
        assert p.is_enabled('[data-action="cap:lumber:reset"]')
        p.click('#navPages [data-page="build"]')
        p.click('[data-category="food"]')
        assert p.is_enabled('[data-build-card="hunter"]')
        assert '15 木材' in p.inner_text('[data-build-card="hunter"]')
        assert not p.locator('#pageContent #quickInfo,[data-quick="sites"],.unlockGuide').count()
        for key in ('gather','hunter','granary','barn'):
            assert p.is_visible(f'[data-build-card="{key}"]')
        assert not p.is_visible('[data-build-card="house"]')
        p.click('[data-category="production"]')
        assert p.is_visible('[data-build-card="lumber"]') and p.is_visible('[data-build-card="woodcutter"]')
        assert not p.is_visible('[data-build-card="hunter"]')
        for group,key in [('food','granary'),('production','mine'),('land','road'),('village','house'),('trade','market')]:
            p.click(f'[data-category="{group}"]')
            assert p.is_visible(f'[data-build-card="{key}"]')
        p.click('[data-category="food"]')
        assert p.is_visible('[data-build-card="barn"]') and p.is_visible('[data-build-card="hunter"]')
        assert '15 木材' in p.inner_text('[data-build-card="hunter"]')
        p.evaluate('window.__frost.resources.wood=100;window.__frost.renderPage()')
        p.click('[data-build-card="hunter"]')
        assert p.locator('body').get_attribute('data-build-mode')=='hunter'
        p.mouse.move(560,350)
        assert '4.5 格' in p.inner_text('#status')
        p.mouse.click(560,350,button='right')
        assert p.locator('body').get_attribute('data-build-mode')=='select'
        assert p.is_visible('[data-build-card="hunter"].remembered')
        p.click('#toolMore')
        for key in ['haul','move']:
            icon=p.locator('[data-action="work:'+key+'"]')
            before=icon.inner_text()
            icon.click()
            assert icon.inner_text()!=before
        p.reload()
        p.click('#navPages [data-page="build"]')
        assert p.is_visible('[data-category="food"][aria-pressed=true]')
        assert p.is_visible('[data-build-card="hunter"]')
        assert p.locator('body').get_attribute('data-build-mode')=='select'
        p.click('#toolMore')
        assert p.get_attribute('[data-action="work:move"]','aria-pressed')=='true'
        # 显示开关已移到总览；重载后保持此前切换的关闭态。
        p.click('#navPages [data-page="overview"]')
        assert p.inner_text('[data-quick="grid"] small')=='关'
        assert p.inner_text('[data-quick="crops"] small')=='关'
        p.click('#navPages [data-page="build"]')
        assert not p.locator('[data-quick="rotate"]').count()
        p.click('#toolMore')
        p.locator('.productionRow').filter(has_text='护林小屋').locator('[data-inspect]').click()
        assert not p.is_visible('#pagePanel')
        p.click('#sitePriority [data-priority="2"]')
        assert p.get_attribute('#sitePriority [data-priority="2"]','aria-checked')=='true'
        p.click('#siteToggle')
        assert p.get_attribute('#siteToggle','aria-checked')=='false'
        p.reload()
        p.evaluate("() => window.__frost.inspect(window.__frost.buildings.find(b=>b.type==='lumber'))")
        assert p.get_attribute('#siteToggle','aria-checked')=='false' and p.get_attribute('#sitePriority [data-priority="2"]','aria-checked')=='true'
        p.click('#siteToggle')
        p.click('#siteData')
        p.click('#targetPlus')
        threshold=p.inner_text('#targetValue')
        assert int(threshold)>0
        p.reload()
        p.evaluate("() => window.__frost.inspect(window.__frost.buildings.find(b=>b.type==='lumber'))")
        p.click('#siteData')
        assert p.inner_text('#targetValue')==threshold
        p.click('#targetReset')
        limit=int(p.inner_text('#siteLimit').split('/')[-1])
        p.click('#siteMinus')
        assert int(p.inner_text('#siteLimit').split('/')[-1])==limit-1
        p.click('#sitePlus')
        assert int(p.inner_text('#siteLimit').split('/')[-1])==limit
        p.set_viewport_size({"width":360,"height":740})
        p.evaluate("() => window.__frost.inspect(window.__frost.buildings.find(b=>b.type==='plot'))")
        assert p.eval_on_selector('#inspect','e=>e.scrollWidth<=e.clientWidth')
        p.click('#siteData')
        p.click('#siteSow')
        assert p.evaluate("() => window.__frost.selected.region.every(b=>b.fallow)")
        p.reload()
        p.evaluate("() => window.__frost.inspect(window.__frost.buildings.find(b=>b.type==='plot'))")
        p.click('#siteData')
        assert '休耕' in p.inner_text('#siteHeading')
        p.click('#siteSow')
        p.click('#inspectMore')
        p.click('#mobileInspectRemove')
        assert '地格' in p.inner_text('#inspectText')
        p.click('#closeInspect')
        assert not p.is_visible('#inspect')
        assert not errors, errors
        print("PASS mobile management")
    finally:
        browser.close()
        server.shutdown()

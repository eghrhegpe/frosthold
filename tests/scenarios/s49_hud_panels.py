"""S49: 移动端 HUD 路由、快捷面板与建造目录/人员/检查面板的真实交互。"""
from audit import check, step_check, ScenarioStepFailed, launch

READY = 'window.__frost && document.getElementById("loading").classList.contains("hide")'


def mobile_page(browser, url, width=360, height=640):
    ctx = browser.new_context(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function(READY, timeout=20000)
    page.wait_for_timeout(150)
    return ctx, page, errors


def scenario(pw, url):
    print("\n=== S49 mobile HUD routes, quick panels and catalog ===")
    b, _ = launch(pw, 360, 640)
    try:
        # ---- hud_menu_routes.py ----
        ctx, page, errors = mobile_page(b, url, 360, 640)
        with step_check("S49.1 mobile HUD routes keep five business tabs, quick detail inline, shared build advice and map return across 3 viewports"):
            page.evaluate('window.__frost.gameSpeed=0;window.__frost.fast(5)')
            # 零库存开局下先把发展建议推进到「民居」阶段（完成议事厅/采集/伐木/耕地并住满）。
            ready = page.evaluate('''() => { const F=window.__frost;
              const hall=F.buildings.find(b=>b.type==='hall'); if(hall)hall.progress=1;
              for(const type of ['gather','woodcutter','lumber','plot']) if(!F.buildings.some(b=>b.type===type&&b.progress>=1)){
                let done=false;
                for(const t of F.grid){ if(t&&t.type!=='water'&&!t.build&&!t.road){ try{ if(F.canPlace(type,t.x,t.z,0)){F.seedBuild(type,t.x,t.z);done=true;break;} }catch(e){} } }
                if(!done)return {fail:type};
              }
              F.resources.food=300; F.resources.firewood=30;
              if(F.resources.foodTypes)Object.assign(F.resources.foodTypes,{grain:100,bread:50});
              F.villagers.length=5;
              F.refreshHUD(); F.renderPage();
              return {ok:true};
            }''')
            assert ready.get('ok'), ready
            assert page.locator('#mobileMap').count() == 0
            assert page.locator('#navPages button').count() == 5
            assert page.locator('#navPages [data-page]').all_inner_texts() == ['聚落', '建造', '经济', '居民', '土地']
            for width, height in [(360, 640), (390, 706), (430, 850)]:
                page.set_viewport_size({'width': width, 'height': height})
                tap = lambda selector: page.locator(selector).tap()
                detail = page.locator('#economyDetail')
                assert page.eval_on_selector('.resources', 'el=>el.scrollWidth<=el.clientWidth')
                for item, title in [('food', '口粮'), ('wood', '木材'), ('stone', '石料'), ('firewood', '木柴')]:
                    tap(f'[data-hud-item="{item}"]')
                    assert page.get_attribute('#pageContent', 'data-page') == 'economy'
                    assert detail.is_visible() and detail.locator('strong').inner_text().startswith(title)
                    assert page.locator(f'[data-quick="{item}"]').get_attribute('aria-pressed') == 'true'
                    assert '库存' in detail.inner_text()
                    assert detail.get_by_role('img', name='库存趋势').is_visible()
                    assert not page.locator('#quickInfo').count()
                tap('[data-hud-item="food"]')
                assert '储存上限' in detail.inner_text() and '可直接食用' not in detail.inner_text()
                assert detail.evaluate('el=>el.getBoundingClientRect().bottom<=el.closest("#pageContent").getBoundingClientRect().bottom')
                assert page.eval_on_selector('#pageContent', 'el=>el.scrollWidth<=el.clientWidth')
                page.evaluate('window.detailBeforeTap=document.querySelector("#economyDetail")')
                tap('[data-quick="wood"]')
                assert page.evaluate('window.detailBeforeTap===document.querySelector("#economyDetail")')
                assert detail.locator('strong').inner_text().startswith('木材')
                tap('[data-quick="firewood"]')
                assert detail.locator('strong').inner_text().startswith('木柴')
                tap('[data-hud-page="people"]')
                assert page.get_attribute('#pageContent', 'data-page') == 'people'
                assert '住房容量' in page.locator('.quickPopulation').inner_text()
                assert not page.locator('#quickInfo').is_visible()
                tap('#navPages [data-page="economy"]')
                assert detail.locator('strong').inner_text().startswith('木柴')
                tap('[data-quick="food"]')
                assert detail.is_visible() and '储存上限' in detail.inner_text()
                tap('#navPages [data-page="build"]')
                tap('[data-category="village"]')
                hud = page.locator('#taskHud [data-build-advice="house"]')
                card = page.locator('[data-build-card="house"]')
                page.evaluate('Object.assign(window.__frost.resources,{wood:3,woodReserve:0});window.__frost.refreshHUD();window.__frost.renderPage()')
                assert card.is_disabled() and hud.is_disabled()
                assert card.is_disabled() and '人口上限 +3' in card.inner_text() and '可用木材还差 4' in page.locator('#taskHud').inner_text()
                page.evaluate('Object.assign(window.__frost.resources,{wood:90,woodReserve:0});window.__frost.refreshHUD();window.__frost.renderPage()')
                assert card.is_enabled() and hud.is_enabled()
                tap('[data-build-card="house"]')
                assert page.get_attribute('body', 'data-build-mode') == 'house'
                assert not page.locator('#pagePanel').is_visible()
                assert page.locator('#mobileCancel').is_visible()
                tap('#mobileCancel')
                assert page.get_attribute('body', 'data-build-mode') == 'select'
                assert page.locator('#navPages button.active').count() == 0
                hud.tap()
                assert page.get_attribute('body', 'data-build-mode') == 'house'
                tap('#mobileCancel')
                tap('#navPages [data-page="overview"]')
                assert page.locator('#navPages button.active').count() == 1
                point = page.evaluate('''() => {
                  const c=document.querySelector('#game canvas');
                  for(let y=200;y<innerHeight-100;y+=16) for(let x=12;x<innerWidth-12;x+=16){
                    if(document.elementFromPoint(x,y)===c) return {x,y};
                  }
                  return null;
                }''')
                assert point, 'no uncovered map point'
                page.touchscreen.tap(point['x'], point['y'])
                page.wait_for_timeout(100)
                assert not page.locator('#pagePanel').is_visible()
                assert page.get_attribute('body', 'data-build-mode') == 'select'
                assert page.locator('#navPages button.active').count() == 0
            assert not errors, errors
        ctx.close()

        # ---- quick_panels.py ----
        ctx, p, errors = mobile_page(b, url, 360, 740)
        tap = lambda sel: p.locator(sel).tap()
        seeded = p.evaluate('''() => { const F=window.__frost;
          for(const t of F.grid){ if(t&&t.type!=='water'&&!t.build&&!t.road){ try{ if(F.canPlace('lumber',t.x,t.z,0)){F.seedBuild('lumber',t.x,t.z);return true;} }catch(e){} } }
          return false; }''')
        assert seeded, 'could not seed lumber for worker cap controls'

        with step_check("S49.2 mobile build/economy/planning quick panels expose real controls, confirm two houses, and persist caps"):
            p.evaluate("window.__frost.resources.wood=72")  # fund two houses
            tap('#navPages [data-page="build"]')
            assert not p.locator('.quickIcons [data-quick="stage"],[data-quick="haul"],[data-quick="rotate"]').count()
            tap('#toolMore')
            tap('[data-action="work:haul"]')
            assert '生产者自运' in p.inner_text('[data-action="work:haul"]')
            tap('#toolMore')
            assert p.locator('[data-build-card="house"]').evaluate('b=>b.scrollHeight<=b.clientHeight && b.textContent.includes("民居") && b.textContent.includes("7 木材")')
            tap('[data-build-card="house"]')
            assert p.locator('body').get_attribute('data-build-mode') == 'house'
            for _ in range(2):
                for x, y in [(85, 320), (270, 380), (90, 450), (180, 280), (240, 450), (130, 380)]:
                    p.touchscreen.tap(x, y)
                    if p.is_visible('#mobileConfirm') and p.is_enabled('#mobileConfirm'):
                        break
                tap('#mobileConfirm')
                assert p.is_disabled('#mobileConfirm')
                assert p.locator('body').get_attribute('data-build-mode') == 'house'
            tap('#navPages [data-page="economy"]')
            tap('[data-quick="food"]')
            p.wait_for_timeout(1100)
            assert '口粮' in p.inner_text('#economyDetail')
            assert '储存上限' in p.inner_text('#economyDetail') and '库存' in p.inner_text('#economyDetail')
            assert '口粮（含原粮/面包等即食）' in p.inner_text('#economyDetail') and not p.locator('#economyDetail [data-action^="page:"]').count()
            assert p.eval_on_selector('#pageContent', 'e=>e.scrollWidth<=e.clientWidth')
            assert p.is_visible('#economyDetail') and not p.locator('#quickInfo').count()
            tap('[data-quick="farm"]')
            before = p.inner_text('.quickInfo strong')
            tap('[data-action="reserve"]')
            assert before != p.inner_text('.quickInfo strong')
            tap('#navPages [data-page="land"]')
            assert not p.is_visible('#quickInfo')
            assert not p.locator('#pageContent [data-mode]').count()
            tap('#navPages [data-page="build"]')
            tap('[data-category="logistics"]')
            assert p.is_visible('[data-category="logistics"][aria-pressed="true"]')
            tap('[data-build-card="road"]')
            assert p.locator('body').get_attribute('data-build-mode') == 'road'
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

        with step_check("S49.3 desktop overview keeps 6 quick cards, direct display switches are role=switch, and build page hides duplicate display controls"):
            p.set_viewport_size({"width": 1280, "height": 800})
            p.reload()
            p.wait_for_function(READY, timeout=20000)
            completed_ready = p.evaluate('''() => { const F=window.__frost;
              if(!F.buildings.some(b=>b.type==='lumber'&&b.progress>=1))for(const t of F.grid){ if(t&&t.type!=='water'&&!t.build&&!t.road){ try{ if(F.canPlace('lumber',t.x,t.z,0)){F.seedBuild('lumber',t.x,t.z);break;} }catch(e){} } }
              F.renderPage(); return F.buildings.some(b=>b.progress>=1); }''')
            assert completed_ready
            assert p.locator('[data-quick-page="overview"] [data-quick]').count() == 6
            assert p.locator('.settlementQuickGroup h3').all_text_contents() == ['概况', '地图显示']
            for key, label in [('health', '健康'), ('mood', '幸福'), ('completed', '已完工'), ('construction', '施工中'), ('crops', '作物显示'), ('grid', '堆场点阵')]:
                assert p.locator(f'[data-quick="{key}"] span').inner_text() == label
            assert p.locator('.settlementChallenge [data-lesson]').count() == 1
            assert p.locator('#pageTitle svg path').get_attribute('d') == p.locator('#navPages [data-page="overview"] svg path').get_attribute('d')
            p.click('[data-quick="completed"]')
            assert p.locator('#quickInfo [data-inspect]').count() > 0
            assert p.locator('#quickInfo').is_visible()
            p.click('#navPages [data-page="people"]')
            assert '人口 / 住房容量' in p.inner_text('.quickPopulation') and '空闲' in p.inner_text('.quickPopulation')
            assert not p.is_visible('#quickInfo')
            assert p.is_visible('[data-quick="lumber"]')
            p.click('#navPages [data-page="overview"]')
            assert not p.is_visible('#quickInfo')
            for key in ('crops', 'grid'):
                icon = p.locator('[data-quick="' + key + '"]')
                assert icon.get_attribute('role') == 'switch'
                assert icon.get_attribute('aria-pressed') is None
                checked = icon.get_attribute('aria-checked')
                before = icon.inner_text()
                icon.click()
                assert icon.get_attribute('aria-checked') != checked
                assert icon.inner_text() != before
                assert not p.is_visible('#quickInfo')
                assert p.locator('#quickInfo [data-action="work:' + key + '"]').count() == 0
            p.click('#navPages [data-page="build"]')
            assert p.locator('[data-quick="crops"]').count() == 0
            assert p.locator('[data-quick="grid"]').count() == 0
            p.evaluate("document.getElementById('toolMore').click()")
            assert p.locator('#pageContent [data-action="work:crops"]').count() == 0
            assert p.locator('#pageContent [data-action="work:grid"]').count() == 0
            assert p.locator('#pageContent b', has_text='作物显示').count() == 0
            assert p.locator('#pageContent b', has_text='露天堆场点阵').count() == 0
            p.evaluate("document.getElementById('toolMore').click()")
            p.click('#navPages [data-page="overview"]')
            p.evaluate("document.getElementById('toolMore').click()")
            assert p.locator('#pageContent .pageSection', has_text='显示设置').count() == 1
            assert p.locator('#pageContent [data-action="work:crops"]').count() == 1
            assert p.locator('#pageContent [data-action="work:grid"]').count() == 1
            crops_btn = p.locator('#pageContent [data-action="work:crops"]')
            pressed = crops_btn.get_attribute('aria-pressed')
            crops_btn.evaluate('e=>e.click()')
            assert p.get_attribute('#pageContent [data-action="work:crops"]', 'aria-pressed') != pressed
            p.locator('#pageContent [data-action="work:crops"]').evaluate('e=>e.click()')
            assert p.get_attribute('#pageContent [data-action="work:crops"]', 'aria-pressed') == pressed
            p.evaluate("document.getElementById('toolMore').click()")

        with step_check("S49.4 land/economy/people quick details, page help, worker cap reset and build categories stay reachable after reload"):
            for panel, key in [('land', 'quarry'), ('economy', 'wood')]:
                p.click('#navPages [data-page="' + panel + '"]')
                assert not p.is_visible('#quickInfo')
                p.click('[data-quick="' + key + '"]')
                p.wait_for_timeout(1100)
                if key == 'quarry':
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
            people_text = p.inner_text('#pageContent')
            assert '每处工地 1 人' in people_text and '暂不能上岗' in people_text and '合计' in people_text
            assert '同时施工工地上限' not in people_text and '全局控制' not in people_text
            assert p.locator('#pageContent [data-villager]').count() >= 5
            p.click('#navPages [data-page="build"]')
            seeded = p.evaluate('''() => { const F=window.__frost;
              for(const type of ['lumber','plot']) if(!F.buildings.some(b=>b.type===type))for(const t of F.grid){ if(t&&t.type!=='water'&&!t.build&&!t.road){ try{ if(F.canPlace(type,t.x,t.z,0)){F.seedBuild(type,t.x,t.z);break;} }catch(e){} } }
              F.save(); return ['lumber','plot'].every(type=>F.buildings.some(b=>b.type===type)); }''')
            assert seeded
            p.click('#navPages [data-page="people"]')
            assert p.is_visible('[data-quick="lumber"]')
            p.click('[data-quick="lumber"]')
            p.click('[data-action="cap:lumber:-1"]')
            p.reload()
            p.wait_for_function(READY, timeout=20000)
            p.click('#navPages [data-page="people"]')
            p.click('[data-quick="lumber"]')
            assert p.is_enabled('[data-action="cap:lumber:reset"]')
            p.evaluate("Object.assign(window.__frost.resources,{wood:100,woodReserve:0});window.__frost.refreshHUD();window.__frost.renderPage()")
            p.click('#navPages [data-page="build"]')
            p.click('[data-category="food"]')
            assert p.is_enabled('[data-build-card="hunter"]')
            assert '4 木材' in p.inner_text('[data-build-card="hunter"]')
            assert not p.locator('#pageContent #quickInfo,[data-quick="sites"],.unlockGuide').count()
            for key in ('gather', 'hunter', 'plot', 'mill', 'bakery'):
                assert p.is_visible(f'[data-build-card="{key}"]')
            assert not p.is_visible('[data-build-card="house"]')
            p.click('[data-category="production"]')
            assert p.is_visible('[data-build-card="lumber"]') and p.is_visible('[data-build-card="woodcutter"]')
            assert not p.is_visible('[data-build-card="hunter"]')
            for group, key in [('logistics', 'granary'), ('production', 'mine'), ('logistics', 'road'), ('village', 'house'), ('trade', 'market')]:
                p.click(f'[data-category="{group}"]')
                assert p.is_visible(f'[data-build-card="{key}"]')
            p.click('[data-category="logistics"]')
            assert p.is_visible('[data-build-card="barn"]') and p.is_visible('[data-build-card="road"]')
            p.click('[data-category="food"]')
            assert p.is_visible('[data-build-card="hunter"]')
            assert '4 木材' in p.inner_text('[data-build-card="hunter"]')

        with step_check("S49.5 remembered hunter, work options, inspector priority/toggle/target/limit and plot sow/fallow survive reload"):
            p.evaluate('window.__frost.resources.wood=100;window.__frost.renderPage()')
            p.click('[data-build-card="hunter"]')
            assert p.locator('body').get_attribute('data-build-mode') == 'hunter'
            p.mouse.move(560, 350)
            assert '6.5 格' in p.inner_text('#status')
            p.mouse.click(560, 350, button='right')
            assert p.locator('body').get_attribute('data-build-mode') == 'select'
            assert p.is_visible('[data-build-card="hunter"].remembered')
            p.click('#toolMore')
            for key in ['haul', 'move']:
                icon = p.locator('[data-action="work:' + key + '"]')
                before = icon.inner_text()
                icon.evaluate('e=>e.click()')
                assert p.locator('[data-action="work:' + key + '"]').inner_text() != before
            p.reload()
            p.wait_for_function(READY, timeout=20000)
            p.click('#navPages [data-page="build"]')
            assert p.is_visible('[data-category="food"][aria-pressed=true]')
            assert p.is_visible('[data-build-card="hunter"]')
            assert p.locator('body').get_attribute('data-build-mode') == 'select'
            p.click('#toolMore')
            assert p.get_attribute('[data-action="work:move"]', 'aria-pressed') == 'true'
            p.click('#navPages [data-page="overview"]')
            assert p.inner_text('[data-quick="grid"] small') == '关'
            assert p.inner_text('[data-quick="crops"] small') == '关'
            p.click('#navPages [data-page="build"]')
            assert not p.locator('[data-quick="rotate"]').count()
            row = p.locator('.productionRow').filter(has_text='护林小屋').locator('[data-production-detail]')
            if not row.is_visible():
                p.locator('#toolMore').evaluate('e=>e.click()')
            row.wait_for(state='visible', timeout=5000)
            row.evaluate('e=>e.click()')  # 生产管理列表每秒重渲染，避免 DOM 替换导致 Playwright 点击重试超时
            assert not p.is_visible('#pagePanel')
            p.click('#inspectTabSettings')
            p.click('#sitePriority [data-priority="2"]')
            assert p.get_attribute('#sitePriority [data-priority="2"]', 'aria-checked') == 'true'
            p.click('#siteToggle')
            assert p.get_attribute('#siteToggle', 'aria-checked') == 'false'
            p.reload()
            p.wait_for_function(READY, timeout=20000)
            p.evaluate("() => window.__frost.inspect(window.__frost.buildings.find(b=>b.type==='lumber'))")
            p.click('#inspectTabSettings')
            assert p.get_attribute('#siteToggle', 'aria-checked') == 'false' and p.get_attribute('#sitePriority [data-priority="2"]', 'aria-checked') == 'true'
            p.click('#siteToggle')
            p.click('#targetPlus')
            threshold = p.inner_text('#targetValue')
            assert int(threshold) > 0
            p.reload()
            p.wait_for_function(READY, timeout=20000)
            p.evaluate("() => window.__frost.inspect(window.__frost.buildings.find(b=>b.type==='lumber'))")
            p.click('#inspectTabSettings')
            assert p.inner_text('#targetValue') == threshold
            p.click('#targetReset')
            limit = int(p.inner_text('#siteLimit').split('/')[-1])
            p.click('#siteMinus')
            assert int(p.inner_text('#siteLimit').split('/')[-1]) == limit - 1
            p.click('#sitePlus')
            assert int(p.inner_text('#siteLimit').split('/')[-1]) == limit
            p.set_viewport_size({"width": 360, "height": 740})
            p.evaluate("() => window.__frost.inspect(window.__frost.buildings.find(b=>b.type==='plot'))")
            assert p.eval_on_selector('#inspect', 'e=>e.scrollWidth<=e.clientWidth')
            p.click('#inspectTabSettings')
            p.click('#siteSow')
            assert p.evaluate("() => window.__frost.selected.region.every(b=>b.fallow)")
            p.reload()
            p.wait_for_function(READY, timeout=20000)
            p.evaluate("() => window.__frost.inspect(window.__frost.buildings.find(b=>b.type==='plot'))")
            assert '休耕' in p.inner_text('#inspectStats')
            p.click('#inspectTabSettings')
            p.click('#siteSow')
            p.click('#inspectMore')
            p.click('#mobileInspectRemove')
            assert '仅拆除所选地格' in p.inner_text('#removeBox')
            p.click('#closeInspect')
            assert not p.is_visible('#inspect')
            assert not errors, errors
        ctx.close()
    except ScenarioStepFailed:
        pass

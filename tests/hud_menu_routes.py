import harness
from playwright.sync_api import sync_playwright

server, url = harness.serve('frosthold-threejs.html')
try:
    with sync_playwright() as pw:
        browser, _ = harness.launch(pw)
        page = browser.new_page(viewport={'width': 360, 'height': 640}, is_mobile=True, has_touch=True)
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url)
        page.wait_for_function('window.__frost && document.getElementById("loading").classList.contains("hide")', timeout=20000)
        page.evaluate('window.__frost.gameSpeed=0;window.__frost.fast(5)')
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
            assert '储存上限' in detail.inner_text() and '原粮' not in detail.inner_text()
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
            page.evaluate('Object.assign(window.__frost.resources,{wood:24,woodReserve:9});window.__frost.refreshHUD();window.__frost.renderPage()')
            assert card.is_disabled() and hud.is_disabled()
            assert '可用木材还差 10' in card.inner_text() and '可用木材还差 10' in page.locator('#taskHud').inner_text()
            page.evaluate('Object.assign(window.__frost.resources,{wood:90,woodReserve:0});window.__frost.refreshHUD();window.__frost.renderPage()')
            assert card.is_enabled() and hud.is_enabled()
            tap('[data-build-card="house"]')
            assert page.get_attribute('body', 'data-build-mode') == 'house'
            assert not page.locator('#pagePanel').is_visible()
            tap('#mobileMap')
            hud.tap()
            assert page.get_attribute('body', 'data-build-mode') == 'house'
            assert not errors, errors
            print(f'PASS HUD routes and shared build checks ({width}×{height})', flush=True)
        browser.close()
finally:
    server.shutdown()

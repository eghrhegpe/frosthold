import harness
from playwright.sync_api import sync_playwright

server, url = harness.serve('frosthold-threejs.html')
try:
    with sync_playwright() as pw:
        browser, _ = harness.launch(pw)
        for width, height in [(360, 640), (430, 850)]:
            page = browser.new_page(viewport={'width': width, 'height': height}, is_mobile=True, has_touch=True)
            page.set_default_timeout(8000)
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(url)
            page.wait_for_function('window.__frost && document.getElementById("loading").classList.contains("hide")')
            page.evaluate('window.__frost.gameSpeed=0')
            tap = lambda selector: page.locator(selector).tap()
            popup = page.locator('#quickInfo')
            assert page.eval_on_selector('.resources', 'el=>el.scrollWidth<=el.clientWidth')
            for item, title in [('food', '口粮'), ('wood', '木材'), ('stone', '石料'), ('firewood', '木柴')]:
                tap(f'[data-hud-item="{item}"]')
                assert page.get_attribute('#pageContent', 'data-page') == 'economy'
                assert popup.is_visible() and popup.locator('strong').inner_text().startswith(title)
                assert page.locator(f'[data-quick="{item}"]').get_attribute('aria-pressed') == 'true'
                assert '库存' in popup.inner_text()
            tap('[data-hud-page="people"]')
            assert page.get_attribute('#pageContent', 'data-page') == 'people'
            assert '住房容量' in page.locator('.quickPopulation').inner_text()
            assert not popup.is_visible()
            tap('#navPages [data-page="economy"]')
            tap('[data-quick="food"]')
            assert popup.is_visible() and '储存上限' in popup.inner_text()
            page.keyboard.press('Escape')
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
            page.close()
            print(f'PASS HUD routes and shared build checks ({width}×{height})', flush=True)
        browser.close()
finally:
    server.shutdown()

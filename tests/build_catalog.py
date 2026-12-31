import harness
from playwright.sync_api import sync_playwright

server, url = harness.serve('frosthold-threejs.html')
try:
    with sync_playwright() as pw:
        browser, _ = harness.launch(pw)
        for width, height in [(360, 640), (390, 706), (430, 850)]:
            page = browser.new_page(viewport={'width': width, 'height': height}, is_mobile=True, has_touch=True)
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(url)
            state = "({wood, stone, reserve}) => { const f=window.__frost; Object.assign(f.resources,{wood,stone,woodReserve:reserve}); f.renderPage(); }"
            nav = page.locator('#navPages [data-page="build"]')
            tab = lambda key: page.locator(f'[data-category="{key}"]')
            card = lambda key: page.locator(f'[data-build-card="{key}"]')
            nav.tap()
            page.evaluate(state, {'wood': 24, 'stone': 1, 'reserve': 9})
            assert card('house').is_disabled() and '可用木材还差 10' in card('house').inner_text()
            assert card('granary').is_disabled() and '第 2 阶段解锁' in card('granary').inner_text()
            assert '石料还差 9' in card('watch').inner_text()
            assert not page.locator('#quickInfo,.unlockGuide,[data-quick="sites"]').count()
            assert page.locator('#toolMore').is_visible()
            for group, keys in [('forest', ('lumber', 'gather', 'hunter', 'woodcutter')),
                                ('fields', ('plot', 'mill')), ('industry', ('stonePit', 'mine')),
                                ('land', ('road', 'quarry', 'fell', 'clearLand'))]:
                tab(group).tap()
                for key in keys:
                    assert card(key).is_visible(), (width, key)
                assert page.eval_on_selector('#pageContent', 'e=>e.scrollWidth<=e.clientWidth')
            tab('forest').tap()
            assert card('hunter').is_disabled() and '第 3 阶段解锁' in card('hunter').inner_text()
            assert card('gather').is_enabled()
            page.evaluate(state, {'wood': 5, 'stone': 1, 'reserve': 0})
            assert card('gather').is_disabled() and '可用木材还差 5' in card('gather').inner_text()
            page.evaluate("() => { const f=window.__frost; f.resources.wood=100; f.p2.buildSequence.unlockAll(); f.renderPage(); }")
            assert card('hunter').is_enabled()
            card('hunter').tap()
            assert not page.locator('#pagePanel').is_visible()
            assert page.locator('body').get_attribute('data-build-mode') == 'hunter'
            assert not errors, errors
            page.close()
            print(f'PASS build catalog {width}×{height}', flush=True)
        browser.close()
finally:
    server.shutdown()

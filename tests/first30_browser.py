"""Play the opening through its UI. Run after node build.mjs, with Playwright installed.

Only the harness copy runs ticks between clicks without waiting for wall time.
No resources, selection, orders, outcomes or simulation timers are injected.
"""
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright
import harness

ROOT = Path(__file__).resolve().parents[1]
harness.HOOK += """
renderer.setAnimationLoop(null);
window.drawLesson = () => {refreshSeasonHud();refreshAlert();controls.update();renderer.render(scene,camera)};
window.projectTile = (x,z) => {
 controls.update();camera.updateMatrixWorld();
 const t=cellAt(x-.5,z-.5);
 const p=new THREE.Vector3(x-.5,t?t.y-.08:0,z-.5).project(camera);
 const r=renderer.domElement.getBoundingClientRect();
 return [r.left+(p.x+1)*r.width/2,r.top+(1-p.y)*r.height/2];
};
window.nextStop = () => {
 if (lessonPaused || lessonStopAt == null) throw Error('No stop requested');
 let i=0;
 while (!lessonPaused && ++i<=8000) stepWorld(.05);
 if (!lessonPaused) throw Error('No stop reached');
 lessonBar();refreshHUD();renderPage();drawLesson();
 return Math.round(gameTime);
};
window.millMarker = () => lessonTiles?.visible ? lessonTiles.count : 0;
window.score = () => ({
 pop:villagers.length,food:+resources.food.toFixed(2),tools:deliveries.tools,
 dry:lesson.years.reduce((s,y)=>s+y.dry,0),...lesson.result
});
"""
STEPS = {
    0: 'forest', 35: 'home1', 120: 'join1', 230: 'field15',
    360: 'home2', 365: 'fuel', 410: 'timber', 480: 'join2', 605: 'field20',
    650: 'water', 720: 'home3', 740: 'iron', 750: 'tools', 840: 'join3',
    965: 'field25', 1080: 'home4', 1090: 'smith', 1200: 'join4',
    1320: 'field30', 1440: 'home5', 1560: 'join5'
}


def play(page, url, route='near', shots=None, manual=False, mobile=False):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(url + '?first30', wait_until='domcontentloaded')
    page.wait_for_function("() => window.nextStop !== undefined")
    steps = dict(STEPS)
    if route == 'late':
        steps[830] = 'water'
        steps[650] = 'delay'
    times = sorted([*steps, 180, 540, 900, 1260, 1620, 1800])

    def click(command):
        if 'open' not in page.locator('#pagePanel').get_attribute('class').split():
            page.locator('#lessonOpen').click()
        page.locator(f'[data-lesson="{command}"]').first.click(timeout=6000)

    def snap(name):
        if shots:
            page.evaluate('drawLesson()')
            shots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=str(shots / (name + '.png')))

    def place_mill():
        if not page.locator('#pagePanel').is_visible() or 'open' not in page.locator('#pagePanel').get_attribute('class').split():
            page.locator('#lessonOpen').click()
        page.locator('#pageContent [data-mode="mill"]').first.click()
        # Building placement rounds coordinates, unlike the fields' floor + 1.
        point = page.evaluate('projectTile(6.5,4.5)')
        if mobile:
            page.touchscreen.tap(*point)
        else:
            page.mouse.move(*point)
        status = page.locator('#status')
        assert status.is_visible()
        assert '中央堆场到水磨单程约' in status.inner_text(), (point, status.inner_text())
        assert status.inner_text() in page.locator('#pageContent').text_content()
        snap('manual-mill')
        if mobile:
            page.locator('#mobileConfirm').tap()
        else:
            page.mouse.click(*point)
        assert '水磨施工场已划定' in status.inner_text(), status.inner_text()
        assert not page.evaluate('millMarker()')

    def drag_field():
        page.locator('#pageContent [data-mode="plot"]').first.click()
        start = page.evaluate('projectTile(-6,1)')
        end = page.evaluate('projectTile(-5,3)')
        if mobile:
            page.touchscreen.tap(*start)
            page.touchscreen.tap(*end)
        else:
            page.mouse.move(*start)
            page.mouse.down()
            page.mouse.move(*end, steps=5)
        status = page.locator('#status')
        assert status.is_visible()
        preview = status.inner_text()
        assert all(text in preview for text in ['可建 6 格', '至多 3 岗', '满收 90 原粮', '来春']), preview
        snap('drag')
        if mobile:
            page.locator('#mobileConfirm').tap()
            assert not page.locator('#mobilePlacement').is_visible()
        else:
            page.mouse.up()
        assert '已划定 6 格' in status.inner_text(), status.inner_text()

    t = 0
    snap('start')
    for deadline in times[1:]:
        action = steps.get(t, '')
        if action in ('delay', 'water'):
            click('pin:far')
            far = page.evaluate('millMarker()')
            snap('far')
            click('pin:water')
            near = page.evaluate('millMarker()')
            assert far > near > 4, (far, near)
            assert f'单程约 {near-5} 格' in page.locator('#status').inner_text()
            if t == 650 and route != 'noland':
                # 4 footprint tiles and both endpoints are shown.
                assert (near-5, far-5) == (3, 17), (near, far)
            assert '中央堆场到水磨单程约' in page.locator('#pageContent').text_content()
            snap('water')
        if action.startswith('field'):
            assert '满收' in page.locator('#pageContent').inner_text()
            snap(action)
        if (route == 'hand' and action == 'water') or (route == 'noland' and action.startswith('field')):
            click('skip:' + action)
        elif manual and action == 'field15':
            drag_field()
        elif route == 'far' and action == 'water':
            click('pin:far')
            click('order:far')
        elif manual and action == 'water':
            place_mill()
        elif action.startswith('join'):
            click('quota:3')
        elif action == 'delay':
            click('delay')
        elif action:
            click('order:' + action)
        if t == 1440:
            click('order:retire')
        if t == 720:
            click('tab:flow')
            content = page.locator('#pageContent')
            assert '磨粮用工' in content.inner_text()

            def fold_opens(key, hidden_text):
                fold = content.locator(f'details[data-fold="{key}"]')
                assert fold.count() == 1, key
                assert not fold.evaluate('el => el.open'), key
                assert not fold.locator('.overview-fold-body').is_visible(), key
                assert hidden_text not in content.inner_text(), key
                fold.locator('summary').click()
                assert fold.evaluate('el => el.open'), key
                assert fold.locator('.overview-fold-body').is_visible(), key
                assert hidden_text in content.inner_text(), key
                return fold

            fold_opens('lesson-labor-flow', '到岗')
            bins = fold_opens('lesson-bins', '田边及回仓')
            bins.locator('summary').focus()
            page.keyboard.press('Enter')
            assert not bins.evaluate('el => el.open')
            fold_opens('lesson-arrival', '磨工连路程')
            snap('flow')
            click('tab:plan')
        click('next')
        t = page.evaluate('nextStop()')
        assert t == deadline, (t, deadline, action)
        if t in (180, 540, 900, 1260, 1620):
            assert '夏末接到' in page.locator('#pageContent').inner_text(), t
    snap('result')
    result = page.evaluate('score()')
    print(route, result)
    assert '五冬结算' in page.locator('#pageContent').inner_text()
    book = page.locator('#pageContent').inner_text()
    labor_book = page.locator('details[data-fold="lesson-labor-book"]')
    assert labor_book.count() == 1
    assert not labor_book.evaluate('el => el.open')
    assert '磨粮用工' in book
    assert '到岗' not in book and '粮食运输' not in book
    assert ('水磨首批' in book) == (route != 'hand')
    labor_book.locator('summary').click()
    assert labor_book.evaluate('el => el.open')
    book = page.locator('#pageContent').inner_text()
    assert '到岗' in book and '运粮' in book and '人秒' in book
    assert result['tools'] == 6
    if route in ('noland', 'hand'):
        assert not result['won'] and result['dry'] > 0
        assert ('压仓粮足够多' if route == 'hand' else '最后一年只收了') in book
    else:
        assert result['won'] and result['dry'] == 0
        assert result['challenge'] if route == 'near' else 14 <= result['pop'] < 20
    assert result['pop'] == {'near': 20, 'far': 19, 'late': 17, 'hand': 11, 'noland': 10}[route]
    assert '五年总账' in book and '第 6 年至今' not in book
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function('() => window.nextStop !== undefined')
    assert page.evaluate('score()') == result
    assert '五年总账' in page.locator('#pageContent').inner_text()
    assert not errors, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    routes = parser.add_mutually_exclusive_group()
    routes.add_argument('--late', action='store_const', const='late', dest='route')
    routes.add_argument('--route', choices=['near', 'late', 'far', 'hand', 'noland', 'all'])
    parser.set_defaults(route='near')
    parser.add_argument('--mobile', action='store_true')
    parser.add_argument('--manual', action='store_true', help='Draw the first six plots and place the near mill on the map')
    parser.add_argument('--shots', type=Path)
    parser.add_argument('--channel', help='Playwright browser channel, e.g. msedge')
    args = parser.parse_args()
    server, url = harness.serve(ROOT / 'frosthold-threejs.html')
    try:
        with sync_playwright() as pw:
            if args.channel:
                harness.acquire_browser_lock()
                browser = pw.chromium.launch(headless=True, channel=args.channel,
                                             args=['--enable-unsafe-swiftshader'])
                ctx = browser.new_context(viewport={'width': 1360, 'height': 800})
            else:
                browser, ctx = harness.launch(pw, 1360, 800)
            try:
                cases = ['near', 'late', 'far', 'hand', 'noland'] if args.route == 'all' else [args.route]
                for route in cases:
                    # The simulation saves on visibilitychange, including when closing the page.
                    if args.mobile:
                        ctx = browser.new_context(viewport={'width': 390, 'height': 844},
                                                  is_mobile=True, has_touch=True)
                    elif args.route == 'all':
                        ctx = browser.new_context(viewport={'width': 1360, 'height': 800})
                    page = ctx.new_page()
                    dest = args.shots / route if args.shots and args.route == 'all' else args.shots
                    play(page, url, route, dest, args.manual, args.mobile)
                    ctx.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
        harness.release_browser_lock()


if __name__ == '__main__':
    main()

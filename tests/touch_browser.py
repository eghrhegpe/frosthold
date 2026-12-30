"""Play a repeatable building session through Chromium's touch input.

Run after node build.mjs. Optional --before accepts an older R7 build.
Only the test server gets a paused, funded village, a fixed view and readouts.
"""
import argparse
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright
import harness

ROOT = Path(__file__).resolve().parents[1]
TOUCH_HOOK = """
renderer.setAnimationLoop(null);
gameSpeed=0;
resources.wood=120;
controls.target.set(2,0,0);
camera.position.set(2,29,22);
window.drawMap=()=>{controls.update();camera.updateMatrixWorld();refreshHUD();renderer.render(scene,camera)};
window.point=(x,z)=>{
 camera.updateMatrixWorld();
 const v=new THREE.Vector3(x,cellAt(x,z)?.y-.08||0,z).project(camera);
 return [(1+v.x)*innerWidth/2,(1-v.y)*innerHeight/2];
};
controls.update();camera.updateMatrixWorld();refreshHUD();
window.planState=()=>pendingPlacement&&[pendingPlacement.start.x,pendingPlacement.start.z,pendingPlacement.end.x,pendingPlacement.end.z];
window.pathState=()=>pendingPlacement.path.map(t=>[t.x,t.z]);
window.recheckPlan=()=>refreshPlacement();
window.hasContext=()=>!renderer.getContext().isContextLost();
"""


class Session:
    def __init__(self, browser, url, shots=None, mobile=True):
        size = (390, 844) if mobile else (1280, 800)
        self.ctx = browser.new_context(viewport={'width': size[0], 'height': size[1]},
                                       is_mobile=mobile, has_touch=mobile)
        self.page = self.ctx.new_page()
        self.errors = []
        self.page.on('pageerror', lambda e: self.errors.append(str(e)))
        self.page.goto(url, wait_until='domcontentloaded')
        self.page.wait_for_function('()=>!!window.drawMap')
        # 新建筑默认按阶段解锁（src/33-build-sequence.js）；触屏回归覆盖全部工具，直接解锁全表。
        self.page.evaluate("()=>{const f=window.__frost;if(f&&f.p2&&f.p2.buildSequence)f.p2.buildSequence.unlockAll(true)}")
        self.page.set_default_timeout(4500)
        self.cdp = self.ctx.new_cdp_session(self.page)
        self.shots = shots
        self.actions = 0

    def read(self, expr):
        return self.page.evaluate('()=>{const f=window.__frost;return ('+expr+')}')

    def point(self, x, z):
        return self.read(f'point({x},{z})')

    def tap(self, target):
        if isinstance(target, str):
            el = self.page.locator(target)
            target = el.evaluate('''el=>{
                if(el.disabled)throw Error('Control disabled: '+el.outerHTML);
                el.scrollIntoView({block:'nearest'});
                const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
                if(!el.contains(document.elementFromPoint(x,y)))throw Error('Control covered: '+el.outerHTML);
                return [x,y];
            }''')
        self.touch('touchStart', target)
        self.touch('touchEnd')
        self.actions += 1

    def touch(self, kind, *points):
        self.cdp.send('Input.dispatchTouchEvent', dict(type=kind, touchPoints=[
            dict(x=x, y=y, id=i) for i,(x,y) in enumerate(points)]))

    def drag(self, a, b, cancel=False):
        self.touch('touchStart', a)
        for i in range(1, 5):
            self.touch('touchMove', [x+(y-x)*i/4 for x, y in zip(a,b)])
        self.touch('touchCancel' if cancel else 'touchEnd')

    def tool(self, name):
        tab = 'land' if name in ('road', 'quarry') else 'build'
        self.tap(f'#navPages [data-page="{tab}"]')
        self.tap(f'[data-mobile-tool="{name}"]')
        self.tap(f'#mobileToolInfo [data-mode="{name}"]')
        assert self.read('f.mode') == name

    def shot(self, name):
        if self.shots:
            self.shots.mkdir(exist_ok=True, parents=True)
            self.read('drawMap()')
            assert self.read('hasContext()'), 'WebGL context lost'
            self.page.screenshot(path=self.shots / (name + '.png'))

    def close(self):
        self.ctx.close()
        assert not self.errors, self.errors


def build(s, before):
    start = time.monotonic()
    s.shot('start')
    for i, x in enumerate([-1, 1, 3]):
        if before or not i:
            s.tool('house')
        s.tap(s.point(x, -4))
        if i == 0:
            s.tap('#mobileRotate')
            s.shot('house')
        s.tap('#mobileConfirm')
        assert s.read('f.buildings.filter(b=>b.type==="house").length') == i+1
    assert s.read('f.buildings.filter(b=>b.type==="house").map(b=>[b.x,b.z,b.rot])') == [
        [-1, -4, 1], [1, -4, 1], [3, -4, 1]]
    houses = s.actions
    for z in (range(-10, 10) if before else [-10, 9]):
        if before or z == -10:
            s.tool('road')
        s.tap(s.point(5.5, z-.5))
        if before or z == 9:
            if z == 9:
                s.shot('road')
            s.tap('#mobileConfirm')
    assert s.read('f.grid.filter(t=>t.road).map(t=>[t.wx,t.wz])') == [[5.5, z-.5] for z in range(-10, 10)]
    assert s.read('f.resources.wood') == 80
    roads = s.actions - houses
    s.tool('plot')
    s.tap(s.point(.5, 2.5))
    s.tap(s.point(2.5, 4.5))
    s.shot('plot')
    s.tap('#mobileConfirm')
    elapsed = time.monotonic()-start
    assert s.read('f.buildings.filter(b=>b.type==="plot"&&b.progress===0).map(b=>[b.x,b.z])') == [
        [x, z] for z in range(3, 6) for x in range(1, 4)]
    s.shot('result')
    print(f'PASS houses + rotate {houses}, roads {roads}, plots {s.actions-houses-roads}, '
          f'total {s.actions} taps, scripted {elapsed:.2f}s', flush=True)
    if not before:
        assert s.actions <= 22
        # The three construction sites reserve 75 wood. Only 5 may be spent.
        s.tool('road')
        s.tap(s.point(4.5, .5))
        s.tap(s.point(4.5, 2.5))
        assert s.page.locator('#mobileConfirm').is_disabled()
        assert '还差 1' in s.page.locator('#status').inner_text()
        s.read('(f.resources.wood++,recheckPlan())')
        assert s.page.locator('#mobileConfirm').is_enabled()
        # Simulate a last-moment withdrawal between the HUD update and confirmation.
        s.read('f.resources.wood--')
        s.tap('#mobileConfirm')
        assert s.page.locator('#mobileConfirm').is_disabled()
        assert s.read('f.resources.wood===80 && f.grid.filter(t=>t.road).length===20')
        print('PASS reserved wood, inventory refresh and atomic road confirmation')


def gestures(s):
    def plan():
        return s.read("planState()")
    def position():
        return s.read("f.controls.target.toArray().map(x=>+x.toFixed(3))")
    def offset():
        return s.read("f.camera.position.clone().sub(f.controls.target).toArray().map(x=>+x.toFixed(3))")
    def disabled():
        return s.page.locator('#mobileConfirm').is_disabled()

    s.tool('house')
    s.tap(s.point(0, 0))
    assert disabled() and s.read('f.buildings.length') == 11
    saved = position()
    s.drag(s.point(0, 0), s.point(1, -4))
    assert plan() == [1, -4, 1, -4] and not disabled(), plan()
    assert position() == saved
    s.tap('#mobileRotate')
    assert s.read('f.rotation') == 1
    s.tap('#mobileUndo')
    assert s.read('f.rotation') == 0
    s.tap('#mobileUndo')
    assert plan() == [0, 0, 0, 0] and disabled()
    s.drag(s.point(0, 0), s.point(2, -4), cancel=True)
    assert plan() == [0, 0, 0, 0] and disabled()
    s.tap(s.point(1, -4))
    assert not disabled()
    prev = offset()
    s.drag([105, 550], [157, 498])
    assert position() != saved and offset() == prev
    assert plan() == [1, -4, 1, -4]
    # Start a preview drag, then add a second finger and pinch. No tap on lift.
    a = s.point(1, -4)
    b = [a[0]+42, a[1]]
    s.touch('touchStart', a)
    s.touch('touchMove', b)
    assert plan() != [1, -4, 1, -4]
    s.touch('touchStart', b, [b[0]+40, b[1]+40])
    s.touch('touchMove', a, [b[0]+80, b[1]+80])
    s.touch('touchEnd')
    assert plan() == [1, -4, 1, -4] and s.read('f.buildings.length') == 11
    assert s.read('f.camera.position.distanceTo(f.controls.target)') < 30
    s.tap('#turnMap')
    turned = offset()
    assert abs(turned[0]) > 1 and abs(abs(turned[0]) - abs(turned[2])) < 0.01, turned
    s.tap('#turnMap')
    squared = offset()
    assert abs(squared[0]) < 0.01 and squared[2] < 0, squared
    s.tap('#resetMap')
    assert position() == [0, 0, 0] and offset() == [0, 20, 29]
    assert plan() == [1, -4, 1, -4]
    s.tap('#navPages [data-page="people"]')
    assert not s.page.locator('#mobilePlacement').is_visible()
    s.tap('#pageClose')
    assert s.page.locator('#mobilePlacement').is_visible()
    assert plan() == [1, -4, 1, -4]
    s.tap('#mobileCancel')
    assert not plan() and s.read("f.mode==='select' && f.preview===null")
    print('PASS building drag, rotation, undo, cancellation, pan, pinch handoff, camera and panels')

    s.tap(s.point(3, -2))
    assert s.read('f.selected?.type') == 'lumber'
    s.tap('#inspectManage')
    locate = '#pageContent [data-inspect="10"]'
    assert s.page.locator(locate).evaluate('el=>el.getBoundingClientRect().bottom<=innerHeight')
    s.shot('management')
    s.tap('#pageContent [data-action="priority:10"]')
    assert s.read('f.buildings[10].priority') == 2
    assert s.page.locator('.listCard[aria-current="true"] [data-inspect="10"]').count() == 1
    s.tap(locate)
    assert s.read('f.selected===f.buildings[10]') and position() == [3, 0, -2]
    assert not s.page.locator('#pagePanel').is_visible()
    s.tap('#closeInspect')
    s.tap('#resetMap')
    print('PASS production management, priority and return to map')

    s.tool('plot')
    s.tap(s.point(-.5, 2.5))
    s.drag(s.point(-.5, 2.5), s.point(1.5, 4.5))
    assert plan() == [0, 3, 2, 5], plan()
    s.tap(s.point(2.5, 5.5))
    assert plan() == [0, 3, 3, 6], plan()
    s.drag(s.point(2.5, 2.5), s.point(3.5, 1.5))
    assert plan() == [0, 6, 4, 2], plan()
    s.drag(s.point(1.5, 3.5), s.point(2.5, 4.5))
    assert plan() == [1, 7, 5, 3], plan()
    s.tap('#mobileUndo')
    assert plan() == [0, 6, 4, 2]
    s.drag(s.point(3.5, 3.5), s.point(4.5, 4.5))
    assert plan() == [0, 6, 5, 2], plan()
    s.drag(s.point(1.5, 5.5), s.point(.5, 6.5))
    assert plan() == [0, 7, 5, 2], plan()
    s.tap('#mobileUndo')
    s.tap('#mobileUndo')
    status = s.page.locator('#status').inner_text()
    assert '5×5' in status and '农职上限 2→' in status and 'Esc' not in status, status
    s.shot('corners')
    s.tap('#mobileCancel')
    assert s.read('f.buildings.length') == 11
    print('PASS farm corner and edge drag, third tap, move, undo and jobs')

    s.tool('road')
    s.tap(s.point(-2.5, -1.5))
    s.drag(s.point(-2.5, -1.5), s.point(1.5, -1.5))
    route = s.read('pathState()')
    assert len(route)>5 and all(abs(a[0]-b[0])+abs(a[1]-b[1]) == 1 for a,b in zip(route,route[1:])), route
    s.tap('#mobileConfirm')
    assert s.read('f.grid.filter(t=>t.road).length') == len(route)
    assert s.read('f.resources.wood') == 120-2*len(route)
    s.tap(s.point(1.5, -1.5))
    assert disabled()
    s.tap(s.point(1.5, -2.5))
    assert '沿用' in s.page.locator('#status').inner_text()
    s.tap(s.point(-.5, -.5))
    assert disabled()
    s.tap('#mobileCancel')
    print('PASS automatic road detour, billing, existing road and blocked target')

    s.tool('house')
    s.tap(s.point(0, -5))
    s.tap('#mobileConfirm')
    s.tap('#mobileCancel')
    s.tap(s.point(0, -5))
    assert s.read('f.selected?.type')=='house'
    s.tap('#rotateInspect')
    assert s.read('f.selected.rot') == 1
    s.tap('#demolish')
    assert s.page.locator('#removePrompt').is_visible()
    assert s.read('f.buildings.length')==12
    s.shot('demolish')
    s.tap('#keepBuilding')
    assert s.read('f.buildings.length')==12
    s.tap('#demolish')
    s.tap('#removeBuilding')
    assert s.read('f.buildings.length')==11
    print('PASS inspect, rotation, demolition prompt, keep and remove')


def layouts(s):
    def resize(w, h):
        s.page.set_viewport_size({'width': w, 'height': h})
        s.page.wait_for_function('()=>Math.abs(__frost.camera.aspect-innerWidth/innerHeight)<.001')

    def visible_controls():
        clipped = s.page.evaluate("""() => [...document.querySelectorAll(
            '#navPages button, #mapControls button, #mobilePlacement button'
        )].filter(el=>{
            const r=el.getBoundingClientRect();
            return r.width && (r.left<0 || r.top<0 || r.right>innerWidth || r.bottom>innerHeight ||
                !el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)));
        }).map(el=>el.id||el.dataset.page)""")
        assert not clipped, clipped

    resize(320, 568)
    s.tool('barn')
    s.tap(s.point(1.5, -5.5))
    assert s.read('planState()') == [2, -5, 2, -5]
    assert s.read('f.preview.position.x===1.5 && f.preview.position.z===-5.5')
    visible_controls()
    s.shot('compact')
    resize(844, 390)
    visible_controls()
    assert s.read('planState()') == [2, -5, 2, -5]
    s.tap('#mobileRotate')
    s.shot('landscape')
    s.tap('#mobileConfirm')
    assert s.read('f.buildings.at(-1).type==="barn" && f.buildings.at(-1).rot===1')
    s.tap('#mobileCancel')
    s.tap('#navPages [data-page="build"]')
    s.tap('[data-mobile-tool="lumber"]')
    s.shot('tools')
    s.tap('#mobileToolInfo [data-mode="lumber"]')
    assert s.read('f.mode') == 'lumber'
    print('PASS compact, landscape, camera aspect, odd footprint and tool selection')


def picking(s):
    # Outlines use Three.js lines with a default raycast tolerance of a whole
    # tile. They must never turn the neighboring empty tile into a drag handle.
    s.read('f.world.updateMatrixWorld(true)')
    s.tap(s.point(1.5, -1.5))
    assert s.read('!f.selected'), s.read('f.selected.type')
    s.tool('house')
    s.tap(s.point(1, -4))
    outside = s.point(2.5, -4)
    s.drag(outside, [outside[0]+45, outside[1]])
    assert s.read('planState()') == [1, -4, 1, -4]
    assert s.read('f.controls.target.x') != 2
    s.tap('#mobileConfirm')
    s.tap('#mobileCancel')
    s.tap('#resetMap')
    # The lumber roof covers the front of the site at this oblique angle.
    s.read('f.step(.05), f.world.updateMatrixWorld(true)')
    s.tap(s.point(1, -4))
    assert s.read('f.selected?.type') == 'lumber'
    s.tap(s.point(.5, -4.5))
    assert s.read('f.selected?.type') == 'house'
    print('PASS empty tile beside an outline, visible roof and partially occluded site')


def desktop(s):
    page = s.page
    page.locator('#pageClose').click()
    page.locator('#buildbar [data-build="road"]').click()
    for cancel in (True, False):
        page.mouse.move(*s.point(5.5, -3.5))
        page.mouse.down()
        page.mouse.move(*s.point(5.5, 2.5), steps=4)
        assert '新铺 7 格' in page.locator('#status').inner_text()
        if cancel:
            page.keyboard.press('Escape')
        page.mouse.up()
        assert s.read('f.grid.filter(t=>t.road).length') == (0 if cancel else 7)
    assert s.read('f.resources.wood') == 106
    assert not page.locator('#mobilePlacement').is_visible()
    print('PASS desktop mouse road preview, Escape and drag-to-commit')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--before', type=Path)
    parser.add_argument('--shots', type=Path)
    args = parser.parse_args()
    before = bool(args.before)
    tests = [lambda s: build(s, before)]
    if not before:
        tests.extend([gestures, layouts, picking, desktop])
    # Other suites may prepare their own instrumented HTML before waiting on the
    # browser lock. Keep the touch fixture separate from the shared _serve copy.
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        fixture = Path(tmp) / 'touch.html'
        fixture.write_bytes((args.before or ROOT / 'frosthold-threejs.html').read_bytes())
        original = harness.HOOK
        harness.HOOK += TOUCH_HOOK
        try:
            server, url = harness.serve(fixture)
        finally:
            harness.HOOK = original
        try:
            browser, _ = harness.launch(pw)
            try:
                for test in tests:
                    s = Session(browser, url, args.shots, mobile=test is not desktop)
                    try:
                        test(s)
                    finally:
                        s.close()
            finally:
                browser.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    main()

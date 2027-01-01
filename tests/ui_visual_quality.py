"""Phase UI-1 三层验收：几何正确性、交互语义正确性、视觉状态正确性。

运行：node build.mjs && python3 tests/ui_visual_quality.py
截图输出：tests/artifacts/ui_quality/（普通测试产物，不入库；视觉参考/缺陷证据在 tests/shots/）
"""
import pathlib
import sys

import harness
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / 'tests' / 'artifacts' / 'ui_quality'
SHOTS.mkdir(parents=True, exist_ok=True)
VIEWPORTS = [(320, 568), (360, 740), (390, 844), (844, 390), (1280, 800)]
TAG = {320: '320x568', 360: '360x740', 390: '390x844', 844: '844x390', 1280: '1280x800'}

GEOM_JS = r"""sel => {
  const el=document.querySelector(sel); if(!el) return null;
  const r=el.getBoundingClientRect(), cs=getComputedStyle(el);
  return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height,
    display:cs.display,visibility:cs.visibility,opacity:parseFloat(cs.opacity)};
}"""

def rect(page, sel):
    r = page.evaluate(GEOM_JS, sel)
    assert r and r['display'] != 'none' and r['visibility'] != 'hidden' and r['width'] > 0 and r['height'] > 0, (sel, r)
    return r

def inside(inner, outer, tol=1.5):
    return (inner['left'] >= outer['left'] - tol and inner['right'] <= outer['right'] + tol
            and inner['top'] >= outer['top'] - tol and inner['bottom'] <= outer['bottom'] + tol)

def intersects(a, b):
    return min(a['right'], b['right']) > max(a['left'], b['left']) and min(a['bottom'], b['bottom']) > max(a['top'], b['top'])

def visible_hit(page, sel):
    return page.evaluate("""sel => {
      const el=document.querySelector(sel); if(!el) return false;
      const r=el.getBoundingClientRect();
      if(r.width<2||r.height<2||r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth) return false;
      const x=Math.max(1,Math.min(innerWidth-1,r.left+r.width/2)),y=Math.max(1,Math.min(innerHeight-1,r.top+r.height/2));
      const hit=document.elementFromPoint(x,y);
      return !!hit && (hit===el || el.contains(hit) || hit.contains(el));
    }""", sel)

def fresh_game(page, url):
    page.goto(url, wait_until='load')
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.evaluate("() => { window.__frost.gameSpeed=0; window.__frost.fast(5); window.__frost.setMode('select'); }")
    page.wait_for_timeout(80)

def inspect_lumber(page):
    page.evaluate("() => { const F=window.__frost; F.setMode('select'); F.inspect(F.buildings.find(b=>b.type==='lumber')); }")
    page.wait_for_timeout(60)

def assert_contextual(page, layer_sel, source_sel, header_sel):
    layer = page.locator(layer_sel)
    assert layer.count() == 1 and layer.is_visible(), f'{layer_sel} 应可见'
    assert page.get_attribute(layer_sel, 'data-ui-surface') == 'contextual', f'{layer_sel} 缺少 contextual 标记'
    assert page.get_attribute(layer_sel, 'aria-modal') is None, f'{layer_sel} 不是模态'
    lr, sr = rect(page, layer_sel), rect(page, source_sel)
    assert inside(lr, sr) or intersects(lr, sr), f'{layer_sel} 脱离来源面板 {source_sel}'
    assert visible_hit(page, header_sel), f'{header_sel} 被上下文层遮挡或滚出可视区'
    assert page.locator('[popover-open]').count() == 0, '不应出现打开的 popover'
    assert page.evaluate("() => { const e=document.querySelector('#inspect'); return e.scrollWidth<=e.clientWidth; }"), '检查面板横向溢出'

def assert_touch(page, sel, min_size=44):
    r = rect(page, sel)
    assert r['width'] >= min_size - 0.5 and r['height'] >= min_size - 0.5, (sel, r)

def screenshot(page, viewport, state):
    path = SHOTS / f'{TAG[viewport[0]]}_{state}.png'
    page.screenshot(path=str(path))
    return path

def check_viewport(page, url, viewport, shots):
    w, h = viewport
    page.set_viewport_size({'width': w, 'height': h})
    fresh_game(page, url)

    # ---------- 1) 几何 + 语义：检查面板 / 岗位内联 ----------
    inspect_lumber(page)
    assert page.get_attribute('#inspect', 'data-ui-surface') == 'contextual'
    assert page.locator('#inspect [data-ui-region="object-status"]').count() == 1
    assert page.locator('#inspect [data-ui-region="object-settings"]').count() == 1
    assert page.locator('#inspect [data-ui-region="object-commands"]').count() == 1
    # 只读状态不伪装成按钮
    for sel in ('#inspectState', '#inspectProgressText'):
        tag = page.eval_on_selector(sel, 'e=>e.tagName')
        assert tag not in ('BUTTON', 'A') and page.get_attribute(sel, 'role') not in ('button', 'switch', 'radio'), (sel, tag)
    assert page.get_attribute('#siteData', 'data-ui-role') == 'disclosure'
    assert page.get_attribute('#siteData', 'aria-expanded') == 'false'
    assert not page.locator('#inspectDetail').is_visible()
    assert page.locator('#siteInfo').count() == 0, '旧居中 #siteInfo popover 应已移除'

    # 岗位：在岗/上限直接显示在同一个步进器里，不再另起“在岗”行
    assert page.locator('#openStaff,#inspectStaff,#siteStaffScope').count() == 0
    assert page.locator('#staffSetting').is_visible()
    assert page.get_attribute('#staffSetting', 'data-scope') == 'local-building'
    assert page.get_attribute('#staffSetting', 'title') and '全图职业上限' in page.get_attribute('#staffSetting', 'title')
    assert '/' in page.inner_text('#siteLimit')
    assert page.locator('#sitePlantOak,#sitePlantPine,#sitePlant').count() == 0
    assert page.locator('[role="dialog"][aria-modal="true"]').count() == 0
    for sel in ('#siteMinus', '#sitePlus'):
        assert_touch(page, sel)
    r_inspect, r_staff = rect(page, '#inspect'), rect(page, '#staffSetting')
    assert inside(r_staff, r_inspect), (viewport, r_staff, r_inspect)
    assert page.locator('#staffSetting').evaluate("e=>e.scrollWidth<=e.clientWidth")
    shots.append(screenshot(page, viewport, 'lumber_staff_expanded'))
    # 库存摘要只是标题行里的紧凑 chip，不占一整行
    chip, panel = rect(page, '#siteData'), rect(page, '#inspect')
    assert chip['width'] < panel['width'] * 0.7, (viewport, chip, panel)

    # 检查面板详情内联 + 无居中 popover
    page.click('#siteData')
    assert_contextual(page, '#inspectDetail', '#inspect', '#inspectTitle')
    assert page.get_attribute('#siteData', 'aria-expanded') == 'true'
    shots.append(screenshot(page, viewport, 'lumber_default'))
    page.click('#siteData')
    assert page.get_attribute('#siteData', 'aria-expanded') == 'false'

    # ---------- 2) 交互语义：开关 / 单选 / 禁用 ----------
    assert page.get_attribute('#forestCut', 'role') == 'switch'
    assert page.get_attribute('#forestPlant', 'role') == 'switch'
    assert page.get_attribute('#forestCut', 'aria-pressed') is None
    assert page.get_attribute('#forestPlant', 'aria-pressed') is None
    assert page.get_attribute('#forestOak', 'role') == 'radio'
    assert page.get_attribute('#forestPine', 'role') == 'radio'
    assert page.get_attribute('#forestSpecies', 'role') == 'radiogroup'
    assert page.locator('#sitePlantOak,#sitePlantPine,#sitePlant').count() == 0
    for sel in ('#forestCut', '#forestPlant', '#forestOak', '#forestPine'):
        assert_touch(page, sel)

    plant = page.locator('#forestPlant')
    if plant.get_attribute('aria-checked') != 'true':
        plant.click()
    assert plant.get_attribute('aria-checked') == 'true'
    assert page.locator('#forestOak').is_enabled() and page.locator('#forestPine').is_enabled()
    assert_touch(page, '#forestOak')
    page.click('#forestPine')
    assert page.locator('#forestPine').get_attribute('aria-checked') == 'true'
    assert page.locator('#forestOak').get_attribute('aria-checked') == 'false'
    # 关闭种植：两个树种真实 disabled，视觉可区分，脚本 click 也不改值
    plant.click()
    assert plant.get_attribute('aria-checked') == 'false'
    assert page.locator('#forestSpecies').get_attribute('aria-disabled') == 'true'
    assert page.locator('#forestOak').is_disabled() and page.locator('#forestPine').is_disabled()
    style_disabled = page.eval_on_selector('#forestPine', 'e=>{const s=getComputedStyle(e);return [s.opacity,s.color,s.backgroundColor].join("|")}')
    saved = page.evaluate("window.__frost.selected.plantSpecies || 'oak'")
    page.evaluate("document.getElementById('forestPine').click();document.getElementById('forestOak').click()")
    assert page.evaluate("window.__frost.selected.plantSpecies || 'oak'") == saved
    assert page.locator('#forestHelp,#forestCounts,#cropHelp').count() == 0, '常驻说明小字应砍掉，改用 tooltip'
    forest_title = page.get_attribute('#forestSubhead', 'title')
    assert forest_title and '可采伐' in forest_title and '可种植' in forest_title, forest_title
    species_title = page.get_attribute('#forestSpecies', 'title')
    assert species_title and '种植已关闭' in species_title, species_title
    shots.append(screenshot(page, viewport, 'lumber_plant_off'))
    plant.click()
    paint_enabled = page.eval_on_selector('#forestPine', 'e=>{const s=getComputedStyle(e);return [s.opacity,s.color,s.backgroundColor].join("|")}')
    assert style_disabled != paint_enabled, (style_disabled, paint_enabled)
    # 采伐独立开关
    cut = page.locator('#forestCut'); before_cut = cut.get_attribute('aria-checked')
    cut.click()
    assert cut.get_attribute('aria-checked') != before_cut
    assert plant.get_attribute('aria-checked') == 'true', '采伐开关不应改变种植开关'

    # 优先级单选 + 生产开关
    page.click('#sitePriority [data-priority="3"]')
    assert page.get_attribute('#sitePriority [data-priority="3"]', 'aria-checked') == 'true'
    assert page.get_attribute('#sitePriority [data-priority="2"]', 'aria-checked') == 'false'
    assert page.evaluate("window.__frost.selected.priority") == 3
    assert page.get_attribute('#sitePriority', 'data-ui-role') == 'setting-segmented'
    toggle = page.locator('#siteToggle')
    assert toggle.get_attribute('role') == 'switch'
    assert toggle.get_attribute('aria-checked') == 'true'
    style_run = page.eval_on_selector('#siteToggle', 'e=>{const s=getComputedStyle(e);return [s.backgroundColor,s.borderColor].join("|")}')
    toggle.click()
    assert toggle.get_attribute('aria-checked') == 'false'
    assert '已暂停' in page.inner_text('#siteToggleState')
    style_pause = page.eval_on_selector('#siteToggle', 'e=>{const s=getComputedStyle(e);return [s.backgroundColor,s.borderColor].join("|")}')
    assert style_run != style_pause
    assert page.locator('#inspectDetail').count() == 1
    shots.append(screenshot(page, viewport, 'lumber_paused'))
    toggle.click()
    assert toggle.get_attribute('aria-checked') == 'true'

    # 更多操作内联，不弹 popover
    if page.locator('#inspectMore').is_visible():
        page.click('#inspectMore')
        assert_contextual(page, '#inspectMorePanel', '#inspect', '#inspectTitle')
        page.click('#inspectMore')
        assert not page.locator('#inspectMorePanel').is_visible()

    # ---------- 3) 快捷面板内联：聚落 / 居民 ----------
    page.click('#navPages [data-page="overview"]')
    page.wait_for_timeout(100)
    assert page.locator('#quickInfo').count() == 1
    assert not page.locator('#quickInfo').is_visible(), '未选择时不应自动展开'
    assert page.get_attribute('#quickInfo', 'role') == 'region'
    assert page.get_attribute('#quickInfo', 'popover') is None
    page.click('[data-quick="completed"]')
    assert page.locator('#quickInfo').is_visible()
    assert page.get_attribute('#quickInfo', 'data-ui-surface') == 'contextual'
    assert page.get_attribute('[data-quick="completed"]', 'aria-pressed') == 'true'
    assert_contextual(page, '#quickInfo', '#pagePanel', '#pageTitle')
    assert page.locator('#quickInfo [data-inspect]').count() > 0
    shots.append(screenshot(page, viewport, 'overview_completed_inline'))
    page.click('[data-quick="completed"]')
    assert not page.locator('#quickInfo').is_visible(), '再次点击应原地收起'

    page.click('#navPages [data-page="people"]')
    page.wait_for_timeout(100)
    assert not page.locator('#quickInfo').is_visible()
    page.click('[data-quick="lumber"]')
    assert page.locator('#quickInfo').is_visible()
    assert page.get_attribute('[data-quick="lumber"]', 'aria-pressed') == 'true'
    assert_contextual(page, '#quickInfo', '#pagePanel', '#pageTitle')
    assert '全图上限' in page.inner_text('#quickInfo')
    assert page.locator('#quickInfo [data-action^="cap:lumber:"]').count() >= 2
    shots.append(screenshot(page, viewport, 'people_cap_inline'))

    # 点击详情里的定位按钮仍能离开面板并回到建筑检查（上下文流程保持）
    page.click('#navPages [data-page="overview"]')
    page.click('[data-quick="completed"]')
    idx = page.get_attribute('#quickInfo [data-inspect]', 'data-inspect')
    page.locator('#quickInfo [data-inspect]').first.click()
    assert not page.locator('#pagePanel').is_visible(), '定位建筑后经营面板应收起'
    assert page.locator('#inspect').is_visible() and page.get_attribute('#inspect', 'data-ui-surface') == 'contextual'

    # ---------- 4) 长文本压力：标题、说明、极端值 ----------
    inspect_lumber(page)
    page.evaluate("() => { document.getElementById('inspectTitle').textContent='超长名称的护林小屋与木材加工储备中心'; }")
    page.click('#siteData')
    overflow = page.evaluate("""() => { const i=document.getElementById('inspect'); return {x:i.scrollWidth>i.clientWidth, hit:(()=>{const t=inspectTitle.getBoundingClientRect();const e=document.elementFromPoint(t.left+t.width/2,t.top+t.height/2);return !!e&&(e===inspectTitle||e.contains(inspectTitle))})()}; }""")
    assert not overflow['x'] and overflow['hit'], overflow
    page.click('#siteData')

    # ---------- 5) 视觉状态截图对比 + 模态/上下文规则 ----------
    inspect_lumber(page)
    before = page.locator('#staffSetting').screenshot()
    limit = int(page.inner_text('#siteLimit').split('/')[-1])
    page.click('#siteMinus' if limit > 0 else '#sitePlus')
    after = page.locator('#staffSetting').screenshot()
    assert before != after, '岗位上限调整后界面截图应发生变化'
    # 上下文层允许覆盖地图（不要求重叠 0）；仅校验可见层分类合法，modal 必须完整模态语义
    layers = page.evaluate("""() => [...document.querySelectorAll('[data-ui-surface]')].filter(e=>e.offsetParent!==null||getComputedStyle(e).position==='fixed').map(e=>({id:e.id,surface:e.dataset.uiSurface,role:e.getAttribute('role'),modal:e.getAttribute('aria-modal')}))""")
    for layer in layers:
        assert layer['surface'] in ('contextual', 'modal'), layer
        if layer['surface'] == 'modal':
            assert layer['role'] == 'dialog' and layer['modal'] == 'true', layer


def main():
    server, url = harness.serve(ROOT / 'frosthold-threejs.html')
    errors, shots = [], []
    try:
        with sync_playwright() as pw:
            browser, _ = harness.launch(pw)
            for viewport in VIEWPORTS:
                ctx = browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]}, is_mobile=viewport[0] <= 500, has_touch=viewport[0] <= 500)
                page = ctx.new_page()
                page.set_default_timeout(8000)
                page.on('pageerror', lambda e: errors.append(str(e)))
                check_viewport(page, url, viewport, shots)
                page.close(); ctx.close()
                print(f'PASS viewport {TAG[viewport[0]]}', flush=True)
            assert not errors, errors
            browser.close()
        print(f'PASS ui_visual_quality: {len(VIEWPORTS)} viewports, {len(shots)} screenshots -> {SHOTS}')
    finally:
        server.shutdown()

if __name__ == '__main__':
    main()

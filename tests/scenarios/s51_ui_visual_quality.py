"""S51: Phase UI-1 三层验收（几何、交互语义、视觉状态）在 5 个视口下的真实浏览器检查。

截图输出 tests/artifacts/ui_quality/（普通测试产物，不入库）。
"""
import pathlib
from audit import step_check, ScenarioStepFailed, launch

ROOT = pathlib.Path(__file__).resolve().parents[2]
SHOTS = ROOT / 'tests' / 'artifacts' / 'ui_quality'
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
    page.goto(url, wait_until='load', timeout=60000)
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.evaluate("""() => { const F=window.__frost; F.gameSpeed=0; F.fast(5); F.setMode('select');
      if (!F.buildings.some(b => b.type === 'lumber')) {
        for (const t of F.grid) { if (t && t.type !== 'water' && !t.build && !t.road) { try { if (F.canPlace('lumber', t.x, t.z, 0)) { F.seedBuild('lumber', t.x, t.z); break; } } catch (e) {} } }
      }
    }""")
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
    for sel in ('#inspectState', '#inspectProgressText'):
        tag = page.eval_on_selector(sel, 'e=>e.tagName')
        assert tag not in ('BUTTON', 'A') and page.get_attribute(sel, 'role') not in ('button', 'switch', 'radio'), (sel, tag)
    assert page.locator('#siteData,#inspectDetail,#siteInfo').count() == 0, '库存/数据不再折叠为下拉，旧 popover 已移除'
    assert page.get_attribute('#inspectTabs', 'role') == 'tablist'
    assert page.get_attribute('#inspectTabs [data-inspect-tab="info"]', 'aria-selected') == 'true'
    assert page.locator('#inspectStats .statTile').count() >= 2
    assert page.locator('#inspectText').is_visible()
    assert page.locator('#inspectPaneSettings').is_hidden()
    assert page.locator('#openStaff,#inspectStaff,#siteStaffScope').count() == 0
    assert page.locator('#sitePlantOak,#sitePlantPine,#sitePlant').count() == 0
    assert page.locator('[role="dialog"][aria-modal="true"]').count() == 0
    r_inspect, r_stats = rect(page, '#inspect'), rect(page, '#inspectStats')
    assert inside(r_stats, r_inspect), (viewport, r_stats, r_inspect)
    assert page.locator('#inspect').evaluate("e=>e.scrollWidth<=e.clientWidth")
    shots.append(screenshot(page, viewport, 'lumber_default'))

    page.click('#inspectTabSettings')
    page.wait_for_timeout(80)
    assert page.locator('#inspectPaneSettings').is_visible() and page.locator('#inspectPaneInfo').is_hidden()
    assert page.get_attribute('#inspectTabs [data-inspect-tab="settings"]', 'aria-selected') == 'true'
    assert page.locator('#staffSetting').is_visible()
    assert page.get_attribute('#staffSetting', 'data-scope') == 'local-building'
    assert page.get_attribute('#staffSetting', 'title') and '全图职业上限' in page.get_attribute('#staffSetting', 'title')
    assert '/' in page.inner_text('#siteLimit')
    for sel in ('#siteMinus', '#sitePlus'):
        assert_touch(page, sel)
    page.locator('#staffSetting').scroll_into_view_if_needed()
    page.wait_for_timeout(60)
    r_inspect, r_staff = rect(page, '#inspect'), rect(page, '#staffSetting')
    assert inside(r_staff, r_inspect), (viewport, r_staff, r_inspect)
    assert page.locator('#staffSetting').evaluate("e=>e.scrollWidth<=e.clientWidth")
    shots.append(screenshot(page, viewport, 'lumber_staff_expanded'))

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
    cut = page.locator('#forestCut'); before_cut = cut.get_attribute('aria-checked')
    cut.click()
    assert cut.get_attribute('aria-checked') != before_cut
    assert plant.get_attribute('aria-checked') == 'true', '采伐开关不应改变种植开关'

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
    assert page.locator('#inspectPaneInfo').count() == 1 and page.locator('#inspectPaneSettings').count() == 1 and page.locator('#inspectPaneUpgrade').count() == 1
    shots.append(screenshot(page, viewport, 'lumber_paused'))
    toggle.click()
    assert toggle.get_attribute('aria-checked') == 'true'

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

    page.click('#navPages [data-page="overview"]')
    page.click('[data-quick="completed"]')
    page.locator('#quickInfo [data-inspect]').first.click()
    assert not page.locator('#pagePanel').is_visible(), '定位建筑后经营面板应收起'
    assert page.locator('#inspect').is_visible() and page.get_attribute('#inspect', 'data-ui-surface') == 'contextual'

    # ---------- 4) 长文本压力：标题、说明、极端值 ----------
    inspect_lumber(page)
    page.evaluate("() => { document.getElementById('inspectTitle').textContent='超长名称的护林小屋与木材加工储备中心'; }")
    overflow = page.evaluate("""() => { const i=document.getElementById('inspect'); return {x:i.scrollWidth>i.clientWidth, hit:(()=>{const t=inspectTitle.getBoundingClientRect();const e=document.elementFromPoint(t.left+t.width/2,t.top+t.height/2);return !!e&&(e===inspectTitle||e.contains(inspectTitle))})()}; }""")
    assert not overflow['x'] and overflow['hit'], overflow
    page.click('#inspectTabSettings')
    overflow2 = page.evaluate("() => { const i=document.getElementById('inspect'); return i.scrollWidth>i.clientWidth; }")
    assert not overflow2, 'settings pane overflow'

    # ---------- 5) 视觉状态截图对比 + 模态/上下文规则 ----------
    inspect_lumber(page)
    page.click('#inspectTabSettings')
    page.evaluate("() => document.getElementById('staffSetting').scrollIntoView({block:'center', inline:'nearest'})")
    page.wait_for_timeout(80)
    box = page.locator('#staffSetting').bounding_box()
    assert box and box['width'] > 0 and box['height'] > 0, box
    before = page.screenshot(clip=box)
    limit = int(page.inner_text('#siteLimit').split('/')[-1])
    old_limit = page.inner_text('#siteLimit')
    page.click('#siteMinus' if limit > 0 else '#sitePlus')
    page.wait_for_function("(old)=>document.getElementById('siteLimit').innerText!==old", arg=old_limit, timeout=4000)
    page.wait_for_timeout(450)
    box2 = page.locator('#staffSetting').bounding_box()
    assert box2 and abs(box2['x'] - box['x']) <= 1 and abs(box2['y'] - box['y']) <= 1, (box, box2)
    after = page.screenshot(clip=box)
    assert page.inner_text('#siteLimit') != old_limit, '岗位上限数值应更新'
    assert before != after, '岗位上限调整后界面截图应发生变化'
    layers = page.evaluate("""() => [...document.querySelectorAll('[data-ui-surface]')].filter(e=>e.offsetParent!==null||getComputedStyle(e).position==='fixed').map(e=>({id:e.id,surface:e.dataset.uiSurface,role:e.getAttribute('role'),modal:e.getAttribute('aria-modal')}))""")
    for layer in layers:
        assert layer['surface'] in ('contextual', 'modal'), layer
        if layer['surface'] == 'modal':
            assert layer['role'] == 'dialog' and layer['modal'] == 'true', layer


def scenario(pw, url):
    print("\n=== S51 UI visual quality across 5 viewports ===")
    SHOTS.mkdir(parents=True, exist_ok=True)
    b, _ = launch(pw, 1280, 800)
    errors, shots = [], []
    try:
        for i, viewport in enumerate(VIEWPORTS, 1):
            with step_check(f"S51.{i} UI geometry/semantics/visual state at {TAG[viewport[0]]} ({len(shots)} shots so far)"):
                ctx = b.new_context(
                    viewport={'width': viewport[0], 'height': viewport[1]},
                    is_mobile=viewport[0] <= 500,
                    has_touch=viewport[0] <= 500,
                )
                page = ctx.new_page()
                page.set_default_timeout(8000)
                page.on('pageerror', lambda e: errors.append(str(e)))
                try:
                    check_viewport(page, url, viewport, shots)
                    assert not errors, errors
                finally:
                    page.close()
                    ctx.close()
    except ScenarioStepFailed:
        pass

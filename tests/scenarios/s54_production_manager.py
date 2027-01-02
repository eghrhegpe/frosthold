"""S54: 生产管理长列表重构为摘要层 → 单建筑检查面板（概况/设置/升级）的真实浏览器契约。"""
import harness
from audit import step_check, ScenarioStepFailed, launch

READY = 'window.__frost && document.getElementById("loading").classList.contains("hide")'

harness.HOOK += """
window.seedProdTypes = (...types) => {
 const F = window.__frost;
 for (const type of types) if (!F.buildings.some(b => b.type === type)) {
  for (const t of F.grid) {
   if (t && t.type !== 'water' && !t.build && !t.road) {
    try { if (F.canPlace(type, t.x, t.z, 0)) { F.seedBuild(type, t.x, t.z); break; } } catch (e) {}
   }
  }
 }
 return types.map(type => !!F.buildings.find(b => b.type === type));
};
window.prodRowState = () => [...document.querySelectorAll('#pageContent .productionRow')].map(row => ({
 text: row.textContent.replace(/\\s+/g, ' ').trim(),
 tone: row.dataset.productionTone || '',
 cells: [...row.querySelectorAll('.productionCell')].map(c => ({
  label: c.querySelector('small')?.textContent.trim() || '',
  value: c.querySelector('b')?.textContent.trim() || '',
  sub: c.querySelector('em')?.textContent.trim() || ''
 })),
 buttons: row.querySelectorAll('button').length,
 detailButtons: row.querySelectorAll('[data-production-detail]').length,
 inlineActions: row.querySelectorAll('[data-action^="toggle:"],[data-action^="priority:"]').length
}));
"""


def open_production_page(page):
    page.click('#navPages [data-page="build"]')
    page.wait_for_timeout(120)
    if page.locator('#toolMore').is_visible():
        page.click('#toolMore')
        page.wait_for_timeout(120)
    page.wait_for_selector('#pageContent .productionRow', timeout=8000)


def real_continue_click(page, locator, attempts=6):
    last = None
    for _ in range(attempts):
        try:
            locator.click(timeout=2200)
            return
        except Exception as exc:  # list re-renders at 1 Hz; retry a real coordinate click
            last = exc
            page.wait_for_timeout(140)
    raise last


def real_tap(page, locator, attempts=8):
    last = None
    for _ in range(attempts):
        try:
            box = locator.bounding_box(timeout=1500)
            if not box or box['width'] < 2 or box['height'] < 2:
                raise RuntimeError('no box')
            page.touchscreen.tap(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
            return
        except Exception as exc:
            last = exc
            page.wait_for_timeout(120)
    raise last


def scenario(pw, url):
    print("\n=== S54 production management summary and single-building detail ===")
    b, _ = launch(pw, 1280, 800)
    try:
        ctx = b.new_context(viewport={"width": 1280, "height": 800})
        page = ctx.new_page()
        page.set_default_timeout(9000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url, wait_until="load", timeout=60000)
        page.wait_for_function(READY, timeout=30000)

        with step_check("S54.1 production page lists compact chain summaries only and exposes key problems"):
            seeded = page.evaluate("() => { const F=window.__frost; F.gameSpeed=0; F.fast(4); return window.seedProdTypes('woodcutter','bakery','lumber'); }")
            assert all(seeded), seeded
            page.evaluate("""() => { const F=window.__frost;
              const wc=F.buildings.find(b=>b.type==='woodcutter'); wc.active=false;
              const bakery=F.buildings.find(b=>b.type==='bakery'); bakery.inputs={}; bakery.active=true; bakery.priority=1;
              F.resources.flour=0; F.resources.foodTypes={...(F.resources.foodTypes||{}),grain:0,bread:0};
              F.refreshHUD(); F.renderPage();
            }""")
            open_production_page(page)
            rows = page.evaluate("window.prodRowState()")
            by = lambda name: next(r for r in rows if name in r['text'])
            wc, bakery = by('劈柴场'), by('面包房')
            assert [c['label'] for c in wc['cells']] == ['生产目标', '当前库存', '在途任务', '生产诊断'], wc
            assert [c['label'] for c in bakery['cells']] == ['生产目标', '当前库存', '在途任务', '生产诊断'], bakery
            assert wc['tone'] == 'paused' and '已暂停' in wc['text'], wc
            assert '原料限制' in bakery['cells'][3]['value'] or '缺面粉' in bakery['text'], bakery
            assert all(r['buttons'] == 1 and r['detailButtons'] == 1 and r['inlineActions'] == 0 for r in rows), rows
            assert page.locator('#pageContent .productionRow .rowActions').count() == 0
            assert '生产设施概览' in page.inner_text('#pageContent') and '需处理' in page.inner_text('#pageContent')

        with step_check("S54.2 real click opens the single-building inspector with overview/settings/diagnostics"):
            target = page.locator('.productionRow').filter(has_text='面包房').locator('[data-production-detail]')
            real_continue_click(page, target)
            assert not page.locator('#pagePanel').is_visible()
            assert page.locator('#inspect').is_visible()
            assert '面包房' in page.inner_text('#inspectTitle')
            assert page.locator('#inspectBack').is_visible() and '返回生产管理' in page.inner_text('#inspectBack')
            assert page.locator('#inspectTabs [data-inspect-tab="info"]').get_attribute('aria-selected') == 'true'
            assert page.locator('#inspectStats .statTile').count() >= 2 and page.locator('#inspectText').is_visible()
            assert page.locator('#inspectDiagnostics').is_visible() and '经营限制' in page.inner_text('#inspectDiagnosticsBody')
            page.click('#inspectTabSettings')
            assert page.locator('#staffSetting').is_visible() and page.locator('#prioritySetting').is_visible()
            assert page.locator('#siteToggle').is_visible()
            page.click('#sitePriority [data-priority="2"]')
            assert page.get_attribute('#sitePriority [data-priority="2"]', 'aria-checked') == 'true'
            page.click('#siteToggle')
            assert page.get_attribute('#siteToggle', 'aria-checked') == 'false'

        with step_check("S54.3 returning to production management restores the list, highlights the card and reflects settings"):
            page.click('#inspectBack')
            page.wait_for_timeout(150)
            assert page.locator('#pagePanel').is_visible() and not page.locator('#inspect').is_visible()
            assert page.locator('#pageContent').get_attribute('data-page') == 'build'
            rows = page.evaluate("window.prodRowState()")
            bakery = next(r for r in rows if '面包房' in r['text'])
            assert bakery['tone'] == 'paused' and '已暂停' in bakery['text'], bakery
            assert page.locator('.productionRow[aria-current="true"]').count() == 1
            # 从地图直接打开检查面板时不显示“返回生产管理”
            page.evaluate("() => { const F=window.__frost; F.setMode('select'); F.inspect(F.buildings.find(b=>b.type==='lumber')); }")
            assert page.locator('#inspectBack').is_hidden()
            page.click('#closeInspect')

        with step_check("S54.4 mobile summary and detail keep 2x2 chain layout without horizontal overflow"):
            mctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            mp = mctx.new_page()
            mp.set_default_timeout(9000)
            mob_errors = []
            mp.on("pageerror", lambda e: mob_errors.append(str(e)))
            mp.goto(url, wait_until="load", timeout=60000)
            mp.wait_for_function(READY, timeout=30000)
            assert all(mp.evaluate("() => { const F=window.__frost; F.gameSpeed=0; F.fast(4); return window.seedProdTypes('woodcutter','bakery','lumber'); }"))
            open_production_page(mp)
            assert mp.eval_on_selector('#pagePanel', 'e=>e.scrollWidth<=e.clientWidth')
            assert mp.eval_on_selector('#pageContent', 'e=>e.scrollWidth<=e.clientWidth')
            assert mp.evaluate("() => [...document.querySelectorAll('.productionCard')].every(e=>e.scrollWidth<=e.clientWidth)")
            rows = mp.evaluate("window.prodRowState()")
            assert rows and all([c['label'] for c in r['cells']] == ['生产目标', '当前库存', '在途任务', '生产诊断'] for r in rows)
            for _ in range(10):
                pos = mp.evaluate("""() => {
                  const row=[...document.querySelectorAll('.productionRow')].find(r=>r.textContent.includes('面包房'));
                  const btn=row?.querySelector('[data-production-detail]'); if(!btn)return null;
                  btn.scrollIntoView({block:'center'});
                  const r=btn.getBoundingClientRect();
                  return {x:r.left+r.width/2,y:r.top+r.height/2};
                }""")
                if not pos: mp.wait_for_timeout(80); continue
                own = mp.evaluate("([x,y])=>{const e=document.elementFromPoint(x,y);return !!e&&!!e.closest('[data-production-detail]')}", [pos['x'], pos['y']])
                if not own: mp.wait_for_timeout(80); continue
                mp.touchscreen.tap(pos['x'], pos['y'])
                mp.wait_for_timeout(120)
                if mp.locator('#inspect').is_visible(): break
            assert mp.locator('#inspect').is_visible() and mp.locator('#inspectBack').is_visible(), '真实触摸未打开详情'
            h = mp.eval_on_selector('#inspectBack', 'e=>e.getBoundingClientRect().height')
            assert h >= 44, h
            assert mp.eval_on_selector('#inspect', 'e=>e.scrollWidth<=e.clientWidth'), '详情面板横向溢出'
            for _ in range(10):
                pos = mp.evaluate("""() => {
                  const btn=document.getElementById('inspectBack'); if(!btn)return null;
                  const r=btn.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};
                }""")
                if not pos: mp.wait_for_timeout(80); continue
                own = mp.evaluate("([x,y])=>{const e=document.elementFromPoint(x,y);return !!e&&!!e.closest('#inspectBack')}", [pos['x'], pos['y']])
                if not own: mp.wait_for_timeout(80); continue
                mp.touchscreen.tap(pos['x'], pos['y'])
                mp.wait_for_timeout(140)
                if mp.locator('#pagePanel').is_visible(): break
            assert mp.locator('#pagePanel').is_visible() and mp.locator('.productionRow').count() >= 3, '返回生产管理失败'
            assert not mob_errors, mob_errors
            mctx.close()
        assert not errors, errors
        ctx.close()
    finally:
        b.close()

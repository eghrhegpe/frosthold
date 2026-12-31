import harness
from playwright.sync_api import sync_playwright

harness.HOOK += '''window.foresterPreview=()=>{
 const b=buildings.find(b=>b.type==='lumber');
 setMode('lumber');
 const footprint=new Set(footprintCells('lumber',b.x,b.z,0));
 const work=forestryCandidates(b,{cut:true,plant:true,footprint});
 return {text:showWorkRange(b.x,b.z),n:work.cut.length,m:work.plant.length};
};'''
server, url = harness.serve('frosthold-threejs.html')
try:
    with sync_playwright() as pw:
        browser, _ = harness.launch(pw)
        page = browser.new_page(viewport={'width':390, 'height':706}, is_mobile=True, has_touch=True)
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        page.wait_for_function('!!window.foresterPreview', timeout=20000)
        page.evaluate('window.__frost.gameSpeed=0')
        preview = page.evaluate('window.foresterPreview()')
        assert preview['n'] and preview['m'], preview
        assert f"采伐 {preview['n']}" in preview['text'] and f"种植 {preview['m']}" in preview['text'], preview
        page.evaluate("() => { const f=window.__frost; f.setMode('select'); f.inspect(f.buildings.find(b=>b.type==='lumber')); }")
        cut = page.locator('#forestCut')
        plant = page.locator('#forestPlant')
        assert '护林小屋' in page.locator('#inspectTitle').inner_text()
        if cut.get_attribute('aria-checked') != 'true':
            cut.tap()
        if plant.get_attribute('aria-checked') != 'true':
            plant.tap()
        assert cut.get_attribute('aria-checked') == 'true' and plant.get_attribute('aria-checked') == 'true'
        plant.tap()
        assert cut.get_attribute('aria-checked') == 'true' and plant.get_attribute('aria-checked') == 'false'
        assert page.evaluate("JSON.parse(localStorage.getItem('frosthold-three-save')).buildings.some(b=>b.type==='lumber'&&b.forestCut&&!b.forestPlant)")
        # 种植关闭：树种禁用，脚本 click 不生效，帮助文案说明补种已关闭。
        assert page.locator('#forestOak').is_disabled() and page.locator('#forestPine').is_disabled()
        saved = page.evaluate("window.__frost.selected.plantSpecies || 'oak'")
        page.evaluate("document.getElementById('forestPine').click()")
        assert page.evaluate("window.__frost.selected.plantSpecies || 'oak'") == saved
        assert '种植已关闭' in page.get_attribute('#forestSpecies', 'title')
        plant.tap()
        assert not page.locator('#forestOak').is_disabled() and not page.locator('#forestPine').is_disabled()
        page.locator('#forestPine').tap()
        assert page.locator('#forestPine').get_attribute('aria-checked') == 'true'
        assert page.locator('#forestOak').get_attribute('aria-checked') == 'false'
        cut.tap()
        assert cut.get_attribute('aria-checked') == 'false' and plant.get_attribute('aria-checked') == 'true'
        assert page.evaluate("JSON.parse(localStorage.getItem('frosthold-three-save')).buildings.some(b=>b.type==='lumber'&&!b.forestCut&&b.forestPlant)")
        plant.tap()
        assert page.locator('#forestOak').is_disabled() and page.locator('#forestPine').is_disabled()
        assert '种植已关闭' in page.get_attribute('#forestSpecies', 'title')
        assert not errors, errors
        print('PASS forester preview and all four independent switch combinations')
        browser.close()
finally:
    server.shutdown()

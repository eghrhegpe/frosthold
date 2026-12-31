"""Browser smoke for world creation / seed / reset / new-world lifecycle.

Run: python3 tests/world_lifecycle.py
"""
from playwright.sync_api import sync_playwright
import harness

server, url = harness.serve("frosthold-threejs.html")


def ready(page):
    page.wait_for_function(
        'window.__frost && window.__frost.worldMeta && document.getElementById("loading").classList.contains("hide")',
        timeout=20000,
    )


try:
    with sync_playwright() as pw:
        browser, _ = harness.launch(pw)
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("dialog", lambda d: d.accept())
        page.goto(url)
        ready(page)
        page.evaluate("() => localStorage.clear()")
        page.reload()
        ready(page)

        base = page.evaluate("""() => {
          const f = window.__frost;
          return {
            world: {...f.worldMeta},
            terrain: f.grid.map(t => t.type).join(''),
            roads: f.grid.filter(t => t.road).length,
            roadReason: (() => {
              const t = f.grid.find(t => t.road);
              return f.placeBlockReason('house', t.wx, t.wz, 0);
            })(),
          };
        }""")
        assert base["world"]["seed"] == 719, base
        assert base["world"]["width"] == 22 and base["world"]["height"] == 22, base
        assert base["roads"] == 24, base
        assert base["roadReason"] == "道路上不能建造", base

        page.click("#settings")
        page.wait_for_function("document.getElementById('pagePanel').classList.contains('open') && document.getElementById('pageContent').innerText.includes('已保存世界')", timeout=5000)
        with page.expect_navigation():
            page.click('[data-action="world:new"]')
        ready(page)
        fresh = page.evaluate("""() => {
          const f = window.__frost;
          f.save();
          const d = JSON.parse(localStorage.getItem('frosthold-three-save'));
          return {
            world: {...f.worldMeta}, terrain: f.grid.map(t => t.type).join(''),
            saved: d.world, search: location.search, id: { ...d.world }.id,
          };
        }""")
        assert fresh["world"]["seed"] != 719, fresh
        assert fresh["world"]["id"] != base["world"]["id"], fresh
        assert fresh["terrain"] != base["terrain"], "new seed must change the effective terrain"
        assert "new=1" not in fresh["search"] and f"seed={fresh['world']['seed']}" in fresh["search"], fresh
        assert fresh["saved"]["seed"] == fresh["world"]["seed"] and fresh["saved"]["id"] == fresh["world"]["id"], fresh

        page.reload()
        ready(page)
        reloaded = page.evaluate("""() => {
          const f = window.__frost;
          return {world: {...f.worldMeta}, terrain: f.grid.map(t => t.type).join('')};
        }""")
        assert reloaded["world"]["id"] == fresh["world"]["id"], reloaded
        assert reloaded["world"]["seed"] == fresh["world"]["seed"], reloaded
        assert reloaded["terrain"] == fresh["terrain"], "reload must restore the saved world's terrain"

        page.click("#settings")
        page.wait_for_function("document.getElementById('pagePanel').classList.contains('open') && document.getElementById('pageContent').innerText.includes('已保存世界')", timeout=5000)
        with page.expect_navigation():
            page.click('[data-action="world:reset"]')
        ready(page)
        reset = page.evaluate("""() => {
          const f = window.__frost;
          return {world: {...f.worldMeta}, terrain: f.grid.map(t => t.type).join(''), search: location.search};
        }""")
        assert reset["world"]["seed"] == fresh["world"]["seed"], reset
        assert reset["terrain"] == fresh["terrain"], reset
        assert "new=1" not in reset["search"], reset
        assert not errors, errors
        print("PASS world_lifecycle: standard map 719, new world seed/terrain, reload restores world, reset keeps seed")
        browser.close()
finally:
    server.shutdown()

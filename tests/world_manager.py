"""Browser smoke for multi-world directory / save / switch / delete / reset.

Run: python3 tests/world_manager.py
"""
from playwright.sync_api import sync_playwright
import harness

server, url = harness.serve("frosthold-threejs.html")


def ready(page):
    page.wait_for_function(
        'window.__frost && window.__frost.worldMeta && document.getElementById("loading").classList.contains("hide")',
        timeout=20000,
    )


def open_overview(page):
    # 概览默认是快捷面板；点击其中的「管理世界」进入完整总览的世界列表。
    if page.locator("#pagePanel.open").count() == 0:
        page.click('#navPages [data-page="overview"]')
        page.wait_for_timeout(120)
    if page.locator("[data-world-manager]").count() == 0:
        btn = page.locator('[data-action="world:manage"]')
        if btn.count():
            btn.click()
        else:
            page.click("#toolMore")
        page.wait_for_timeout(120)


def snap(page):
    return page.evaluate("""() => {
      const f = window.__frost;
      return {
        id: f.worldMeta.id, name: f.worldMeta.name, seed: f.worldMeta.seed,
        terrain: f.grid.map(t => t.type).join(''), wood: f.resources.wood,
        worlds: f.listWorlds().worlds.map(w => ({id:w.id, name:w.name, seed:w.seed, hasSave:w.hasSave})),
        activeId: f.listWorlds().activeId,
        search: location.search,
      };
    }""")


def switch_to_ui(page, world_id):
    open_overview(page)
    btn = page.locator(f'[data-world-id="{world_id}"] [data-action^="world:switch:"]')
    assert btn.count() == 1, f"missing switch button for {world_id}"
    with page.expect_navigation():
        btn.click()
    ready(page)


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

        base = snap(page)
        assert base["seed"] == 719, base
        page.evaluate("() => { const f = window.__frost; f.resources.wood = 321; f.save(); }")
        open_overview(page)
        assert page.locator("[data-world-manager]").count() == 1, "world manager section missing from overview"
        assert page.locator("[data-world-id]").count() == 1, "fresh boot should have one world"

        # 从总览的世界管理新建第二个世界（工具栏 #newWorld 的同一条生命周期）。
        with page.expect_navigation():
            page.click('[data-action="world:new"]')
        ready(page)
        fresh = snap(page)
        assert fresh["id"] != base["id"], fresh
        assert fresh["seed"] != base["seed"], fresh
        assert fresh["terrain"] != base["terrain"], "new world must use a new seed terrain"
        assert len(fresh["worlds"]) == 2, fresh["worlds"]
        assert {w["id"] for w in fresh["worlds"]} == {base["id"], fresh["id"]}, fresh["worlds"]
        assert fresh["activeId"] == fresh["id"], fresh
        assert fresh["worlds"][0]["name"] != fresh["worlds"][1]["name"], fresh["worlds"]
        assert "new=1" not in fresh["search"], fresh
        page.evaluate("() => { const f = window.__frost; f.resources.wood = 77; f.save(); }")

        # 通过世界列表切回第一个世界，状态必须回到保存时的 321 木材。
        switch_to_ui(page, base["id"])
        back = snap(page)
        assert back["id"] == base["id"] and back["seed"] == base["seed"], back
        assert back["terrain"] == base["terrain"], "switching worlds must preserve terrain"
        assert back["wood"] == 321, back
        assert back["activeId"] == base["id"], back
        assert len(back["worlds"]) == 2, back["worlds"]

        # 再切回第二个世界，恢复它自己的 77 木材；刷新后仍停留在它。
        switch_to_ui(page, fresh["id"])
        again = snap(page)
        assert again["id"] == fresh["id"] and again["seed"] == fresh["seed"], again
        assert again["terrain"] == fresh["terrain"] and again["wood"] == 77, again
        page.reload()
        ready(page)
        reloaded = snap(page)
        assert reloaded["id"] == fresh["id"] and reloaded["wood"] == 77 and reloaded["terrain"] == fresh["terrain"], reloaded
        assert len(reloaded["worlds"]) == 2, reloaded

        # 删除非当前世界：目录与归档槽一并清理，当前世界仍在。
        open_overview(page)
        page.click(f'[data-world-id="{base["id"]}"] [data-action^="world:delete:"]')
        page.wait_for_timeout(180)
        assert page.locator(f'[data-world-id="{base["id"]}"]').count() == 0, "deleted world row should disappear"
        after_delete = snap(page)
        assert len(after_delete["worlds"]) == 1 and after_delete["worlds"][0]["id"] == fresh["id"], after_delete
        remaining_archive = page.evaluate("id => localStorage.getItem('frosthold-world-v1:' + id)", base["id"])
        assert remaining_archive is None, "deleted world archive should be removed"

        # 重置只重置当前世界并保留世界身份/名称/种子，不影响其他世界目录。
        with page.expect_navigation():
            page.click("#reset")
        ready(page)
        reset = snap(page)
        assert reset["id"] == fresh["id"] and reset["seed"] == fresh["seed"], reset
        assert reset["name"] == fresh["name"], reset
        assert reset["terrain"] == fresh["terrain"], reset
        assert reset["wood"] != 77, reset
        assert len(reset["worlds"]) == 1, reset["worlds"]

        # 旧存档空间冲突诊断：把道路写进议事厅占地后读档，只提示冲突、不阻止读档也不改坐标。
        page.evaluate("""() => {
          const f = window.__frost;
          f.save();
          const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
          const hallTile = f.grid.find(t => t.build && t.build.type === 'hall');
          raw.roads = raw.roads || [];
          raw.roads.push([hallTile.x, hallTile.z]);
          localStorage.setItem('frosthold-three-save', JSON.stringify(raw));
          // 阻止 reload 卸载前的自动保存把刚注入的旧档覆盖回正常存档（必须在注入之后再拦截）。
          const orig = Storage.prototype.setItem;
          Storage.prototype.setItem = function(k, v) {
            if (k === 'frosthold-three-save') return;
            return orig.call(this, k, v);
          };
        }""")
        page.reload()
        ready(page)
        conflict = page.evaluate("() => ({diag: {count: window.__frost.spatialDiagnostics.count, items: window.__frost.spatialDiagnostics.items}, roads: window.__frost.grid.filter(t=>t.road).length})")
        assert conflict["diag"]["count"] >= 1, conflict
        assert any(i["kind"] == "building-over-road" for i in conflict["diag"]["items"]), conflict
        open_overview(page)
        alert = page.locator('[data-overview-row="spatial-conflicts"]')
        assert alert.count() == 1 and "空间冲突" in alert.inner_text(), "overview should surface legacy spatial conflicts"
        assert "空间冲突" in page.inner_text("#pageContent"), "quick or full overview should surface legacy spatial conflicts"
        assert not errors, errors
        print("PASS world_manager: create/save/switch/restore/delete/reset multiple worlds + legacy spatial conflict diagnostics")
        browser.close()
finally:
    server.shutdown()

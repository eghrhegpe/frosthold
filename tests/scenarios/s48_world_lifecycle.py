"""S48: 世界生命周期与多世界管理（新建、尺寸、切换、删除、重置、旧档空间冲突）。"""
from audit import check, step_check, ScenarioStepFailed, launch


def ready(page):
    page.wait_for_function(
        'window.__frost && window.__frost.worldMeta && document.getElementById("loading").classList.contains("hide")',
        timeout=20000,
    )


def open_overview(page):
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


def open_world_manager(page):
    open_overview(page)
    page.wait_for_timeout(160)


def snap(page):
    return page.evaluate("""() => {
      const f = window.__frost;
      return {
        id: f.worldMeta.id, name: f.worldMeta.name, seed: f.worldMeta.seed,
        width: f.worldMeta.width, height: f.worldMeta.height, tileCount: f.grid.length,
        coordsOk: f.grid.every(t => t.x >= 0 && t.x < f.worldMeta.width && t.z >= 0 && t.z < f.worldMeta.height && t.wx >= -f.worldMeta.width/2 && t.wx < f.worldMeta.width/2 && t.wz >= -f.worldMeta.height/2 && t.wz < f.worldMeta.height/2),
        terrain: f.grid.map(t => t.type).join(''), wood: f.resources.wood,
        worlds: f.listWorlds().worlds.map(w => ({id:w.id, name:w.name, seed:w.seed, hasSave:w.hasSave, width:w.width, height:w.height})),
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


def new_context_page(browser, width, height, *, mobile=False):
    ctx = browser.new_context(
        viewport={"width": width, "height": height},
        is_mobile=mobile,
        has_touch=mobile,
    )
    page = ctx.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    return ctx, page, errors


def scenario(pw, url):
    print("\n=== S48 world lifecycle and multi-world manager ===")
    b, _ = launch(pw, 1280, 800)
    try:
        # ---- world_lifecycle.py ----
        ctx, page, errors = new_context_page(b, 1280, 800)
        page.goto(url, wait_until="load", timeout=60000)
        ready(page)

        base = {}
        with step_check("S48.1 default world has seed 719, 22x22 terrain, 24 starter roads and blocks building on road"):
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

        fresh = {}
        with step_check("S48.2 new world gets a different id/seed/terrain and persists its own world metadata"):
            open_world_manager(page)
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

        with step_check("S48.3 reload restores the new world; reset keeps its seed/terrain and stays out of new=1"):
            page.reload()
            ready(page)
            reloaded = page.evaluate("""() => {
              const f = window.__frost;
              return {world: {...f.worldMeta}, terrain: f.grid.map(t => t.type).join('')};
            }""")
            assert reloaded["world"]["id"] == fresh["world"]["id"], reloaded
            assert reloaded["world"]["seed"] == fresh["world"]["seed"], reloaded
            assert reloaded["terrain"] == fresh["terrain"], "reload must restore the saved world's terrain"
            open_world_manager(page)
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
        ctx.close()

        # ---- world_manager.py ----
        ctx, page, errors = new_context_page(b, 1280, 800)
        page.goto(url, wait_until="load", timeout=60000)
        ready(page)
        base = snap(page)

        with step_check("S48.4 manager entry opens the world section in desktop viewport and exposes reset once"):
            assert base["seed"] == 719, base
            page.evaluate("() => { const f = window.__frost; f.resources.wood = 321; f.save(); }")
            open_overview(page)
            assert page.locator("[data-world-manager]").count() == 1, "world manager section missing from overview"
            assert page.evaluate("""() => { const p=document.querySelector('#pagePanel'), m=document.querySelector('[data-world-manager]'); const pr=p.getBoundingClientRect(), mr=m.getBoundingClientRect(); return p.scrollTop>0 && mr.top>=pr.top && mr.top<pr.bottom-10; }"""), "管理世界入口应把世界管理滚入桌面面板视口"
            assert page.locator('[data-action="world:reset"]').count() == 1
            assert page.locator("[data-world-id]").count() == 1, "fresh boot should have one world"

        fresh = {}
        with step_check("S48.5 create a second world from overview; switching back restores its own wood and terrain"):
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
            switch_to_ui(page, base["id"])
            back = snap(page)
            assert back["id"] == base["id"] and back["seed"] == base["seed"], back
            assert back["terrain"] == base["terrain"], "switching worlds must preserve terrain"
            assert back["wood"] == 321, back
            assert back["activeId"] == base["id"], back
            assert len(back["worlds"]) == 2, back["worlds"]

        with step_check("S48.6 switching back to the second world restores 77 wood and survives reload"):
            switch_to_ui(page, fresh["id"])
            again = snap(page)
            assert again["id"] == fresh["id"] and again["seed"] == fresh["seed"], again
            assert again["terrain"] == fresh["terrain"] and again["wood"] == 77, again
            page.reload()
            ready(page)
            reloaded = snap(page)
            assert reloaded["id"] == fresh["id"] and reloaded["wood"] == 77 and reloaded["terrain"] == fresh["terrain"], reloaded
            assert len(reloaded["worlds"]) == 2, reloaded
            assert reloaded["width"] == 22 and reloaded["height"] == 22 and reloaded["tileCount"] == 484, reloaded

        wide = {}
        with step_check("S48.7 UI-created 28x18 world has 504 valid cells and deleting it cleans its archive"):
            open_overview(page)
            page.select_option('[data-world-new-width]', '28')
            page.select_option('[data-world-new-height]', '18')
            with page.expect_navigation():
                page.click('[data-action="world:new"]')
            ready(page)
            wide = snap(page)
            assert wide["width"] == 28 and wide["height"] == 18 and wide["tileCount"] == 504 and wide["coordsOk"], wide
            assert len(wide["worlds"]) == 3, wide["worlds"]
            wide_rec = next(w for w in wide["worlds"] if w["id"] == wide["id"])
            assert wide_rec["width"] == 28 and wide_rec["height"] == 18, wide_rec
            page.evaluate("() => { const f = window.__frost; f.resources.wood = 55; f.save(); }")
            switch_to_ui(page, fresh["id"])
            assert snap(page)["width"] == 22 and snap(page)["height"] == 22 and snap(page)["tileCount"] == 484
            open_overview(page)
            page.click(f'[data-world-id="{wide["id"]}"] [data-action^="world:delete:"]')
            page.wait_for_timeout(180)
            assert page.locator(f'[data-world-id="{wide["id"]}"]').count() == 0
            assert page.evaluate("id => localStorage.getItem('frosthold-world-v1:' + id)", wide["id"]) is None
            assert len(snap(page)["worlds"]) == 2

        with step_check("S48.8 deleting a non-current world removes its row/archive; reset keeps current identity and does not touch the other world"):
            open_overview(page)
            page.click(f'[data-world-id="{base["id"]}"] [data-action^="world:delete:"]')
            page.wait_for_timeout(180)
            assert page.locator(f'[data-world-id="{base["id"]}"]').count() == 0, "deleted world row should disappear"
            after_delete = snap(page)
            assert len(after_delete["worlds"]) == 1 and after_delete["worlds"][0]["id"] == fresh["id"], after_delete
            remaining_archive = page.evaluate("id => localStorage.getItem('frosthold-world-v1:' + id)", base["id"])
            assert remaining_archive is None, "deleted world archive should be removed"
            with page.expect_navigation():
                page.click('[data-action="world:reset"]')
            ready(page)
            reset = snap(page)
            assert reset["id"] == fresh["id"] and reset["seed"] == fresh["seed"], reset
            assert reset["name"] == fresh["name"], reset
            assert reset["terrain"] == fresh["terrain"], reset
            assert reset["wood"] != 77, reset
            assert len(reset["worlds"]) == 1, reset["worlds"]

        with step_check("S48.9 new world created while current world has the challenge task boots free mode (no inherited first30)"):
            open_overview(page)
            page.locator('[data-lesson="enter"]').first.click()
            page.wait_for_timeout(160)
            attached = page.evaluate("() => ({active: window.GameAPI.challenge.active, search: location.search})")
            assert attached["active"] is True, attached
            page.click('#navPages [data-page="overview"]')
            page.wait_for_timeout(150)
            open_overview(page)
            with page.expect_navigation():
                page.click('[data-action="world:new"]')
            ready(page)
            free = page.evaluate("""() => ({
              active: window.GameAPI.challenge.active, search: location.search,
              barHidden: document.getElementById('lessonBar').hidden,
              worlds: window.__frost.listWorlds().worlds.map(w => ({id: w.id, challenge: !!w.challenge})),
            })""")
            assert free["active"] is False, free
            assert "first30" not in free["search"], free
            assert free["barHidden"] is True, free
            assert len(free["worlds"]) == 2, free["worlds"]

        with step_check("S48.10 legacy save with a road inside the hall is loaded with a diagnostic and surfaced in overview"):
            page.evaluate("""() => {
              const f = window.__frost;
              f.save();
              const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
              const hallTile = f.grid.find(t => t.build && t.build.type === 'hall');
              raw.roads = raw.roads || [];
              raw.roads.push([hallTile.x, hallTile.z]);
              localStorage.setItem('frosthold-three-save', JSON.stringify(raw));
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
        ctx.close()
    except ScenarioStepFailed:
        pass

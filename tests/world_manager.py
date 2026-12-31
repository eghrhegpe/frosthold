"""Browser acceptance for multi-world manager: create/archive, list, switch, reload, reset, delete.

Run: python3 tests/world_manager.py
"""
from playwright.sync_api import sync_playwright
import json, pathlib
import harness

server, url = harness.serve("frosthold-threejs.html")


def ready(page):
    page.wait_for_function(
        'window.__frost && window.__frost.worldMeta && document.getElementById("loading").classList.contains("hide")',
        timeout=20000,
    )


def state(page):
    return page.evaluate("""() => {
      const f = window.__frost;
      const reg = JSON.parse(localStorage.getItem('frosthold-worlds-v1') || '{}');
      return {
        world: {...f.worldMeta}, seed: f.worldMeta.seed, search: location.search,
        wood: f.resources.wood, lesson: !!f.lesson, saved: !!localStorage.getItem('frosthold-three-save'),
        registry: reg,
        archives: Object.keys(localStorage).filter(k => k.startsWith('frosthold-world-') && k !== 'frosthold-worlds-v1'),
        panel: document.getElementById('pageContent')?.innerText || '',
        panelOpen: document.getElementById('pagePanel')?.classList.contains('open'),
      };
    }""")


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

        page.evaluate("""() => {
          const f = window.__frost; f.gameSpeed = 0; f.resources.wood = 777; f.save();
        }""")
        first = state(page)
        a_id = first["world"]["id"]
        a_seed = first["seed"]
        assert first["world"]["seed"] == 719 and first["registry"]["activeId"] == a_id, first
        assert len(first["registry"]["worlds"]) == 1 and first["registry"]["worlds"][0]["seed"] == 719, first

        toolbar = page.evaluate("() => ({old: document.querySelectorAll('#buildbar #reset,#buildbar #newWorld,#buildbar #worlds').length, settings: !!document.querySelector('#buildbar #settings')})")
        assert toolbar == {"old": 0, "settings": True}, toolbar
        page.click("#settings")
        page.wait_for_function("document.getElementById('pagePanel').classList.contains('open') && document.getElementById('pageContent').innerText.includes('已保存世界')", timeout=5000)
        panel = state(page)
        assert panel["panelOpen"] and f"种子 {a_seed}" in panel["panel"] and "当前世界" in panel["panel"], panel["panel"]
        pathlib.Path("/tmp/world_manager_list.png").parent.mkdir(parents=True, exist_ok=True)
        page.screenshot(path="/tmp/world_manager_list.png", full_page=False)

        with page.expect_navigation():
            page.click('[data-action="world:new"]')
        ready(page)
        page.evaluate("() => { window.__frost.gameSpeed = 0; }")
        page.evaluate("""() => {
          const f = window.__frost; f.resources.wood = 55; f.attachChallengeTask(); f.save();
        }""")
        second = state(page)
        b_id = second["world"]["id"]
        assert b_id != a_id and second["seed"] != a_seed, second
        assert "new=1" not in second["search"] and f"seed={second['seed']}" in second["search"], second["search"]
        assert len(second["registry"]["worlds"]) == 2 and second["registry"]["activeId"] == b_id, second["registry"]
        assert f"frosthold-world-{a_id}" in second["archives"], second["archives"]
        b_entry = next(w for w in second["registry"]["worlds"] if w["id"] == b_id)
        assert b_entry["challenge"] is True, b_entry

        page.click("#settings")
        page.wait_for_function("document.getElementById('pagePanel').classList.contains('open') && document.getElementById('pageContent').innerText.includes('已保存世界 · 2 个')", timeout=5000)
        list2 = state(page)
        assert f"种子 {a_seed}" in list2["panel"] and f"种子 {second['seed']}" in list2["panel"], list2["panel"]
        assert "五年挑战" in list2["panel"], list2["panel"]
        pathlib.Path("/tmp/world_manager_two.png").exists() and None
        page.screenshot(path="/tmp/world_manager_two.png", full_page=False)

        with page.expect_navigation():
            page.click(f'[data-world-row="{a_id}"] [data-action="world:switch:{a_id}"]')
        ready(page)
        page.evaluate("() => { window.__frost.gameSpeed = 0; }")
        switched = state(page)
        assert switched["world"]["id"] == a_id and switched["seed"] == a_seed, switched
        assert switched["wood"] == 777 and not switched["lesson"], switched
        assert switched["search"] == "", switched["search"]
        assert switched["registry"]["activeId"] == a_id and len(switched["registry"]["worlds"]) == 2, switched["registry"]
        assert switched["saved"] and f"frosthold-world-{b_id}" in switched["archives"], switched["archives"]
        b_entry = next(w for w in switched["registry"]["worlds"] if w["id"] == b_id)
        assert b_entry["challenge"] is True, b_entry

        page.reload()
        ready(page)
        reloaded = state(page)
        assert reloaded["world"]["id"] == a_id and reloaded["seed"] == a_seed and reloaded["wood"] == 777, reloaded
        assert reloaded["registry"]["activeId"] == a_id, reloaded["registry"]

        page.evaluate("() => { const f = window.__frost; f.gameSpeed = 0; f.resources.wood = 123; }")
        page.click("#settings")
        page.wait_for_function("document.getElementById('pagePanel').classList.contains('open') && document.getElementById('pageContent').innerText.includes('已保存世界 · 2 个')", timeout=5000)
        with page.expect_navigation():
            page.click('[data-action="world:reset"]')
        ready(page)
        reset = state(page)
        assert reset["world"]["id"] == a_id and reset["seed"] == a_seed, reset
        assert reset["wood"] != 123 and reset["wood"] != 777, reset["wood"]
        assert len(reset["registry"]["worlds"]) == 2 and reset["registry"]["activeId"] == a_id, reset["registry"]
        assert f"frosthold-world-{b_id}" in reset["archives"], reset["archives"]

        page.click("#settings")
        page.wait_for_function("document.getElementById('pagePanel').classList.contains('open') && document.getElementById('pageContent').innerText.includes('已保存世界 · 2 个')", timeout=5000)
        page.click(f'[data-world-row="{b_id}"] [data-action="world:delete:{b_id}"]')
        page.wait_for_function(f"!document.querySelector('[data-world-row=\"{b_id}\"]') && document.getElementById('pageContent').innerText.includes('已保存世界 · 1 个')", timeout=5000)
        deleted = state(page)
        assert len(deleted["registry"]["worlds"]) == 1 and deleted["registry"]["activeId"] == a_id, deleted["registry"]
        assert f"frosthold-world-{b_id}" not in deleted["archives"], deleted["archives"]
        assert not errors, errors
        print("PASS world_manager: create archives old world, list shows two, switch restores A (777 wood, no challenge), reload stays A, reset reuses id without duplicate, delete inactive B", json.dumps({
            "a": a_id, "b": b_id, "aSeed": a_seed, "bSeed": second["seed"], "resetWood": reset["wood"],
            "worldsFinal": len(deleted["registry"]["worlds"]),
        }, ensure_ascii=False))
        browser.close()
finally:
    server.shutdown()

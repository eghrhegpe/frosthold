"""Capture verification screenshots of the fixed game (desktop + mobile)."""
import sys, pathlib, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from harness import serve, launch

HTML = sys.argv[1] if len(sys.argv) > 1 else "frosthold-threejs.html"
OUT = pathlib.Path(__file__).resolve().parent / "shots"
OUT.mkdir(exist_ok=True)

httpd, url = serve(HTML)
with sync_playwright() as pw:
    # ---------- desktop ----------
    b, ctx = launch(pw, 1280, 800)
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")
    page.wait_for_timeout(1200)
    page.screenshot(path=str(OUT / "01-load.png"))

    # start a house and a watch tower, let the economy run 150s, close panel for a clean world shot
    info = page.evaluate("""() => {
      const F = window.__frost;
      F.resources.wood = 200; F.resources.stone = 80;
      const placed = [];
      for (const [type, x, z] of [['house', 3, 2], ['watch', -3, -2], ['house', -2, 3]]) {
        if (F.canPlace(type, x, z, 0)) { F.placeBuilding(type, x, z, 0); placed.push([type, x, z]); }
      }
      F.fast(150);
      return {placed, snap: F.snapshot()};
    }""")
    print("placed:", info["placed"])
    print("after 150s:", {k: round(v, 1) if isinstance(v, float) else v for k, v in info["snap"]["resources"].items()},
          "pop:", info["snap"]["pop"], "buildings:", [(b["type"], round(b["progress"], 2)) for b in info["snap"]["buildings"]])
    page.evaluate("() => window.__frost.renderPage()")
    page.wait_for_timeout(500)
    page.screenshot(path=str(OUT / "02-overview-after-150s.png"))

    page.click("#pageClose"); page.wait_for_timeout(300)
    page.screenshot(path=str(OUT / "03-world-clean.png"))

    page.click('[data-page="people"]'); page.wait_for_timeout(400)
    page.screenshot(path=str(OUT / "04-people.png"))

    # quarry: queue a rock and let one villager work it, then show the land page
    page.evaluate("""() => {
      const F = window.__frost;
      const rocks = F.grid.filter(t => t.type === 'rock');
      window.__rock = rocks[0] ? [rocks[0].x, rocks[0].z] : null;
      if (rocks[0]) F.excavations.push({key: rocks[0].z * 22 + rocks[0].x, t: rocks[0], progress: 0, workTime: 0, worker: null, stone: 5});
      F.fast(8);
    }""")
    page.click('[data-page="land"]'); page.wait_for_timeout(400)
    page.screenshot(path=str(OUT / "05-land-quarry.png"))
    print("quarry state:", page.evaluate("() => window.__frost.excavations.map(q => ({p: +q.progress.toFixed(2), worker: q.worker ? q.worker.state : null}))"))

    # build page: construction and production management
    page.click('[data-page="build"]'); page.wait_for_timeout(400)
    page.screenshot(path=str(OUT / "08-build-page.png"))
    print("build page:", page.evaluate("""() => {
      const c = document.getElementById('pageContent');
      const t = c ? c.innerText : '';
      const i = t.indexOf('生产建筑管理');
      return {
        title: document.getElementById('pageTitle').textContent,
        listCards: document.querySelectorAll('#pageContent .listCard').length,
        section: i >= 0 ? t.slice(i).split('\\n')[0] : null,
      };
    }"""))

    # raid with a tower: show wolves in the world
    page.click("#pageClose")
    page.evaluate("() => { const F = window.__frost; F.raidTimer = 1; F.fast(4); }")
    page.wait_for_timeout(300)
    page.screenshot(path=str(OUT / "06-raid.png"))
    print("raid active:", page.evaluate("() => ({raid: !!window.__frost.raid, hp: window.__frost.raid && +window.__frost.raid.hp.toFixed(1), effects: window.__frost.effects.length})"))
    page.evaluate("() => { const F = window.__frost; F.fast(10); }")
    print("raid after 10s:", page.evaluate("() => ({raid: !!window.__frost.raid, status: document.getElementById('status').textContent})"))
    print("desktop errors:", errs)
    b.close(); ctx.close()

    # ---------- mobile ----------
    b, ctx = launch(pw, 390, 844)
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.evaluate("() => { window.__frost.gameSpeed = 0; window.__frost.fast(30); }")
    page.click("#pageClose"); page.wait_for_timeout(600)
    page.screenshot(path=str(OUT / "07-mobile.png"))
    # mobile: build bar reachable by horizontal scroll?
    bar = page.evaluate("""() => { const el = document.getElementById('buildbar'); return {scrollW: el.scrollWidth, clientW: el.clientWidth}; }""")
    print("mobile buildbar:", bar, "errors:", errs)
    b.close(); ctx.close()

    # ---------- gather hut (appended after the original eight shots) ----------
    b, ctx = launch(pw, 1280, 800)
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")
    page.wait_for_timeout(1200)

    # same settlement as the desktop shots, then place a gather hut on the first spot the T8.3 rule finds
    gather = page.evaluate("""() => {
      const F = window.__frost;
      F.resources.wood = 200; F.resources.stone = 80;
      for (const [type, x, z] of [['house', 3, 2], ['watch', -3, -2], ['house', -2, 3]]) {
        if (F.canPlace(type, x, z, 0)) F.placeBuilding(type, x, z, 0);
      }
      F.fast(150);
      const forestNear = (x, z) => F.grid.filter(t => t.type === 'forest' && !t.build && Math.hypot(t.wx - x, t.wz - z) <= 4.5).length;
      let spot = null;
      for (const t of F.grid) {
        if (!t.owned || t.type === 'water' || t.build) continue;
        const x = Math.round(t.wx), z = Math.round(t.wz);
        const cells = F.footprintCells('gather', x, z, 0);
        if (!cells.length || cells.some(c => !c || !c.owned || c.type === 'water' || c.build)) continue;
        if (Math.max(...cells.map(c => c.y)) - Math.min(...cells.map(c => c.y)) > 0.42) continue;
        const n = forestNear(x, z);
        if (n >= 3 && F.canPlace('gather', x, z, 0) === true) { spot = {x, z, forest: n}; break; }
      }
      if (!spot || !F.placeBuilding('gather', spot.x, spot.z, 0)) return {spot, placed: false};
      const foodBefore = F.deliveries.food, tBefore = F.gameTime;
      F.fast(120);
      for (let i = 0; i < 1200; i++) {
        const h = F.buildings.find(b => b.type === 'gather');
        const v = F.villagers.find(v => v.job && v.job.type === 'gather');
        if (h && h.progress >= 1 && v && v.state === 'working' && F.deliveries.food > foodBefore) break;
        F.step(0.05);
      }
      const hut = F.buildings.find(b => b.type === 'gather');
      const worker = F.villagers.find(v => v.job && v.job.type === 'gather');
      F.controls.target.set(hut.x + 0.5, 0, hut.z + 1.5);
      F.camera.position.set(hut.x + 15, 15, hut.z - 18);
      F.controls.update();
      return {spot, placed: true, ran: +(F.gameTime - tBefore).toFixed(1), foodDelta: +(F.deliveries.food - foodBefore).toFixed(1),
        hut: {x: hut.x, z: hut.z, progress: hut.progress, active: hut.active, workers: hut.workers.length},
        worker: worker ? {state: worker.state, x: +worker.x.toFixed(2), z: +worker.z.toFixed(2)} : null};
    }""")
    page.click("#pageClose"); page.wait_for_timeout(500)
    page.screenshot(path=str(OUT / "09-gather-hut.png"))
    print("gather hut:", gather)
    print("gather errors:", errs)
    b.close(); ctx.close()
httpd.shutdown()
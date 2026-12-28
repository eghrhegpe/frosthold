"""Playwright harness for the Frosthold three.js prototype.

Usage: python tests/harness.py <html> [--keep]
Serves the html over http, opens it in headless chromium (SwiftShader WebGL),
collects console/page errors and exposes module-scope state through an
injected `window.__frost` hook (only the served copy is instrumented; the
file on disk is never modified).
"""
import sys, os, threading, functools, http.server, socketserver, json, time, pathlib

HOOK = r"""
window.__frost = {
  get resources(){return resources},
  get buildings(){return buildings},
  get villagers(){return villagers},
  get grid(){return grid},
  get treePositions(){return treePositions},
  get removedForest(){return removedForest},
  get clearedRock(){return clearedRock},
  get excavations(){return excavations},
  get deliveries(){return deliveries},
  get mode(){return mode},
  get rotation(){return rotation}, set rotation(v){rotation=v},
  get builderTarget(){return builderTarget}, set builderTarget(v){builderTarget=v},
  get gameSpeed(){return gameSpeed}, set gameSpeed(v){gameSpeed=v},
  get gameTime(){return gameTime},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v},
  get seasonTime(){return seasonTime}, set seasonTime(v){seasonTime=v},
  get SEASON_YIELD(){return SEASON_YIELD},
  get year(){return year},
  get raid(){return raid},
  get raidTimer(){return raidTimer}, set raidTimer(v){raidTimer=v},
  get popTimer(){return popTimer}, set popTimer(v){popTimer=v},
  get effects(){return effects},
  get activePage(){return activePage},
  get preview(){return preview},
  get selected(){return selected},
  get scene(){return scene}, get world(){return world}, get camera(){return camera},
  get renderer(){return renderer}, get controls(){return controls},
  setMode, placeBuilding, canPlace, footprintCells, cellAt, findPath, inspect, renderPage,
  refreshHUD, save, load, makePreview, siteApproach, stockpileApproach, reservedWood,
  moveAlongPath, stepVillagers, stepWorld, nearestJob, sendVillager,
  foodCap, popCap, spawnVillager, getHomeSpots, assignIdle, releaseVillager, clearRaid,
  fast(seconds, dt){dt=dt||0.05;const n=Math.round(seconds/dt);for(let i=0;i<n;i++)stepWorld(dt);return gameTime},
  step(dt){stepWorld(dt||0.05)},
  snapshot(){return {
    t:gameTime, resources:{...resources}, food:resources.food, wood:resources.wood, stone:resources.stone,
    pop:villagers.length, builderTarget, mode, season:seasonIndex, year, raid:!!raid,
    buildings:buildings.map(b=>({type:b.type,x:b.x,z:b.z,rot:b.rot,progress:b.progress,stage:b.stage,
      obstacles:b.obstacles?b.obstacles.length:0,obstacleIndex:b.obstacleIndex||0,
      req:b.materialsRequired,del:b.materialsDelivered,transit:b.materialsInTransit,
      workers:b.workers.length,dworkers:(b.deliveryWorkers||[]).length,active:b.active,staff:b.staffLimit})),
    villagers:villagers.map(v=>({state:v.state,job:v.job?v.job.type||'site':null,carry:v.carry||null,
      x:+v.x.toFixed(2),z:+v.z.toFixed(2),retryAt:v.retryAt||0})),
    removedForest:removedForest.size, clearedRock:clearedRock.size, excavations:excavations.length
  }},
  howMany(predName){return document.querySelectorAll(predName).length}
};
"""

def instrument(html_path):
    html = pathlib.Path(html_path).read_text(encoding="utf-8")
    marker = "</script></body></html>"
    idx = html.rfind(marker)
    assert idx != -1, "end marker not found"
    return html[:idx] + HOOK + html[idx:]

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

def serve(html_path):
    html = instrument(html_path)
    tmpdir = pathlib.Path(html_path).resolve().parent / "_serve"
    tmpdir.mkdir(exist_ok=True)
    name = pathlib.Path(html_path).stem + ".html"
    (tmpdir / name).write_text(html, encoding="utf-8")
    handler = functools.partial(Quiet, directory=str(tmpdir))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{port}/{name}"

def find_chrome():
    root = pathlib.Path(os.environ.get("USERPROFILE", "")) / "AppData/Local/ms-playwright"
    for pat in ["chromium-*/chrome-win64/chrome.exe", "chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe"]:
        hits = sorted(root.glob(pat))
        if hits:
            return str(hits[-1])
    return None

def launch(pw, width=1280, height=800):
    exe = find_chrome()
    browser = pw.chromium.launch(headless=True, executable_path=exe, args=[
        "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
        "--ignore-gpu-blocklist", "--disable-gpu-sandbox",
    ])
    ctx = browser.new_context(viewport={"width": width, "height": height})
    return browser, ctx

if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    html_path = sys.argv[1]
    out_png = sys.argv[2] if len(sys.argv) > 2 else None
    httpd, url = serve(html_path)
    with sync_playwright() as pw:
        browser, ctx = launch(pw)
        page = ctx.new_page()
        logs, errors = [], []
        page.on("console", lambda m: logs.append(f"[{m.type}] {m.text}"))
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url, wait_until="load", timeout=60000)
        try:
            page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
        except Exception as e:
            print("WAIT FAIL:", e)
        page.wait_for_timeout(1500)
        print("URL:", url)
        print("CONSOLE:", json.dumps(logs, ensure_ascii=False, indent=1))
        print("ERRORS:", json.dumps(errors, ensure_ascii=False, indent=1))
        snap = page.evaluate("() => window.__frost ? window.__frost.snapshot() : null")
        print("SNAPSHOT:", json.dumps(snap, ensure_ascii=False, indent=1)[:4000])
        print("FPS:", page.evaluate("() => document.body.dataset.fps || null"))
        if out_png:
            page.screenshot(path=out_png)
            print("screenshot ->", out_png)
        browser.close()
    httpd.shutdown()
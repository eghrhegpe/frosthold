import sys, json, pathlib
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from harness import serve, launch

httpd, url = serve(sys.argv[1])
with sync_playwright() as pw:
    b, ctx = launch(pw)
    page = ctx.new_page()
    page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    out = page.evaluate("""() => {
      const F = window.__frost; const v = F.villagers[0];
      const log = [];
      const snap = () => ({t:+F.gameTime.toFixed(2), state:v.state, x:+v.x.toFixed(4), z:+v.z.toFixed(4), tx:+v.tx.toFixed(2), tz:+v.tz.toFixed(2), pi:v.pathIndex});
      log.push(snap());
      const r1 = F.moveAlongPath(v, 0.05, 1.35);
      log.push({directMove: r1});
      log.push(snap());
      for (let i=0;i<3;i++) { F.stepVillagers(0.05); log.push(snap()); }
      // other villagers
      log.push(F.villagers.map(q => [q.state, +q.x.toFixed(3), +q.z.toFixed(3)]));
      return {log, src: F.moveAlongPath.toString(), sv: F.stepVillagers.toString().slice(0, 900)};
    }""")
    for x in out["log"]: print(x)
    print("SRC moveAlongPath:", out["src"])
    print("SRC stepVillagers head:", out["sv"])
    b.close()
httpd.shutdown()
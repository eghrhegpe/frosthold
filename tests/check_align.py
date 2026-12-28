"""Verify that each building's visual mesh is centred on the tiles it occupies.

Run: python tests/check_align.py frosthold-threejs.html
"""
import sys, json
from playwright.sync_api import sync_playwright
import harness

JS = r"""
() => {
  const F = window.__frost;
  F.gameSpeed = 0;
  const out = [];
  function measure(b, note) {
    const cells = F.footprintCells(b.type, b.x, b.z, b.rot).filter(Boolean);
    const cx = cells.reduce((s, t) => s + t.wx, 0) / cells.length;
    const cz = cells.reduce((s, t) => s + t.wz, 0) / cells.length;
    const dx = +(b.mesh.position.x - cx).toFixed(3), dz = +(b.mesh.position.z - cz).toFixed(3);
    let sdx = null, sdz = null;
    if (b.site) { sdx = +(b.site.position.x - cx).toFixed(3); sdz = +(b.site.position.z - cz).toFixed(3); }
    return { type: b.type, x: b.x, z: b.z, rot: b.rot, n: cells.length, dx, dz, sdx, sdz, note: note || '' };
  }
  for (const b of F.buildings) out.push(measure(b, 'starter'));
  for (const type of ['farm', 'house', 'watch', 'lumber']) {
    F.resources.wood = 999; F.resources.stone = 999;
    let placed = null;
    outer: for (let rot = 0; rot < 4 && !placed; rot++) {
      for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) {
        if (F.canPlace(type, x, z, rot)) { if (F.placeBuilding(type, x, z, rot, true)) { placed = F.buildings[F.buildings.length - 1]; break outer; } }
      }
    }
    if (!placed) { out.push({ type, skipped: true }); continue; }
    out.push(measure(placed, 'placed'));
    F.inspect(placed);
    for (let i = 0; i < 4; i++) {
      document.getElementById('rotateInspect').click();
      out.push(measure(placed, 'after rotate click ' + (i + 1)));
    }
  }
  return out;
}
"""

if __name__ == "__main__":
    html = sys.argv[1]
    httpd, url = harness.serve(html)
    with sync_playwright() as pw:
        browser, ctx = harness.launch(pw, 1280, 800)
        page = ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto(url, wait_until="load", timeout=60000)
        page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
        page.wait_for_timeout(800)
        rows = page.evaluate(JS)
        bad = 0; n = 0
        for r in rows:
            if r.get("skipped"):
                print("SKIP", r); continue
            n += 1
            ok = abs(r["dx"]) < 0.01 and abs(r["dz"]) < 0.01 and (r["sdx"] is None or (abs(r["sdx"]) < 0.01 and abs(r["sdz"]) < 0.01))
            if not ok: bad += 1
            print(("PASS" if ok else "FAIL"), json.dumps(r, ensure_ascii=False))
        print("ALIGN SUMMARY:", n - bad, "ok,", bad, "bad, pageerrors:", errs[:2])
        browser.close()
    httpd.shutdown()
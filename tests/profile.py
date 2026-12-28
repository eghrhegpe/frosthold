"""Profile the game: JS simulation cost, HUD cost, and GPU-side (draw call / triangle) load.

Run: python tests/profile.py frosthold-threejs.html
Headless Chromium uses SwiftShader (CPU rasteriser), so wall-clock FPS here is NOT a GPU
measurement; it is only useful for before/after comparison on the same machine.
renderer.info numbers (draw calls, triangles, geometries, programs) are hardware independent.
"""
import sys, json
from playwright.sync_api import sync_playwright
import harness

JS = r"""
async () => {
  const F = window.__frost;
  F.gameSpeed = 0;
  const r = F.renderer, sc = F.scene;
  // let some villagers work, place two buildings so the scene is in a realistic state
  F.resources.wood = 400; F.resources.stone = 200;
  F.placeBuilding('house', 3, 2, 0, true);
  F.placeBuilding('watch', -3, -2, 0, true);
  F.fast(60);
  await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
  r.render(sc, F.camera);
  const info = { calls: r.info.render.calls, triangles: r.info.render.triangles, points: r.info.render.points,
                 lines: r.info.render.lines, geometries: r.info.memory.geometries, textures: r.info.memory.textures,
                 programs: r.info.programs ? r.info.programs.length : null };
  let meshes = 0, instanced = 0, lines = 0, groups = 0, mats = new Set(), geos = new Set(), lightCasters = 0;
  sc.traverse(o => {
    if (o.isInstancedMesh) { instanced++; meshes++; mat(o); }
    else if (o.isMesh) { meshes++; mat(o); }
    else if (o.isLine) lines++;
    else if (o.isGroup) groups++;
    if (o.castShadow) lightCasters++;
    function mat(o) { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { mats.add(m.uuid); if (o.geometry) geos.add(o.geometry.uuid); }); }
  });
  // pure JS simulation cost: 20 s of sim (400 steps of 50 ms) with 2 buildings still under construction
  const t0 = performance.now(); F.fast(20); const simMs = performance.now() - t0;
  // refreshHUD cost alone
  const t1 = performance.now(); for (let i = 0; i < 200; i++) F.refreshHUD(); const hudMs = performance.now() - t1;
  // raw render cost (CPU side submit + swiftshader raster)
  const t2 = performance.now(); for (let i = 0; i < 5; i++) r.render(sc, F.camera); const renderMs = (performance.now() - t2) / 5;
  // rAF frame pacing over ~2 s (gameSpeed 1)
  F.gameSpeed = 1;
  const frames = await new Promise(res => { let n = 0; const s = performance.now(); function f() { n++; if (performance.now() - s < 2000) requestAnimationFrame(f); else res(n); } requestAnimationFrame(f); });
  F.gameSpeed = 0;
  return {
    info, counts: { meshes, instanced, lines, groups, materials: mats.size, geometriesUsed: geos.size, castShadowObjects: lightCasters },
    ms: { simPerStep: +(simMs / 400).toFixed(4), hudPerCall: +(hudMs / 200).toFixed(4), renderCall: +renderMs.toFixed(2), rafFps: +(frames / 2).toFixed(1) },
    villagers: F.villagers.length, buildings: F.buildings.length,
  };
}
"""

PROBE_JS = r"""
() => {
  const F = window.__frost;
  F.gameSpeed = 0;
  const r = F.renderer, sc = F.scene, cam = F.camera;
  const STEPS = 40, DT = 0.05;                 // 2 s of game time per sampling window
  const TARGET = 30, MAX_SPAWNS = 40;
  // fresh render, then read draw calls with the original opening-scene villager count
  r.render(sc, cam);
  const before = { villagers: F.villagers.length, calls: r.info.render.calls, triangles: r.info.render.triangles };
  // baseline sim cost with the original villagers (opening scene)
  let t0 = performance.now();
  for (let i = 0; i < STEPS; i++) F.stepWorld(DT);
  const baseMs = performance.now() - t0;
  // grow the village via spawnVillager(); judge progress by actual villagers.length
  let attempts = 0, added = 0, spawnError = null;
  while (F.villagers.length < TARGET && attempts < MAX_SPAWNS) {
    const n0 = F.villagers.length;
    attempts++;
    try { F.spawnVillager(); } catch (e) { spawnError = String(e && e.message || e); break; }
    if (F.villagers.length > n0) added += F.villagers.length - n0;
    // no growth on this call (no free spot): loop retries, bounded by MAX_SPAWNS
  }
  // render again and read draw calls with the grown village
  r.render(sc, cam);
  const after = { villagers: F.villagers.length, calls: r.info.render.calls, triangles: r.info.render.triangles };
  // sim cost after the added villagers
  t0 = performance.now();
  for (let i = 0; i < STEPS; i++) F.stepWorld(DT);
  const postMs = performance.now() - t0;
  return {
    before, after, added, attempts, spawnError, steps: STEPS,
    perAdded: added > 0 ? +((after.calls - before.calls) / added).toFixed(2) : null,
    baseMs, postMs, basePerStep: +(baseMs / STEPS).toFixed(4), postPerStep: +(postMs / STEPS).toFixed(4),
  };
}
"""

MEMORY_JS = r"""
() => {
  const F = window.__frost;
  const r = F.renderer, sc = F.scene, w = F.world;
  const mem = r.info.memory || {};
  return {
    geometries: mem.geometries ?? null,
    textures: mem.textures ?? null,
    programs: r.info.programs ? r.info.programs.length : null,
    sceneChildren: sc && sc.children ? sc.children.length : null,
    worldChildren: w && w.children ? w.children.length : null,
  };
}
"""


def format_memory_probe(m):
    parts = [f"geometries={m['geometries']}", f"textures={m['textures']}"]
    if m["programs"] is not None:
        parts.append(f"programs={m['programs']}")
    parts.append(f"sceneChildren={m['sceneChildren']}")
    parts.append(f"worldChildren={m['worldChildren']}")
    return "memory probe: " + " ".join(parts)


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
        out = page.evaluate(JS)
        print(json.dumps(out, ensure_ascii=False, indent=1))
        print(format_memory_probe(page.evaluate(MEMORY_JS)))
        probe = page.evaluate(PROBE_JS)
        b, a = probe["before"], probe["after"]
        per = "n/a" if probe["perAdded"] is None else f"+{probe['perAdded']:.1f}"
        print(f"villagers draw-call probe: {b['villagers']} villagers -> {b['calls']} calls; "
              f"{a['villagers']} villagers -> {a['calls']} calls; per added villager: {per} calls; total after: {a['calls']}")
        print(f"villagers step probe: {probe['steps']} x 0.05s sim: {probe['basePerStep']} ms/step ({b['villagers']}v) -> "
              f"{probe['postPerStep']} ms/step ({a['villagers']}v); triangles {b['triangles']} -> {a['triangles']}; "
              f"spawn attempts {probe['attempts']}, added {probe['added']}"
              + (f", spawnError {probe['spawnError']}" if probe["spawnError"] else ""))
        print("pageerrors:", errs[:3])
        browser.close()
    httpd.shutdown()
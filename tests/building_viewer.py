#!/usr/bin/env python3
"""独立建筑预览器（building-viewer.html）的冒烟测试与截图工具。

用法：
  node tools/build-viewer.mjs                 # 先生成 building-viewer.html
  python3 tests/building_viewer.py            # 冒烟：所有注册建筑都能渲染、无报错、能导出 PNG
  python3 tests/building_viewer.py --shot house out.png [--variant stone] [--rot 1] [--progress 1] [--season winter] [--transparent] [--w 900 --h 700]

预览器是纯 three.js 页面（不含模拟/HUD），three 走 tests/vendor 本地副本离线运行。
--transparent 时调用页面 __viewer.exportPNG() 保存带 alpha 的透明底 PNG。
"""
import argparse, functools, http.server, json, pathlib, shutil, socketserver, sys, threading

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
VENDOR = HERE / "vendor"
CDN_THREE = "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js"
CDN_ADDONS = "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/"

sys.path.insert(0, str(HERE))
from harness import launch  # noqa: E402  （复用统一的无头 Chromium 启动与跨 worktree 浏览器锁）
from playwright.sync_api import sync_playwright  # noqa: E402


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve_viewer(html_path):
    html = pathlib.Path(html_path).read_text(encoding="utf-8")
    html = html.replace(CDN_THREE, "/__vendor/three.module.js").replace(CDN_ADDONS, "/__vendor/addons/")
    if "</body>" in html:
        html = html.replace("</body>", '<script>window.__viewerInjected=1</script></body>', 1)
    tmp = ROOT / "_serve_viewer"
    tmp.mkdir(exist_ok=True)
    if VENDOR.is_dir():
        shutil.copytree(VENDOR, tmp / "__vendor", dirs_exist_ok=True)
    (tmp / "building-viewer.html").write_text(html, encoding="utf-8")
    handler = functools.partial(_Quiet, directory=str(tmp))
    class _S(socketserver.ThreadingTCPServer):
        allow_reuse_address = True
        daemon_threads = True
    httpd = _S(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/building-viewer.html"


def open_viewer(ctx, url, w=900, h=700):
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console:" + m.text) if m.type == "error" else None)
    page.set_viewport_size({"width": w, "height": h})
    page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function("() => window.__viewer && window.__viewer.ready", timeout=30000)
    page.wait_for_timeout(150)
    return page, errors


def shot(args):
    html = ROOT / "building-viewer.html"
    httpd, url = serve_viewer(html)
    q = ["type=" + args.shot, "ui=0"]
    if args.variant: q.append("variant=" + args.variant)
    if args.rot: q.append("rot=" + str(args.rot))
    if args.progress is not None: q.append("progress=" + str(args.progress))
    if args.season: q.append("season=" + args.season)
    if args.transparent: q.append("bg=transparent&outline=0")
    with sync_playwright() as pw:
        b, ctx = launch(pw, args.w, args.h)
        page, errors = open_viewer(ctx, url + "?" + "&".join(q), args.w, args.h)
        page.wait_for_timeout(250)
        if args.transparent:
            data_url = page.evaluate("() => window.__viewer.exportPNG()")
            import base64
            out = pathlib.Path(args.out); out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(base64.b64decode(data_url.split(",", 1)[1]))
        else:
            page.screenshot(path=args.out)
        st = page.evaluate("() => window.__viewer.getState()")
        print(json.dumps({"out": args.out, "state": st, "errors": errors}, ensure_ascii=False))
        b.close()
    httpd.shutdown()
    if errors: sys.exit(1)


def check_upgrade_prototypes(page):
    prototypes = [("mill", "twinMillstones"), ("bakery", "coveredPrep"), ("market", "coveredStalls"),
                  ("woodcutter", "dryingRack"), ("tailor", "displayBay"), ("lumber", "seedlingYard"),
                  ("fisher", "netShelter"), ("gather", "sortingShelf"),
                  ("mine", "bracedShaft"), ("stonePit", "derrickYard"),
                  ("tradingPost", "coveredDock"), ("hunter", "hideFrame"),
                  ("lumber", "timberCollect"), ("granary", "millLoading")]
    failures = []
    for type_, variant in prototypes:
        page.locator("#selType").select_option(type_)
        factory = page.evaluate("() => window.__viewer.structure()")
        page.locator("#selVariant").select_option(variant)
        result = page.evaluate("""({type, variant}) => {
          const v = window.__viewer;
          const footprint = v.def(type);
          const meta = v.variants(type).find(m => m.key === variant);
          const registered = (meta?.prototype === true || meta?.upgradeOnly === true) && v.getState().variant === variant;
          const complete = v.structure();
          const limit = [], accessErrors = [];
          const expected = variant === 'timberCollect'
            ? [[.5,-1.5,'input','forest-intake'], [.5,1.5,'output','road-pickup']]
            : variant === 'millLoading' ? [[-.5,1.5,'input,output','mill-landing']] : [];
          const close = (a,b) => Math.abs(a-b) < 1e-5;
          for (let rot = 0; rot < 4; rot++) {
            v.set({rot});
            const {meshes, origin} = v.geometry({world:true});
            const [w, d] = rot % 2 ? [footprint.d, footprint.w] : [footprint.w, footprint.d];
            const markers = v.accessMarkers();
            if (markers.length !== expected.length) accessErrors.push(`count/${rot}`);
            for (const [x,z,roles,part] of expected) {
              const [u,t] = [[x,z],[z,-x],[-x,-z],[-z,x]][rot];
              const marker = markers.find(m=>m.x===x && m.z===z && m.roles.join(',')===roles);
              if (!marker || !close(marker.world.x,origin.x+u) || !close(marker.world.z,origin.z+t))
                accessErrors.push(`${part}/marker/${rot}`);
              // The physical landing sits under that face, while its external access tile stays separate.
              const local = v.geometry().meshes.find(m=>m.role===part)?.tris.flatMap(q=>[q.slice(0,3),q.slice(3,6),q.slice(6,9)]) ?? [];
              const xs = local.map(p=>p[0]), zs = local.map(p=>p[2]);
              if (!local.length || Math.min(...xs)>x || Math.max(...xs)<x || !zs.some(c=>c*Math.sign(z)>.88))
                accessErrors.push(`${part}/landing/${rot}`);
            }
            for (const {role, tris} of meshes) {
              // 面包房保留现有模型；只审新增备料构件，不改原版的屋檐与门边麻袋。
              if (variant === 'coveredPrep' && role !== 'coveredPrep') continue;
              for (const t of tris) for (let i = 0; i < 9; i += 3) {
                if (Math.abs(t[i] - origin.x) > w / 2 + .001 || Math.abs(t[i + 2] - origin.z) > d / 2 + .001)
                  limit.push(rot);
              }
            }
          }
          v.set({progress:.3});
          const staged = v.getState().stats.roofHidden > 0;
          v.set({rot:0, progress:1, variant:'', season:'spring'});
          const restored = v.structure();
          if (v.accessMarkers().length) accessErrors.push('base-marker-leak');
          if (variant === 'millLoading') {
            v.set({variant:'raised'});
            if (v.accessMarkers().length || v.getState().variant!=='raised' || v.structure().size.y<=restored.size.y)
              accessErrors.push('raised-granary-changed');
            v.set({variant:''});
          }
          return { registered, complete, overflow:[...new Set(limit)], staged, restored, accessErrors };
        }""", {"type": type_, "variant": variant})
        ok = (result["registered"] and result["complete"]["triangles"] > 0
              and result["complete"]["triangles"] != factory["triangles"] and not result["overflow"]
              and result["staged"] and result["restored"]["triangles"] == factory["triangles"]
              and not result["accessErrors"])
        print(f"  {'PASS' if ok else 'FAIL'} prototype {type_}/{variant}: "
              f"{result['complete']['triangles']} tris, overflow rotations={result['overflow']}, access={result['accessErrors']}")
        if not ok:
            failures.append(type_ + "/" + variant)
    # URL entry, not just the dropdown; unrelated variants must not leak when switching buildings.
    page.goto(page.url.split("?")[0] + "?type=market&variant=coveredStalls")
    page.wait_for_function("() => window.__viewer?.ready")
    if page.locator("#selVariant").input_value() != "coveredStalls":
        failures.append("prototype-url")
    page.locator("#selType").select_option("house")
    if page.locator("#selVariant").input_value():
        failures.append("prototype-type-switch")
    return failures


def check_apartment_study(page):
    study = json.loads((ROOT / 'tools/building-viewer/apartment-study.json').read_text(encoding='utf-8'))
    failures = []
    if (page.locator('#selVariant').input_value() != 'service'
            or not page.locator('[data-rot="2"]').evaluate('(e) => e.classList.contains("on")')):
        failures.append('apartment-url')
    page.locator('#selType').select_option('house')
    if (page.locator('#selVariant').input_value() or page.locator('#accessLegend').is_visible()
            or page.evaluate('() => window.__viewer.accessMarkers().length')):
        failures.append('apartment-type-switch')
    page.locator('#selType').select_option('apartment')
    ids = [row['id'] for row in study['variants']]
    if (page.locator('#selVariant option').evaluate_all('(opts) => opts.map(o => o.value)') != ids
            or page.locator('#selVariant').input_value() != 'single'
            or not page.locator('#accessLegend').is_visible()
            or f"假设床位 {study['beds']}" not in page.locator('#stats').inner_text()):
        failures.append('apartment-controls')
    outcomes = page.evaluate("""study => {
      const v = window.__viewer;
      const def = v.def('apartment');
      const failures = [];
      if (!def.prototype || def.w !== study.w || def.d !== study.d || def.beds !== study.beds)
        failures.push('preview-definition');
      const close = (a, b) => Math.abs(a - b) < 1e-5;
      const xy = (x, z, rot) => [[x,z], [z,-x], [-x,-z], [-z,x]][rot];
      let size, baseline;
      const checks = [];
      for (const { id, accessPoints } of study.variants) {
        v.set({ type:'apartment', variant:id, rot:0, progress:1, season:'spring', access:true });
        const found = v.variants('apartment').find(m => m.key === id);
        const structure = v.structure();
        if (!found?.prototype || structure.triangles === 0) failures.push(`${id}/variant`);
        if (!baseline) baseline = structure;
        if (!size) size = structure.size;
        if (!['x', 'y', 'z'].every(k => close(size[k], structure.size[k]))) failures.push(`${id}/envelope`);
        const local = v.geometry();
        const roles = new Set(local.meshes.map(m => m.role));
        for (const role of ['plinth', 'frame', 'stair', 'storey-beam', 'roof', 'front-door'])
          if (!roles.has(role)) failures.push(`${id}/missing-${role}`);
        if (['service-bay','firewood','supply-sack'].some(role => roles.has(role) !== (id === 'service')))
          failures.push(`${id}/rear-shed`);
        const beamYs = new Set(local.meshes.filter(m => m.role === 'storey-beam').flatMap(m => m.tris.flatMap(t => [t[1], t[4], t[7]])));
        if (beamYs.size !== 6) failures.push(`${id}/storeys`);
        for (let rot = 0; rot < 4; rot++) {
          v.set({rot});
          const { meshes, origin } = v.geometry({world:true});
          const [w, d] = rot % 2 ? [def.d, def.w] : [def.w, def.d];
          if (meshes.some(({tris}) => tris.some(t => [0,3,6].some(i =>
              Math.abs(t[i] - origin.x) > w / 2 + .001 || Math.abs(t[i + 2] - origin.z) > d / 2 + .001))))
            failures.push(`${id}/bounds/r${rot}`);
          const drawn = v.accessMarkers();
          if (drawn.length !== accessPoints.length) failures.push(`${id}/marker-count/r${rot}`);
          for (const p of accessPoints) {
            const m = drawn.find(m => m.x === p.x && m.z === p.z);
            const [x, z] = xy(p.x, p.z, rot);
            if (!m?.visible || m.roles.join() !== p.roles.join() || m.penalty !== p.penalty ||
                !close(m.world.x, origin.x + x) || !close(m.world.z, origin.z + z))
              failures.push(`${id}/marker-${p.x},${p.z}/r${rot}`);
          }
        }
        v.set({progress:.3});
        if (v.getState().stats.roofHidden <= 0) failures.push(`${id}/roof-stage`);
        checks.push({id, triangles:structure.triangles});
      }
      v.set({variant:'single', progress:1, rot:0});
      if (JSON.stringify(v.structure()) !== JSON.stringify(baseline) || v.accessMarkers().length !== 1)
        failures.push('single/restored');
      const before = v.structure();
      v.set({access:false});
      if (v.accessMarkers().some(m => m.visible) || JSON.stringify(v.structure()) !== JSON.stringify(before))
        failures.push('access/hidden');
      v.set({access:true});
      return {checks, failures};
    }""", study)
    failures.extend(outcomes['failures'])
    print(f"  {'PASS' if not failures else 'FAIL'} apartment (geometry + access markers, four rotations): {outcomes['checks']}")
    return failures


def smoke(args):
    html = ROOT / "building-viewer.html"
    if not html.is_file():
        print("FATAL: building-viewer.html 不存在，先运行 node tools/build-viewer.mjs"); sys.exit(2)
    httpd, url = serve_viewer(html)
    failures = []
    with sync_playwright() as pw:
        b, ctx = launch(pw, 900, 700)
        page, errors = open_viewer(ctx, url + '?type=apartment&variant=service&rot=2')
        failures.extend(check_apartment_study(page))
        types = page.evaluate("() => window.__viewer.types")
        print("types:", len(types), types)
        for t in types:
            page.evaluate("(t) => window.__viewer.set({type:t, variant:'', rot:0, progress:1, season:'spring', grid:true, ground:true, outline:true}, true)", t)
            page.wait_for_timeout(40)
            st = page.evaluate("() => window.__viewer.getState()")
            ok = st["stats"]["triangles"] > 0 and st["stats"]["meshes"] > 0 and st["type"] == t
            print(f"  {'PASS' if ok else 'FAIL'} {t:14s} tris={st['stats']['triangles']:6d} meshes={st['stats']['meshes']:3d} calls={st['render']['calls']:3d}")
            if not ok: failures.append(t)
        # 变体由注册表驱动：house 至少列出 stone，下拉里能看到「石基住宅」
        vars_house = page.evaluate("() => window.__viewer.variants('house')")
        var_ok = any(v.get("key") == "stone" and v.get("label") == "石基住宅" for v in vars_house)
        print("variants(house):", "PASS" if var_ok else "FAIL", vars_house)
        if not var_ok: failures.append("variants")
        vars_well = page.evaluate("() => window.__viewer.variants('well')")
        well_ok = any(v.get("key") == "cistern" and v.get("label") == "蓄水井" and v.get("upgradeOnly") for v in vars_well)
        print("variants(well):", "PASS" if well_ok else "FAIL", vars_well)
        if not well_ok: failures.append("variants-well")
        # 分料架已进入正式游戏，预览器应直接使用正式变体，不再重复登记预制。
        vars_smithy = page.evaluate("() => window.__viewer.variants('blacksmith')")
        smithy_ok = sum(v.get("key") == "sortingRack" for v in vars_smithy) == 1 and any(
            v.get("key") == "sortingRack" and v.get("upgradeOnly") and not v.get("prototype") for v in vars_smithy)
        print("variants(blacksmith):", "PASS" if smithy_ok else "FAIL", vars_smithy)
        if not smithy_ok: failures.append("variants-blacksmith")
        # 变体 + 进度阶段 + 透明导出
        page.evaluate("() => window.__viewer.set({type:'house', variant:'stone', rot:1, progress:1, season:'winter'}, true)")
        st_stone = page.evaluate("() => window.__viewer.getState()")
        page.evaluate("() => window.__viewer.set({type:'house', variant:'', progress:0.3})")
        st_low = page.evaluate("() => window.__viewer.getState()")
        png = page.evaluate("() => window.__viewer.exportPNG()")
        ok = st_stone["stats"]["triangles"] > 0 and png.startswith("data:image/png;base64,") and len(png) > 2000
        print("variant/export:", "PASS" if ok else "FAIL", len(png), "low-progress roofHidden=", st_low["stats"]["roofHidden"])
        if not ok: failures.append("variant-export")
        page.evaluate("() => window.__viewer.set({progress:1, rot:0, season:'spring'})")
        failures.extend(check_upgrade_prototypes(page))
        if errors:
            print("page errors:", errors); failures.append("pageerror")
        b.close()
    httpd.shutdown()
    print("VIEWER SMOKE:", "PASS" if not failures else f"FAIL {failures}")
    sys.exit(0 if not failures else 1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--shot", metavar="TYPE", help="截图单个建筑")
    ap.add_argument("out", nargs="?")
    ap.add_argument("--variant", default="")
    ap.add_argument("--rot", type=int, default=0)
    ap.add_argument("--progress", type=float, default=None)
    ap.add_argument("--season", default="spring")
    ap.add_argument("--transparent", action="store_true")
    ap.add_argument("--w", type=int, default=900)
    ap.add_argument("--h", type=int, default=700)
    a = ap.parse_args()
    if a.shot:
        shot(a)
    else:
        smoke(a)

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
    prototypes = {"mill": "twinMillstones", "bakery": "coveredPrep", "market": "coveredStalls",
                  "woodcutter": "dryingRack",
                  "tailor": "displayBay", "lumber": "seedlingYard",
                  "fisher": "netShelter", "gather": "sortingShelf",
                  "mine": "bracedShaft", "stonePit": "derrickYard",
                  "tradingPost": "coveredDock", "hunter": "hideFrame"}
    failures = []
    for type_, variant in prototypes.items():
        page.locator("#selType").select_option(type_)
        factory = page.evaluate("() => window.__viewer.structure()")
        page.locator("#selVariant").select_option(variant)
        result = page.evaluate("""({type, variant}) => {
          const v = window.__viewer;
          const footprint = v.def(type);
          const meta = v.variants(type).find(m => m.key === variant);
          const registered = meta?.prototype === true && v.getState().variant === variant;
          const complete = v.structure();
          const limit = [];
          for (let rot = 0; rot < 4; rot++) {
            v.set({rot});
            const {meshes, origin} = v.geometry({world:true});
            const [w, d] = rot % 2 ? [footprint.d, footprint.w] : [footprint.w, footprint.d];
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
          return { registered, complete, overflow:[...new Set(limit)], staged, restored:v.structure() };
        }""", {"type": type_, "variant": variant})
        ok = (result["registered"] and result["complete"]["triangles"] > 0
              and result["complete"]["triangles"] != factory["triangles"] and not result["overflow"]
              and result["staged"] and result["restored"]["triangles"] == factory["triangles"])
        print(f"  {'PASS' if ok else 'FAIL'} prototype {type_}/{variant}: "
              f"{result['complete']['triangles']} tris, overflow rotations={result['overflow']}")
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


def smoke(args):
    html = ROOT / "building-viewer.html"
    if not html.is_file():
        print("FATAL: building-viewer.html 不存在，先运行 node tools/build-viewer.mjs"); sys.exit(2)
    httpd, url = serve_viewer(html)
    failures = []
    with sync_playwright() as pw:
        b, ctx = launch(pw, 900, 700)
        page, errors = open_viewer(ctx, url)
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

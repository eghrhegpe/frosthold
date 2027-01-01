"""S44: 触屏端连片耕地确认后仍保留 plot 放置模式与下一次预览（真实 touch 事件）。"""
import pathlib
from audit import check, open_game, launch

ROOT = pathlib.Path(__file__).resolve().parents[2]


def main(pw, url):
    print("\n=== S44 mobile touch: buildArea confirm keeps plot mode and next preview ===")
    b, _ = launch(pw)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=11")
    cdp = ctx.new_cdp_session(page)

    def touch(kind, *pts):
        cdp.send("Input.dispatchTouchEvent", dict(type=kind, touchPoints=[dict(x=x, y=y, id=i) for i, (x, y) in enumerate(pts)]))

    def center(selector):
        return page.locator(selector).evaluate("""el => {
          const r = el.getBoundingClientRect();
          return [r.left + r.width / 2, r.top + r.height / 2];
        }""")

    def tap(selector):
        x, y = center(selector)
        touch("touchStart", (x, y)); touch("touchEnd")

    def state():
        return page.evaluate("""() => ({
          mode: window.__frost.mode,
          preview: window.__frost.preview ? {visible: !!window.__frost.preview.visible} : null,
          status: document.getElementById('status')?.textContent || '',
          confirmEnabled: !document.getElementById('mobileConfirm').disabled,
          plots: window.__frost.buildings.filter(b => b.type === 'plot' && b.progress === 0).map(b => [b.x, b.z]),
          log: (window.__apiLog || []).splice(0),
          pageOpen: document.getElementById('pagePanel').classList.contains('open'),
        })""")

    def project_tile(x, z):
        return page.evaluate("""([x, z]) => {
          const F = window.__frost, V = F.camera.position.constructor;
          const tile = F.grid.find(t => t && Math.round(t.wx) === x && Math.round(t.wz) === z);
          const r = F.renderer.domElement.getBoundingClientRect();
          const v = new V(tile.wx, tile.y, tile.wz).project(F.camera);
          return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
        }""", [x, z])

    page.evaluate("""() => {
      const F = window.__frost; F.gameSpeed = 0;
      F.controls.target.set(1.0, 0, 4.6);
      F.camera.position.set(1.0, 18, 4.6 + 16);
      F.controls.update();
      window.__apiLog = [];
      const orig = window.GameAPI.execute;
      window.GameAPI.execute = function(action) {
        window.__apiLog.push(action && action.type);
        return orig.apply(this, arguments);
      };
    }""")
    if page.locator('#pageClose').is_visible():
        tap('#pageClose'); page.wait_for_timeout(150)
    tap('#navPages [data-page="build"]'); page.wait_for_timeout(250)
    if page.locator('[data-category="fields"]').count():
        tap('[data-category="fields"]'); page.wait_for_timeout(200)
    tap('[data-build-card="plot"]'); page.wait_for_timeout(250)
    st0 = state()
    check("S44.1 触屏点击建造卡片进入 plot 模式并收起页面", st0["mode"] == "plot" and not st0["pageOpen"], st0)

    before = page.evaluate("() => window.__frost.buildings.filter(b => b.type === 'plot' && b.progress === 0).length")
    p1, p2 = project_tile(0, 4), project_tile(1, 5)
    touch("touchStart", tuple(p1)); touch("touchEnd")
    page.wait_for_timeout(150)
    touch("touchStart", tuple(p2)); touch("touchEnd")
    page.wait_for_timeout(200)
    st1 = state()
    check("S44.2 触屏点选两角后出现矩形预览与确认按钮，尚未提交",
          st1["mode"] == "plot" and st1["confirmEnabled"] and "2×2" in st1["status"] and "可建 4 格" in st1["status"]
          and "拖边角调整，拖内部移动" in st1["status"]
          and page.evaluate("() => window.__frost.buildings.filter(b => b.type === 'plot' && b.progress === 0).length") == before,
          {"status": st1["status"], "confirm": st1["confirmEnabled"], "log": st1["log"]})

    tap('#mobileConfirm'); page.wait_for_timeout(300)
    st2 = state()
    check("S44.3 触屏确认经 buildArea 一次建出 4 格并提示可继续选址",
          st2["log"] == ["buildArea"] and len(st2["plots"]) == before + 4 and "已划定 4 格耕地，跳过 0 格" in st2["status"] and "可继续选址" in st2["status"],
          {"log": st2["log"], "plots": len(st2["plots"]), "status": st2["status"]})
    check("S44.4 触屏批量确认后仍保持 plot 模式且确认键复位为禁用",
          st2["mode"] == "plot" and not st2["confirmEnabled"], {"mode": st2["mode"], "confirm": st2["confirmEnabled"]})

    p3 = project_tile(3, 4)
    touch("touchStart", tuple(p3)); touch("touchEnd")
    page.wait_for_timeout(200)
    st3 = state()
    check("S44.5 触屏确认后再次点地图立即恢复下一次放置预览",
          st3["mode"] == "plot" and st3["confirmEnabled"] and "可建 1 格" in st3["status"] and "点另一角或拖圆环" in st3["status"],
          {"mode": st3["mode"], "confirm": st3["confirmEnabled"], "status": st3["status"]})

    tap('#mobileConfirm'); page.wait_for_timeout(300)
    st4 = state()
    check("S44.6 触屏可继续确认建成下一格且仍停留在 plot 模式",
          st4["log"] == ["buildArea"] and len(st4["plots"]) == before + 5 and st4["mode"] == "plot" and "可继续选址" in st4["status"],
          {"log": st4["log"], "plots": len(st4["plots"]), "mode": st4["mode"], "status": st4["status"]})
    check("S44.7 触屏无页面错误", len(errs) == 0, errs[:3])
    ctx.close()


scenario = main

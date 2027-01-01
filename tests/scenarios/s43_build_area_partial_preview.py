"""S43: 连片耕地部分合法/全红格时的预览、跳过提示与放置模式保留。"""
import pathlib
from audit import check, open_game, launch

ROOT = pathlib.Path(__file__).resolve().parents[2]


def choose_plot(page):
    if page.locator('#pagePanel').is_visible() and page.locator('#pagePanel').evaluate("el => el.classList.contains('open')"):
        pass
    page.click('[data-page="build"]')
    page.wait_for_timeout(150)
    cat = page.locator('[data-category="fields"]')
    if cat.count():
        cat.click(); page.wait_for_timeout(100)
    page.locator('[data-build-card="plot"]').click()
    page.wait_for_timeout(150)
    if page.locator('#pageClose').is_visible():
        page.click('#pageClose'); page.wait_for_timeout(120)


def project_tile(page, x, z):
    return page.evaluate("""([x, z]) => {
      const F = window.__frost, V = F.camera.position.constructor;
      const tile = F.grid.find(t => t && Math.round(t.wx) === x && Math.round(t.wz) === z);
      if (!tile) throw new Error('tile not found ' + x + ',' + z);
      const r = F.renderer.domElement.getBoundingClientRect();
      const v = new V(tile.wx, tile.y, tile.wz).project(F.camera);
      return {sx: r.left + (v.x + 1) / 2 * r.width, sy: r.top + (1 - v.y) / 2 * r.height};
    }""", [x, z])


def drag(page, a, b, inspect_before_release=False):
    pa, pb = project_tile(page, *a), project_tile(page, *b)
    page.mouse.move(pa["sx"], pa["sy"]); page.mouse.down()
    page.mouse.move((pa["sx"] + pb["sx"]) / 2, (pa["sy"] + pb["sy"]) / 2, steps=5)
    page.mouse.move(pb["sx"], pb["sy"], steps=5)
    page.wait_for_timeout(150)
    mid = page.evaluate("""() => ({
      mode: window.__frost.mode,
      active: [...document.querySelectorAll('[data-build].active')].map(b => b.dataset.build),
      status: document.getElementById('status')?.textContent || '',
      plots: window.__frost.buildings.filter(b => b.type === 'plot').map(b => [b.x, b.z]),
    })""") if inspect_before_release else None
    page.mouse.up(); page.wait_for_timeout(300)
    after = page.evaluate("""() => ({
      mode: window.__frost.mode,
      active: [...document.querySelectorAll('[data-build].active')].map(b => b.dataset.build),
      status: document.getElementById('status')?.textContent || '',
      plots: window.__frost.buildings.filter(b => b.type === 'plot').map(b => [b.x, b.z]),
      log: window.__apiLog.splice(0),
    })""")
    return mid, after


def plot_set(plots):
    return {(int(x), int(z)) for x, z in plots}


def main(pw, url):
    print("\n=== S43 buildArea partial / all-red rectangle keeps preview semantics ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=11")
    if page.locator('#pageClose').is_visible():
        page.click('#pageClose'); page.wait_for_timeout(100)
    page.evaluate("""() => {
      window.__frost.gameSpeed = 0;
      const F = window.__frost;
      F.controls.target.set(1.0, 0, 4.6);
      F.camera.position.set(1.0 + 3.5, 8.5, 4.6 + 6.5);
      F.controls.update();
      window.__apiLog = [];
      const orig = window.GameAPI.execute;
      window.GameAPI.execute = function(action) {
        window.__apiLog.push(action && action.type);
        return orig.apply(this, arguments);
      };
    }""")
    page.wait_for_timeout(300)
    choose_plot(page)
    base = plot_set(page.evaluate("() => window.__frost.buildings.filter(b => b.type === 'plot').map(b => [b.x, b.z])"))
    check("S43.1 进入 plot 模式", page.evaluate("() => window.__frost.mode") == "plot")

    # 先建 2×2： (0,4)-(1,5)
    mid, first = drag(page, (0, 4), (1, 5), True)
    first_new = plot_set(first["plots"]) - base
    check("S43.2 首个 2×2 矩形建出 4 格并保留模式", len(first_new) == 4 and first["mode"] == "plot" and "buildArea" in first["log"],
          {"new": sorted(first_new), "log": first["log"], "status": first["status"]})

    # 重叠矩形：3×2 中有 2 格已占用 -> 可建 4、跳过 2
    mid2, second = drag(page, (1, 4), (2, 6), True)
    second_new = plot_set(second["plots"]) - plot_set(first["plots"])
    check("S43.3 含已占用格时预览显示可建 4 格·跳过 2 格",
          "可建 4 格" in mid2["status"] and "跳过 2 格" in mid2["status"] and "松开确认" in mid2["status"],
          mid2["status"])
    check("S43.4 部分合法矩形释放后只建 4 格并提示跳过 2 格",
          sorted(second_new) == [(1, 6), (2, 4), (2, 5), (2, 6)] and "已划定 4 格耕地，跳过 2 格。" in second["status"] and second["log"] == ["buildArea"],
          {"new": sorted(second_new), "status": second["status"], "log": second["log"]})
    check("S43.5 部分跳过提交后仍停留 plot 模式且卡片激活",
          second["mode"] == "plot" and "plot" in second["active"],
          {"mode": second["mode"], "active": second["active"]})

    # 全红格矩形：再次拖 (0,4)-(1,5) -> 4 格全部已占用
    mid3, third = drag(page, (0, 4), (1, 5), True)
    check("S43.6 全红格矩形预览显示可建 0 格并提示避开红格",
          "可建 0 格" in mid3["status"] and "跳过 4 格" in mid3["status"] and "请避开红格" in mid3["status"],
          mid3["status"])
    check("S43.7 全红格释放不调用 GameAPI、不新增建筑且提示 0 格",
          third["log"] == [] and plot_set(third["plots"]) == plot_set(second["plots"]) and "已划定 0 格耕地，跳过 4 格。" in third["status"],
          {"log": third["log"], "status": third["status"], "plots": len(third["plots"])})
    check("S43.8 全红格失败后仍保留 plot 模式与卡片激活",
          third["mode"] == "plot" and "plot" in third["active"],
          {"mode": third["mode"], "active": third["active"]})

    # 之后继续拖单格仍可预览并提交
    mid4, fourth = drag(page, (3, 4), (3, 4), True)
    fourth_new = plot_set(fourth["plots"]) - plot_set(third["plots"])
    check("S43.9 全红格之后再次拖拽仍显示预览并可正常建成 1 格",
          "可建 1 格" in mid4["status"] and fourth_new == {(3, 4)} and fourth["log"] == ["buildArea"] and fourth["mode"] == "plot",
          {"mid": mid4["status"], "new": sorted(fourth_new), "log": fourth["log"], "mode": fourth["mode"]})
    check("S43.10 浏览器无页面错误", len(errs) == 0, errs[:3])
    b.close(); ctx.close()


scenario = main

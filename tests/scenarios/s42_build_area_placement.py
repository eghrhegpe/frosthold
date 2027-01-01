"""S42: 连片耕地走 GameAPI buildArea，批量提交后仍保留放置模式与下一次预览。

验证：
- 真实浏览器从建造卡片进入 plot 模式，鼠标拖出矩形提交；浏览器只调用 buildArea（不再逐格 build）；
- 提交后 mode / 激活卡片仍为 plot，下一次拖拽仍显示矩形预览与可建格数，再提交第二块；
- 单座建筑（gather）放下后仍停留在 gather 放置模式，鼠标移到下一个位置时建筑预览重新可见；
- 浏览器动作序列与 CLI buildarea/build 的完整 observe 投影和原生存档一致。
"""
from audit import (check, open_game, launch, cli_run, cli_json, stable_json, json_value_diff,
                   capture_browser_state, normalize_saved, cli_replay_save,
                   choose_build_card, project_tile, visible_site, install_api_call_log,
                   api_call_log, placement_state)


def main(pw, url):
    print("\n=== S42 buildArea batch plots: real drag, placement mode and preview stay active ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=11")
    if page.locator('#pageClose').is_visible():
        page.click('#pageClose'); page.wait_for_timeout(120)
    t0 = page.evaluate("() => { window.__frost.gameSpeed = 0; return window.GameAPI.observe().time; }")

    # 把相机对准 (0,4)-(4,6) 的空白区并记录投影
    page.evaluate("""() => {
      const F = window.__frost;
      F.controls.target.set(1.0, 0, 4.2);
      F.camera.position.set(1.0 + 3.5, 8.5, 4.2 + 6.5);
      F.controls.update();
    }""")
    install_api_call_log(page)
    page.wait_for_timeout(300)

    before_plots = page.evaluate("() => window.__frost.buildings.filter(b => b.type === 'plot').length")
    choose_build_card(page, "plot", "fields")
    if page.locator('#pageClose').is_visible():
        page.click('#pageClose'); page.wait_for_timeout(120)
    st_mode = placement_state(page)
    check("S42.1 建造卡片进入 plot 放置模式并激活卡片", st_mode["mode"] == "plot" and "plot" in st_mode["active"], st_mode)

    p1 = project_tile(page, 0, 4)
    p2 = project_tile(page, 2, 6)
    page.mouse.move(p1["sx"], p1["sy"])
    page.mouse.down()
    page.mouse.move((p1["sx"] + p2["sx"]) / 2, (p1["sy"] + p2["sy"]) / 2, steps=6)
    page.mouse.move(p2["sx"], p2["sy"], steps=6)
    page.wait_for_timeout(150)
    mid = placement_state(page)
    check("S42.2 拖拽过程中显示矩形预览与可建格数提示",
          "可建 9 格" in mid["status"] and "松开确认" in mid["status"], mid["status"])
    page.mouse.up()
    page.wait_for_timeout(300)
    after = placement_state(page)
    log1 = api_call_log(page)
    old_plots = {tuple(y) for y in st_mode["plots"]}
    new_cells = sorted([(int(x[0]), int(x[1])) for x in after["plots"] if (int(x[0]), int(x[1])) not in old_plots])
    check("S42.3 矩形释放经 buildArea 一次建出 9 格耕地（未逐格调用 build）",
          len(new_cells) == 9 and "buildArea" in log1 and "build" not in log1,
          {"newCells": new_cells, "log": log1, "status": after["status"]})
    check("S42.4 批量放下后仍停留在 plot 放置模式且卡片保持激活",
          after["mode"] == "plot" and "plot" in after["active"],
          {"mode": after["mode"], "active": after["active"]})

    # 同模式继续拖第二块：先看预览，再松开提交
    p3 = project_tile(page, 3, 4)
    p4 = project_tile(page, 4, 5)
    page.mouse.move(p3["sx"], p3["sy"])
    page.mouse.down()
    page.mouse.move((p3["sx"] + p4["sx"]) / 2, (p3["sy"] + p4["sy"]) / 2, steps=5)
    page.mouse.move(p4["sx"], p4["sy"], steps=5)
    page.wait_for_timeout(150)
    preview2 = placement_state(page)
    check("S42.5 第一次批量提交后下一次拖拽仍显示放置预览",
          preview2["mode"] == "plot" and "可建 4 格" in preview2["status"] and "松开确认" in preview2["status"],
          preview2["status"])
    page.mouse.up()
    page.wait_for_timeout(300)
    after2 = placement_state(page)
    log2 = api_call_log(page)
    old_plots2 = {(int(y[0]), int(y[1])) for y in after["plots"]}
    new_cells2 = sorted([(int(x[0]), int(x[1])) for x in after2["plots"] if (int(x[0]), int(x[1])) not in old_plots2])
    check("S42.6 第二次预览提交同样经 buildArea 建成 4 格且模式保留",
          sorted(new_cells2) == [(3, 4), (3, 5), (4, 4), (4, 5)] and "buildArea" in log2 and after2["mode"] == "plot",
          {"newCells": new_cells2, "log": log2, "mode": after2["mode"]})

    # 单座建筑：放下采集小屋后模式保留、鼠标移到下一位置预览重新出现
    page.evaluate("""() => {
      const F = window.__frost;
      F.controls.target.set(0, 0, 0);
      F.camera.position.set(...(typeof CAMERA_HOME !== 'undefined' ? CAMERA_HOME : [14, 16, 18]));
      F.controls.update();
    }""")
    page.wait_for_timeout(300)
    spot = visible_site(page, "gather")
    choose_build_card(page, "gather", "forest")
    if page.locator('#pageClose').is_visible():
        page.click('#pageClose'); page.wait_for_timeout(120)
    page.mouse.click(spot["sx"], spot["sy"])
    page.wait_for_timeout(300)
    built = page.evaluate("""() => {
      const b = window.__frost.buildings.filter(b => b.type === 'gather').at(-1);
      return b ? {id:b.id, x:b.x, z:b.z, rot:b.rot} : null;
    }""")
    log3 = api_call_log(page)
    gather_state = placement_state(page)
    check("S42.7 单座建筑由真实地图点击经 build 建成", built and "build" in log3, {"built": built, "log": log3})
    check("S42.8 放下建筑后仍停留在 gather 放置模式且卡片保持激活",
          gather_state["mode"] == "gather" and "gather" in gather_state["active"],
          {"mode": gather_state["mode"], "active": gather_state["active"]})

    # 鼠标移到另一个可见合法选址位置（不按键）后，建筑预览应重新可见且无选址问题
    other = None
    for cand in page.evaluate("""() => {
      const F = window.__frost, r = F.renderer.domElement.getBoundingClientRect(), V = F.camera.position.constructor;
      return window.GameAPI.sites('gather', 16).map(([x, z, rot]) => {
        const v = new V(x, 0, z).project(F.camera);
        return {x, z, rot, sx: r.left + (v.x + 1) / 2 * r.width, sy: r.top + (1 - v.y) / 2 * r.height};
      }).filter(s => s.sx > 440 && s.sx < 1230 && s.sy > 175 && s.sy < 685 && Math.hypot(s.sx - 0, s.sy - 0) > 0);
    }"""):
        if built and (cand["x"], cand["z"]) != (built["x"], built["z"]):
            other = cand; break
    if other:
        page.mouse.move(other["sx"], other["sy"], steps=5)
        page.wait_for_timeout(200)
    moved = placement_state(page)
    check("S42.9 建筑放下后鼠标移到下一位置，建筑预览重新可见且模式仍保留",
          other is not None and moved["mode"] == "gather" and moved["preview"] and moved["preview"]["visible"] and not moved["preview"]["issue"],
          {"spot": other, "mode": moved["mode"], "preview": moved["preview"]})
    page.mouse.click(other["sx"], other["sy"]) if other else None
    page.wait_for_timeout(250)
    second = page.evaluate("""() => window.__frost.buildings.filter(b => b.type === 'gather').map(b => ({id:b.id,x:b.x,z:b.z}))""")
    check("S42.10 保留放置功能可直接继续放下第二座采集小屋",
          len(second) >= 2 and placement_state(page)["mode"] == "gather", second[-2:])
    api_call_log(page)

    browser = capture_browser_state(page)

    # CLI 走同一动作序列（buildarea + build）
    f = "/tmp/s42-cli.json"
    cli_run("--file", f, "reset")
    cli_json("--file", f, "init", "--seed=11")
    if t0 > 1e-9:
        cli_json("--file", f, "advance", f"{t0:.2f}")
    r1 = cli_json("--file", f, "buildarea", "plot", "0", "4", "2", "6", "0")
    r2 = cli_json("--file", f, "buildarea", "plot", "3", "4", "4", "5", "0")
    r3 = cli_json("--file", f, "build", "gather", str(built["x"]), str(built["z"]), str(built["rot"]))
    r4 = cli_json("--file", f, "build", "gather", str(second[-1]["x"]), str(second[-1]["z"]), str(built["rot"]))
    check("S42.11 CLI buildarea 成功数与浏览器一致（9 + 4 格）",
          (r1["result"]["succeeded"], r2["result"]["succeeded"]) == (9, 4),
          {"first": r1["result"]["succeeded"], "second": r2["result"]["succeeded"], "gathers": [r3["result"]["buildingId"], r4["result"]["buildingId"]]})
    cli_obs = cli_json("--file", f, "observe")["observation"]
    same_obs = stable_json(cli_obs) == stable_json(browser["obs"])
    obs_diff = json_value_diff(browser["obs"], cli_obs, "browser", "cli")
    check("S42.12 浏览器真实拖拽/点击动作与 CLI buildarea/build 的完整 observe 投影一致", same_obs,
          {"browserTime": browser["obs"]["time"], "cliTime": cli_obs["time"], "diff": obs_diff[:2]})

    cli_saved = cli_replay_save(f)
    bs, cs = normalize_saved(browser["saved"]), normalize_saved(cli_saved)
    same_save = stable_json(cs) == stable_json(bs)
    save_diff = [d["key"] for d in json_value_diff(bs, cs, "browser", "cli")]
    check("S42.13 浏览器真实动作与 CLI 原生存档一致（忽略 savedAt/world.id）", same_save, {"diffKeys": save_diff[:5]})
    check("S42.14 浏览器无页面错误", len(errs) == 0, errs[:3])
    b.close(); ctx.close()


scenario = main

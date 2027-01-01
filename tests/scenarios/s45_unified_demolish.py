"""S45: 规划页统一拆除——框选同时拆道路/桥，受保护建筑被明确跳过。"""
import pathlib
from audit import check, open_game, launch

SHOTS = pathlib.Path(__file__).resolve().parent.parent / "shots"
SHOT = SHOTS / "s45-demolish.png"
SHOT_PANEL = SHOTS / "s45-demolish-panel.png"


def project_cell(page, tx, tz):
    return page.evaluate("""([tx, tz]) => {
      const F = window.__frost, t = F.grid[tz * F.worldMeta.width + tx];
      const r = F.renderer.domElement.getBoundingClientRect(), V = F.camera.position.constructor;
      const p = new V(t.wx, t.y, t.wz).project(F.camera);
      return {sx: r.left + (p.x + 1) / 2 * r.width, sy: r.top + (1 - p.y) / 2 * r.height};
    }""", [tx, tz])


def scenario(pw, url):
    print("\n=== S45 unified demolish: plan drag removes roads, protected buildings are skipped ===")
    SHOTS.mkdir(exist_ok=True)
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=719")
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")

    pair = page.evaluate(r"""() => {
      const F = window.__frost, W = F.worldMeta.width;
      for (const t of F.grid) {
        if (!t.road || t.build || t.type === 'water' || t.bridge) continue;
        const nb = [[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dz]) => F.grid[(t.z+dz)*W + t.x+dx])
          .find(n => n && n.road && !n.build && n.type !== 'water' && !n.bridge);
        if (!nb) continue;
        const cx = (t.wx + nb.wx) / 2, cz = (t.wz + nb.wz) / 2;
        F.controls.target.set(cx, 0, cz);
        F.camera.position.set(cx + 4, 9, cz + 6);
        F.controls.update();
        return {a:[t.x,t.z], b:[nb.x,nb.z], before:F.resources.wood};
      }
      return null;
    }""")
    page.wait_for_timeout(300)
    page.click('#navPages [data-page="land"]')
    page.wait_for_timeout(250)
    page.screenshot(path=str(SHOT_PANEL))
    page.click('#pageContent [data-open-build-group="land"]')
    page.wait_for_timeout(250)
    land_text = page.text_content("#pageContent")
    mode_btn = page.locator('#pageContent [data-build-card="demolish"]')
    entered = mode_btn.count() == 1
    if entered:
        mode_btn.click()
        page.wait_for_timeout(200)
    state = page.evaluate("() => ({mode: window.__frost.mode, status: document.getElementById('status').textContent || ''})")
    check("S45.1 土地页跳转到唯一的土地工具分类，点击拆除后进入 demolish 规划模式",
          entered and SHOT_PANEL.is_file() and "土地工具" in land_text and state["mode"] == "demolish" and "拆除" in state["status"], {"state": state})

    if pair:
        p1 = project_cell(page, *pair["a"])
        p2 = project_cell(page, *pair["b"])
        page.mouse.move(p1["sx"], p1["sy"])
        page.mouse.down()
        page.mouse.move((p1["sx"] + p2["sx"]) / 2, (p1["sy"] + p2["sy"]) / 2, steps=5)
        page.mouse.move(p2["sx"], p2["sy"], steps=5)
        page.wait_for_timeout(200)
        mid = page.evaluate("() => document.getElementById('status').textContent || ''")
        page.screenshot(path=str(SHOT))
        page.mouse.up()
        page.wait_for_timeout(350)
        road_state = page.evaluate("() => ({wood: window.__frost.resources.wood, status: document.getElementById('status').textContent || '', mode: window.__frost.mode})")
    else:
        road_state = {"wood": 0, "status": "", "mode": ""}
    elsewhere = page.evaluate(r"""() => {
      const F = window.__frost;
      const hall = F.buildings.find(b => b.type === 'hall');
      const tile = hall && F.grid.find(t => t.build === hall);
      return tile ? [tile.x, tile.z] : null;
    }""")
    page.evaluate("""() => {
      const F = window.__frost;
      F.controls.target.set(0, 0, 0);
      F.camera.position.set(10, 16, 18);
      F.controls.update();
    }""")
    page.wait_for_timeout(250)
    if elsewhere:
        ph = project_cell(page, *elsewhere)
        page.mouse.click(ph["sx"], ph["sy"])
        page.wait_for_timeout(300)
    after = page.evaluate(r"""() => {
      const F = window.__frost, W = F.worldMeta.width;
      const hall = F.buildings.find(b => b.type === 'hall');
      return {wood:F.resources.wood, hallStill:!!hall, hallTiles:hall?F.grid.filter(t=>t.build===hall).length:0,
        status:document.getElementById('status').textContent||'', mode:F.mode};
    }""")
    check("S45.2 真实鼠标拖拽预览并拆除 2 格道路，回收 2 木材",
          pair is not None and "拆道路/桥 2 格" in mid and "松开执行" in mid and SHOT.is_file()
          and road_state.get("mode") == "demolish" and road_state.get("wood") == pair["before"] + 2
          and "拆除 2 格道路/桥梁（回收 2 木材）" in road_state.get("status", ""),
          {"pair": pair, "mid": mid, "road_state": road_state})
    check("S45.3 框选议事厅被明确拒绝：建筑保留、提示不能拆除、木材不变",
          elsewhere is not None and after.get("hallStill") and after.get("hallTiles", 0) >= 1
          and after.get("wood") == road_state.get("wood") and "议事厅不能拆除" in after.get("status", ""), after)
    check("S45.4 统一拆除浏览器流程无页面错误", len(errs) == 0, {"errs": errs[:3]})
    b.close(); ctx.close()

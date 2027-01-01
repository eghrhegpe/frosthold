"""S39: 桥梁（P3）——道路跨水架桥、渲染、通行与存档，以及旧档穿水道路诊断。"""
import pathlib
from audit import check, open_game, launch

SHOT = pathlib.Path(__file__).resolve().parent.parent / "shots" / "s39-bridge.png"


def scenario(pw, url):
    print("\n=== S39 bridges (P3): road crosses water as bridge ===")
    SHOT.parent.mkdir(exist_ok=True)
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=719")
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")
    res = page.evaluate(r"""() => {
      const F = window.__frost;
      const triple = () => {
        for (const w of F.grid) {
          if (w.type !== 'water' || w.road) continue;
          const ns = [[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dz]) => {
            const x = w.x + dx, z = w.z + dz;
            return x >= 0 && z >= 0 && x < F.worldMeta.width && z < F.worldMeta.height ? F.grid[z*F.worldMeta.width + x] : null;
          }).filter(t => t && t.type !== 'water' && !t.build && !t.road && F.roadLand(t));
          if (ns.length >= 2) return {w, a: ns[0], b: ns[1]};
        }
        return null;
      };
      const tri = triple();
      const path = tri ? [tri.a, tri.w, tri.b] : [];
      F.resources.wood = 60;
      const quote = F.roadQuote(path);
      const prices = {land: F.roadPriceWood(false), bridge: F.roadPriceWood(true)};
      const cost = prices.bridge + 2 * prices.land;
      const before = F.resources.wood;
      const ok = F.pave(path, true);
      const after = F.resources.wood;
      const lw = tri.w;
      const walkPath = F.findPath(lw.wx, lw.wz, tri.a.wx, tri.a.wz);
      const startsOnBridge = walkPath.length >= 2 && Math.abs(walkPath[0].x - lw.wx) < 1e-6 && Math.abs(walkPath[0].z - lw.wz) < 1e-6;
      const tsnap = F.p2.runtimeSnapshot().tiles.nonDefault.find(t => t.x === lw.x && t.z === lw.z);
      F.save();
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      const saved = Array.isArray(raw.bridges) && raw.bridges.some(([x,z]) => x === lw.x && z === lw.z);
      const loadedOk = F.load();
      const lw2 = F.grid[lw.z*F.worldMeta.width + lw.x];
      const afterLoad = {ok: loadedOk, road: lw2.road, bridge: lw2.bridge,
        mesh: !!lw2.roadMesh && lw2.roadMesh.userData && lw2.roadMesh.userData.bridge === true,
        diag: F.spatialDiagnostics.count, wood: F.resources.wood};
      // 聚焦桥面，便于视觉审查桥面与四角桩是否清楚可辨。
      F.controls.target.set(lw.wx, 0, lw.wz);
      F.camera.position.set(lw.wx + 3.5, 9, lw.wz + 9);
      F.controls.update();
      return {tri: {x: lw.x, z: lw.z, wx: lw.wx, wz: lw.wz},
        quote: {wood: quote.wood, bridges: quote.bridges, fresh: quote.fresh.length, why: quote.why},
        prices, cost, ok, before, after, startsOnBridge,
        tile: {road: lw.road, bridge: lw.bridge, mesh: !!lw.roadMesh && lw.roadMesh.userData && lw.roadMesh.userData.bridge === true},
        tsnap: tsnap && {road: tsnap.road, bridge: tsnap.bridge, type: tsnap.type}, saved, afterLoad};
    }""")
    check("S39.1 桥梁报价与铺设：按当前材料价格收桥面与陆地格木材；桥面生成桥网格并可寻路走上桥面",
          res["quote"]["why"] == "" and res["quote"]["bridges"] == 1 and res["quote"]["fresh"] == 3
          and res["quote"]["wood"] == res["cost"] and res["ok"] is True and res["before"] == 60 and res["after"] == 60 - res["cost"]
          and res["tile"]["road"] and res["tile"]["bridge"] and res["tile"]["mesh"] and res["startsOnBridge"],
          res)
    check("S39.2 运行时快照与存读档保留桥面：snapshot 标 bridge，存档写 bridges，读档后桥网格仍在且无空间冲突",
          res["tsnap"] and res["tsnap"]["road"] and res["tsnap"]["bridge"] and res["saved"]
          and res["afterLoad"]["ok"] and res["afterLoad"]["road"] and res["afterLoad"]["bridge"]
          and res["afterLoad"]["mesh"] and res["afterLoad"]["diag"] == 0 and res["afterLoad"]["wood"] == 60 - res["cost"],
          {"tsnap": res["tsnap"], "saved": res["saved"], "afterLoad": res["afterLoad"]})

    # 土地快捷面板（含铺路入口）需告知玩家跨水架桥成本；关闭面板后截取桥面实际画面。
    page.click('#navPages [data-page="land"]')
    page.wait_for_timeout(250)
    road_entries = page.locator('#pageContent [data-quick="road"], #pageContent [data-mode="road"], #pageContent [data-build-card="road"]').count()
    if road_entries == 0:
        opener = page.locator('#pageContent [data-open-build-group="land"]')
        if opener.count():
            opener.first.click(); page.wait_for_timeout(220)
        road_entries = page.locator('#pageContent [data-quick="road"], #pageContent [data-mode="road"], #pageContent [data-build-card="road"]').count()
    quick = page.locator('#pageContent [data-quick="road"]')
    if quick.count():
        quick.first.click(); page.wait_for_timeout(250)
    land_text = page.text_content("#pageContent")
    bridge_cost_text = f"{res['prices']['bridge']} 木材"
    check("S39.3 土地面板道路说明告知当前跨水架桥成本且保留铺路入口",
          "跨水架桥" in land_text and bridge_cost_text in land_text and road_entries >= 1,
          {"hasBridgeCost": "跨水架桥" in land_text and bridge_cost_text in land_text, "roadEntry": road_entries})
    page.click("#pageClose")
    page.wait_for_timeout(350)
    page.screenshot(path=str(SHOT))
    check("S39.4 浏览器无页面错误且已输出桥面截图", len(errs) == 0 and SHOT.is_file(), {"errs": errs[:3], "shot": str(SHOT)})
    b.close(); ctx.close()

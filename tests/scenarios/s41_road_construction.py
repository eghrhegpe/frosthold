"""S41: 道路施工实体化——真实铺路入口先留下工地，居民到场施工后成为可通行道路与存档状态。"""
import pathlib
from audit import check, open_game, launch

SHOTS = pathlib.Path(__file__).resolve().parent.parent / "shots"
SHOT_SITE = SHOTS / "s41-road-site.png"
SHOT_WORK = SHOTS / "s41-road-work.png"
SHOT_DONE = SHOTS / "s41-road-done.png"
SHOT_CANCEL = SHOTS / "s41-road-cancel.png"


def scenario(pw, url):
    print("\n=== S41 road construction: paved tiles are built by villagers ===")
    SHOTS.mkdir(exist_ok=True)
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=719")
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")
    planned = page.evaluate(r"""() => {
      const F = window.__frost, W = F.worldMeta.width;
      let a = null, b = null;
      for (const t of F.grid) {
        if (a || !F.roadLand(t) || t.road || t.build || t.type === 'forest') continue;
        const nb = [[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dz]) => F.grid[(t.z+dz)*W + t.x+dx])
          .find(n => n && F.roadLand(n) && !n.road && !n.build && n.type === 'grass');
        if (nb && t.x !== Math.floor(W/2)) { a = t; b = nb; break; }
      }
      if (!a || !b) return {ok:false};
      const tileCost = F.roadPriceWood(false);
      F.resources.wood = 80;
      const before = F.resources.wood;
      const ok = F.pave([a, b]);
      const snap = F.p2.runtimeSnapshot().tiles.nonDefault;
      const ts = snap.find(t => t.x === a.x && t.z === a.z);
      const cx = (a.wx + b.wx) / 2, cz = (a.wz + b.wz) / 2;
      F.controls.target.set(cx, 0, cz);
      F.camera.position.set(cx + 4, 8, cz + 8);
      F.controls.update();
      return {ok, tileCost, before, after: F.resources.wood, jobs: F.roadJobs.length,
        a:{x:a.x,z:a.z,wx:a.wx,wz:a.wz,site:a.roadSite,road:a.road,siteMesh:!!a.roadSiteMesh,roadMesh:!!a.roadMesh,block:F.spaceCompatReason('building',a)},
        tsnap: ts ? {roadSite:!!ts.roadSite, road:!!ts.road} : null};
    }""")
    page.wait_for_timeout(350)
    page.screenshot(path=str(SHOT_SITE))
    check("S41.1 真实铺路先扣木材并生成施工任务：格上只有工地底盘、无道路网格，建筑放置被在建道路阻挡，运行时快照标 roadSite",
          planned.get("ok") is True and planned["after"] == planned["before"] - 2 * planned["tileCost"] and planned["jobs"] == 2
          and planned["a"]["site"] and not planned["a"]["road"] and planned["a"]["siteMesh"]
          and not planned["a"]["roadMesh"] and "在建道路" in planned["a"]["block"]
          and planned["tsnap"] and planned["tsnap"]["roadSite"] and not planned["tsnap"]["road"]
          and SHOT_SITE.is_file(), planned)

    working = page.evaluate(r"""() => {
      const F = window.__frost;
      let sawWorking = false, sawTravel = false;
      for (let i = 0; i < 1600; i++) {
        F.step(0.05);
        if (F.villagers.some(v => v.state === 'workingRoad')) sawWorking = true;
        if (F.villagers.some(v => v.state === 'toRoad')) sawTravel = true;
        if (sawWorking && F.roadJobs.some(j => j.progress > 0)) break;
      }
      const worker = F.villagers.find(v => v.state === 'workingRoad');
      return {sawWorking, sawTravel, worker: worker ? {x:worker.x,z:worker.z,tx:worker.job?.x,tz:worker.job?.z} : null,
        progress: F.roadJobs.map(j => j.progress)};
    }""")
    page.wait_for_timeout(300)
    page.screenshot(path=str(SHOT_WORK))
    check("S41.2 空闲居民先走到工地旁再进入铺路施工状态，任务进度开始增长",
          working["sawWorking"] and working["worker"] is not None
          and max(working["progress"] or [0]) > 0 and SHOT_WORK.is_file(), working)

    done = page.evaluate(r"""() => {
      const F = window.__frost;
      const target = F.grid.find(t => t.roadSite);
      const tx = target ? target.x : null, tz = target ? target.z : null;
      F.fast(120);
      const a = tx === null ? null : F.grid[tz * F.worldMeta.width + tx];
      const roads = F.grid.filter(t => t.road && !t.bridge).length;
      const pending = F.roadJobs.length;
      F.save();
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save') || '{}');
      const loadedOk = F.load();
      return {pending, roads, a: a ? {road:a.road, site:a.roadSite, mesh:!!a.roadMesh, siteMesh:!!a.roadSiteMesh, bridge:a.bridge} : null,
        emptyJobsSaved: ('roadJobs' in raw), loadedOk, diag: F.spatialDiagnostics.count};
    }""")
    page.wait_for_timeout(350)
    page.screenshot(path=str(SHOT_DONE))
    check("S41.3 施工完成后计划格变为真实道路并移除工地底盘，任务清空，存档不写空 roadJobs 字段，读档无冲突",
          done["pending"] == 0 and done["a"] and done["a"]["road"] and not done["a"]["site"]
          and done["a"]["mesh"] and not done["a"]["siteMesh"] and not done["a"]["bridge"]
          and not done["emptyJobsSaved"] and done["loadedOk"] and done["diag"] == 0
          and SHOT_DONE.is_file(), done)
    opened = page.evaluate(r"""() => {
      const F = window.__frost, W = F.worldMeta.width;
      let t = null;
      for (const c of F.grid) {
        if (!F.roadLand(c) || c.type !== 'grass' || c.road || c.build || c.roadSite || c.roadSiteMesh) continue;
        const idx = c.z * W + c.x;
        const tree = F.treePositions ? F.treePositions.some(p => p.cell === idx && (!F.removedForest.has(p.id) || F.saplings.has(p.id))) : false;
        if (!tree) { t = c; break; }
      }
      if (!t) return {ok:false};
      F.resources.wood = 60;
      const tileCost = F.roadPriceWood(false);
      const ok = F.pave([t]);
      return {ok, tileCost, x:t.x, z:t.z, jobs:F.roadJobs.length, wood:F.resources.wood};
    }""")
    page.click('#navPages [data-page="land"]')
    page.wait_for_timeout(250)
    page.click('#pageContent [data-quick="road"]')
    page.wait_for_timeout(300)
    land_pending = page.text_content("#pageContent")
    cancel_buttons = page.locator('#pageContent [data-cancel-road]').count()
    page.screenshot(path=str(SHOT_CANCEL))
    page.locator('#pageContent [data-cancel-road]').first.click()
    page.wait_for_timeout(250)
    cancelled = page.evaluate(r"""() => {
      const F = window.__frost, t = F.grid[%d*F.worldMeta.width+%d];
      return {jobs:F.roadJobs.length, wood:F.resources.wood, site:t.roadSite, road:t.road, siteMesh:!!t.roadSiteMesh,
        stillButtoned: document.querySelectorAll('#pageContent [data-cancel-road]').length};
    }""" % (opened.get("z", 0), opened.get("x", 0)))
    tc = opened.get("tileCost", 0)
    refund_text = f"退 {tc} 木"
    check("S41.4 土地页实时列出在建道路与进度，点击取消后立即移除工地并退还当前格木材",
          opened.get("ok") is True and opened["jobs"] == 1 and opened["wood"] == 60 - tc
          and cancel_buttons == 1 and SHOT_CANCEL.is_file() and "在建道路 1 格" in land_pending
          and refund_text in land_pending
          and cancelled["jobs"] == 0 and cancelled["wood"] == 60 and not cancelled["site"]
          and not cancelled["road"] and not cancelled["siteMesh"] and cancelled["stillButtoned"] == 0,
          {"opened": opened, "cancelButtons": cancel_buttons, "hasPending": "在建道路 1 格" in land_pending,
           "hasRefundText": refund_text in land_pending, "cancelled": cancelled})
    check("S41.5 道路施工浏览器流程无页面错误", len(errs) == 0, {"errs": errs[:3]})
    b.close(); ctx.close()

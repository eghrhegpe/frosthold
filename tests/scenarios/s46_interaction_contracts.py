"""S46: 触屏手势/规划预览/空间拾取/小屏布局/桌面鼠标交互契约迁移（替代退役 touch_browser.py）。

覆盖此前正式浏览器场景缺失的六类行为：
- 单指拖拽转双指缩放手势切换；
- touchCancel 与撤回不提交建设；
- 相机操作与规划预览相互独立；
- 320×568 小屏及 844×390 横屏按钮可达；
- 建筑屋顶遮挡、相邻空瓦与轮廓线旁的空间拾取；
- 桌面鼠标道路预览、Escape 取消、松开提交、真实施工队列与完工通车。
所有建筑数量、道路与库存断言均使用操作前后的差值/集合，不依赖过期初始村庄常量。
"""
import math

from audit import check, open_game, launch, project_tile


def scenario(pw, url):
    print("\n=== S46 interaction contracts: touch gestures, picking, compact layouts and desktop mouse road ===")
    b, _ = launch(pw)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=11")
    cdp = ctx.new_cdp_session(page)

    def touch(kind, *pts):
        cdp.send("Input.dispatchTouchEvent", dict(type=kind, touchPoints=[
            dict(x=x, y=y, id=i) for i, (x, y) in enumerate(pts)]))

    def center(selector):
        return page.locator(selector).evaluate("""el => {
          if (el.disabled) throw Error('control disabled: ' + el.outerHTML);
          el.scrollIntoView({block: 'nearest'});
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) throw Error('control invisible: ' + el.outerHTML);
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          if (!el.contains(document.elementFromPoint(x, y))) throw Error('control covered: ' + el.outerHTML);
          return [x, y];
        }""")

    def tap_sel(selector, wait=220):
        x, y = center(selector)
        touch("touchStart", (x, y)); touch("touchEnd")
        page.wait_for_timeout(wait)

    def tap_xy(x, y, wait=220):
        touch("touchStart", (x, y)); touch("touchEnd")
        page.wait_for_timeout(wait)

    def drag_xy(a, b, steps=4, cancel=False, release=True):
        touch("touchStart", a)
        for i in range(1, steps + 1):
            touch("touchMove", (a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps))
        if cancel:
            touch("touchCancel")
        elif release:
            touch("touchEnd")

    def state():
        return page.evaluate("""() => {
          const F = window.__frost, p = F.preview;
          return {
            mode: F.mode, selected: F.selected ? {id: F.selected.id, type: F.selected.type} : null,
            buildingCount: F.buildings.length,
            buildingIds: F.buildings.map(b => b.id),
            rotation: F.rotation,
            preview: p && p.visible ? {visible: true, x: p.userData?.x, z: p.userData?.z,
              rot: p.userData?.rot, issue: p.userData?.issue || ''} : {visible: false, issue: ''},
            confirmEnabled: !document.getElementById('mobileConfirm').disabled,
            status: document.getElementById('status')?.textContent || '',
            target: F.controls.target.toArray(),
            cam: F.camera.position.toArray(),
            dist: F.camera.position.distanceTo(F.controls.target),
            pageOpen: document.getElementById('pagePanel').classList.contains('open'),
            placementVisible: !!document.getElementById('mobilePlacement').offsetWidth,
            staged: document.body.dataset.stagedPlacement === '1',
            wood: F.resources.wood,
          };
        }""")

    def project_xy(x, z, lift=0.0):
        return page.evaluate("""([x, z, lift]) => {
          const F = window.__frost, V = F.camera.position.constructor;
          F.camera.updateMatrixWorld();
          const r = F.renderer.domElement.getBoundingClientRect();
          const tile = F.cellAt(x, z);
          const v = new V(tile ? tile.wx : x, (tile ? tile.y : 0) + lift, tile ? tile.wz : z).project(F.camera);
          return {sx: r.left + (v.x + 1) / 2 * r.width, sy: r.top + (1 - v.y) / 2 * r.height};
        }""", [x, z, lift])

    def project_plan(kind, x, z, rot=0):
        return page.evaluate("""([kind, x, z, rot]) => {
          const F = window.__frost, V = F.camera.position.constructor;
          F.camera.updateMatrixWorld();
          const r = F.renderer.domElement.getBoundingClientRect();
          const cells = F.footprintCells(kind, x, z, rot).filter(Boolean);
          if (!cells.length) throw new Error('no footprint for ' + kind + ' ' + x + ',' + z);
          const wx = cells.reduce((s, t) => s + t.wx, 0) / cells.length;
          const wy = cells.reduce((s, t) => s + t.y, 0) / cells.length;
          const wz = cells.reduce((s, t) => s + t.wz, 0) / cells.length;
          const v = new V(wx, wy, wz).project(F.camera);
          return {sx: r.left + (v.x + 1) / 2 * r.width, sy: r.top + (1 - v.y) / 2 * r.height};
        }""", [kind, x, z, rot])

    def visible_site(kind, exclude=None):
        return page.evaluate("""([kind, exclude]) => {
          const F = window.__frost, V = F.camera.position.constructor, r = F.renderer.domElement.getBoundingClientRect();
          for (const [x, z, rot] of window.GameAPI.sites(kind, 250)) {
            if (exclude && exclude.some(s => s[0] === x && s[1] === z)) continue;
            const cells = F.footprintCells(kind, x, z, rot).filter(Boolean);
            if (!cells.length) continue;
            const wx = cells.reduce((s, t) => s + t.wx, 0) / cells.length;
            const wy = cells.reduce((s, t) => s + t.y, 0) / cells.length;
            const wz = cells.reduce((s, t) => s + t.wz, 0) / cells.length;
            const v = new V(wx, wy, wz).project(F.camera);
            const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
            if (sx < r.left + 18 || sx > r.right - 18 || sy < r.top + 18 || sy > r.bottom - 18) continue;
            if (document.elementFromPoint(sx, sy) !== F.renderer.domElement) continue;
            return {x, z, rot, sx, sy};
          }
          return null;
        }""", [kind, exclude or []])

    def clean_canvas_point(away_x=None, away_y=None, min_dist=70):
        return page.evaluate("""([ax, ay, minDist]) => {
          const F = window.__frost, r = F.renderer.domElement.getBoundingClientRect(), el = F.renderer.domElement;
          for (const fy of [0.38, 0.5, 0.62, 0.72, 0.3]) for (const fx of [0.08, 0.15, 0.85, 0.92, 0.25]) {
            const x = r.left + r.width * fx, y = r.top + r.height * fy;
            if (ax !== null && Math.hypot(x - ax, y - ay) < minDist) continue;
            if (document.elementFromPoint(x, y) === el) return [x, y];
          }
          return null;
        }""", [away_x, away_y, min_dist])

    def open_build_card(key, category):
        if page.locator('#pageClose').is_visible():
            tap_sel('#pageClose'); page.wait_for_timeout(120)
        tap_sel('#navPages [data-page="build"]', 260)
        if page.locator(f'[data-build-card="{key}"]').count() == 0:
            if page.locator(f'[data-category="{category}"]').count():
                tap_sel(f'[data-category="{category}"]', 220)
        tap_sel(f'[data-build-card="{key}"]', 260)
        if page.locator('#pageClose').is_visible():
            tap_sel('#pageClose'); page.wait_for_timeout(120)

    def visible_controls_clipped():
        return page.evaluate("""() => [...document.querySelectorAll('#navPages button, #mapControls button, #mobilePlacement button')]
          .filter(el => {
            const r = el.getBoundingClientRect();
            return r.width && (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight ||
              !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)));
          }).map(el => el.id || el.dataset.page || el.dataset.build || el.textContent.trim())""")

    page.evaluate("""() => {
      const F = window.__frost;
      F.gameSpeed = 0;
      if (F.p2?.buildSequence?.unlockAll) F.p2.buildSequence.unlockAll(true);
      F.controls.target.set(1, 0, 2);
      F.camera.position.set(1, 18, 18);
      F.controls.update();
    }""")
    page.wait_for_timeout(250)
    if page.locator('#pageClose').is_visible():
        tap_sel('#pageClose'); page.wait_for_timeout(120)

    # ---------- A. touch placement gestures, camera independence, cancel/undo, pinch handoff ----------
    open_build_card("house", "village")
    st = state()
    check("S46.1 移动端建造卡片进入 house 放置模式并收起页面", st["mode"] == "house" and not st["pageOpen"], st["mode"])

    s0 = visible_site("house")
    s1 = visible_site("house", exclude=[(s0["x"], s0["z"])] if s0 else [])
    check("S46.2 找到两个可点击的合法房屋选址", bool(s0 and s1), (s0, s1))
    before_count = state()["buildingCount"]
    if s0 and s1:
        tap_xy(s0["sx"], s0["sy"])
        page.wait_for_timeout(200)
        staged = state()
        check("S46.3 触屏点选合法址出现预览且确认键可用，未提交建筑",
              staged["staged"] and staged["preview"]["visible"] and staged["preview"]["x"] == s0["x"]
              and staged["preview"]["z"] == s0["z"] and staged["confirmEnabled"]
              and staged["buildingCount"] == before_count, {k: staged[k] for k in ("staged", "preview", "confirmEnabled", "buildingCount")})

        # 单指拖动相机：规划预览与相机相互独立
        a = project_plan("house", s0["x"], s0["z"], s0["rot"])
        pan_from = clean_canvas_point(a["sx"], a["sy"])
        pan_to = [pan_from[0] + 52, pan_from[1] - 28] if pan_from else None
        target0, preview0 = state()["target"], state()["preview"]
        if pan_from:
            drag_xy(pan_from, pan_to, steps=5)
            page.wait_for_timeout(200)
        after_pan = state()
        check("S46.4 单指拖动地图只移动相机，规划预览位置与确认状态保持不变",
              pan_from is not None and math.dist(after_pan["target"], target0) > 0.05
              and after_pan["preview"] == preview0 and after_pan["confirmEnabled"]
              and after_pan["buildingCount"] == before_count,
              {"target0": target0, "target1": after_pan["target"], "preview0": preview0, "preview1": after_pan["preview"]})

        # 重置相机仍保留规划预览
        tap_sel('#resetMap', 260)
        after_reset = state()
        check("S46.5 重置相机后规划预览仍停留在原址",
              after_reset["preview"] == preview0 and after_reset["confirmEnabled"],
              {"preview": after_reset["preview"]})

        # 重新把地址投影到屏幕（相机已复位，位置应能被找到）
        p0 = project_plan("house", s0["x"], s0["z"], s0["rot"])
        p1 = project_plan("house", s1["x"], s1["z"], s1["rot"])
        # 选一个不遮挡的起点
        if page.evaluate("([x,y]) => document.elementFromPoint(x,y) !== window.__frost.renderer.domElement", [p0["sx"], p0["sy"]]):
            page.evaluate("""() => { const F = window.__frost;
              F.controls.target.set(1, 0, 2); F.camera.position.set(1, 18, 18); F.controls.update(); }""")
            page.wait_for_timeout(150)
            p0 = project_xy(s0["x"], s0["z"]); p1 = project_xy(s1["x"], s1["z"])

        # 单指拖动预览后加第二根手指缩放：规划回退到原址、不提交建设、相机缩放改变
        dist0 = state()["dist"]
        touch("touchStart", (p0["sx"], p0["sy"]))
        touch("touchMove", (p1["sx"], p1["sy"]))
        page.wait_for_timeout(180)
        moved = state()
        moved_ok = moved["preview"]["visible"] and (moved["preview"]["x"], moved["preview"]["z"]) != (s0["x"], s0["z"])
        mid = [p1["sx"], p1["sy"]]
        vx, vy = 1.0, 0.7
        n = math.hypot(vx, vy); vx /= n; vy /= n
        f2a = [mid[0] + vx * 30, mid[1] + vy * 30]
        f2b = [mid[0] + vx * 75, mid[1] + vy * 75]
        touch("touchStart", tuple(mid), tuple(f2a))
        touch("touchMove", (p0["sx"], p0["sy"]), tuple(f2b))
        page.wait_for_timeout(200)
        touch("touchEnd")
        page.wait_for_timeout(220)
        after_pinch = state()
        check("S46.6 单指拖动叠加第二指缩放会回退预览到原址且不提交建筑，相机距离发生变化",
              moved_ok and after_pinch["preview"]["visible"]
              and (after_pinch["preview"]["x"], after_pinch["preview"]["z"]) == (s0["x"], s0["z"])
              and after_pinch["confirmEnabled"] and after_pinch["buildingCount"] == before_count
              and abs(after_pinch["dist"] - dist0) > 0.05,
              {"moved": moved["preview"], "after": after_pinch["preview"], "dist0": dist0, "dist1": after_pinch["dist"]})

        # touchCancel 回退且不提交
        page.evaluate("""() => { const F = window.__frost;
          F.controls.target.set(1, 0, 2); F.camera.position.set(1, 18, 18); F.controls.update(); }""")
        page.wait_for_timeout(180)
        p0 = project_plan("house", s0["x"], s0["z"], s0["rot"]); p1 = project_plan("house", s1["x"], s1["z"], s1["rot"])
        touch("touchStart", (p0["sx"], p0["sy"]))
        touch("touchMove", (p1["sx"], p1["sy"]))
        page.wait_for_timeout(160)
        dragging = state()
        touch("touchCancel")
        page.wait_for_timeout(200)
        after_cancel = state()
        check("S46.7 touchCancel 取消本次拖拽并恢复原规划预览，不提交建筑",
              dragging["preview"]["visible"] and (dragging["preview"]["x"], dragging["preview"]["z"]) != (s0["x"], s0["z"])
              and (after_cancel["preview"]["x"], after_cancel["preview"]["z"]) == (s0["x"], s0["z"])
              and after_cancel["buildingCount"] == before_count and after_cancel["confirmEnabled"],
              {"p0": p0, "p1": p1, "dragging": dragging["preview"], "after": after_cancel["preview"], "count": after_cancel["buildingCount"]})

        # 撤回上一笔拖动也不提交
        page.evaluate("""() => { const F = window.__frost;
          F.controls.target.set(1, 0, 2); F.camera.position.set(1, 18, 18); F.controls.update(); }""")
        page.wait_for_timeout(180)
        p0 = project_plan("house", s0["x"], s0["z"], s0["rot"]); p1 = project_plan("house", s1["x"], s1["z"], s1["rot"])
        touch("touchStart", (p0["sx"], p0["sy"]))
        touch("touchMove", (p1["sx"], p1["sy"]))
        touch("touchEnd")
        page.wait_for_timeout(200)
        after_drag = state()
        tap_sel('#mobileUndo', 200)
        after_undo = state()
        check("S46.8 拖动预览后撤回回到原址，未提交建筑",
              after_drag["preview"]["visible"]
              and (after_drag["preview"]["x"], after_drag["preview"]["z"]) == (s1["x"], s1["z"])
              and after_undo["preview"]["visible"]
              and (after_undo["preview"]["x"], after_undo["preview"]["z"]) == (s0["x"], s0["z"])
              and after_undo["buildingCount"] == before_count and after_undo["confirmEnabled"],
              {"p0": p0, "p1": p1, "dragged": after_drag["preview"], "undo": after_undo["preview"]})

        # 退出放置不提交
        tap_sel('#mobileCancel', 200)
        exited = state()
        check("S46.9 取消放置退出到观察模式且不提交建筑",
              exited["mode"] == "select" and not exited["preview"]["visible"] and exited["buildingCount"] == before_count,
              {"mode": exited["mode"], "preview": exited["preview"], "count": exited["buildingCount"]})

    # ---------- B. spatial picking: adjacent empty tile, outline, roof occlusion ----------
    page.evaluate("""() => {
      const F = window.__frost;
      F.controls.target.set(0, 0, 0); F.camera.position.set(0, 20, 29); F.controls.update();
    }""")
    page.wait_for_timeout(200)
    neighbor = page.evaluate("""() => {
      const F = window.__frost, W = F.worldMeta.width, V = F.camera.position.constructor;
      const r = F.renderer.domElement.getBoundingClientRect(), el = F.renderer.domElement;
      for (const b of F.buildings) {
        const cells = F.grid.filter(t => t.build === b);
        for (const t of cells) {
          for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
            const n = F.grid[(t.z + dz) * W + (t.x + dx)];
            if (!n || n.build || n.road || n.roadSite || n.type === 'water') continue;
            F.controls.target.set(n.wx, 0, n.wz);
            F.camera.position.set(n.wx + 1.5, 10.5, n.wz + 2.2);
            F.controls.update(); F.camera.updateMatrixWorld();
            const v = new V(n.wx, n.y, n.wz).project(F.camera);
            const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
            if (sx < r.left + 25 || sx > r.right - 25 || sy < r.top + 80 || sy > r.bottom - 25) continue;
            if (document.elementFromPoint(sx, sy) !== el) continue;
            return {x: n.x, z: n.z, sx, sy, adjacentTo: b.type};
          }
        }
      }
      return null;
    }""")
    if neighbor:
        if page.locator('#closeInspect').is_visible():
            tap_sel('#closeInspect'); page.wait_for_timeout(120)
        tap_xy(neighbor["sx"], neighbor["sy"], 240)
    after_neighbor = state()
    check("S46.10 点击建筑轮廓旁的相邻空瓦不会选中建筑，保持无选择",
          neighbor is not None and after_neighbor["selected"] is None,
          {"neighbor": neighbor, "selected": after_neighbor["selected"]})

    # 轮廓线旁空瓦拖动：不能被建筑预览轮廓线误判为预览拖动，应是相机平移
    open_build_card("house", "village")
    home_site = page.evaluate("""() => {
      const F = window.__frost, V = F.camera.position.constructor, r = F.renderer.domElement.getBoundingClientRect(), el = F.renderer.domElement;
      for (const [x, z, rot] of window.GameAPI.sites('house', 150)) {
        F.controls.target.set(x, 0, z);
        F.camera.position.set(x + 1.2, 10.5, z + 1.8);
        F.controls.update(); F.camera.updateMatrixWorld();
        const cells = F.footprintCells('house', x, z, rot).filter(Boolean);
        const wx = cells.reduce((s, t) => s + t.wx, 0) / cells.length;
        const wy = cells.reduce((s, t) => s + t.y, 0) / cells.length;
        const wz = cells.reduce((s, t) => s + t.wz, 0) / cells.length;
        const v = new V(wx, wy, wz).project(F.camera);
        const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
        if (sx < r.left + 25 || sx > r.right - 25 || sy < r.top + 95 || sy > r.bottom - 120) continue;
        if (document.elementFromPoint(sx, sy) !== el) continue;
        return {x, z, sx, sy};
      }
      return null;
    }""")
    if home_site:
        tap_xy(home_site["sx"], home_site["sy"], 220)
    before_outline = state()
    outline_pt = page.evaluate("""() => {
      const F = window.__frost, W = F.worldMeta.width, V = F.camera.position.constructor;
      const r = F.renderer.domElement.getBoundingClientRect(), el = F.renderer.domElement;
      const p = F.preview; if (!p || !p.visible) return null;
      const sx0 = p.userData.x, sz0 = p.userData.z, rot = p.userData.rot || 0;
      const foot = F.footprintCells('house', sx0, sz0, rot).filter(Boolean);
      const inFoot = new Set(foot);
      for (const t of foot) {
        for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
          const n = F.grid[(t.z + dz) * W + (t.x + dx)];
          if (!n || inFoot.has(n) || n.build || n.road || n.roadSite || n.type === 'water') continue;
          F.camera.updateMatrixWorld();
          const v = new V(n.wx, n.y, n.wz).project(F.camera);
          const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
          if (sx < r.left + 25 || sx > r.right - 25 || sy < r.top + 100 || sy > r.bottom - 130) continue;
          if (document.elementFromPoint(sx, sy) !== el) continue;
          return {sx, sy, tile: [n.x, n.z]};
        }
      }
      return null;
    }""")
    if outline_pt:
        target_before = before_outline["target"]
        drag_xy([outline_pt["sx"], outline_pt["sy"]],
                [outline_pt["sx"] + 42, outline_pt["sy"] - 26], steps=4)
        page.wait_for_timeout(220)
        after_outline = state()
        check("S46.11 从建筑预览轮廓旁的空瓦拖动只平移相机，不改写规划预览或提交建筑",
              before_outline["preview"]["visible"] and after_outline["preview"] == before_outline["preview"]
              and math.dist(after_outline["target"], target_before) > 0.03
              and after_outline["buildingCount"] == before_outline["buildingCount"],
              {"before": before_outline["preview"], "after": after_outline["preview"],
               "target0": target_before, "target1": after_outline["target"]})
    else:
        check("S46.11 从建筑预览轮廓旁的空瓦拖动只平移相机，不改写规划预览或提交建筑", False, "未找到可用的轮廓旁空瓦")
    tap_sel('#mobileCancel', 180)

    # 遮挡拾取：沿议事厅→房屋连线低角度观察，房屋屋顶遮住议事厅中心时点选应命中房屋；
    # 不被遮住的议事厅屋顶部分点选仍应命中议事厅。
    fixture = page.evaluate("""() => {
      const F = window.__frost;
      F.resources.wood = Math.max(F.resources.wood, 200);
      const site = window.GameAPI.sites('house', 250).find(([x, z]) => Math.abs(x) + Math.abs(z) > 1);
      if (!site) return null;
      const r = window.GameAPI.execute({type:'build', building:'house', x:site[0], z:site[1], rot:site[2] || 0});
      if (!r.ok) return {error: r.error};
      const house = F.buildings.filter(b => b.type === 'house').at(-1);
      const hall = F.buildings.find(b => b.type === 'hall');
      return house && hall ? {houseId: house.id, hallId: hall.id, hx: house.x, hz: house.z, lx: hall.x, lz: hall.z} : null;
    }""")
    occlusion = None
    if fixture and fixture.get("houseId"):
        occlusion = page.evaluate("""(fx) => {
          const F = window.__frost, V = F.camera.position.constructor, r = F.renderer.domElement.getBoundingClientRect(), el = F.renderer.domElement;
          const hall = F.buildings.find(b => b.id === fx.hallId), house = F.buildings.find(b => b.id === fx.houseId);
          const dx = house.x - hall.x, dz = house.z - hall.z;
          function hull(points) {
            points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
            const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
            const lo = [], up = [];
            for (const p of points) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
            for (let i = points.length - 1; i >= 0; i--) { const p = points[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
            lo.pop(); up.pop(); return lo.concat(up);
          }
          function meshHull(b) {
            b.mesh.updateWorldMatrix(true, true);
            const pts = [];
            b.mesh.traverse(o => {
              if (!o.isMesh) return;
              const pos = o.geometry.attributes.position;
              for (let i = 0; i < pos.count; i++) {
                const v = new V().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(F.camera);
                pts.push([r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]);
              }
            });
            return hull(pts);
          }
          function inside(p, poly) {
            let c = false;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
              const a = poly[i], b = poly[j];
              if (((a[1] > p[1]) !== (b[1] > p[1])) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
            }
            return c;
          }
          const configs = [[1.9, 2.4], [1.7, 2.2], [2.1, 2.6], [1.8, 2.8], [2.3, 2.2]];
          for (const [scale, height] of configs) {
            F.controls.target.set(hall.x, 0.6, hall.z);
            F.camera.position.set(hall.x + dx * scale, height, hall.z + dz * scale);
            F.controls.update(); F.world.updateMatrixWorld(true); F.camera.updateMatrixWorld(true);
            const hh = meshHull(hall), ho = meshHull(house);
            const tiles = F.grid.filter(t => t.build === hall);
            const center = tiles[Math.floor(tiles.length / 2)];
            const cv = new V(center.wx, center.y, center.wz).project(F.camera);
            const cp = [r.left + (cv.x + 1) / 2 * r.width, r.top + (1 - cv.y) / 2 * r.height];
            if (!inside(cp, hh) || !inside(cp, ho)) continue;
            if (document.elementFromPoint(cp[0], cp[1]) !== el) continue;
            const cx = hh.reduce((s, q) => s + q[0], 0) / hh.length, cy = hh.reduce((s, q) => s + q[1], 0) / hh.length;
            let vis = null;
            for (const q of hh) {
              const p = [q[0] * 0.78 + cx * 0.22, q[1] * 0.78 + cy * 0.22];
              if (inside(p, hh) && !inside(p, ho) && document.elementFromPoint(p[0], p[1]) === el) { vis = p; break; }
            }
            if (vis) return {covered: cp, visible: vis, scale, height, hallTile: [center.x, center.z]};
          }
          return null;
        }""", fixture)
    occluded_selected = visible_selected = None
    if occlusion:
        tap_xy(occlusion["covered"][0], occlusion["covered"][1], 240)
        occluded_selected = state()["selected"]
        if page.locator('#closeInspect').is_visible():
            tap_sel('#closeInspect', 180)
        tap_xy(occlusion["visible"][0], occlusion["visible"][1], 240)
        visible_selected = state()["selected"]
        if page.locator('#closeInspect').is_visible():
            tap_sel('#closeInspect', 180)
    check("S46.12 屋顶遮挡处按可见网格拾取：被房屋遮住的议事厅区域点选命中房屋",
          occlusion is not None and occluded_selected is not None
          and occluded_selected["id"] == fixture.get("houseId") and occluded_selected["type"] == "house",
          {"occlusion": occlusion, "selected": occluded_selected, "fixture": fixture})
    check("S46.13 同一建筑未被遮挡的屋顶部分仍可正确选中议事厅",
          occlusion is not None and visible_selected is not None
          and visible_selected["id"] == fixture.get("hallId") and visible_selected["type"] == "hall",
          {"selected": visible_selected, "fixture": fixture})

    # ---------- C. compact + landscape layouts and controls reachability ----------
    page.evaluate("""() => {
      const F = window.__frost;
      F.resources.wood = Math.max(F.resources.wood, 120);
      F.resources.stone = Math.max(F.resources.stone, 40);
    }""")
    open_build_card("barn", "village")
    page.set_viewport_size({"width": 320, "height": 568})
    page.wait_for_function("() => Math.abs(window.__frost.camera.aspect - innerWidth / innerHeight) < .001", timeout=5000)
    page.wait_for_timeout(250)
    clipped_small = visible_controls_clipped()
    barn_site = page.evaluate("""() => {
      const F = window.__frost, V = F.camera.position.constructor, r = F.renderer.domElement.getBoundingClientRect(), el = F.renderer.domElement;
      for (const [x, z, rot] of window.GameAPI.sites('barn', 200)) {
        for (const [ox, oy, h] of [[1.2, 1.8, 10.5], [2.0, 3.0, 11], [-1.5, 2.0, 10.5]]) {
          F.controls.target.set(x, 0, z);
          F.camera.position.set(x + ox, h, z + oy);
          F.controls.update(); F.camera.updateMatrixWorld();
          const cells = F.footprintCells('barn', x, z, rot).filter(Boolean);
          const wx = cells.reduce((s, t) => s + t.wx, 0) / cells.length;
          const wy = cells.reduce((s, t) => s + t.y, 0) / cells.length;
          const wz = cells.reduce((s, t) => s + t.wz, 0) / cells.length;
          const v = new V(wx, wy, wz).project(F.camera);
          const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
          if (sx < r.left + 20 || sx > r.right - 20 || sy < r.top + 80 || sy > r.bottom - 155) continue;
          if (document.elementFromPoint(sx, sy) !== el) continue;
          return {x, z, rot, sx, sy};
        }
      }
      return null;
    }""")
    if barn_site:
        tap_xy(barn_site["sx"], barn_site["sy"], 220)
    small_state = state()
    check("S46.14 320×568 小屏所有导航/地图/放置条按钮可达且未被裁切或覆盖",
          len(clipped_small) == 0 and small_state["mode"] == "barn",
          {"clipped": clipped_small, "mode": small_state["mode"]})
    check("S46.15 小屏下奇数占地 barn 预览可正常出现并可确认",
          barn_site is not None and small_state["preview"]["visible"]
          and (small_state["preview"]["x"], small_state["preview"]["z"]) == (barn_site["x"], barn_site["z"])
          and small_state["confirmEnabled"],
          {"site": barn_site, "preview": small_state["preview"], "confirm": small_state["confirmEnabled"]})

    page.set_viewport_size({"width": 844, "height": 390})
    page.wait_for_function("() => Math.abs(window.__frost.camera.aspect - innerWidth / innerHeight) < .001", timeout=5000)
    page.wait_for_timeout(250)
    clipped_land = visible_controls_clipped()
    landscape0 = state()
    if barn_site:
        tap_sel('#mobileRotate', 200)
    landscape_rot = state()
    if barn_site:
        tap_sel('#mobileConfirm', 240)
    landscape_built = state()
    new_buildings = page.evaluate("""([ids]) => window.__frost.buildings.filter(b => !ids.includes(b.id))
      .map(b => ({id:b.id, type:b.type, x:b.x, z:b.z, rot:b.rot}))""", [small_state["buildingIds"]])
    expected_rot = landscape_rot["rotation"]
    check("S46.16 844×390 横屏所有控件可达，预览跨视口保留且旋转按钮可更新预览朝向",
          len(clipped_land) == 0 and landscape0["preview"]["visible"]
          and (landscape0["preview"]["x"], landscape0["preview"]["z"]) == (barn_site["x"], barn_site["z"])
          and (not barn_site or (landscape_rot["preview"]["rot"] == expected_rot and expected_rot != landscape0["rotation"])),
          {"clipped": clipped_land, "before": landscape0["preview"], "rotated": landscape_rot["preview"],
           "rot0": landscape0["rotation"], "rot1": landscape_rot["rotation"]})
    check("S46.17 横屏确认建造后仅新增一栋旋转后的 barn，且模式继续保留",
          barn_site is not None and len(new_buildings) == 1
          and new_buildings[0]["type"] == "barn" and new_buildings[0]["x"] == barn_site["x"]
          and new_buildings[0]["z"] == barn_site["z"] and new_buildings[0]["rot"] == expected_rot
          and landscape_built["mode"] == "barn"
          and len(landscape_built["buildingIds"]) == len(small_state["buildingIds"]) + 1,
          {"new": new_buildings, "mode": landscape_built["mode"], "rot": expected_rot})
    check("S46.18 移动端交互流程无页面错误", len(errs) == 0, errs[:3])
    ctx.close()

    # ---------- D. desktop mouse road preview / Escape / commit / real queue & completed road ----------
    desk_ctx = b.new_context(viewport={"width": 1280, "height": 800})
    page, derrs, dlogs = open_game(desk_ctx, url + "?new=1&seed=11")
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")
    if page.locator('#pageClose').is_visible():
        page.click('#pageClose'); page.wait_for_timeout(150)

    route = page.evaluate("""() => {
      const F = window.__frost, W = F.worldMeta.width, V = F.camera.position.constructor;
      const r = F.renderer.domElement.getBoundingClientRect(), el = F.renderer.domElement;
      const free = t => t && F.roadLand(t) && !t.build && !t.road && !t.roadSite && t.type === 'grass'
        && !F.treePositions.some(p => p.cell === t.z * W + t.x && !F.removedForest.has(p.id) && !F.saplingIds?.has?.(p.id));
      for (const len of [4, 3, 2]) for (const [dx, dz] of [[1, 0], [0, 1]]) {
        for (let z = 2; z < W - 2; z++) for (let x = 2; x < W - 2; x++) {
          const cells = [];
          for (let i = 0; i < len; i++) {
            const t = F.grid[(z + dz * i) * W + (x + dx * i)];
            if (!free(t)) break;
            cells.push(t);
          }
          if (cells.length !== len) continue;
          const a = cells[0], b = cells[cells.length - 1];
          const cx = (a.wx + b.wx) / 2, cz = (a.wz + b.wz) / 2;
          F.controls.target.set(cx, 0, cz);
          F.camera.position.set(cx + 4.5, 11.5, cz + 8);
          F.controls.update(); F.camera.updateMatrixWorld();
          const pa = new V(a.wx, a.y, a.wz).project(F.camera), pb = new V(b.wx, b.y, b.wz).project(F.camera);
          const p1 = [r.left + (pa.x + 1) / 2 * r.width, r.top + (1 - pa.y) / 2 * r.height];
          const p2 = [r.left + (pb.x + 1) / 2 * r.width, r.top + (1 - pb.y) / 2 * r.height];
          const okpt = p => p[0] > r.left + 25 && p[0] < r.right - 25 && p[1] > r.top + 85 && p[1] < r.bottom - 25
            && document.elementFromPoint(p[0], p[1]) === el;
          if (!okpt(p1) || !okpt(p2)) continue;
          return {cells: cells.map(t => [t.x, t.z]), p1, p2, len};
        }
      }
      return null;
    }""")
    check("S46.19 桌面场景找到可拖拽的连续空草道路测试段", route is not None, route)
    road_ok = False
    if route:
        page.wait_for_timeout(250)
        before = page.evaluate("""() => {
          const F = window.__frost;
          return {wood: F.resources.wood, roads: F.grid.filter(t => t.road).map(t => [t.x, t.z]),
            sites: F.roadJobs.map(j => [j.x, j.z]), buildings: F.buildings.map(b => b.id)};
        }""")
        from audit import choose_build_card
        choose_build_card(page, "road", "logistics")
        if page.locator('#pageClose').is_visible():
            page.click('#pageClose'); page.wait_for_timeout(150)
        page.wait_for_timeout(180)
        mode_road = page.evaluate("() => window.__frost.mode")
        p1, p2 = route["p1"], route["p2"]
        page.mouse.move(*p1); page.mouse.down()
        page.mouse.move((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, steps=4)
        page.mouse.move(*p2, steps=4); page.wait_for_timeout(180)
        preview_status = page.locator('#status').inner_text()
        mid = page.evaluate("""() => { const F = window.__frost;
          return {wood: F.resources.wood, roads: F.grid.filter(t => t.road).length,
            sites: F.roadJobs.length, buildings: F.buildings.length}; }""")
        page.keyboard.press('Escape'); page.wait_for_timeout(120)
        page.mouse.up(); page.wait_for_timeout(220)
        cancelled = page.evaluate("""() => { const F = window.__frost;
          return {mode: F.mode, wood: F.resources.wood,
            roads: F.grid.filter(t => t.road).map(t => [t.x, t.z]),
            sites: F.roadJobs.map(j => [j.x, j.z]), buildings: F.buildings.map(b => b.id)}; }""")
        preview_cancelled_ok = ("新铺 " + str(route["len"]) + " 格" in preview_status) and mid["wood"] == before["wood"] \
            and mid["roads"] == len(before["roads"]) and mid["sites"] == len(before["sites"]) \
            and cancelled["mode"] == "select" and cancelled["wood"] == before["wood"] \
            and cancelled["roads"] == before["roads"] and cancelled["sites"] == before["sites"] \
            and cancelled["buildings"] == before["buildings"]
        check("S46.20 鼠标拖动道路显示新铺格数预览，Escape 取消不扣木/不生成工地/不改变道路",
              mode_road == "road" and preview_cancelled_ok,
              {"mode": mode_road, "preview": preview_status, "mid": mid, "cancelled": cancelled})

        # 第二次拖拽真实提交并验证施工队列与完工通车
        choose_build_card(page, "road", "logistics")
        if page.locator('#pageClose').is_visible():
            page.click('#pageClose'); page.wait_for_timeout(150)
        page.wait_for_timeout(180)
        page.mouse.move(*p1); page.mouse.down()
        page.mouse.move((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, steps=4)
        page.mouse.move(*p2, steps=4); page.wait_for_timeout(150)
        page.mouse.up(); page.wait_for_timeout(300)
        committed = page.evaluate("""(cells) => {
          const F = window.__frost, W = F.worldMeta.width;
          return {wood: F.resources.wood,
            roads: F.grid.filter(t => t.road).map(t => [t.x, t.z]),
            jobs: F.roadJobs.map(j => [j.x, j.z]),
            target: cells.map(([x, z]) => { const t = F.grid[z * W + x];
              return {x, z, road: !!t.road, roadSite: !!t.roadSite, siteMesh: !!t.roadSiteMesh, roadMesh: !!t.roadMesh}; }),
            status: document.getElementById('status')?.textContent || '',
            mode: F.mode, buildings: F.buildings.map(b => b.id),
            mobilePlacementVisible: !!document.getElementById('mobilePlacement').offsetWidth};
        }""", route["cells"])
        target_sites = {(c[0], c[1]) for c in committed["jobs"]}
        target_cells = {(c[0], c[1]) for c in route["cells"]}
        queue_ok = committed["wood"] == before["wood"] - 2 * route["len"] \
            and target_cells.issubset(target_sites) and len(committed["jobs"]) == len(before["sites"]) + route["len"] \
            and all(c["roadSite"] and not c["road"] and c["siteMesh"] and not c["roadMesh"] for c in committed["target"]) \
            and len(committed["roads"]) == len(before["roads"]) \
            and committed["buildings"] == before["buildings"]
        check("S46.21 鼠标松开后确认道路生成真实施工队列：扣木、标工地、未立刻变道路",
              queue_ok, committed)
        done = page.evaluate("""(cells) => {
          const F = window.__frost, W = F.worldMeta.width;
          F.fast(180);
          return {jobs: F.roadJobs.length,
            target: cells.map(([x, z]) => { const t = F.grid[z * W + x];
              return {x, z, road: !!t.road, roadSite: !!t.roadSite, siteMesh: !!t.roadSiteMesh, roadMesh: !!t.roadMesh}; }),
            roads: F.grid.filter(t => t.road && !t.bridge).length};
        }""", route["cells"])
        check("S46.22 居民施工完成后目标格全部变为真实道路并清空道路任务，桌面隐藏移动放置条",
              done["jobs"] == len(before["sites"])
              and all(c["road"] and not c["roadSite"] and not c["siteMesh"] and c["roadMesh"] for c in done["target"])
              and done["roads"] > len(before["roads"])
              and not committed["mobilePlacementVisible"],
              {"done": done, "mobilePlacementVisible": committed["mobilePlacementVisible"]})
    check("S46.23 桌面交互流程无页面错误", len(derrs) == 0, derrs[:3])
    desk_ctx.close()


main = scenario

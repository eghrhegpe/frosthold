"""S36: 面包房正式接入游戏 —— 建造目录、真实建造成本与施工、磨坊面粉→面包房生产链、
目标停产、HUD/总览、存档恢复与真实游戏内截图。"""
import os
from audit import check, open_game, launch

SHOT = "/home/user/Doubao/chats/38463058777256962/bakery-gameplay.png"
BTN = "🍞 面包房 · 30木12石"


def scenario(pw, url):
    print("\n=== S36 bakery integration: build menu, paid construction, mill -> flour -> bread, persistence ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S36.1 初始锁阶段；解锁后按钮/目录/放置模式 ------------------------------------------------
    init = page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'build') document.querySelector('#navPages [data-page="build"]').click();
      const fieldsTab = document.querySelector('#pageContent [data-category="fields"]');
      if (fieldsTab) fieldsTab.click();
      F.renderPage();
      const btn = document.querySelector('#pageContent [data-build-card="bakery"]');
      return {disabled: btn ? btn.disabled : null, stageLocked: btn ? btn.dataset.stageLocked : null,
              text: btn ? btn.textContent.replace(/\s+/g, ' ').trim() : null};
    }""")
    ui = page.evaluate(r"""() => {
      const F = window.__frost;
      F.p2.buildSequence.unlockAll(true); F.refreshHUD();
      F.resources.wood = 200; F.resources.stone = 100;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      document.querySelector('#navPages [data-page="build"]').click();
      const fieldsTab = document.querySelector('#pageContent [data-category="fields"]');
      if (fieldsTab) fieldsTab.click();
      F.renderPage();
      const card = document.querySelector('#pageContent [data-build-card="bakery"]');
      const cardText = card ? card.textContent.replace(/\s+/g, ' ').trim() : null;
      const disabled = card ? card.disabled : null;
      let mode = null, closed = null;
      if (card) { card.click(); mode = F.mode; closed = !panel.classList.contains('open'); }
      F.setMode('select');
      return {cardText, disabled, mode, closed,
              isProd: F.p2.pages.productionTypes.includes('bakery'),
              hasDesc: !!F.p2.pages.productionDesc.bakery,
              kindBakery: F.p2.food.kindFor({job:{type:'bakery'}})};
    }""")
    print("  initial:", init, "\n  ui:", ui)
    check("S36.1 未解锁阶段 4 时农业分类卡片锁定；解锁后面包房卡片可点进入放置模式并关闭面板（p2.food.kindFor=bakery→bread）",
          init["disabled"] is True and init["stageLocked"] == "1" and "第 4 阶段解锁" in (init["text"] or "")
          and ui["cardText"] is not None and "面包房" in ui["cardText"] and "30 木材" in ui["cardText"] and "12 石料" in ui["cardText"]
          and ui["disabled"] is False and ui["mode"] == "bakery" and ui["closed"] is True
          and ui["isProd"] and ui["hasDesc"] and ui["kindBakery"] == "bread",
          {"init": init, "ui": ui})

    # ---- S36.2 真实付费建造：立即扣 12 石，30 木材由工人运到工地并完工 -----------------------------
    built = page.evaluate(r"""() => {
      const F = window.__frost;
      for (const t of F.grid) if (t.type !== 'water') t.owned = true;
      for (const b of F.buildings) b.active = false;
      F.raidTimer = 1e9; F.popTimer = 1e9;
      F.seasonIndex = 1; F.seasonTime = 0;
      F.resources.wood = 200; F.resources.stone = 100; F.resources.food = 300; F.resources.health = 100;
      F.fast(8, 0.05); // 先让既有运输收尾，避免干扰成本统计
      // 3×3 草地（非水、非建筑、非岩石）可放置点
      let spot = null;
      for (let x = -10; x <= 10 && !spot; x++) for (let z = -10; z <= 10 && !spot; z++) {
        if (F.canPlace('bakery', x, z, 0) !== true) continue;
        const cells = F.footprintCells('bakery', x, z, 0);
        // 选纯草地，避开施工清障返还木材，便于精确核对 30 木材成本
        if (cells.length === 9 && cells.every(c => c && c.type === 'grass' && !c.build)) spot = {x, z};
      }
      const stone0 = F.resources.stone, wood0 = F.resources.wood, delWood0 = F.deliveries.wood || 0;
      const placed = !!spot && F.placeBuilding('bakery', spot.x, spot.z, 0, false);
      const b = F.buildings[F.buildings.length - 1];
      const stoneNow = F.resources.stone, woodNow = F.resources.wood;
      const need = b ? b.materialsRequired : null;
      const reqCells = b ? b.mesh && b.mesh.userData ? b.mesh.userData.footprint : null : null;
      let steps = 0;
      for (; steps < 16000 && b && (b.progress < 1 || b.materialsDelivered < 30); steps++) {
        F.seasonIndex = 1; F.seasonTime = 0;
        F.stepWorld(0.05);
      }
      return {spot, placed, stone0, stone1: stoneNow, stone2: F.resources.stone,
              wood0, wood1: woodNow, wood2: F.resources.wood, need,
              progress: b ? b.progress : null, delivered: b ? b.materialsDelivered : null,
              workers: b ? b.workers.length : null, steps, type: b ? b.type : null,
              costDiff: stone0 - stoneNow, woodCostNet: (wood0 - F.resources.wood) - ((F.deliveries.wood || 0) - delWood0)};
    }""")
    print("  construction:", built)
    check("S36.2 真实付费放置：立即扣 12 石、放置时未预扣木材、工地需运 30 木材；工人运输施工后 3×3 面包房完工（木材净耗 30）",
          built["placed"] and built["type"] == "bakery" and abs(built["costDiff"] - 12) < 1e-6
          and abs(built["wood0"] - built["wood1"]) < 1e-6 and built["need"] == 30
          and built["progress"] >= 1 and built["delivered"] >= 30
          and abs(built["woodCostNet"] - 30) < 1e-6,
          built)

    # ---- S36.3 真实链式经营：原粮(6) → 水磨 → 面粉(6，非即食) → 面包房 → 面包(9) ----------------
    chain = page.evaluate(r"""() => {
      const F = window.__frost;
      const bakery = F.buildings.find(b => b.type === 'bakery' && b.progress >= 1);
      let ms = null;
      for (let x = -12; x <= 12 && !ms; x++) for (let z = -12; z <= 12 && !ms; z++) {
        if (F.canPlace('mill', x, z, 0) === true) ms = {x, z};
      }
      const mp = ms ? F.placeBuilding('mill', ms.x, ms.z, 0, true) : false;
      const mill = F.buildings[F.buildings.length - 1];
      for (let i = 0; i < 8000 && mill && mill.progress < 1; i++) {
        F.seasonIndex = 1; F.seasonTime = 0; F.stepWorld(0.05);
      }
      // 停掉全部建筑、清空在途与地面物资，隔离出唯一的 6 原粮 → 面粉 → 面包链
      for (const b of F.buildings) b.active = false;
      F.groundLots.splice(0, F.groundLots.length);
      for (const v of F.villagers) { v.job = null; v.state = 'idle'; v.path = []; v.carry = null; v.carryAmount = 0; v.lot = null; v.wait = 0; }
      if (bakery) bakery.inputs = {};
      F.resources.foodTypes = {grain: 6, vegetable: 150, protein: 0, fruit: 0, bread: 0};
      F.resources.flour = 0;
      F.resources.rawGrain = 0;
      F.resources.firewood = 10;
      if (bakery) bakery.active = true;
      if (mill) mill.active = true;
      F.seasonIndex = 1; F.seasonTime = 0; F.raidTimer = 1e9; F.popTimer = 1e9;
      const delFood0 = F.deliveries.food || 0, delFlour0 = F.deliveries.flour || 0;
      const baked0 = F.resources.breadBaked || 0, used0 = F.resources.flourUsed || 0, fuel0 = F.resources.bakeryFuelUsed || 0;
      let carryFood = false, sawFlourLot = false;
      for (let i = 0; i < 16000; i++) {
        F.seasonIndex = 1; F.seasonTime = 0;
        F.stepWorld(0.05);
        if (F.villagers.some(v => v.carry === 'food')) carryFood = true;
        if (F.groundLots.some(l => l.kind === 'flour' || l.foodKind === 'flour')) sawFlourLot = true;
        const lotsLeft = F.groundLots.some(l => l.kind === 'food' || l.kind === 'rawGrain' || l.kind === 'flour' || l.kind === 'firewood');
        if ((F.resources.breadBaked || 0) - baked0 >= 9 && (F.resources.foodTypes.bread || 0) >= 9 - 1e-6
            && (F.resources.foodTypes.grain || 0) <= 1e-9 && (F.resources.flour || 0) <= 1e-9
            && (!mill || (mill.millGrain || 0) <= 1e-9) && !lotsLeft) break;
      }
      return {millPlaced: mp, millBuilt: !!mill && mill.progress >= 1,
              grain: F.resources.foodTypes.grain || 0, bread: F.resources.foodTypes.bread || 0,
              flour: F.resources.flour || 0,
              baked: (F.resources.breadBaked || 0) - baked0,
              used: (F.resources.flourUsed || 0) - used0,
              fuel: (F.resources.bakeryFuelUsed || 0) - fuel0,
              dFood: (F.deliveries.food || 0) - delFood0,
              dFlour: (F.deliveries.flour || 0) - delFlour0,
              fuelLeft: F.resources.firewood + (bakery.inputs?.firewood || 0) + F.groundLots.reduce((n,l)=>n+(l.dest && l.kind === 'firewood' ? l.amount : 0), 0), carryFood, sawFlourLot,
              target: F.p2.bakery.target(), pending: F.p2.bakery.pending(),
              millGrainIn: mill ? mill.millGrain || 0 : null,
              lots: F.groundLots.filter(l => l.kind === 'food' || l.kind === 'rawGrain' || l.kind === 'flour').length};
    }""")
    print("  mill->bakery chain:", chain)
    # 水磨消耗 6 原粮产出 6 独立面粉（deliveries.flour +6，不进即食）；面包房 3 批各耗 2 面粉+1 木柴产 3 面包：
    # 最终原粮 0、面粉 0、面包 9、即食谷物可食总量 = 原粮0+面包9；交付面包 +9、木柴 10→7。
    check("S36.3 磨坊→面包房链：6 原粮→水磨 6 独立面粉（不可直接食用）→面包房消耗 2 面粉+1 木柴/批产出 3 面包，3 批后原粮 0、面粉 0、面包 9、耗面粉 6/木柴 3、面包交付 +9",
          chain["millPlaced"] and chain["millBuilt"] and abs(chain["grain"]) < 1e-6
          and abs(chain["flour"]) < 1e-6 and abs(chain["bread"] - 9) < 1e-6 and chain["baked"] == 9
          and chain["used"] == 6 and chain["fuel"] == 3 and abs(chain["dFlour"] - 6) < 1e-6
          and abs(chain["dFood"] - 9) < 1e-6 and abs(chain["fuelLeft"] - 7) < 1e-6
          and chain["carryFood"] is True and chain["sawFlourLot"] is True
          and chain["lots"] == 0 and chain["target"] == 48,
          chain)

    # ---- S36.4 目标停产：原粮 44 + 独立面粉 4 / 木柴 5 → 恰好 2 批 → 面包 6、面粉 0、木柴 3，然后停岗 --------
    stop = page.evaluate(r"""() => {
      const F = window.__frost;
      const bakery = F.buildings.find(b => b.type === 'bakery' && b.progress >= 1);
      const mill = F.buildings.find(b => b.type === 'mill' && b.progress >= 1);
      if (mill) mill.active = false;
      for (const b of F.buildings) if (b !== bakery) b.active = false;
      bakery.active = true;
      F.groundLots.splice(0, F.groundLots.length);
      for (const v of F.villagers) { v.job = null; v.state = 'idle'; v.path = []; v.carry = null; v.carryAmount = 0; v.lot = null; v.wait = 0; }
      bakery.inputs = {};
      F.seasonIndex = 1; F.seasonTime = 0; F.raidTimer = 1e9; F.popTimer = 1e9;
      F.resources.foodTypes = {grain: 44, vegetable: 150, protein: 0, fruit: 0, bread: 0};
      F.resources.flour = 4;
      const fuelReserve = F.productionTargets().firewood.target;
      F.resources.firewood = fuelReserve + 5;
      const baked0 = F.resources.breadBaked || 0, used0 = F.resources.flourUsed || 0, fuel0 = F.resources.bakeryFuelUsed || 0;
      const del0 = F.deliveries.food || 0;
      let sawWorking = false, sawStoppedIdle = false;
      for (let i = 0; i < 7000; i++) {
        F.seasonIndex = 1; F.seasonTime = 0;
        F.stepWorld(0.05);
        if (bakery.workers.length) sawWorking = true;
        if ((F.resources.breadBaked || 0) - baked0 >= 6 && bakery.workers.length === 0) { sawStoppedIdle = true; break; }
      }
      F.fast(25, 0.05);
      const fuelTotal = F.resources.firewood + (bakery.inputs?.firewood || 0) + F.groundLots.reduce((n,l)=>n+(l.dest && l.kind === 'firewood' ? l.amount : 0), 0);
      return {grain: F.resources.foodTypes.grain, bread: F.resources.foodTypes.bread, flour: F.resources.flour,
              firewood: fuelTotal, fuelReserve, fireMinusReserve: fuelTotal - fuelReserve,
              baked: (F.resources.breadBaked || 0) - baked0, used: (F.resources.flourUsed || 0) - used0,
              fuel: (F.resources.bakeryFuelUsed || 0) - fuel0, dFood: (F.deliveries.food || 0) - del0,
              workers: bakery.workers.length, sawWorking, sawStoppedIdle,
              pending: F.p2.bakery.pending(), lots: F.groundLots.filter(l => l.source === 'bakery').length};
    }""")
    print("  target stop:", stop)
    check("S36.4 生产目标停产：原粮 44/目标 48 时开工，恰好烘焙 2 批后原粮 44、面包 6（即食谷物 50≥48）、面粉 4→0、总木柴安全线+5→安全线+3、面包+6、耗面粉+4/木柴+2，面包房工人退岗停止再产",
          abs(stop["grain"] - 44) < 1e-6 and abs(stop["bread"] - 6) < 1e-6 and abs(stop["flour"]) < 1e-6
          and abs(stop["fireMinusReserve"] - 3) < 1e-6
          and stop["baked"] == 6 and stop["used"] == 4 and stop["fuel"] == 2
          and abs(stop["dFood"] - 6) < 1e-6 and stop["workers"] == 0
          and stop["sawWorking"] and stop["sawStoppedIdle"] and stop["pending"] == 0 and stop["lots"] == 0,
          stop)

    # ---- S36.5 HUD 详情、生产管理行与总览累计 ----------------------------------------------------
    dom = page.evaluate(r"""() => {
      const F = window.__frost;
      const bakery = F.buildings.find(b => b.type === 'bakery' && b.progress >= 1);
      // 1) 检视面板 -> 点击站点数据按钮打开详情气泡，读取 buildingDetails 输出
      F.inspect(bakery);
      const stateEl = document.getElementById('inspectState');
      const stateText = stateEl ? stateEl.textContent.trim() : null;
      document.getElementById('siteData').click();
      const detail = document.getElementById('inspectText').textContent.replace(/\s+/g, ' ').trim();
      document.getElementById('siteInfo').hidePopover?.();
      // 2) 总览：快速面板 -> 点击“聚落详情”进入完整总览，读取 p2.pages.overviewLines 渲染的面包房账本行
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      document.querySelector('#navPages [data-page="overview"]').click();
      F.renderPage();
      const moreOverview = document.getElementById('toolMore');
      if (moreOverview && !moreOverview.hidden) { moreOverview.click(); F.renderPage(); }
      const sections = [...document.querySelectorAll('#pageContent .pageSection')].map(e => e.textContent.replace(/\s+/g, ' ').trim());
      const overviewLine = sections.find(s => s.startsWith('面包房 · 面粉')) || null;
      const overviewBakeryRow = [...document.querySelectorAll('#pageContent .listCard')]
        .map(e => e.textContent.replace(/\s+/g, ' ').trim()).find(t => t.includes('面包房') && t.includes('查看')) || null;
      // 3) 建造页：快速目录 -> 点击“生产管理”进入完整建造页，读取面包房生产管理行
      document.querySelector('#navPages [data-page="build"]').click();
      F.renderPage();
      const moreBuild = document.getElementById('toolMore');
      if (moreBuild && !moreBuild.hidden) { moreBuild.click(); F.renderPage(); }
      const prodRow = [...document.querySelectorAll('#pageContent .productionRow')]
        .map(e => e.textContent.replace(/\s+/g, ' ').trim()).find(t => t.includes('面包房')) || null;
      // 面包房作为生产建筑的详情文本也在生产管理行中
      return {detail, stateText, overviewLine, overviewBakeryRow, prodRow,
              baked: F.resources.breadBaked, used: F.resources.flourUsed, fuel: F.resources.bakeryFuelUsed,
              grain: F.resources.foodTypes.grain, bread: F.resources.foodTypes.bread,
              flour: F.resources.flour,
              target: F.p2.bakery.target()};
    }""")
    print("  DOM:", {k: (v[:160] + '…' if isinstance(v, str) and len(v) > 160 else v) for k, v in dom.items()})
    check("S36.5 检视面板显示面包房原料/独立面粉/独立面包/即食谷物目标/待运/累计产出；完整总览新增面包房账本行（面粉0/原粮44+面包6=即食谷物50/目标48、累计15面包）；建造页生产管理行含面包房",
          all(k in dom["detail"] for k in ("每 6 秒消耗 2 面粉", "可用面粉 0", "原粮 44", "面包 6", "即食谷物目标 48", "累计出炉 15 面包", "已耗面粉 10 / 木柴 5"))
          and dom["overviewLine"] is not None and "面粉 0.0" in dom["overviewLine"] and "原粮 44.0 + 面包 6.0 = 即食谷物 50.0" in dom["overviewLine"]
          and "目标 48.0" in dom["overviewLine"] and "累计面包出炉 15" in dom["overviewLine"]
          and dom["overviewBakeryRow"] is not None and dom["prodRow"] is not None and "累计出炉 15 面包" in (dom["prodRow"] or ""),
          dom)

    # ---- S36.6 真实游戏内截图（移动到面包房旁，显示检视面板） -------------------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      const bakery = F.buildings.find(b => b.type === 'bakery' && b.progress >= 1);
      F.setMode('select');
      F.inspect(bakery);
      F.camera.position.set(bakery.x + 7.8, 6.8, bakery.z + 9.5);
      F.controls.target.set(bakery.x, 1.6, bakery.z);
      F.controls.update();
      F.refreshHUD();
    }""")
    page.wait_for_timeout(900)
    os.makedirs(os.path.dirname(SHOT), exist_ok=True)
    page.screenshot(path=SHOT)
    check("S36.6 真实游戏内面包房截图已生成", os.path.exists(SHOT) and os.path.getsize(SHOT) > 20000, SHOT)

    # ---- S36.7 存档恢复：面包房、累计统计、停产状态保留 ------------------------------------------
    page.evaluate("() => { window.__frost.save() }")
    page2, errs2, logs2 = open_game(ctx, url)
    saved = page2.evaluate(r"""() => {
      const F = window.__frost;
      const b = F.buildings.find(x => x.type === 'bakery');
      return {has: !!b, built: !!b && b.progress >= 1, grain: F.resources.foodTypes.grain,
              bread: F.resources.foodTypes.bread, flour: F.resources.flour,
              firewood: F.resources.firewood + F.buildings.reduce((n,b)=>n+(b.inputs?.firewood || 0),0) + F.groundLots.reduce((n,l)=>n+(l.dest && l.kind === 'firewood' ? l.amount : 0),0),
              fuelReserve: F.productionTargets().firewood.target, baked: F.resources.breadBaked,
              used: F.resources.flourUsed, fuel: F.resources.bakeryFuelUsed,
              workers: b ? b.workers.length : null, target: F.p2.bakery.target()};
    }""")
    print("  reload:", saved)
    all_errs = errs + errs2
    check("S36.7 存档读取后面包房仍在（3×3 已完工）、原粮 44/独立面包 6/面粉 0/总木柴=安全线+3/累计面包 15/耗面粉 10/耗木柴 5 保留，且无页面错误",
          saved["has"] and saved["built"] and abs(saved["grain"] - 44) < 1e-6 and abs(saved["bread"] - 6) < 1e-6
          and abs(saved["flour"]) < 1e-6
          and abs(saved["firewood"] - saved["fuelReserve"] - 3) < 1e-6 and saved["baked"] == 15 and saved["used"] == 10
          and saved["fuel"] == 5 and saved["workers"] == 0 and len(all_errs) == 0,
          {"saved": saved, "errs": all_errs[:3]})
    b.close(); ctx.close()

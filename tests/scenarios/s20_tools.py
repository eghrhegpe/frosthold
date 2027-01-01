"""S20: iron ore & tools -- build cards / mine / blacksmith / overview line / save-load.

Migrated to the current quick-panel UI and local input buffers (src/12c-building-buffers.js):
  S20.1 build page industry cards for mine + blacksmith exist and enter the matching placement mode
  S20.2 mine rejected on open ground, placeable next to rock, hauls ore after completion
  S20.3 blacksmith turns 2 local ore + 1 local wood into 1 tool (2 crafts) and stops at tools=30
  S20.4 overview detail rows: semantic stock row stays present and 矿冶与工具 line matches state
  S20.5 ore/tools/toolWear survive save+reload (old saves missing them backfill defaults)
  S20.6 no page errors
"""
from audit import check, open_game, launch


def scenario(pw, url):
    print("\n=== S20 iron ore & tools (build cards / mine / blacksmith / overview / persistence) ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    page.evaluate("() => { const F = window.__frost; if (F.p2 && F.p2.buildSequence) { F.p2.buildSequence.unlockAll(true); F.refreshHUD(); } }")

    # ---- S20.1 build page cards + click into mode ------------------------------------------------
    def open_build_category():
        page.evaluate("""() => {
          const panel = document.getElementById('pagePanel');
          if (!panel.classList.contains('open')) panel.classList.add('open');
          document.querySelector('[data-page="build"]').click();
          window.__frost.renderPage();
        }""")
        page.wait_for_timeout(120)
        if page.locator('[data-mobile-details="true"]').count():
            page.click('[data-mobile-details="true"]'); page.wait_for_timeout(120)
        cat = page.locator('[data-category="industry"]')
        if cat.count():
            cat.click(); page.wait_for_timeout(120)

    open_build_category()
    ui = page.evaluate("""() => {
      const mine = document.querySelector('#pageContent [data-build-card="mine"]');
      const smith = document.querySelector('#pageContent [data-build-card="blacksmith"]');
      const read = el => el ? {text: el.textContent.replace(/\\s+/g, ' ').trim(), title: el.title, disabled: el.disabled} : null;
      return {mine: read(mine), smith: read(smith)};
    }""")
    print("  zero-stock build cards:", ui)
    initial = page.evaluate("() => ({stone: window.__frost.resources.stone, tools: window.__frost.resources.tools})")
    check("S20.0 fresh zero-stone/zero-tool world cannot fund mine or smith even after test-only stage unlock",
          initial == {"stone": 0, "tools": 0} and bool(ui["mine"]) and ui["mine"]["disabled"] and bool(ui["smith"]) and ui["smith"]["disabled"],
          {"initial": initial, "ui": ui})
    # Fund only this placement-card fixture; real zero-stock bootstrap has its own no-injection test.
    page.evaluate("() => { const F=window.__frost; F.resources.stone=28; F.resources.wood=28; F.refreshHUD(); }")
    open_build_category()
    ui = page.evaluate("""() => {
      const read=el=>el?{text:el.textContent.replace(/\\s+/g,' ').trim(),title:el.title,disabled:el.disabled}:null;
      return {mine:read(document.querySelector('#pageContent [data-build-card="mine"]')),smith:read(document.querySelector('#pageContent [data-build-card="blacksmith"]'))};
    }""")
    print("  explicitly funded build cards:", ui)
    m_mine = {"clicked": False, "mode": None}
    m_smith = {"clicked": False, "mode": None}
    if ui["mine"] and not ui["mine"]["disabled"]:
        page.locator('#pageContent [data-build-card="mine"]').click(); page.wait_for_timeout(120)
        m_mine = {"clicked": True, "mode": page.evaluate("() => window.__frost.mode")}
    open_build_category()
    if ui["smith"] and not ui["smith"]["disabled"]:
        page.locator('#pageContent [data-build-card="blacksmith"]').click(); page.wait_for_timeout(120)
        m_smith = {"clicked": True, "mode": page.evaluate("() => window.__frost.mode")}
    print("  click mine ->", m_mine, "| click blacksmith ->", m_smith)
    check("S20.1 build page industry cards (矿场/铁匠铺) exist and clicking enters matching mode",
          bool(ui["mine"]) and "矿场" in ui["mine"]["text"] and "靠近金色岩格采铁" in ui["mine"]["title"]
          and bool(ui["smith"]) and "铁匠铺" in ui["smith"]["text"] and "铁矿石与木材锻造工具" in ui["smith"]["title"]
          and m_mine["clicked"] and m_mine["mode"] == "mine"
          and m_smith["clicked"] and m_smith["mode"] == "blacksmith",
          {"ui": ui, "mine": m_mine, "smith": m_smith})

    # ---- S20.2 mine placement rule + ore delivery -----------------------------------------------
    mine = page.evaluate("""() => {
      const F = window.__frost;
      const noRockNear = (x, z) => !F.grid.some(t => t.type === 'rock' && Math.hypot(t.wx - x, t.wz - z) <= 2.0);
      // Find ground where an ordinary 2x2 house is legal but the mine rule rejects it because no rock is nearby.
      let noRock = null;
      for (let x = -8; x <= 8 && !noRock; x++) for (let z = -8; z <= 8 && !noRock; z++) {
        if (F.canPlace('house', x, z, 0) && !F.canPlace('mine', x, z, 0) && noRockNear(x, z)) noRock = {x, z};
      }
      const farOk = !!noRock;
      let spot = null;
      for (let x = -9; x <= 9 && !spot; x++) for (let z = -9; z <= 9 && !spot; z++) {
        if (!F.canPlace('mine', x, z, 0)) continue;
        const cells = F.footprintCells('mine', x, z, 0);
        if (cells.some(c => c.type === 'rock')) continue; // keep the rock tile intact so the mine stays active
        spot = {x, z};
      }
      const nearOk = !!spot && F.canPlace('mine', spot.x, spot.z, 0) === true;
      for (const b of F.buildings) if (['farm', 'lumber', 'woodcutter', 'gather'].includes(b.type)) b.active = false;
      F.resources.wood = Math.max(F.resources.wood, 100); F.resources.stone = Math.max(F.resources.stone, 100);
      let placed = false;
      if (spot) placed = F.placeBuilding('mine', spot.x, spot.z, 0, true) === true;
      const mineB = F.buildings[F.buildings.length - 1];
      const ore0 = F.resources.ore, del0 = F.deliveries.ore;
      if (placed) F.fast(220);
      const built = placed && mineB.type === 'mine' && mineB.progress >= 1;
      if (built) F.fast(60);
      return {
        noRock, farOk, spot, nearOk, placed, built,
        ore0, ore: F.resources.ore, del0, delOre: F.deliveries.ore,
        rocksLeftNear: spot ? F.grid.filter(t => t.type === 'rock' && Math.hypot(t.wx - spot.x, t.wz - spot.z) <= 2.0).length : 0,
      };
    }""")
    print("  mine:", mine)
    check("S20.2 mine rejected on open ground, placeable next to rock, completes and delivers ore (resources.ore & deliveries.ore grow together)",
          mine["farOk"] and mine["nearOk"] and mine["placed"] and mine["built"]
          and mine["ore"] > mine["ore0"] and mine["delOre"] > mine["del0"]
          and abs((mine["ore"] - mine["ore0"]) - (mine["delOre"] - mine["del0"])) < 1e-6,
          mine)

    # ---- S20.3 blacksmith conversion + tools cap (uses local ore input buffer) --------------------
    smith = page.evaluate("""() => {
      const F = window.__frost;
      for (const b of F.buildings) b.active = false; // only the new blacksmith will run
      F.resources.wood = Math.max(F.resources.wood, 150); F.resources.stone = Math.max(F.resources.stone, 100);
      let spot = null;
      for (let x = -9; x <= 9 && !spot; x++) for (let z = -9; z <= 9 && !spot; z++) {
        if (F.canPlace('blacksmith', x, z, 0)) spot = {x, z};
      }
      if (!spot) return {spot: null};
      const placed = F.placeBuilding('blacksmith', spot.x, spot.z, 0, true) === true;
      const bs = F.buildings[F.buildings.length - 1];
      let t = 0;
      while (placed && bs.progress < 1 && t < 600) { F.fast(1); t++; }
      const built = placed && bs.type === 'blacksmith' && bs.progress >= 1;
      if (!built) return {spot, placed, built};
      // 8 ore + 2 wood already sit inside the blacksmith's two local buffers; clear leftover ore/wood
      // lots and carriers from the earlier mine run so no refill batch can alter the local buffers mid-measurement.
      for (const l of [...F.groundLots]) {
        if (l.kind !== 'ore' && l.kind !== 'wood') continue;
        for (const v of F.villagers) {
          if (v.lot === l) {
            delete l.worker;
            v.lot = null; v.state = 'idle'; v.job = null; v.carry = null; v.carryAmount = 0;
            if (v.cargo) v.cargo.visible = false;
          }
        }
        const idx = F.groundLots.indexOf(l); if (idx >= 0) F.groundLots.splice(idx, 1);
      }
      for (const v of F.villagers) {
        if (v.carry === 'ore' || v.carry === 'wood') {
          v.carry = null; v.carryAmount = 0; v.state = 'idle'; v.job = null;
          if (v.cargo) v.cargo.visible = false;
        }
      }
      F.resources.ore = 0; F.resources.wood = 0; F.resources.tools = 20; F.resources.toolWear = 0;
      if (!bs.inputs) bs.inputs = {};
      bs.inputs.ore = 8; bs.inputs.wood = 2;
      bs.stopAt = 30; // Explicit storage-capacity fixture; not the automatic replacement target.
      const baseDel = F.deliveries.tools || 0;
      let first = null, second = null;
      for (let i = 0; i < 8000; i++) {
        F.step(0.05);
        const d = F.deliveries.tools || 0;
        if (!first && d >= baseDel + 1) first = {localOre: bs.inputs.ore, localWood: bs.inputs.wood, ore: F.resources.ore, wood: F.resources.wood, tools: F.resources.tools, d};
        else if (first && d >= first.d + 1) { second = {localOre: bs.inputs.ore, localWood: bs.inputs.wood, ore: F.resources.ore, wood: F.resources.wood, tools: F.resources.tools, d}; break; }
      }
      // tools=30: must stop crafting without consuming local ore/local wood or global wood
      bs.inputs.ore = 4; bs.inputs.wood = 2;
      F.resources.tools = 30; F.resources.ore = 0; F.resources.wood = 100;
      const delBefore = F.deliveries.tools || 0;
      F.fast(20);
      return {
        spot, placed, built, first, second, baseDel,
        dOreLocal: second ? second.localOre - 8 : null,
        dWoodLocal: second ? second.localWood - 2 : null,
        dTools: second ? second.tools - 20 : null,
        cap: {tools: F.resources.tools, ore: F.resources.ore, localOre: bs.inputs.ore, localWood: bs.inputs.wood, wood: F.resources.wood, delDelta: (F.deliveries.tools || 0) - delBefore},
      };
    }""")
    print("  blacksmith:", smith)
    def craft_snapshot_ok(snap, base_del):
        if not snap: return False
        consumed_ore = 8 - snap["localOre"]
        consumed_wood = 2 - snap["localWood"]
        if consumed_ore < 0 or consumed_ore % 2 != 0 or consumed_wood < 0: return False
        crafts = consumed_ore // 2
        delivered = snap["d"] - base_del
        # Each craft consumes exactly 2 local ore + 1 local wood (both global stocks are 0, so no refill);
        # delivery may lag by up to outputWait=2.
        return (snap["ore"] == 0 and snap["wood"] == 0 and consumed_wood == crafts
                and delivered >= 1 and 0 <= crafts - delivered <= 2
                and snap["tools"] == 20 + delivered)
    base_del = smith.get("baseDel")
    check("S20.3 blacksmith turns 2 local ore + 1 local wood into 1 tool (deliveries lag crafts by <= outputWait=2) and stops at tools=30",
          smith.get("built") is True and smith.get("first") is not None and smith.get("second") is not None
          and craft_snapshot_ok(smith["first"], base_del) and craft_snapshot_ok(smith["second"], base_del)
          and smith["second"]["d"] == base_del + 2
          and smith["cap"]["tools"] == 30 and smith["cap"]["ore"] == 0 and smith["cap"]["localOre"] == 4
          and smith["cap"]["localWood"] == 2 and smith["cap"]["wood"] == 100 and smith["cap"]["delDelta"] == 0,
          smith)

    # ---- S20.4 overview detail row + semantic stock row -------------------------------------------
    overview = page.evaluate("""() => {
      const F = window.__frost;
      F.resources.ore = 7; F.resources.tools = 13; F.resources.toolWear = 27;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden) { more.click(); F.renderPage(); }
      const rows = [...document.querySelectorAll('#pageContent .pageSection')].map(el => el.textContent.trim());
      const stockEls = [...document.querySelectorAll('#pageContent [data-overview-row="stock"]')];
      const smelt = rows.filter(t => t.startsWith('矿冶与工具'));
      const expectSmelt = '矿冶与工具 · 铁矿石 7 / 工具 13/30';
      return {
        page: F.activePage, stockCount: stockEls.length, stockRow: stockEls[0] ? stockEls[0].textContent.trim() : '',
        smeltCount: smelt.length, smeltRow: smelt[0] || '', expectSmelt,
      };
    }""")
    print("  overview:", overview)
    check("S20.4 overview shows 矿冶与工具 · 铁矿石 X / 工具 Y/30 and keeps one semantic stock row",
          overview["page"] == "overview" and overview["stockCount"] == 1
          and overview["stockRow"].startswith("全村库存 · 已入库 ")
          and overview["smeltCount"] == 1 and overview["smeltRow"] == overview["expectSmelt"],
          overview)

    # ---- S20.5 save / reload persistence ------------------------------------------------------------
    page.evaluate("""() => {
      const F = window.__frost;
      F.gameSpeed = 0;
      for (const b of F.buildings) b.active = false;
      F.resources.ore = 7; F.resources.tools = 13; F.resources.toolWear = 27;
      F.save();
      // Freeze page1's 5s autosave so it cannot overwrite the fixture while later pages load.
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, v) { if (k === 'frosthold-three-save') return; return orig.call(this, k, v); };
    }""")
    page2, errs2, logs2 = open_game(ctx, url)
    saved = page2.evaluate("""() => { const F = window.__frost;
      return {ore: F.resources.ore, tools: F.resources.tools, toolWear: F.resources.toolWear}; }""")
    print("  after reload:", saved)
    check("S20.5 save + reload preserves resources.ore / tools / toolWear (7 / 13 / 27)",
          saved["ore"] == 7 and saved["tools"] == 13 and saved["toolWear"] == 27, saved)

    # old save without the new fields should backfill zero (ore 0, tools 0, toolWear 0)
    page2.evaluate("""() => {
      const d = JSON.parse(localStorage.getItem('frosthold-three-save'));
      delete d.resources.ore; delete d.resources.tools; delete d.resources.toolWear;
      delete d.deliveries.ore; delete d.deliveries.tools;
      d.savedAt = Date.now();
      const orig = Storage.prototype.setItem;
      orig.call(localStorage, 'frosthold-three-save', JSON.stringify(d));
      // Freeze page2 autosave after writing the legacy fixture.
      Storage.prototype.setItem = function(k, v) { if (k === 'frosthold-three-save') return; return orig.call(this, k, v); };
    }""")
    page3, errs3, logs3 = open_game(ctx, url)
    old = page3.evaluate("""() => { const F = window.__frost;
      return {ore: F.resources.ore, tools: F.resources.tools, toolWear: F.resources.toolWear,
              delOre: F.deliveries.ore, delTools: F.deliveries.tools}; }""")
    print("  old-save backfill:", old)
    check("S20.5b old save missing ore/tools/toolWear backfills 0 / 0 / 0",
          old["ore"] == 0 and old["tools"] == 0 and old["toolWear"] == 0
          and old["delOre"] == 0 and old["delTools"] == 0, old)

    # ---- S20.6 page errors --------------------------------------------------------------------------
    check("S20.6 no page errors", len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0,
          (errs[:3], errs2[:3], errs3[:3]))
    b.close(); ctx.close()

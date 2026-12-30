"""S20: iron ore & tools -- mine / blacksmith / overview line / save-load.

Locks slice 2.1 (src/12-p2-tools.js):
  S20.1 build bar buttons + build popovers exist and enter the matching placement mode
  S20.2 mine rejected on open ground, placeable next to rock, hauls ore after completion
  S20.3 blacksmith turns 2 ore + 1 wood into 1 tool, stops at tools=30
  S20.4 overview adds the 矿冶与工具 line while the 中央堆场 row stays identical to s18
  S20.5 ore/tools/toolWear survive save+reload (old saves missing them backfill defaults)
  S20.6 no page errors
"""
from audit import check, open_game, launch


def scenario(pw, url):
    print("\n=== S20 iron ore & tools (mine / blacksmith / overview / persistence) ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    page.evaluate("() => { const F = window.__frost; if (F.p2 && F.p2.buildSequence) { F.p2.buildSequence.unlockAll(true); F.refreshHUD(); } }")

    # ---- S20.1 build bar buttons + build popovers + click into mode -------------------------------
    ui = page.evaluate("""() => {
      const F = window.__frost;
      const mb = document.querySelector('#buildbar [data-build="mine"]');
      const bb = document.querySelector('#buildbar [data-build="blacksmith"]');
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      document.querySelector('[data-page="build"]').click();
      F.renderPage();
      const content = document.getElementById('pageContent');
      content.querySelector('[data-category="industry"]').click();
      const cards = ['mine','blacksmith'].map(key=>{
        content.querySelector('[data-quick="'+key+'"]').click();
        return content.querySelector('#quickInfo:popover-open').textContent;
      });
      return {
        mineBtn: mb ? mb.textContent.trim() : null,
        smithBtn: bb ? bb.textContent.trim() : null,
        mineRow: cards.some(t => t.includes('矿场') && t.includes('20 木材 + 10 石料') && t.includes('靠近岩石露头开采铁矿石')),
        smithRow: cards.some(t => t.includes('铁匠铺') && t.includes('25 木材 + 10 石料') && t.includes('把铁矿石与木材锻造成工具')),
        mineModeBtn: !!content.querySelector('[data-quick="mine"]'),
        smithModeBtn: !!content.querySelector('[data-quick="blacksmith"]'),
      };
    }""")
    print("  build UI:", ui)

    def click_mode(mode):
        return page.evaluate("""(mode) => {
          const F = window.__frost;
          const panel = document.getElementById('pagePanel');
          if (!panel.classList.contains('open')) panel.classList.add('open');
          document.querySelector('[data-page="build"]').click();
          F.renderPage();
          document.querySelector('#pageContent [data-quick="' + mode + '"]').click();
          const btn = document.querySelector('#pageContent [data-mode="' + mode + '"]');
          if (!btn) return {clicked: false, mode: F.mode};
          btn.click();
          return {clicked: true, mode: F.mode, panelOpen: panel.classList.contains('open')};
        }""", mode)

    m_mine = click_mode("mine")
    m_smith = click_mode("blacksmith")
    print("  click mine ->", m_mine, "| click blacksmith ->", m_smith)
    check("S20.1 buildbar buttons (矿场/铁匠铺) + build popovers exist and clicking enters matching mode",
          ui["mineBtn"] == "⛏ 矿场 · 20木10石" and ui["smithBtn"] == "🔨 铁匠铺 · 25木10石"
          and ui["mineRow"] and ui["smithRow"] and ui["mineModeBtn"] and ui["smithModeBtn"]
          and m_mine["clicked"] and m_mine["mode"] == "mine"
          and m_smith["clicked"] and m_smith["mode"] == "blacksmith",
          {"ui": ui, "mine": m_mine, "smith": m_smith})

    # ---- S20.2 mine placement rule + ore delivery ---------------------------------------------------
    mine = page.evaluate("""() => {
      const F = window.__frost;
      const footOk = (x, z) => {
        const cells = F.footprintCells('mine', x, z, 0);
        return cells.length && cells.every(c => c && c.owned && c.type !== 'water' && !c.build)
          && Math.max(...cells.map(c => c.y)) - Math.min(...cells.map(c => c.y)) <= 0.42;
      };
      const noRockNear = (x, z) => !F.grid.some(t => t.type === 'rock' && Math.hypot(t.wx - x, t.wz - z) <= 2.0);
      let noRock = null;
      for (const t of F.grid) {
        if (!t.owned || t.type === 'water' || t.build) continue;
        const x = Math.round(t.wx), z = Math.round(t.wz);
        if (footOk(x, z) && noRockNear(x, z)) { noRock = {x, z}; break; }
      }
      const farOk = !!noRock && F.canPlace('mine', noRock.x, noRock.z, 0) === false;
      // expand territory to the whole non-water map, then find a valid 2x2 footprint next to a rock
      for (const t of F.grid) if (t.type !== 'water') t.owned = true;
      let spot = null;
      for (let x = -9; x <= 9 && !spot; x++) for (let z = -9; z <= 9 && !spot; z++) {
        if (!F.canPlace('mine', x, z, 0)) continue;
        const cells = F.footprintCells('mine', x, z, 0);
        if (cells.some(c => c.type === 'rock')) continue; // keep the rock tile intact so the mine stays active
        spot = {x, z};
      }
      const nearOk = !!spot && F.canPlace('mine', spot.x, spot.z, 0) === true;
      // silence other producers so ore can only come from the mine
      for (const b of F.buildings) if (['farm', 'lumber', 'woodcutter', 'gather'].includes(b.type)) b.active = false;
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

    # ---- S20.3 blacksmith conversion + tools cap ----------------------------------------------------
    smith = page.evaluate("""() => {
      const F = window.__frost;
      for (const b of F.buildings) b.active = false; // only the new blacksmith will run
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
      const base = {ore: 10, wood: 100, tools: 20};
      F.resources.ore = base.ore; F.resources.wood = base.wood; F.resources.tools = base.tools; F.resources.toolWear = 0;
      const baseDel = F.deliveries.tools || 0;
      let first = null, second = null;
      for (let i = 0; i < 8000; i++) {
        F.step(0.05);
        const d = F.deliveries.tools || 0;
        if (!first && d >= baseDel + 1) first = {ore: F.resources.ore, wood: F.resources.wood, tools: F.resources.tools, d};
        else if (first && d >= first.d + 1) { second = {ore: F.resources.ore, wood: F.resources.wood, tools: F.resources.tools, d}; break; }
      }
      // tools=30: must stop crafting without consuming ore/wood
      F.resources.tools = 30; F.resources.ore = 10; F.resources.wood = 100;
      const delBefore = F.deliveries.tools || 0;
      F.fast(20);
      return {
        spot, placed, built, first, second,
        dOre: second ? second.ore - base.ore : null,
        dWood: second ? second.wood - base.wood : null,
        dTools: second ? second.tools - base.tools : null,
        cap: {tools: F.resources.tools, ore: F.resources.ore, wood: F.resources.wood, delDelta: (F.deliveries.tools || 0) - delBefore},
      };
    }""")
    print("  blacksmith:", smith)
    check("S20.3 blacksmith turns 2 ore + 1 wood into 1 tool (2 deliveries: -4 ore / -2 wood / +2 tools) and stops at tools=30",
          smith.get("built") is True and smith.get("first") is not None and smith.get("second") is not None
          and smith["first"]["ore"] == 8 and smith["first"]["wood"] == 99 and smith["first"]["tools"] == 21
          and smith["dOre"] == -4 and smith["dWood"] == -2 and smith["dTools"] == 2
          and smith["cap"]["tools"] == 30 and smith["cap"]["ore"] == 10 and smith["cap"]["wood"] == 100
          and smith["cap"]["delDelta"] == 0,
          smith)

    # ---- S20.4 overview line + unchanged 中央堆场 row ------------------------------------------------
    overview = page.evaluate("""() => {
      const F = window.__frost;
      F.resources.ore = 7; F.resources.tools = 13; F.resources.toolWear = 27;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const rows = [...document.querySelectorAll('#pageContent .pageSection')].map(el => el.textContent.trim());
      const center = rows.filter(t => t.startsWith('中央堆场'));
      const smelt = rows.filter(t => t.startsWith('矿冶与工具'));
      const expectCenter = `中央堆场 · 已入库 ${Math.floor(F.resources.wood)} 木材 / ${Math.floor(F.resources.food)} 食物 / ${Math.floor(F.resources.stone)} 石料 / ${Math.floor(F.resources.firewood ?? 0)} 木柴`;
      const expectSmelt = '矿冶与工具 · 铁矿石 7 / 工具 13/30';
      return {
        page: F.activePage, centerCount: center.length, centerRow: center[0] || '', expectCenter,
        smeltCount: smelt.length, smeltRow: smelt[0] || '', expectSmelt,
      };
    }""")
    print("  overview:", overview)
    check("S20.4 overview shows 矿冶与工具 · 铁矿石 X / 工具 Y/30 and keeps the 中央堆场 row identical to s18",
          overview["page"] == "overview" and overview["centerCount"] == 1
          and overview["centerRow"] == overview["expectCenter"]
          and overview["smeltCount"] == 1 and overview["smeltRow"] == overview["expectSmelt"],
          overview)

    # ---- S20.5 save / reload persistence ------------------------------------------------------------
    page.evaluate("""() => {
      const F = window.__frost;
      F.resources.ore = 7; F.resources.tools = 13; F.resources.toolWear = 27;
      F.save();
    }""")
    page2, errs2, logs2 = open_game(ctx, url)
    saved = page2.evaluate("""() => { const F = window.__frost;
      return {ore: F.resources.ore, tools: F.resources.tools, toolWear: F.resources.toolWear}; }""")
    print("  after reload:", saved)
    check("S20.5 save + reload preserves resources.ore / tools / toolWear (7 / 13 / 27)",
          saved["ore"] == 7 and saved["tools"] == 13 and saved["toolWear"] == 27, saved)

    # old save without the new fields should backfill defaults (ore 0, tools 20, toolWear 0)
    page2.evaluate("""() => {
      const d = JSON.parse(localStorage.getItem('frosthold-three-save'));
      delete d.resources.ore; delete d.resources.tools; delete d.resources.toolWear;
      delete d.deliveries.ore; delete d.deliveries.tools;
      d.savedAt = Date.now();
      localStorage.setItem('frosthold-three-save', JSON.stringify(d));
    }""")
    page3, errs3, logs3 = open_game(ctx, url)
    old = page3.evaluate("""() => { const F = window.__frost;
      return {ore: F.resources.ore, tools: F.resources.tools, toolWear: F.resources.toolWear,
              delOre: F.deliveries.ore, delTools: F.deliveries.tools}; }""")
    print("  old-save backfill:", old)
    check("S20.5b old save missing ore/tools/toolWear backfills 0 / 20 / 0",
          old["ore"] == 0 and old["tools"] == 20 and old["toolWear"] == 0
          and old["delOre"] == 0 and old["delTools"] == 0, old)

    # ---- S20.6 page errors --------------------------------------------------------------------------
    check("S20.6 no page errors", len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0,
          (errs[:3], errs2[:3], errs3[:3]))
    b.close(); ctx.close()

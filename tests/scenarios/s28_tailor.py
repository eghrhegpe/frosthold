"""S28: tailor workshop (Round 4 calibration) -- 2 leather -> 1 clothes, winter fuel mitigation.

Locks the narrow prototype in src/18-tailor.js:
  S28.1 buildbar button / build-page row / click-to-place mode; default placement rules
         (open ground accepted; water and occupied footprints rejected; no custom rule).
  S28.2 free-build + complete, leather=10, other posts shut down: leather is consumed 2 per
         cycle and clothes are hauled into stock (resources.clothes & deliveries.clothes grow,
         resources.leatherUsed matches 2 * delivered clothes; a villager is seen carrying clothes).
  S28.3 coverage line + tool/leather ledger line render on the overview; still exactly 6 statCards
         (no new card), and the pre-existing 矿冶与工具 / 狩猎与皮革 lines stay.
  S28.4 same pop/time winter comparison: clothes=0 drains at the raw rate, full coverage drains
         at * (1 - k), k=P2_CLOTHES_FUEL_K=0.30 (observed ratio ~0.70).
  S28.5 save/reload keeps clothes / leatherUsed / deliveries.clothes / leather; a legacy save
         missing the new fields backfills 0; no page errors across all contexts.

The page is an ES module, so p2.clothesCoverage() is not reachable from page.evaluate; the
coverage value is asserted through the overview line it renders. Exact formula checks live in
experiments/tailor/clothes-impact-probe.mjs (Node, no browser).
"""
from audit import check, open_game, launch

TAILOR_BTN = "🧥 裁缝铺 · 25木"
SAVE_KEY = "frosthold-three-save"


def _find_spot(page, want_forest=None):
    """Expand ownership and scan for a 2x2 tailor footprint; returns a dict of candidates."""
    return page.evaluate(r"""() => {
      const F = window.__frost;
      const footOk = (x, z) => {
        const cells = F.footprintCells('tailor', x, z, 0);
        return cells.length >= 4 && cells.every(c => c && c.type !== 'water' && !c.build)
          && Math.max(...cells.map(c => c.y)) - Math.min(...cells.map(c => c.y)) <= 0.42;
      };
      let grass = null, forest = null;
      for (let x = -9; x <= 9; x++) for (let z = -9; z <= 9; z++) {
        if (!footOk(x, z)) continue;
        if (F.canPlace('tailor', x, z, 0) !== true) continue;
        const cells = F.footprintCells('tailor', x, z, 0);
        const hasForest = cells.some(c => c.type === 'forest');
        if (hasForest) { if (!forest) forest = {x, z}; }
        else if (!grass) grass = {x, z};
      }
      // a water tile is rejected
      let water = null;
      for (const t of F.grid) {
        if (t.type === 'water') { water = {x: Math.round(t.wx), z: Math.round(t.wz)}; break; }
      }
      const waterReject = water ? F.canPlace('tailor', water.x, water.z, 0) : null;
      // an already occupied footprint is rejected
      const occ = F.buildings.find(b => b.progress >= 1);
      let occupied = null, occupiedReject = null;
      if (occ) {
        occupied = {x: occ.x, z: occ.z, type: occ.type};
        occupiedReject = F.canPlace('tailor', occ.x, occ.z, occ.rot || 0);
      }
      return {grass, forest, water, waterReject, occupied, occupiedReject};
    }""")


def scenario(pw, url):
    print("\n=== S28 tailor workshop: leather -> clothes, winter fuel, persistence ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    page.evaluate("() => { const F = window.__frost; if (F.p2 && F.p2.buildSequence) { F.p2.buildSequence.unlockAll(true); F.refreshHUD(); } }")

    # ---- S28.1 build UI + mode + default placement rules ----------------------------------------
    ui = page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      document.querySelector('[data-page="build"]').click();
      F.renderPage();
      const content = document.getElementById('pageContent');
      const cat = content.querySelector('[data-category="industry"]');
      if (cat) cat.click();
      const card = content.querySelector('[data-build-card="tailor"]');
      const cardText = card ? card.textContent.replace(/\s+/g, ' ').trim() : null;
      const cardTitle = card ? card.title : null;
      let clicked = false, modeAfterClick = null, panelClosed = null;
      if (card && !card.disabled) {
        card.click();
        clicked = true;
        modeAfterClick = F.mode;
        panelClosed = !panel.classList.contains('open');
      }
      return {cardText, cardTitle, clicked, modeAfterClick, panelClosed};
    }""")
    spots = _find_spot(page)
    print("  build UI:", ui)
    print("  placement:", spots)
    check("S28.1 build page industry card for 裁缝铺 (25 wood; craft consumes 2 leather) enters tailor mode and closes panel",
          ui["cardText"] is not None and "裁缝铺" in ui["cardText"] and "25 木材" in ui["cardText"]
          and ui["cardTitle"] is not None and "每 6 秒消耗 2 皮革" in ui["cardTitle"]
          and ui["clicked"] and ui["modeAfterClick"] == "tailor" and ui["panelClosed"] is True,
          {"ui": ui, "spots": spots})
    check("S28.1b default placement: open grass accepted; water and occupied footprints rejected "
          "(no tailor-specific forest requirement; forest is cleared as obstacles)",
          spots["grass"] is not None and spots["waterReject"] is False
          and spots["occupiedReject"] is False, spots)

    # ---- S28.2 free build, finish, leather=10, other posts off -> 2 leather -> 1 clothes delivered -
    spot = spots["grass"] or spots["forest"]
    prod = page.evaluate(r"""(spot) => {
      const F = window.__frost;
      F.setMode('select');
      F.resources.wood = 300; F.resources.stone = 300; F.resources.food = 500;
      F.resources.health = 100;
      F.raidTimer = 1e9; F.popTimer = 1e9;
      const placed = F.placeBuilding('tailor', spot.x, spot.z, 0, true);
      const hut = F.buildings[F.buildings.length - 1];
      for (let i = 0; i < 6000 && hut.progress < 1; i++) F.stepWorld(0.05); // up to 300 s construction
      const built = placed && hut.type === 'tailor' && hut.progress >= 1;
      // shut every other post; settle in-flight hauling before we start the leather counter
      for (const b of F.buildings) if (b !== hut) b.active = false;
      F.seasonIndex = 0; F.seasonTime = 0;
      F.fast(40, 0.05);
      const leatherBefore = F.resources.leather || 0;
      const usedBefore = F.resources.leatherUsed || 0;
      const clothesBefore = F.resources.clothes || 0;
      const delClothesBefore = F.deliveries.clothes || 0;
      F.resources.leather = 10;
      let carrySeen = false;
      let cycles = 0;
      const t0 = F.gameTime;
      for (let i = 0; i < 16000; i++) { // up to 800 s
        F.stepWorld(0.05);
        if (F.villagers.some(v => v.carry === 'clothes')) carrySeen = true;
        const n = (F.deliveries.clothes || 0) - delClothesBefore;
        if (n > cycles) cycles = n;
        if (n >= 5 && !F.villagers.some(v => v.carry === 'clothes')) break;
      }
      // let the last lot finish hauling
      F.fast(30, 0.05);
      const n = (F.deliveries.clothes || 0) - delClothesBefore;
      return {
        placed, built, progress: hut.progress, workers: hut.workers.length,
        leatherBefore, leatherAfter: F.resources.leather || 0,
        usedBefore, usedAfter: F.resources.leatherUsed || 0,
        clothesBefore, clothesAfter: F.resources.clothes || 0,
        delClothesBefore, delClothesAfter: F.deliveries.clothes || 0,
        n, carrySeen, elapsed: F.gameTime - t0,
        leatherUsedDelta: (F.resources.leatherUsed || 0) - usedBefore,
        clothesStockDelta: (F.resources.clothes || 0) - clothesBefore,
        leatherDeltaAfterSettle: (F.resources.leather || 0) - 10,
        villagers: F.villagers.map(v => ({state: v.state, job: v.job ? v.job.type : null, carry: v.carry || null})),
      };
    }""", spot)
    print("  production:", {k: v for k, v in prod.items() if k != "villagers"})
    check("S28.2 tailor completes for free and each 2 leather cycle delivers 1 clothes to stock "
          "(resources.clothes & deliveries.clothes grow; leatherUsed = 2*n; a villager carries clothes)",
          prod["placed"] and prod["built"] and prod["n"] >= 2
          and prod["carrySeen"] is True
          and abs(prod["clothesStockDelta"] - prod["n"]) < 1e-6
          and abs(prod["leatherUsedDelta"] - 2 * prod["n"]) < 1e-6
          and abs(prod["leatherDeltaAfterSettle"] + 2 * prod["n"]) < 1e-6,
          prod)

    # ---- S28.3 coverage line + ledger line; still 6 statCards; old lines survive -----------------
    ov = page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.clothes = 2;
      F.resources.leatherUsed = 7;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
      const secs = [...document.querySelectorAll('#pageContent .pageSection')]
        .map(el => el.textContent.replace(/\s+/g, ' ').trim());
      const clothesLine = secs.find(s => s.startsWith('衣物与裁缝')) || null;
      const ledgerLine = secs.find(s => s.includes('工具/皮革台账')) || null;
      const miningLine = secs.find(s => s.startsWith('矿冶与工具')) || null;
      const huntLine = secs.find(s => s.startsWith('狩猎与皮革')) || null;
      return {
        pop: F.villagers.length,
        statCards: document.querySelectorAll('#pageContent .statCard').length,
        clothesLine, ledgerLine, miningLine, huntLine,
        expectClothes: `衣物与裁缝 · 成衣 2 件（全员覆盖 ${Math.round(2 / Math.max(1, F.villagers.length) * 100)}%）`,
      };
    }""")
    print("  overview:", ov)
    check("S28.3 overview shows 衣物与裁缝 coverage line (2 pieces / rounded pct) and the 工具/皮革台账 "
          "line with 裁缝消耗, keeps exactly 6 statCards and the prior tool/hunter ledger lines",
          ov["clothesLine"] == ov["expectClothes"]
          and ov["ledgerLine"] is not None and "皮革累计入库" in ov["ledgerLine"]
          and "裁缝消耗 7" in ov["ledgerLine"]
          and ov["statCards"] == 6 and ov["miningLine"] is not None and ov["huntLine"] is not None,
          ov)

    # ---- S28.4 winter fuel: clothes=0 vs clothes>=pop, same pop/time; ratio ~ 1-k --------------
    winter = page.evaluate(r"""() => {
      const F = window.__frost;
      for (const b of F.buildings) b.active = false;
      F.raidTimer = 1e9; F.popTimer = 1e9;
      F.resources.food = 500; F.resources.health = 100;
      F.seasonIndex = 0; F.seasonTime = 0;
      F.fast(60, 0.05); // settle any in-flight deliveries before measuring
      const pop = F.villagers.length;
      function run(clothes) {
        F.seasonIndex = 3; F.seasonTime = 0;
        F.resources.firewood = 1e5;
        F.resources.clothes = clothes;
        const f0 = F.resources.firewood;
        const dFire0 = F.deliveries.firewood || 0;
        F.fast(60, 0.05);
        const delivered = (F.deliveries.firewood || 0) - dFire0;
        const drained = (f0 - F.resources.firewood) - delivered; // subtract any late firewood haul
        return {clothes, f0, f1: F.resources.firewood, drained, delivered,
                season: F.seasonIndex, seasonTime: F.seasonTime};
      }
      const bare = run(0);
      const full = run(pop);
      const expBare = pop * 60 * 0.012;
      const expFull = expBare * (1 - 0.30);
      return {pop, bare, full, expBare, expFull,
              ratio: bare.drained > 0 ? full.drained / bare.drained : null};
    }""")
    print("  winter comparison:", winter)
    check("S28.4 over the same 60 s winter window, clothes=0 drains at pop*dt*0.012 and full coverage "
          "(clothes>=pop) drains at *0.70 (k=0.30); observed ratio within 0.02",
          winter["bare"]["season"] == 3 and winter["full"]["season"] == 3
          and abs(winter["bare"]["drained"] - winter["expBare"]) < 0.02
          and abs(winter["full"]["drained"] - winter["expFull"]) < 0.02
          and winter["ratio"] is not None and abs(winter["ratio"] - 0.70) < 0.02,
          winter)

    # ---- S28.5 save/reload + legacy backfill -----------------------------------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.clothes = 7;
      F.resources.leatherUsed = 12;
      F.deliveries.clothes = 3;
      F.resources.leather = 5;
      F.deliveries.leather = 9;
      F.save();
    }""")
    page2, errs2, logs2 = open_game(ctx, url)
    saved = page2.evaluate(r"""() => {
      const F = window.__frost;
      return {clothes: F.resources.clothes, leatherUsed: F.resources.leatherUsed,
              delClothes: F.deliveries.clothes, leather: F.resources.leather,
              delLeather: F.deliveries.leather};
    }""")
    print("  after reload:", saved)
    check("S28.5 save+reload preserves clothes / leatherUsed / deliveries.clothes / leather",
          saved == {"clothes": 7, "leatherUsed": 12, "delClothes": 3, "leather": 5, "delLeather": 9},
          saved)

    # Build the legacy save (new fields deleted) in page2, then seed it into a fresh isolated
    # context via an init script. A still-open autosaving page in the shared context would otherwise
    # rewrite the deleted fields before the reload reads them.
    import json as _json
    legacy_json = page2.evaluate(r"""() => {
      const key = '""" + SAVE_KEY + r"""';
      const d = JSON.parse(localStorage.getItem(key));
      delete d.resources.clothes;
      delete d.resources.leatherUsed;
      delete d.deliveries.clothes;
      d.savedAt = Date.now();
      return JSON.stringify(d);
    }""")
    page2.close()
    page.close()  # 关闭原始自动存档页：否则其 5s setInterval 会覆盖下面写入的旧档
    # Seed the legacy save through a same-context blank page: avoids cold concurrent WebGL contexts
    # (slow/flaky on SwiftShader) and there is no other open tab left to autosave over it.
    editor = ctx.new_page()
    editor.goto(url.rsplit('/', 1)[0] + '/__legacy_tailor_edit__', wait_until="domcontentloaded")
    editor.evaluate("(raw) => localStorage.setItem(%s, raw)" % _json.dumps(SAVE_KEY), legacy_json)
    editor.close()
    page3, errs3, logs3 = open_game(ctx, url)
    old = page3.evaluate(r"""() => {
      const F = window.__frost;
      return {clothes: F.resources.clothes, leatherUsed: F.resources.leatherUsed,
              delClothes: F.deliveries.clothes};
    }""")
    print("  legacy backfill:", old)
    check("S28.5b legacy save missing clothes/leatherUsed/deliveries.clothes backfills 0",
          old == {"clothes": 0, "leatherUsed": 0, "delClothes": 0}, old)

    check("S28.6 no page errors across all contexts",
          len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0,
          (errs[:3], errs2[:3], errs3[:3]))
    b.close()
    ctx.close()

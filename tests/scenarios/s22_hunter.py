"""S22: hunter lodge (slice 2.4).

Locks the hunter building end to end:
  S22.1 buildbar button + build card, click enters hunter mode, open ground rejected / forest spot accepted
  S22.2 free-build + fast completion -> each delivery adds ~2.5 food + ~1 leather (foodTypes.protein too if present)
  S22.3 winter delivery still carries exactly 2.5 food / 1 leather (no seasonal multiplier)
  S22.4 clearing every live tree within 4.5 tiles stops the job (no hunter workers) and leather stops growing
  S22.5 overview adds the 狩猎与皮革 line and keeps the 中央堆场 row identical to the s18 expectation
  S22.6 no page errors
"""
from audit import check, open_game, launch

HUNTER_BTN = "🏹 狩猎小屋 · 15木"


def near(a, b, eps=1e-6):
    return a is not None and abs(a - b) <= eps


def scenario(pw, url):
    print("\n=== S22 hunter lodge: protein + leather, forest adjacency, stops when forest cleared ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    # This scenario deliberately tests the historic forest-quota rule, not a new world.
    historical = page.evaluate("""() => {
      const F=window.__frost;F.gameSpeed=0;F.save();const d=JSON.parse(localStorage.getItem(F.saveSlot));
      d.features.wildlife=false;d.herds=[];d.herdIdSeq=1;
      d.wildlifeLedger={initialPopulation:0,births:0,deaths:0,harvests:0};
      localStorage.setItem(F.saveSlot,JSON.stringify(d));return F.load() && GameAPI.observe().wildlife.mode==='legacy-forest';
    }""")
    check("S22 historical native-world compatibility fixture loaded", historical, historical)

    # S22.1 buildbar button, build card, mode switch, placement rules
    ui = page.evaluate(r"""() => {
      const F = window.__frost;
      const btn = document.querySelector('#buildbar [data-build="hunter"]');
      const barText = btn ? btn.textContent.trim() : null;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      document.querySelector('[data-page="build"]').click();
      const content = document.getElementById('pageContent');
      content.querySelector('[data-category="food"]').click();
      const modeBtn = content.querySelector('[data-build-card="hunter"]');
      const info = modeBtn.textContent;
      const row = info.includes('狩猎小屋') && info.includes('15 木材') ? info : null;
      if (!btn) return { barText: null };
      modeBtn.click();
      const mode = F.mode;
      const forestNear = (x, z) => F.grid.filter(t => t.type === 'forest' && !t.build && Math.hypot(t.wx - x, t.wz - z) <= 4.5).length;
      let noForestSpot = null, placeSpot = null;
      for (const t of F.grid) {
        if (t.type === 'water' || t.build) continue;
        const x = Math.round(t.wx), z = Math.round(t.wz);
        const cells = F.footprintCells('hunter', x, z, 0);
        if (!cells.length || cells.some(c => !c || c.type === 'water' || c.build)) continue;
        if (Math.max(...cells.map(c => c.y)) - Math.min(...cells.map(c => c.y)) > 0.42) continue;
        const n = forestNear(x, z);
        if (!noForestSpot && n < 3 && F.canPlace('hunter', x, z, 0) === false) noForestSpot = { x, z, forest: n };
        if (!placeSpot && n >= 3 && F.canPlace('hunter', x, z, 0) === true) placeSpot = { x, z, forest: n };
      }
      return {
        barText, row, hasModeBtn: !!modeBtn, mode, noForestSpot, placeSpot,
        rejected: noForestSpot ? F.canPlace('hunter', noForestSpot.x, noForestSpot.z, 0) : null,
        accepted: placeSpot ? F.canPlace('hunter', placeSpot.x, placeSpot.z, 0) : null,
      };
    }""")
    print("  ui/placement:", ui)
    check("S22.1 buildbar button + build card exist, click enters hunter mode, open ground rejected, forest spot accepted",
          ui.get("barText") == HUNTER_BTN and ui.get("row") is not None and ui.get("hasModeBtn")
          and ui.get("mode") == "hunter" and ui.get("noForestSpot") is not None
          and ui.get("rejected") is False and ui.get("placeSpot") is not None and ui.get("accepted") is True,
          ui)

    # S22.2 free-build, fast to completion, observe two summer deliveries
    res = page.evaluate(r"""(spot) => {
      const F = window.__frost;
      F.buildings.forEach(b => { if (['farm', 'lumber', 'woodcutter'].includes(b.type)) b.active = false; });
      if (F.resources.tools !== undefined) F.resources.tools = 20;
      F.raidTimer = 1e9;
      F.setMode('select');
      const placed = F.placeBuilding('hunter', spot.x, spot.z, 0, true);
      const hut = F.buildings[F.buildings.length - 1];
      F.fast(140, 0.05);
      const built = placed && hut.type === 'hunter' && hut.progress >= 1;
      F.seasonIndex = 1; F.seasonTime = 0;
      const awaitDelivery = () => {
        const dL0 = F.deliveries.leather, rL0 = F.resources.leather;
        let carrySeen = null;
        for (let i = 0; i < 2400; i++) {
          const fBefore = F.resources.food;
          const ft = F.resources.foodTypes;
          const pBefore = ft ? ft.protein : null;
          F.stepWorld(0.05);
          for (const v of F.villagers) {
            if (v.carry === 'hunter' && v.state === 'return' && v.carryAmount > 0)
              carrySeen = { carryAmount: v.carryAmount, carryLeather: v.carryLeather };
          }
          if (F.deliveries.leather > dL0) {
            const ft2 = F.resources.foodTypes;
            return {
              foodGain: F.resources.food - fBefore,
              proteinGain: pBefore != null ? ft2.protein - pBefore : null,
              leatherGain: F.deliveries.leather - dL0,
              resLeatherGain: F.resources.leather - rL0,
              carrySeen,
              foodTypesSumOk: ft2 ? Math.abs(ft2.grain + ft2.vegetable + ft2.protein + ft2.fruit - F.resources.food) < 0.01 : true,
            };
          }
        }
        return null;
      };
      const d1 = awaitDelivery(); const d2 = awaitDelivery();
      return { placed, built, progress: hut.progress, hasFoodTypes: !!F.resources.foodTypes, d1, d2,
               leather: F.resources.leather, deliveriesLeather: F.deliveries.leather };
    }""", ui["placeSpot"])
    print("  summer deliveries:", res)

    def good(d):
        return (d is not None and near(d["foodGain"], 2.5, 0.1)
                and near(d["proteinGain"] if d["proteinGain"] is not None else 2.5, 2.5, 0.1)
                and near(d["leatherGain"], 1, 0.001) and near(d["resLeatherGain"], 1, 0.001)
                and d["foodTypesSumOk"])

    check("S22.2 hunter built near forest; each summer delivery adds ~2.5 food (+protein if foodTypes exist) and ~1 leather",
          res["placed"] and res["built"] and res["progress"] >= 1 and res["deliveriesLeather"] > 0
          and good(res["d1"]) and good(res["d2"]),
          {"hasFoodTypes": res["hasFoodTypes"], "d1": res["d1"], "d2": res["d2"],
           "leather": res["leather"], "deliveriesLeather": res["deliveriesLeather"]})

    # S22.3 winter delivery: no seasonal multiplier
    winter = page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 3; F.seasonTime = 0;
      const dL0 = F.deliveries.leather;
      let carrySeen = null;
      for (let i = 0; i < 2400; i++) {
        for (const v of F.villagers) {
          if (v.carry === 'hunter' && v.state === 'return' && v.carryAmount > 0)
            carrySeen = { carryAmount: v.carryAmount, carryLeather: v.carryLeather };
        }
        const fBefore = F.resources.food;
        F.stepWorld(0.05);
        if (F.deliveries.leather > dL0) {
          return { foodGain: F.resources.food - fBefore, leatherGain: F.deliveries.leather - dL0, carrySeen };
        }
      }
      return { foodGain: null, leatherGain: 0, carrySeen };
    }""")
    print("  winter delivery:", winter)
    check("S22.3 winter delivery still carries 2.5 food / 1 leather",
          winter["carrySeen"] is not None
          and winter["carrySeen"]["carryAmount"] == 2.5 and winter["carrySeen"]["carryLeather"] == 1
          and near(winter["foodGain"], 2.5, 0.1) and near(winter["leatherGain"], 1, 0.001), winter)

    # S22.4 clear every live tree within 4.5 tiles -> no hunter workers and no new leather
    stop = page.evaluate(r"""() => {
      const F = window.__frost;
      const hut = F.buildings.find(b => b.type === 'hunter');
      let felled = 0;
      for (let i = 0; i < F.treePositions.length; i++) {
        const p = F.treePositions[i];
        if (!F.removedForest.has(i) && Math.hypot(p.x - hut.x, p.z - hut.z) <= 4.5) {
          F.removedForest.add(i); // same felled-tree marker fellNearestTree/removeTreeInstance use
          const t = F.grid[p.cell]; if (t) t.type = 'grass';
          felled++;
        }
      }
      F.fast(20, 0.05);
      const leatherAtStop = F.deliveries.leather;
      const hunterWorkers = F.villagers.filter(v => v.job && v.job.type === 'hunter').length;
      F.fast(20, 0.05);
      const leatherLater = F.deliveries.leather;
      return { felled, hunterWorkers, leatherAtStop, leatherLater, anyHunterJob: F.villagers.some(v => v.job && v.job.type === 'hunter') };
    }""")
    print("  after clearing forest:", stop)
    check("S22.4 clearing all trees near the lodge removes every hunter worker and stops leather production",
          stop["felled"] > 0 and stop["hunterWorkers"] == 0 and not stop["anyHunterJob"]
          and near(stop["leatherLater"], stop["leatherAtStop"], 1e-9), stop)

    # S22.5 overview lines
    ov = page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      document.querySelector('#navPages [data-page="overview"]').click();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) more.click();
      F.renderPage();
      const content = document.getElementById('pageContent');
      const secs = [...content.querySelectorAll('.pageSection')].map(el => el.textContent.trim());
      const stockEls = [...content.querySelectorAll('[data-overview-row="stock"]')];
      const stock = stockEls.map(el => el.textContent.trim());
      const expectStock = new RegExp(`^全村库存 · 已入库 ${Math.floor(F.resources.wood)} 木材 / ${Math.floor(F.resources.food)} 即食口粮（原粮 [0-9.]+ · 面包 [0-9.]+） / [0-9.]+ 面粉（非即食） / ${Math.floor(F.resources.stone)} 石料 / ${Math.floor(F.resources.firewood ?? 0)} 木柴$`);
      const leatherLine = secs.find(t => t.startsWith('狩猎与皮革')) || null;
      const expectLeather = `狩猎与皮革 · 皮革 ${F.resources.leather.toFixed(1)}`;
      return { stock, expectPattern: String(expectStock), stockOk: stockEls.length === 1 && expectStock.test(stock[0]), leatherLine, expectLeather, leather: F.resources.leather };
    }""")
    print("  overview:", {"stock": ov["stock"], "leatherLine": ov["leatherLine"], "expectLeather": ov["expectLeather"]})
    check("S22.5 overview shows 狩猎与皮革 · 皮革 X (1 decimal) and keeps the exact 中央堆场 row from s18",
          ov["stockOk"] and ov["leatherLine"] == ov["expectLeather"], ov)

    check("S22.6 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

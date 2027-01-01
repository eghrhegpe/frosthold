"""S21: food categories (foodTypes) — overview row, boot defaults, legacy migration, routing and priority consumption.

Locks slice 2.2 (src/13-p2-food-types.js):
  S21.1 overview shows 「食物构成 · 谷物 X / 蔬菜 X / 肉类 X / 水果 X」 matching resources.foodTypes,
        and the 「中央堆场」 row stays exactly as s18 expects
  S21.2 fresh boot: four keys, finite/non-negative, sum === resources.food ≈ 86
  S21.3 legacy save without foodTypes migrates all food into vegetable after reload
  S21.4 gather hut: summer delivery raises only vegetable, autumn delivery only fruit
  S21.5 winter mixed stock: consumption drains only the largest category, sum === food
  S21.6 no page errors
"""
from audit import check, open_game, launch

KINDS = ["grain", "vegetable", "protein", "fruit"]


def _sum_types(t):
    return sum(t[k] for k in KINDS)


def scenario(pw, url):
    print("\n=== S21 foodTypes: overview row / boot defaults / migration / routing / priority consumption ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S21.1 overview 食物构成 row + 中央堆场 row unchanged -------------------------------
    info = page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden) { more.click(); F.renderPage(); }
      const stockRows = [...document.querySelectorAll('#pageContent [data-overview-row="stock"]')].map(el => el.textContent.trim());
      const foodRows = [...document.querySelectorAll('#pageContent [data-overview-row="food-types"]')].map(el => el.textContent.trim());
      return {
        page: F.activePage,
        stockCount: stockRows.length, stock: stockRows[0] || '',
        foodCount: foodRows.length, comp: foodRows[0] || '',
        wood: Math.floor(F.resources.wood), food: Math.floor(F.resources.food),
        stone: Math.floor(F.resources.stone), firewood: Math.floor(F.resources.firewood || 0),
        flour: F.resources.flour || 0,
        foodTypes: F.resources.foodTypes ? {...F.resources.foodTypes} : null,
        text: document.getElementById('pageContent').textContent,
      };
    }""")
    print("  overview rows:", {k: info[k] for k in ("stock", "comp", "foodCount")})
    ft = info["foodTypes"] or {}
    expect_stock_prefix = (f"全村库存 · 已入库 {info['wood']} 木材 / {info['food']} 即食口粮"
                          f"（原粮 {max(0, ft.get('grain', 0)):.1f} · 面包 {max(0, ft.get('bread', 0)):.1f}）"
                          f" / {max(0, info['flour']):.1f} 面粉（非即食） /")
    expect_stock_tail = f"{info['stone']} 石料 / {info['firewood']} 木柴"
    expect_comp = None
    if all(isinstance(ft.get(k), (int, float)) for k in KINDS):
        expect_comp = (f"食物构成 · 原粮 {max(0, ft['grain']):.1f} / 蔬菜 {max(0, ft['vegetable']):.1f}"
                       f" / 肉类 {max(0, ft['protein']):.1f} / 水果 {max(0, ft['fruit']):.1f}"
                       f" / 面包 {max(0, ft.get('bread', 0)):.1f} · 面粉 {max(0, info['flour']):.1f}（非即食）")
    check("S21.1 overview 详细视图语义行 data-overview-row=stock/food-types 唯一且值匹配 foodTypes",
          info["page"] == "overview" and info["stockCount"] == 1
          and info["stock"].startswith(expect_stock_prefix) and info["stock"].endswith(expect_stock_tail)
          and info["foodCount"] == 1 and expect_comp is not None and info["comp"] == expect_comp
          and all(lbl in info["comp"] for lbl in ("原粮", "蔬菜", "肉类", "水果", "面包", "面粉")),
          {"stock": info["stock"], "expectPrefix": expect_stock_prefix, "expectTail": expect_stock_tail, "comp": info["comp"], "expectComp": expect_comp})

    # ---- S21.2 fresh boot defaults ---------------------------------------------------------
    boot_ft = info["foodTypes"]
    keys_ok = bool(boot_ft) and all(isinstance(boot_ft.get(k), (int, float)) and boot_ft[k] >= 0 for k in KINDS)
    boot_sum = _sum_types(boot_ft) if keys_ok else None
    boot_food = page.evaluate("() => window.__frost.resources.food")
    print("  fresh boot:", {"foodTypes": boot_ft, "food": boot_food})
    check("S21.2 fresh boot has all four foodTypes keys, sum === food ≈ 86",
          keys_ok and boot_sum is not None and abs(boot_sum - boot_food) < 0.01
          and abs(boot_food - 86) < 1.5 and abs(boot_sum - 86) < 1.5,
          {"foodTypes": boot_ft, "sum": boot_sum, "food": boot_food})

    # ---- S21.3 legacy save without foodTypes migrates to vegetable --------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.save();
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      raw.savedAt = Date.now() + 100000;          // away = 0, no offline settlement drift
      raw.resources.food = 120;
      delete raw.resources.foodTypes;
      // 旧页面仍有 5 秒自动保存定时器；冻结该槽写入，避免它在 page2 读档前覆盖测试夹具。
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, v) { if (k === 'frosthold-three-save') return; return orig.call(this, k, v); };
      orig.call(localStorage, 'frosthold-three-save', JSON.stringify(raw));
    }""")
    page2, errs2, logs2 = open_game(ctx, url)
    page2.evaluate("() => { window.__frost.gameSpeed = 0 }")
    mig = page2.evaluate(r"""() => {
      const F = window.__frost;
      return {food: F.resources.food, foodTypes: F.resources.foodTypes ? {...F.resources.foodTypes} : null};
    }""")
    print("  migrated save:", mig)
    mft = mig["foodTypes"] or {}
    mig_keys_ok = all(isinstance(mft.get(k), (int, float)) and mft[k] >= 0 for k in KINDS)
    mig_sum = _sum_types(mft) if mig_keys_ok else None
    check("S21.3 legacy save without foodTypes loads with four keys, all food in vegetable, sum === food",
          mig_keys_ok and abs(mft["grain"]) < 1e-9 and abs(mft["protein"]) < 1e-9 and abs(mft["fruit"]) < 1e-9
          and mig_sum is not None and abs(mig["food"] - 120) < 1.5 and mig_sum > 118
          and abs(mft["vegetable"] - mig["food"]) < 1e-6 and abs(mig_sum - mig["food"]) < 0.01,
          {"food": mig["food"], "foodTypes": mft, "sum": mig_sum})
    page2.close()

    # ---- S21.4 gather hut routing: summer -> vegetable, autumn -> fruit ---------------------
    route = page.evaluate(r"""() => {
      const F = window.__frost; F.gameSpeed = 0;
      const KINDS = ['grain', 'vegetable', 'protein', 'fruit'];
      const sumT = t => t.grain + t.vegetable + t.protein + t.fruit;
      const snap = () => ({...F.resources.foodTypes});
      let worst = 0;
      const step = () => {
        F.step(0.05);
        const d = Math.abs(sumT(F.resources.foodTypes) - F.resources.food);
        if (!(d < 0.01)) worst = Math.max(worst, d);
      };
      // stop every other producer
      for (const b of F.buildings) if (b.type === 'farm' || b.type === 'lumber' || b.type === 'woodcutter') b.active = false;
      let spot = null;
      for (const t of F.grid) {
        if (t.type === 'water' || t.build) continue;
        const x = Math.round(t.wx), z = Math.round(t.wz);
        if (F.canPlace('gather', x, z, 0)) { spot = {x, z}; break; }
      }
      if (!spot) return {error: 'no gather spot'};
      F.resources.wood = 200;
      // 本断言只测采集品类路由：给足工具库存，让 45c4535 起按实际在岗使用者计算的
      // 工具覆盖率 = 1，采集单批固定为 3（零工具时为 0.65×3=1.95，属经济规则而非路由）。
      F.resources.tools = 20; F.resources.toolWear = 0;
      const placed = F.placeBuilding('gather', spot.x, spot.z, 0, true);
      const hut = F.buildings[F.buildings.length - 1];
      for (let i = 0; i < 6000 && hut.progress < 1; i++) step();
      const built = placed && hut.type === 'gather' && hut.progress >= 1;

      const clearInFlight = () => {
        // 上一季产出的地面批次/携带物仍可能在换季后送达；测当季新产出前先清掉，避免跨季串味。
        for (const v of F.villagers) { v.carry = null; v.carryAmount = 0; v.lot = null; v.state = 'idle'; v.path = []; }
        F.groundLots.splice(0, F.groundLots.length);
      };
      const waitDelivery = (season, stock, maxTicks) => {
        clearInFlight();
        F.seasonIndex = season; F.seasonTime = 0;
        F.resources.foodTypes = {...stock};
        F.resources.food = sumT(stock);
        const del0 = F.deliveries.food;
        let before = snap(), food0 = F.resources.food;
        for (let i = 0; i < maxTicks; i++) {
          step();
          if (F.deliveries.food > del0 + 1e-9) {
            return {before, after: snap(), food0, food1: F.resources.food,
                    del: F.deliveries.food - del0, ticks: i + 1};
          }
          before = snap(); food0 = F.resources.food;
        }
        return null;
      };
      const summer = waitDelivery(1, {grain: 60, vegetable: 30, protein: 10, fruit: 0}, 1600);
      const autumn = waitDelivery(2, {grain: 60, vegetable: 33, protein: 10, fruit: 0}, 1600);
      return {spot, placed, built, summer, autumn, worst,
              foodCap: F.foodCap(), food: F.resources.food, foodTypes: snap()};
    }""")
    print("  routing:", {k: route.get(k) for k in ("spot", "placed", "built", "worst")})
    if route.get("summer"):
        print("  summer delivery:", route["summer"])
    if route.get("autumn"):
        print("  autumn delivery:", route["autumn"])
    s, a = route.get("summer"), route.get("autumn")
    s_ok = bool(s) and abs((s["after"]["vegetable"] - s["before"]["vegetable"]) - 3) < 1e-4 \
        and abs(s["after"]["fruit"] - s["before"]["fruit"]) < 1e-9 \
        and abs(s["after"]["protein"] - s["before"]["protein"]) < 1e-9 \
        and abs((s["food1"] - s["food0"]) - 3) < 0.05 and abs(s["del"] - 3) < 1e-4
    a_ok = bool(a) and abs((a["after"]["fruit"] - a["before"]["fruit"]) - 3) < 1e-4 \
        and abs(a["after"]["vegetable"] - a["before"]["vegetable"]) < 1e-9 \
        and abs(a["after"]["protein"] - a["before"]["protein"]) < 1e-9 \
        and abs((a["food1"] - a["food0"]) - 3) < 0.05 and abs(a["del"] - 3) < 1e-4
    check("S21.4 gather hut summer delivery raises only vegetable (+3), autumn delivery raises only fruit (+3), sum===food throughout",
          not route.get("error") and route.get("placed") and route.get("built")
          and route.get("worst", 1) < 0.01 and s_ok and a_ok
          and abs(_sum_types(route.get("foodTypes") or {k: 0 for k in KINDS}) - route.get("food", 0)) < 0.01,
          {"summerOk": s_ok, "autumnOk": a_ok, "worst": route.get("worst"),
           "food": route.get("food"), "foodTypes": route.get("foodTypes"), "foodCap": route.get("foodCap")})

    # ---- S21.5 winter mixed stock: only the largest category is consumed -------------------
    cons = page.evaluate(r"""() => {
      const F = window.__frost; F.gameSpeed = 0;
      for (const b of F.buildings) b.active = false;
      // cancel any in-flight deliveries so the 1 s window only measures consumption
      for (const v of F.villagers) { v.carry = null; v.carryAmount = 0; v.state = 'idle'; v.path = []; v.job = null; }
      F.seasonIndex = 3; F.seasonTime = 0; F.popTimer = 999;
      F.resources.foodTypes = {grain: 10, vegetable: 40, protein: 20, fruit: 16};
      F.resources.food = 86;
      const before = {...F.resources.foodTypes}, f0 = F.resources.food, del0 = F.deliveries.food;
      const pop = F.villagers.length;
      let worst = 0;
      for (let i = 0; i < 20; i++) {
        F.step(0.05);
        const t = F.resources.foodTypes;
        worst = Math.max(worst, Math.abs(t.grain + t.vegetable + t.protein + t.fruit - F.resources.food));
      }
      return {pop, before, after: {...F.resources.foodTypes}, food0: f0, food1: F.resources.food,
              del: F.deliveries.food - del0, worst};
    }""")
    print("  winter consumption:", cons)
    exp = cons["pop"] * 1 * 0.035
    d_veg = cons["before"]["vegetable"] - cons["after"]["vegetable"]
    check("S21.5 winter mixed stock fast(1) drains only vegetable (largest) by pop*1*0.035; other types unchanged, sum===food",
          abs(d_veg - exp) < 1e-4 and abs(cons["after"]["grain"] - cons["before"]["grain"]) < 1e-9
          and abs(cons["after"]["protein"] - cons["before"]["protein"]) < 1e-9
          and abs(cons["after"]["fruit"] - cons["before"]["fruit"]) < 1e-9
          and abs(cons["del"]) < 1e-9 and cons["worst"] < 0.01
          and abs(_sum_types(cons["after"]) - cons["food1"]) < 0.01
          and abs((cons["food0"] - cons["food1"]) - exp) < 0.01,
          {"pop": cons["pop"], "expectedDrop": exp, "actualDrop": d_veg,
           "before": cons["before"], "after": cons["after"],
           "food0": cons["food0"], "food1": cons["food1"], "worst": cons["worst"]})

    # ---- S21.6 no page errors --------------------------------------------------------------
    check("S21.6 no page errors", len(errs) == 0 and len(errs2) == 0, (errs[:3], errs2[:3]))
    b.close(); ctx.close()
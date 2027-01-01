"""S23: health & happiness (slice 2.3, src/15-p2-wellbeing.js) — overview statGrid cards, low-mood label, persistence & legacy backfill.

Locks slice 2.3:
  S23.1 fresh boot overview statGrid shows 健康 card (85 · 营养 75%) and 幸福 card (85 · 正常（工作间隔 6 秒）),
        and keeps the original four statCards
  S23.2 winter + firewood 0 + tools 0 + recent breach -> target 10: after fast(2) the two cards show 幸福 10 摸鱼中（工作间隔 9 秒）
  S23.3 save + reload preserves resources.health / happiness / lastBreachAt
  S23.4 legacy save missing health/happiness/lastBreachAt backfills 85 / 85 / -1e9 after reload
  S23.5 no page errors
"""
from audit import check, open_game, launch


def _cards(page):
    """Return the overview statCards as [(bold value, small label), ...] after re-rendering the page."""
    return page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
      return [...document.querySelectorAll('#pageContent .statCard')].map(el => {
        const b = el.querySelector('b'), s = el.querySelector('small');
        return [b ? b.textContent.trim() : '', s ? s.textContent.trim() : ''];
      });
    }""")


def scenario(pw, url):
    print("\n=== S23 health & happiness: statGrid cards / low-mood label / persistence / legacy backfill ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S23.1 fresh boot: two new statCards + original four still present --------------------
    boot = page.evaluate(r"""() => {
      const F = window.__frost;
      F.gameSpeed = 0;
      return {health: F.resources.health, happiness: F.resources.happiness,
              healthRounded: Math.round(F.resources.health), happinessRounded: Math.round(F.resources.happiness),
              ft: F.resources.foodTypes ? {...F.resources.foodTypes} : null};
    }""")
    cards = _cards(page)
    print("  fresh boot:", boot, "cards:", cards)
    health_card = next((c for c in cards if c[1].startswith("健康")), None)
    happy_card = next((c for c in cards if c[1].startswith("幸福")), None)
    orig_labels = [c[1] for c in cards if not c[1].startswith(("健康", "幸福"))]
    # 零工具开局时幸福目标为 70+10-15=65；加载窗口内会从 85 向 65 漂移（实测 84），
    # 因而只锁定“卡片显示当前实际值且仍为正常状态”，不再要求精确停在 85。
    check("S23.1 fresh boot overview statGrid shows 健康 85 (食物品类 3/4) and 幸福 near fresh-start value (正常 工作间隔 6 秒) beside the original four cards",
          len(cards) == 6 and health_card is not None and happy_card is not None
          and health_card == [str(boot["healthRounded"]), "健康 · 营养 75%"]
          and happy_card == [str(boot["happinessRounded"]), "幸福 · 正常（工作间隔 6 秒）"]
          and abs(boot["health"] - 85) < 0.001 and 83.0 <= boot["happiness"] <= 85.001
          and len(orig_labels) == 4
          and any("已完工建筑" in s for s in orig_labels) and any("当前食物库存" in s for s in orig_labels),
          {"cards": cards, "health": boot["health"], "happiness": boot["happiness"], "ft": boot["ft"]})

    # ---- S23.2 low happiness state: winter, firewood 0, tools 0, breach just now -> target 10 ----
    low = page.evaluate(r"""() => {
      const F = window.__frost;
      F.gameSpeed = 0;
      F.seasonIndex = 3; F.seasonTime = 0;
      F.resources.firewood = 0; F.resources.tools = 0;
      F.resources.lastBreachAt = F.gameTime;
      F.resources.happiness = 10;
      F.fast(2, 0.05);
      return {happiness: F.resources.happiness, health: F.resources.health,
              healthRounded: Math.round(F.resources.health), happinessRounded: Math.round(F.resources.happiness)};
    }""")
    cards_low = _cards(page)
    print("  low state:", low, "cards:", cards_low)
    health_low = next((c for c in cards_low if c[1].startswith("健康")), None)
    happy_low = next((c for c in cards_low if c[1].startswith("幸福")), None)
    check("S23.2 low-happiness state keeps happiness at 10 and overview shows 幸福 · 摸鱼中（工作间隔 9 秒）",
          low["happinessRounded"] == 10 and abs(low["happiness"] - 10) < 0.05
          and happy_low == ["10", "幸福 · 摸鱼中（工作间隔 9 秒）"]
          and health_low is not None and health_low[0] == str(low["healthRounded"])
          and health_low[1].startswith("健康 · 营养 "),
          {"low": low, "happyCard": happy_low, "healthCard": health_low, "cards": cards_low})

    # ---- S23.3 save + reload preserves health / happiness / lastBreachAt (saved values are a fixed point, so no drift) ----
    # 必须同步 nutritionRate：health 每 tick 朝「按 nutritionRate 算出的目标」漂移（4 点/秒），
    # 而 open_game() 到 gameSpeed=0 之间有约 0.3–0.5s 真实加载窗口。只改 health=56.2 却保留旧
    # EMA（约 0.75 -> 目标 85）会让读档后的 health 在暂停前漂到 57–58，超出 ±0.2 容差。
    saved33 = page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 1; F.seasonTime = 0; F.resources.firewood = 30; F.resources.tools = 20;
      F.resources.foodTypes = {grain: 50, vegetable: 0.2, protein: 0, fruit: 0}; F.resources.food = 50.2;
      // 与 src/15-p2-wellbeing.js p2NutritionCoverage 同一公式：存量 / (人口*0.5)，clamp 0..1。
      const need = Math.max(1, F.villagers.length) * 0.5;
      F.resources.nutritionRate = {};
      for (const k of ['grain','vegetable','protein','fruit'])
        F.resources.nutritionRate[k] = Math.min(1, (F.resources.foodTypes[k] || 0) / need);
      F.resources.health = 56.2; F.resources.happiness = 65; F.resources.lastBreachAt = 777.5;   // targets: 56.2 (per-capita coverage [1,.08,0,0] -> mean .27) / 65 (summer, tools, breach)
      F.save();
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      raw.savedAt = Date.now() + 100000;          // away = 0: no offline settlement drift
      localStorage.setItem('frosthold-three-save', JSON.stringify(raw));
      return {need, rate: F.resources.nutritionRate};
    }""")
    print("  S23.3 saved nutrition coverage:", saved33)
    page2, errs2, logs2 = open_game(ctx, url)
    page2.evaluate("() => { window.__frost.gameSpeed = 0 }")
    kept = page2.evaluate(r"""() => {
      const F = window.__frost;
      return {health: F.resources.health, happiness: F.resources.happiness, lastBreachAt: F.resources.lastBreachAt};
    }""")
    print("  reloaded:", kept)
    check("S23.3 save + reload preserves resources.health / happiness / lastBreachAt",
          abs(kept["health"] - 56.2) <= 0.2 and abs(kept["happiness"] - 65) <= 0.2
          and abs(kept["lastBreachAt"] - 777.5) < 1e-9,
          kept)
    page2.close()

    # ---- S23.4 legacy save without health/happiness/lastBreachAt backfills 85 / 85 / -1e9 ----
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 1; F.seasonTime = 0; F.resources.firewood = 30; F.resources.tools = 20;   // calm state: 85/85 is a fixed point
      F.resources.foodTypes = {grain: 36, vegetable: 30, protein: 20, fruit: 0}; F.resources.food = 86;   // per-capita coverage 3/4 -> health target 85
      // 同步 EMA：S23.3 把 nutritionRate 写成了低覆盖值，这里必须按新库存重置，
      // 否则旧 EMA 会让读档后的 health 在加载窗口内偏离 85（与 S23.3 同一时序根因）。
      const need = Math.max(1, F.villagers.length) * 0.5;
      F.resources.nutritionRate = {};
      for (const k of ['grain','vegetable','protein','fruit'])
        F.resources.nutritionRate[k] = Math.min(1, (F.resources.foodTypes[k] || 0) / need);
      F.resources.health = 85; F.resources.happiness = 85;
      F.save();
      const SLOT = 'frosthold-three-save';
      const raw = JSON.parse(localStorage.getItem(SLOT));
      raw.savedAt = Date.now() + 100000;
      delete raw.resources.health; delete raw.resources.happiness; delete raw.resources.lastBreachAt;
      // 本页有 5s 定时存档，且开新页会触发旧页 visibilitychange→save()；若在删字段之后、
      // 新页读档之前再写一次，删掉的字段会被内存现值覆盖，S23.4 的「缺字段回填」就被时序掩盖。
      // 播种旧档后拦截本页对该槽位的后续写入；新页是独立 JS realm，不受影响。
      const nativeSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === SLOT) return;
        return nativeSetItem.call(this, key, value);
      };
      nativeSetItem.call(localStorage, SLOT, JSON.stringify(raw));
    }""")
    page3, errs3, logs3 = open_game(ctx, url)
    page3.evaluate("() => { window.__frost.gameSpeed = 0 }")
    back = page3.evaluate(r"""() => {
      const F = window.__frost;
      return {health: F.resources.health, happiness: F.resources.happiness, lastBreachAt: F.resources.lastBreachAt};
    }""")
    cards_back = _cards(page3)
    print("  legacy backfill:", back, "cards:", cards_back)
    back_cards_ok = any(c[1] == "健康 · 营养 75%" for c in cards_back) and any(c[1] == "幸福 · 正常（工作间隔 6 秒）" for c in cards_back)
    check("S23.4 legacy save missing health/happiness/lastBreachAt backfills 85 / 85 / -1e9 and renders 正常 cards",
          abs(back["health"] - 85) <= 1.5 and abs(back["happiness"] - 85) <= 1.5
          and isinstance(back["lastBreachAt"], (int, float)) and back["lastBreachAt"] < -1e6
          and back_cards_ok,
          {"backfill": back, "cards": cards_back})
    page3.close()

    # ---- S23.5 no page errors across all reloads ----------------------------------------------
    check("S23.5 no page errors", len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0, (errs + errs2 + errs3)[:3])
    b.close(); ctx.close()
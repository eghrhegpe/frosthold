"""S24: first-year slice — P0-3 「当前目标」+ 可执行卡点 guide, and P0-1a read-only causal event ledger.

Files under test: src/70-pages.js (goalState / goalGuideHtml), src/17-causal-ledger.js (resources.eventLog),
src/50-world-step.js (reason labels passed to p2.food.consume).

Locks:
  S24.1 fresh overview shows a 「当前目标」 pageSection with 4 step chips (备冬柴/面包链 · 可选/空余住房/工具够用),
        keeps the 6 statCards from S23, and a 「最近事件 · 暂无…」 line
  S24.2 autumn + firewood 0 -> 「柴火不足」 blocker card whose button enters woodcutter build mode (data-mode="woodcutter")
        (or opens build management when a woodcutter already exists)
  S24.3 raw grain surplus without mill/bakery -> 「原粮富余 · 可选面包链」 blocker whose button enters mill build mode
  S24.4 full housing with enough food & health -> 「住房已满」 blocker whose button enters house build mode
  S24.5 winter arrival + zero firewood logs winter_start -> firewood_empty_winter; summer famine logs food_empty,
        health_critical and then villager_left (in that order) with pop - 1
  S24.6 save + reload keeps resources.eventLog verbatim; legacy save without it backfills [] and renders 暂无
  S24.7 no page errors across all reloads
"""
from audit import check, open_game, launch


def _overview(page):
    """Open the overview page, re-render, and return its pageSections / listCards / statCard count."""
    return page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
      const secs = [...document.querySelectorAll('#pageContent .pageSection')].map(el => el.textContent.trim());
      const cards = [...document.querySelectorAll('#pageContent .listCard')].map(el => {
        const b = el.querySelector('b'), s = el.querySelector('small'), btn = el.querySelector('button');
        return {
          title: b ? b.textContent.trim() : '',
          detail: s ? s.textContent.trim() : '',
          mode: btn && btn.dataset.mode ? btn.dataset.mode : null,
          action: btn && btn.dataset.action ? btn.dataset.action : null,
          cta: btn ? btn.textContent.trim() : ''
        };
      });
      return {secs, cards, statCards: document.querySelectorAll('#pageContent .statCard').length};
    }""")


def scenario(pw, url):
    print("\n=== S24 first-year slice: 当前目标/卡点 guide + 因果事件账本 ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S24.1 fresh boot: goal chips + ledger line + unchanged statCards ----------------------
    ov = _overview(page)
    goal = next((s for s in ov["secs"] if s.startswith("当前目标")), None)
    event_line = next((s for s in ov["secs"] if s.startswith("最近事件")), None)
    print("  guide line:", goal)
    print("  ledger line:", event_line, "| statCards:", ov["statCards"])
    check("S24.1 fresh overview shows 「当前目标」 with 4 step chips, keeps 6 statCards, and shows 「最近事件 · 暂无…」",
          goal is not None and all(k in goal for k in ("备冬柴", "面包链 · 可选", "空余住房", "工具够用"))
          and ov["statCards"] == 6
          and event_line is not None and "暂无" in event_line,
          {"goal": goal, "events": event_line, "statCards": ov["statCards"]})

    # ---- S24.2 autumn + firewood 0 -> 柴火不足 -------------------------------------------------
    has_woodcutter = page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 2; F.seasonTime = 0; F.resources.firewood = 0; F.resources.rawGrain = 0;
      return F.buildings.some(b => b.type === 'woodcutter' && b.progress >= 1);
    }""")
    ov = _overview(page)
    fire = next((c for c in ov["cards"] if c["title"] == "柴火不足"), None)
    fire_click = page.evaluate(r"""() => {
      const F = window.__frost;
      const rows = [...document.querySelectorAll('#pageContent .listCard')];
      const row = rows.find(el => { const b = el.querySelector('b'); return b && b.textContent.trim() === '柴火不足'; });
      if (!row) return null;
      row.querySelector('button').click();
      return {mode: F.mode, activePage: F.activePage};
    }""")
    print("  firewood blocker:", fire, "| click ->", fire_click)
    ok_fire_btn = (fire_click is not None and
                   ((has_woodcutter and fire_click["activePage"] == "build") or
                    (not has_woodcutter and fire_click["mode"] == "woodcutter")))
    check("S24.2 autumn + firewood 0 shows 「柴火不足」 blocker (woodcutter build mode / build page) and its button works",
          fire is not None and "木柴 0" in fire["detail"]
          and ((has_woodcutter and fire["action"] == "page:build") or (not has_woodcutter and fire["mode"] == "woodcutter"))
          and ok_fire_btn,
          {"card": fire, "click": fire_click, "hasWoodcutter": has_woodcutter})

    # ---- S24.3 surplus raw grain without mill/bakery -> 原粮富余 · 可选面包链 --------------------
    grain_ctx = page.evaluate(r"""() => {
      const F = window.__frost;
      F.setMode('select');
      F.seasonIndex = 1; F.seasonTime = 0; F.resources.firewood = 30;
      F.resources.foodTypes = {grain: 30, vegetable: 0, protein: 0, fruit: 0};
      F.resources.food = 30;
      return {mills: F.buildings.filter(b => b.type === 'mill' && b.progress === 1 && b.active !== false && b.staffLimit > 0).length};
    }""")
    ov = _overview(page)
    grain = next((c for c in ov["cards"] if c["title"] == "原粮富余 · 可选面包链"), None)
    print("  grain blocker:", grain, "| working mills:", grain_ctx["mills"])
    check("S24.3 surplus raw grain >= threshold with no mill/bakery shows optional 「原粮富余 · 可选面包链」 pointing at mill build mode",
          grain is not None and "30.0 原粮已可直接食用" in grain["detail"] and grain["mode"] == "mill"
          and "建水磨" in grain["cta"] and grain_ctx["mills"] == 0,
          {"card": grain, "mills": grain_ctx["mills"]})

    # ---- S24.4 full housing with food & health ok -> 住房已满 ---------------------------------
    house_ctx = page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 1; F.seasonTime = 0; F.resources.rawGrain = 0; F.resources.firewood = 30;
      F.resources.food = 86; F.resources.foodTypes = {grain: 40, vegetable: 30, protein: 16, fruit: 0};
      F.resources.health = 85; F.resources.happiness = 85;
      while (F.villagers.length < F.popCap()) F.spawnVillager();
      return {pop: F.villagers.length, cap: F.popCap()};
    }""")
    ov = _overview(page)
    house = next((c for c in ov["cards"] if c["title"] == "住房已满"), None)
    print("  housing blocker:", house, "| pop/cap:", house_ctx)
    check("S24.4 pop == popCap with food >= 20 and health >= 50 shows 「住房已满」 blocker pointing at house build mode",
          house is not None and house["mode"] == "house" and "建民居" in house["cta"]
          and f"{house_ctx['pop']}/{house_ctx['cap']}" in house["detail"],
          {"card": house, "popCap": house_ctx})

    # ---- S24.5 ledger edge events: winter arrival -> zero firewood, then famine -> health -> leave ----
    seq = page.evaluate(r"""() => {
      const F = window.__frost;
      F.setMode('select');
      // A) cross autumn -> winter with firewood 0: winter_start then firewood_empty_winter
      F.seasonIndex = 2; F.seasonTime = 89.5; F.resources.firewood = 0; F.resources.rawGrain = 0;
      F.resources.foodTypes = {grain: 100, vegetable: 60, protein: 40, fruit: 0}; F.resources.food = 200;
      F.resources.tools = 20; F.resources.health = 85; F.resources.happiness = 85;
      F.fast(1, 0.05);
      const afterWinter = F.resources.eventLog.map(e => e.type);
      // B) summer famine: food_empty edge, health_critical edge, then one villager leaves after 40 s
      F.seasonIndex = 1; F.seasonTime = 0; F.resources.firewood = 30;
      F.resources.foodTypes = {grain: 0, vegetable: 0, protein: 0, fruit: 0}; F.resources.food = 0;
      F.resources.health = 85; F.resources.happiness = 85;
      const popBefore = F.villagers.length;
      F.fast(75, 0.05);
      const log = F.resources.eventLog;
      return {afterWinter, types: log.map(e => e.type), popBefore, popAfter: F.villagers.length,
              last: log[log.length - 1], n: log.length};
    }""")
    types = seq["types"]
    order_ok = all(t in types for t in ("winter_start", "firewood_empty_winter", "food_empty", "health_critical", "villager_left"))
    idx = {t: (types.index(t) if t in types else -1) for t in ("winter_start", "firewood_empty_winter", "food_empty", "health_critical", "villager_left")}
    order_ok = order_ok and idx["winter_start"] < idx["firewood_empty_winter"] < idx["food_empty"] < idx["health_critical"] < idx["villager_left"]
    last = seq["last"] or {}
    shape_ok = all(k in last for k in ("id", "t", "year", "season", "type", "cause", "pop", "food", "firewood", "health", "happiness"))
    print("  ledger types:", types)
    print("  last event:", last, "| pop:", seq["popBefore"], "->", seq["popAfter"])
    check("S24.5 ledger records winter_start < firewood_empty_winter < food_empty < health_critical < villager_left, pop - 1, full event shape",
          order_ok and shape_ok and seq["popAfter"] == seq["popBefore"] - 1 and seq["afterWinter"][:2] == ["winter_start", "firewood_empty_winter"],
          {"types": types, "last": last, "popBefore": seq["popBefore"], "popAfter": seq["popAfter"], "afterWinter": seq["afterWinter"]})

    # ---- S24.6 save + reload keeps eventLog; legacy save without it backfills [] ----------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 1; F.seasonTime = 0; F.resources.firewood = 30;
      F.resources.foodTypes = {grain: 60, vegetable: 40, protein: 0, fruit: 0}; F.resources.food = 100;
      F.resources.health = 85; F.resources.happiness = 85; F.resources.tools = 20;
      F.save();
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      raw.savedAt = Date.now() + 100000;
      localStorage.setItem('frosthold-three-save', JSON.stringify(raw));
      window.__savedLog = JSON.parse(JSON.stringify(raw.resources.eventLog));
    }""")
    saved = page.evaluate("() => window.__savedLog")
    # Close page1 before opening page2: its 5 s autosave would otherwise overwrite our edited localStorage mid-test.
    page.close()
    page2, errs2, logs2 = open_game(ctx, url)
    page2.evaluate("() => { window.__frost.gameSpeed = 0 }")
    kept = page2.evaluate(r"""() => {
      const F = window.__frost;
      const log = F.resources.eventLog || [];
      return {types: log.map(e => e.type), last: log[log.length - 1] || null, n: log.length};
    }""")
    print("  saved log:", [e["type"] for e in saved], "| reloaded:", kept["types"])
    check("S24.6a save + reload preserves resources.eventLog (same event sequence, same last event)",
          len(saved) > 0 and kept["n"] == len(saved)
          and kept["types"] == [e["type"] for e in saved]
          and kept["last"] is not None and kept["last"]["type"] == saved[-1]["type"]
          and kept["last"]["id"] == saved[-1]["id"],
          {"saved": [e["type"] for e in saved], "reloaded": kept["types"], "savedLast": saved[-1], "keptLast": kept["last"]})

    # Rewrite the save as a legacy one from a same-origin page that does NOT boot the game: closing a game page fires
    # its save-on-close handler (visibilitychange) and would overwrite the edit; a 404 body is same-origin, so it
    # shares localStorage without starting the simulation.
    page2.close()
    editor = ctx.new_page()
    editor.goto(url.rsplit('/', 1)[0] + '/__legacy_edit__', wait_until="domcontentloaded")
    editor.evaluate(r"""() => {
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      delete raw.resources.eventLog;
      localStorage.setItem('frosthold-three-save', JSON.stringify(raw));
    }""")
    editor.close()
    page3, errs3, logs3 = open_game(ctx, url)
    page3.evaluate("() => { window.__frost.gameSpeed = 0 }")
    legacy = page3.evaluate(r"""() => {
      const F = window.__frost;
      return {isArr: Array.isArray(F.resources.eventLog), n: F.resources.eventLog ? F.resources.eventLog.length : -1};
    }""")
    ov3 = _overview(page3)
    legacy_line = next((s for s in ov3["secs"] if s.startswith("最近事件")), None)
    print("  legacy backfill:", legacy, "| line:", legacy_line)
    check("S24.6b legacy save without resources.eventLog backfills [] and renders 「最近事件 · 暂无…」",
          legacy["isArr"] and legacy["n"] == 0 and legacy_line is not None and "暂无" in legacy_line,
          {"legacy": legacy, "line": legacy_line})
    page3.close()

    # ---- S24.7 no page errors -------------------------------------------------------------------
    check("S24.7 no page errors", len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0, (errs + errs2 + errs3)[:3])
    b.close(); ctx.close()
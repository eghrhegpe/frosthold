"""S27: Round 3 口粮链条只读诊断（src/18-food-diagnostic.js）。

锁定：
  S27.1 开局总览新增一条「口粮诊断」pageSection：含可撑秒数/季节、平滑营养满足率、
        四项即时覆盖与最缺品类（初始水果为 0）；不新增 statCard（仍恰 6 张），
        且既有「食物构成」行仍唯一、文案未改。
  S27.2 成品粮清零时显示「已断粮」，不抛错。
  S27.3 单一种类（只有谷物）时最缺品类按并列顺序报蔬菜，即时覆盖为 100/0/0/0。
  S27.4 当前原粮已可直接食用：口粮诊断把原粮计入即食口粮，不再误报“尚未加工”。
  S27.5 全程无页面错误。

注意：本场景只断言只读派生展示；消耗优先扣存量最多、营养公式等数值行为仍由
tests/core.mjs T9.4/T9.6 与 s21/s23 锁定，本文件不改任何数值。
"""
from audit import check, open_game, launch
import re


def _overview(page):
    return page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
      const secs = [...document.querySelectorAll('#pageContent .pageSection')].map(el => el.textContent.trim());
      return {
        secs,
        diag: secs.filter(s => s.startsWith('口粮诊断')),
        comp: secs.filter(s => s.startsWith('食物构成')),
        statCards: document.querySelectorAll('#pageContent .statCard').length,
        pop: F.villagers.length, season: F.seasonIndex, food: F.resources.food,
        ft: {...F.resources.foodTypes}, raw: F.resources.rawGrain || 0,
      };
    }""")


def scenario(pw, url):
    print("\n=== S27 food-chain diagnostic: runway / coverage / weakest kind / raw-grain backlog ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S27.1 fresh boot ---------------------------------------------------------------
    ov = _overview(page)
    print("  boot diag:", ov["diag"][0] if ov["diag"] else None)
    diag = ov["diag"][0] if ov["diag"] else ""
    m = re.search(r"约撑\s*(\d+)\s*秒（([\d.]+)\s*季", diag)
    rate = ov["pop"] * (0.035 if ov["season"] == 3 else 0.018)
    expected_secs = ov["food"] / rate if rate > 0 else None
    secs_ok = bool(m) and expected_secs is not None and abs(int(m.group(1)) - round(expected_secs)) <= 1
    check("S27.1 开局口粮诊断行存在，可撑秒数与当前季节消耗速率一致，含营养率/四项覆盖/最缺水果",
          len(ov["diag"]) == 1 and secs_ok
          and "营养满足率 75%" in diag
          and "谷 100%" in diag and "蔬 100%" in diag and "蛋 100%" in diag and "果 0%" in diag
          and "最缺水果" in diag and "秋季" in diag,
          {"diag": diag, "parsed": m.groups() if m else None, "expectedSecs": expected_secs})
    check("S27.1b 不新增 statCard（仍恰 6 张），既有食物构成行保持唯一",
          ov["statCards"] == 6 and len(ov["comp"]) == 1 and ov["comp"][0].startswith("食物构成 · 原粮"),
          {"statCards": ov["statCards"], "comp": ov["comp"]})

    # ---- S27.2 zero food -> 已断粮 ------------------------------------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.foodTypes = {grain:0, vegetable:0, protein:0, fruit:0};
      F.resources.food = 0;
    }""")
    ov0 = _overview(page)
    d0 = ov0["diag"][0] if ov0["diag"] else ""
    print("  starved:", d0)
    check("S27.2 口粮为 0 时诊断行显示已断粮", "已断粮" in d0 and "约撑" not in d0, {"diag": d0})

    # ---- S27.3 mono diet -> weakest ties resolve to vegetable ----------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.foodTypes = {grain:100, vegetable:0, protein:0, fruit:0};
      F.resources.food = 100;
    }""")
    ov1 = _overview(page)
    d1 = ov1["diag"][0] if ov1["diag"] else ""
    print("  mono:", d1)
    check("S27.3 只有谷物时即时覆盖 100/0/0/0，并列零品类最缺报蔬菜（grain 已满足，vegetable 为先）",
          "谷 100%" in d1 and "蔬 0%" in d1 and "蛋 0%" in d1 and "果 0%" in d1
          and "最缺蔬菜 0%" in d1,
          {"diag": d1})

    # ---- S27.4 raw grain is edible: 30 grain counts as ready food, no stale backlog warning ----
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.foodTypes = {grain:30, vegetable:0, protein:0, fruit:0};
      F.resources.food = 30;
    }""")
    ov2 = _overview(page)
    d2 = ov2["diag"][0] if ov2["diag"] else ""
    print("  raw-grain-as-food:", d2)
    check("S27.4 30 原粮按即食口粮计入诊断（30.0），不再出现旧版“尚未加工”提示",
          "现存即食口粮 30.0（原粮 30.0" in d2 and "尚未加工" not in d2 and "待加工" not in d2,
          {"diag": d2})

    # ---- S27.5 no page errors ------------------------------------------------------------
    check("S27.5 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

"""S19: overview page winter low-firewood warning bar.

Locks the slice 1.2 banner in src/69-mobile-tools.js overviewItems():
  winter (seasonIndex === 3) AND firewood <= 0  -> the red 木柴耗尽 warning is shown
  non-winter OR firewood > 0                    -> the warning is absent
The 存粮告急 banner is a separate condition (food < 20) and must not appear while food = 86.
"""
from audit import check, open_game, launch

LOW_FIRE = "⚠ 木柴耗尽"
LOW_FIRE_MARK = "⚠ 木柴耗尽"
LOW_FOOD_MARK = "⚠ 存粮告急"
WARNING_COLOR = "rgb(255, 188, 145)"


def scenario(pw, url):
    print("\n=== S19 overview page winter low-firewood warning bar ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    probe = r"""(state) => {
      const F = window.__frost;
      F.seasonIndex = state.season;
      F.resources.firewood = state.firewood;
      F.resources.food = state.food;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const content = document.getElementById('pageContent');
      const want = '⚠ 木柴耗尽';
      const bars = [...content.querySelectorAll('.quickAlerts')].filter(el => el.textContent.trim() === want);
      const bar = bars[0] || null;
      return {
        open: panel.classList.contains('open'), page: F.activePage,
        season: F.seasonIndex, firewood: F.resources.firewood, food: F.resources.food,
        text: content.textContent,
        rendered: !!content.querySelector('[data-quick-page=overview] [data-quick=fuel]'),
        bars: bars.length,
        barColor: bar ? getComputedStyle(bar).color : null,
      };
    }"""

    def render(season, firewood, food=86):
        return page.evaluate(probe, {"season": season, "firewood": firewood, "food": food})

    def has_fire_warning(r):
        return r["bars"] > 0 or LOW_FIRE_MARK in r["text"]

    # S19.1 winter + firewood 0 -> visible low-firewood banner shown, no low-food banner (food = 86)
    w0 = render(3, 0)
    print("  winter firewood=0 food=86:", {k: v for k, v in w0.items() if k != "text"})
    check("S19.1 winter firewood=0 overview shows the exact low-firewood banner and no low-food banner",
          w0["open"] and w0["page"] == "overview" and w0["rendered"]
          and w0["season"] == 3 and w0["firewood"] == 0 and w0["food"] == 86
          and LOW_FIRE in w0["text"] and w0["bars"] == 1 and w0["barColor"] == WARNING_COLOR
          and LOW_FOOD_MARK not in w0["text"],
          {"season": w0["season"], "firewood": w0["firewood"], "food": w0["food"],
           "bars": w0["bars"], "barColor": w0["barColor"], "lowFood": LOW_FOOD_MARK in w0["text"]})

    # S19.2 firewood still 0, switch to non-winter -> banner disappears
    s0 = render(1, 0)
    print("  summer firewood=0 food=86:", {k: v for k, v in s0.items() if k != "text"})
    check("S19.2 non-winter with firewood kept at 0 clears the low-firewood banner",
          s0["rendered"] and s0["season"] == 1 and s0["firewood"] == 0
          and not has_fire_warning(s0) and s0["bars"] == 0,
          {"season": s0["season"], "firewood": s0["firewood"], "bars": s0["bars"],
           "hasMark": LOW_FIRE_MARK in s0["text"]})

    # S19.3 winter + firewood 1 (> 0) -> banner absent
    w1 = render(3, 1)
    print("  winter firewood=1 food=86:", {k: v for k, v in w1.items() if k != "text"})
    check("S19.3 winter with firewood=1 (>0) does not show the low-firewood banner",
          w1["rendered"] and w1["season"] == 3 and w1["firewood"] == 1
          and not has_fire_warning(w1) and w1["bars"] == 0,
          {"season": w1["season"], "firewood": w1["firewood"], "bars": w1["bars"],
           "hasMark": LOW_FIRE_MARK in w1["text"]})

    both = render(3, 0, 19)
    check("S19.4 simultaneous food and fuel warnings",
          LOW_FIRE_MARK in both["text"] and LOW_FOOD_MARK in both["text"], both["text"])
    check("S19.5 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()
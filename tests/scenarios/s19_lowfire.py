"""S19: overview quick-panel winter low-firewood warning.

Locks the current quick-panel alert row (.quickAlerts) in src/69-mobile-tools.js quickPanel():
  winter (seasonIndex === 3) AND firewood <= 0  -> the amber warning includes 木柴耗尽
  non-winter OR firewood > 0                    -> the warning text is empty
The 存粮告急 warning is a separate condition (food < 20) and must not appear while food = 86.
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
      const alert = content.querySelector('.quickAlerts');
      const alertText = alert ? alert.textContent.trim() : '';
      return {
        open: panel.classList.contains('open'), page: F.activePage,
        season: F.seasonIndex, firewood: F.resources.firewood, food: F.resources.food,
        text: content.textContent,
        rendered: !!content.querySelector('[data-quick-page="overview"] [data-quick="health"]'),
        alertText,
        hasFireAlert: alertText.includes('木柴耗尽'),
        barColor: alert && alertText ? getComputedStyle(alert).color : null,
      };
    }"""

    def render(season, firewood, food=86):
        return page.evaluate(probe, {"season": season, "firewood": firewood, "food": food})

    def has_fire_warning(r):
        return r["hasFireAlert"]

    # S19.1 winter + firewood 0 -> visible low-firewood quick alert, no low-food warning (food = 86)
    w0 = render(3, 0)
    print("  winter firewood=0 food=86:", {k: v for k, v in w0.items() if k != "text"})
    check("S19.1 winter firewood=0 overview shows the low-firewood alert only",
          w0["open"] and w0["page"] == "overview" and w0["rendered"]
          and w0["season"] == 3 and w0["firewood"] == 0 and w0["food"] == 86
          and w0["alertText"] == "木柴耗尽" and w0["barColor"] == WARNING_COLOR
          and "存粮告急" not in w0["text"],
          {"season": w0["season"], "firewood": w0["firewood"], "food": w0["food"],
           "alertText": w0["alertText"], "barColor": w0["barColor"], "lowFood": "存粮告急" in w0["text"]})

    # S19.2 firewood still 0, switch to non-winter -> alert disappears
    s0 = render(1, 0)
    print("  summer firewood=0 food=86:", {k: v for k, v in s0.items() if k != "text"})
    check("S19.2 non-winter with firewood kept at 0 clears the low-firewood alert",
          s0["rendered"] and s0["season"] == 1 and s0["firewood"] == 0
          and not has_fire_warning(s0) and s0["alertText"] == "",
          {"season": s0["season"], "firewood": s0["firewood"], "alertText": s0["alertText"]})

    # S19.3 winter + firewood 1 (> 0) -> alert absent
    w1 = render(3, 1)
    print("  winter firewood=1 food=86:", {k: v for k, v in w1.items() if k != "text"})
    check("S19.3 winter with firewood=1 (>0) does not show the low-firewood alert",
          w1["rendered"] and w1["season"] == 3 and w1["firewood"] == 1
          and not has_fire_warning(w1) and w1["alertText"] == "",
          {"season": w1["season"], "firewood": w1["firewood"], "alertText": w1["alertText"]})

    both = render(3, 0, 19)
    check("S19.4 simultaneous food and fuel warnings",
          "木柴耗尽" in both["alertText"] and "存粮告急" in both["alertText"], both["alertText"])
    check("S19.5 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()
"""S30: R5 UI 降噪 —— 总览长诊断默认折叠、关键告警与 6 张卡首屏可见。

覆盖：
  S30.1 桌面 1280x800：6 张 statCard、当前目标、口粮/福祉摘要首屏可见，长正文默认折叠。
  S30.2 桌面真实点击展开/收起；展开后原诊断文案可见；1Hz 自动重渲染保留展开内存态。
  S30.3 低粮/低柴/健康告警在不展开诊断时直接可见；折叠状态不写入存档。
  S30.4 移动 390x844：同样的首屏层级、无横向溢出、折叠头可点击。
  S30.5 移动展开后长正文可读，展开/收起与切换告警状态均无 pageerror。
"""
from audit import check, open_game, launch


PREPARE_JS = r"""() => {
  const F = window.__frost;
  const panel = document.getElementById('pagePanel');
  panel.classList.add('open');
  if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
  F.renderPage();
  const more = document.getElementById('toolMore');
  if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
  const content = document.getElementById('pageContent');
  content.scrollTop = 0;
  return true;
}"""

METRICS_JS = r"""() => {
  const content = document.getElementById('pageContent');
  const panel = document.getElementById('pagePanel');
  const cr = content.getBoundingClientRect();
  const pr = panel.getBoundingClientRect();
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {x:r.x, y:r.y, top:r.top, left:r.left, right:r.right, bottom:r.bottom, width:r.width, height:r.height};
  };
  const visible = (el) => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    // 现代 Chromium 关闭 details 后可能用 content-visibility:hidden 保留布局尺寸，
    // getBoundingClientRect 仍非零；checkVisibility() 才反映用户是否可见。
    if (typeof el.checkVisibility === 'function') {
      try { if (!el.checkVisibility()) return false; } catch (e) {}
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const goal = [...content.querySelectorAll('.pageSection')]
    .find(el => el.textContent.trim().startsWith('当前目标'));
  const cards = [...content.querySelectorAll('.statCard')];
  const fold = (key) => {
    const d = content.querySelector(`[data-fold="${key}"]`);
    const summary = d && d.querySelector('summary');
    const body = d && d.querySelector('.overview-fold-body');
    return {
      exists: !!d,
      open: d ? d.open : null,
      summary: summary ? summary.textContent.replace(/\s+/g, ' ').trim() : '',
      summaryBox: box(summary),
      bodyBox: box(body),
      bodyVisible: visible(body),
      text: d ? d.textContent.replace(/\s+/g, ' ').trim() : ''
    };
  };
  const overflow = [];
  for (const el of content.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) continue;
    if (r.right > cr.right + 1.5 || r.left < cr.left - 1.5) {
      overflow.push({
        tag: el.tagName,
        cls: String(el.className || '').slice(0, 80),
        text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48),
        left: Math.round(r.left), right: Math.round(r.right),
        contentLeft: Math.round(cr.left), contentRight: Math.round(cr.right)
      });
      if (overflow.length >= 8) break;
    }
  }
  const goalBox = box(goal);
  const cardBoxes = cards.map(box);
  const inRect = (r, rect) => !!r && r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1;
  return {
    viewport: {width: innerWidth, height: innerHeight},
    panel: box(panel),
    content: box(content),
    scroll: {
      scrollWidth: content.scrollWidth, clientWidth: content.clientWidth,
      scrollHeight: content.scrollHeight, clientHeight: content.clientHeight,
      scrollTop: content.scrollTop
    },
    panelScroll: {
      scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth,
      scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight,
      scrollTop: panel.scrollTop
    },
    cards: cards.length,
    goal: {
      text: goal ? goal.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) : '',
      visible: visible(goal),
      inContent: inRect(goalBox, cr),
      inPanel: inRect(goalBox, pr),
      box: goalBox
    },
    cardsInContent: cardBoxes.length === 6 && cardBoxes.every(r => inRect(r, cr)),
    cardsInPanel: cardBoxes.length === 6 && cardBoxes.every(r => inRect(r, pr)),
    food: fold('food-diagnostic'),
    wellbeing: fold('wellbeing-diagnostic'),
    overflow,
    docOverflow: {scrollWidth: document.documentElement.scrollWidth, innerWidth}
  };
}"""

ALERT_JS = r"""({selector, food, firewood, health, pop}) => {
  const F = window.__frost;
  F.gameSpeed = 0;
  if (food !== null) F.resources.food = food;
  if (firewood !== null) {
    F.seasonIndex = 3;
    F.resources.firewood = firewood;
  }
  if (health !== null) {
    F.resources.health = health;
    if (health < 50) {
      const hall = F.buildings.find(b => b.type === 'hall');
      if (hall) hall.progress = 1;
      F.resources.food = 1000000;
      Object.assign(F.resources.foodTypes, {grain:1000000, vegetable:1000000, protein:1000000, fruit:1000000, bread:1000000});
    }
  }
  if (pop !== null) F.villagers.length = pop;
  F.renderPage();
  const panel = document.getElementById('pagePanel');
  const content = document.getElementById('pageContent');
  panel.scrollTop = 0;
  content.scrollTop = 0;
  const el = content.querySelector(selector);
  const pr = panel.getBoundingClientRect();
  if (!el) return {exists:false, visible:false, inPanel:false, text:''};
  const r = el.getBoundingClientRect();
  return {
    exists: true,
    visible: getComputedStyle(el).display !== 'none' && r.height > 0,
    inPanel: r.top >= pr.top - 1 && r.bottom <= pr.bottom + 1,
    text: el.textContent.replace(/\s+/g, ' ').trim(),
    box: {top:r.top, bottom:r.bottom, left:r.left, right:r.right}
  };
}"""


def _metrics(page):
    return page.evaluate(METRICS_JS)


def _check_first_screen(label, m):
    check(
        f"{label} 首屏保留 6 张 statCard、当前目标卡，且口粮/福祉默认折叠",
        m["cards"] == 6 and m["goal"]["visible"] and m["goal"]["inPanel"]
        and m["cardsInPanel"]
        and m["food"]["exists"] and m["food"]["open"] is False and not m["food"]["bodyVisible"]
        and m["wellbeing"]["exists"] and m["wellbeing"]["open"] is False and not m["wellbeing"]["bodyVisible"]
        and m["scroll"]["scrollWidth"] <= m["scroll"]["clientWidth"] + 1
        and m["panelScroll"]["scrollWidth"] <= m["panelScroll"]["clientWidth"] + 1
        and not m["overflow"],
        {
            "viewport": m["viewport"], "scroll": m["scroll"], "panelScroll": m["panelScroll"],
            "panel": m["panel"], "cards": m["cards"],
            "goal": m["goal"], "cardsInPanel": m["cardsInPanel"],
            "foodSummary": m["food"]["summary"], "wellbeingSummary": m["wellbeing"]["summary"],
            "overflow": m["overflow"], "docOverflow": m["docOverflow"]
        }
    )
    check(
        f"{label} 折叠摘要保留口粮覆盖率/福祉关键状态，完整原文仍在 DOM",
        "口粮诊断" in m["food"]["summary"] and ("覆盖率" in m["food"]["summary"] or "已断粮" in m["food"]["summary"])
        and "福祉诊断" in m["wellbeing"]["summary"]
        and "平滑营养满足率" in m["food"]["text"]
        and "即时覆盖" in m["food"]["text"]
        and "福祉原因分解" in m["wellbeing"]["text"],
        {"foodSummary": m["food"]["summary"], "wellbeingSummary": m["wellbeing"]["summary"],
         "foodHasBody": "平滑营养满足率" in m["food"]["text"],
         "wellbeingHasBody": "福祉原因分解" in m["wellbeing"]["text"]}
    )


def _exercise_folds(page, label):
    page.locator('[data-fold="food-diagnostic"] > summary').evaluate('e=>e.click()')
    page.wait_for_timeout(180)
    opened = _metrics(page)
    check(
        f"{label} 点击口粮摘要后展开，原诊断正文可见且无横向溢出",
        opened["food"]["open"] is True and opened["food"]["bodyVisible"]
        and "平滑营养满足率" in opened["food"]["text"]
        and "最缺" in opened["food"]["text"]
        and opened["scroll"]["scrollWidth"] <= opened["scroll"]["clientWidth"] + 1
        and not opened["overflow"],
        {"open": opened["food"]["open"], "bodyVisible": opened["food"]["bodyVisible"],
         "scroll": opened["scroll"], "overflow": opened["overflow"],
         "text": opened["food"]["text"][:220]}
    )

    # 1Hz 自动 renderPage 会重建 #pageContent；内存态应把展开状态恢复。
    page.wait_for_timeout(1250)
    rerendered = _metrics(page)
    check(
        f"{label} 自动重渲染后口粮折叠仍保持展开（仅内存态，不写存档）",
        rerendered["food"]["open"] is True and rerendered["food"]["bodyVisible"],
        {"open": rerendered["food"]["open"], "bodyVisible": rerendered["food"]["bodyVisible"]}
    )

    page.locator('[data-fold="food-diagnostic"] > summary').evaluate('e=>e.click()')
    page.wait_for_timeout(120)
    collapsed = _metrics(page)
    check(
        f"{label} 再次点击口粮摘要可收起，正文隐藏但文本仍在 DOM",
        collapsed["food"]["open"] is False and not collapsed["food"]["bodyVisible"]
        and "平滑营养满足率" in collapsed["food"]["text"],
        {"open": collapsed["food"]["open"], "bodyVisible": collapsed["food"]["bodyVisible"]}
    )

    page.locator('[data-fold="wellbeing-diagnostic"] > summary').evaluate('e=>e.click()')
    page.wait_for_timeout(180)
    wb = _metrics(page)
    check(
        f"{label} 福祉摘要展开后显示健康/幸福原因明细且无横向溢出",
        wb["wellbeing"]["open"] is True and wb["wellbeing"]["bodyVisible"]
        and "福祉原因分解" in wb["wellbeing"]["text"]
        and "增长门槛" in wb["wellbeing"]["text"]
        and wb["scroll"]["scrollWidth"] <= wb["scroll"]["clientWidth"] + 1
        and not wb["overflow"],
        {"open": wb["wellbeing"]["open"], "bodyVisible": wb["wellbeing"]["bodyVisible"],
         "scroll": wb["scroll"], "overflow": wb["overflow"],
         "text": wb["wellbeing"]["text"][:260]}
    )
    page.locator('[data-fold="wellbeing-diagnostic"] > summary').evaluate('e=>e.click()')
    page.wait_for_timeout(120)


def _check_alerts(page, label):
    cases = [
        ("food", ".overview-alert-food", {"food": 10, "firewood": 30, "health": 85, "pop": 4}, "存粮告急"),
        ("firewood", ".overview-alert-firewood", {"food": 100, "firewood": 0, "health": 85, "pop": 4}, "木柴耗尽"),
        ("health", ".overview-alert-health", {"food": 100, "firewood": 30, "health": 40, "pop": 2}, "健康不足"),
    ]
    for name, selector, state, expected in cases:
        result = page.evaluate(ALERT_JS, {"selector": selector, **state})
        check(
            f"{label} {name} 告警无需展开诊断即可见且不被折叠区遮挡",
            result["exists"] and result["visible"] and result["inPanel"] and expected in result["text"],
            result
        )


def scenario(pw, url):
    print("\n=== S30 overview quiet folds: desktop + mobile first-screen hierarchy ===")

    # ---- 桌面 1280x800 -------------------------------------------------------------
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    page.evaluate(PREPARE_JS)
    desktop = _metrics(page)
    print("  desktop metrics:", {
        "viewport": desktop["viewport"], "scroll": desktop["scroll"],
        "cards": desktop["cards"], "goal": desktop["goal"]["text"][:60],
        "food": desktop["food"]["summary"], "wellbeing": desktop["wellbeing"]["summary"],
        "overflow": desktop["overflow"]
    })
    _check_first_screen("S30.1 桌面", desktop)
    _exercise_folds(page, "S30.2 桌面")
    _check_alerts(page, "S30.3 桌面")

    save_raw = page.evaluate(r"""() => {
      window.__frost.save();
      return localStorage.getItem('frosthold-three-save') || '';
    }""")
    check(
        "S30.3b 折叠状态不进入存档 JSON（无 overviewFold/data-fold 污染）",
        "overviewFold" not in save_raw and "data-fold" not in save_raw,
        {"saveBytes": len(save_raw)}
    )
    check("S30.3c 桌面展开/收起/切告警无 pageerror", len(errs) == 0, errs[:3])
    page.close()
    ctx.close()

    # ---- 移动 390x844 ---------------------------------------------------------------
    b, ctx = launch(pw, 390, 844)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    page.evaluate(PREPARE_JS)
    mobile = _metrics(page)
    print("  mobile metrics:", {
        "viewport": mobile["viewport"], "scroll": mobile["scroll"],
        "cards": mobile["cards"], "goalInContent": mobile["goal"]["inContent"],
        "cardsInContent": mobile["cardsInContent"],
        "food": mobile["food"]["summary"], "wellbeing": mobile["wellbeing"]["summary"],
        "overflow": mobile["overflow"]
    })
    _check_first_screen("S30.4 移动", mobile)
    _exercise_folds(page, "S30.5 移动")
    _check_alerts(page, "S30.5b 移动")
    check("S30.5c 移动展开/收起/切告警无 pageerror", len(errs) == 0, errs[:3])

    b.close()
    ctx.close()

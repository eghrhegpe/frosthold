"""S29: Phase 3.4 仓储与市集垂直切片（src/21-storage-market.js）。

锁定：
  S29.1 建造条出现仓库/市集按钮；点击市集进入放置模式。
  S29.2 建造页「新建建筑」含仓库/市集两行（成本与说明）。
  S29.3 总览页追加唯一一行「仓储与市集 · 仓库 n · 市集 m · 覆盖居民 x/y」，
        且仍恰 6 张 statCard、既有「食物构成」行不被破坏；默认营养 75%、无营养后缀。
  S29.4 免费放置并完工仓库/市集；仓库使食物上限 +30；安排小贩后覆盖居民数变化，
        生产/人员页白名单出现市集；在岗且有品类库存时健康卡营养升至 76%、
        总览行出现「营养分发 +0.8%」后缀。
  S29.5 存档→重载后建筑与食物上限仍在，总览行可重新渲染（工人不持久化，读档后由 AI 重新分配），
        读档瞬间营养加成归零（75%）。
  S29.6 全程无 pageerror。
  S29.7 有存量的仓库禁止拆除（食物/原粮不丢失），清空后可拆；粮仓既有守卫不回退。

注意：本场景只验证加法切片的可见行为与存档往返；具体数值/容量/覆盖边界由
tests/verify_market_r4.mjs 与 tests/verify_market_r5.mjs 锁定，默认不建仓库/市集时的
模拟逐位不变由 core 132 项保证。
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
      const cards = [...document.querySelectorAll('#pageContent .statCard')].map(el => el.textContent);
      const healthCard = cards.find(t => t.includes('健康')) || '';
      const m = healthCard.match(/营养\s*(\d+)%/);
      return {
        secs,
        line: secs.find(s => s.startsWith('仓储与市集')) || null,
        comp: secs.filter(s => s.startsWith('食物构成')),
        cards: document.querySelectorAll('#pageContent .statCard').length,
        cardTexts: cards,
        nutritionPct: m ? parseInt(m[1], 10) : null,
        cap: F.foodCap(),
        barns: F.buildings.filter(b => b.type === 'barn' && b.progress >= 1).length,
        markets: F.buildings.filter(b => b.type === 'market' && b.progress >= 1).length,
      };
    }""")


def _place_complete(page, btype):
    return page.evaluate(r"""((type) => {
      const F = window.__frost;
      for (let x = -9; x <= 9; x++) for (let z = -9; z <= 9; z++) {
        if (F.canPlace(type, x, z, 0)) {
          const ok = F.placeBuilding(type, x, z, 0, true);
          if (ok) {
            const b = F.buildings[F.buildings.length - 1];
            b.progress = 1; b.stage = 'complete';
            if (b.site) b.site.visible = false;
            return { x, z, id: b.id };
          }
        }
      }
      return null;
    })""", btype)


def scenario(pw, url):
    print("\n=== S29 storage barn & market coverage slice ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    # 市集/仓库是真实付费建筑：本切片只测目录与放置，先给足真实建造资源。
    page.evaluate("() => { const F=window.__frost; F.resources.wood=200; F.resources.stone=200; F.refreshHUD(); }")

    # ---- S29.1 建造目录卡片 + 点击市集进入放置模式 ---------------------------------------
    if not page.evaluate("() => document.getElementById('pagePanel').classList.contains('open')"):
        page.evaluate("() => document.getElementById('pagePanel').classList.add('open')")
    page.click('[data-page="build"]'); page.wait_for_timeout(120)
    def read_card(k, group):
        tab = page.locator(f'#pageContent [data-category="{group}"]')
        if tab.count():
            tab.click(); page.wait_for_timeout(120)
        return page.evaluate(r"""(k) => {
          const el = document.querySelector('#pageContent [data-build-card="' + k + '"]');
          return el ? {text: el.textContent.replace(/\s+/g, ' ').trim(), title: el.title, disabled: el.disabled} : null; }""", k)
    cards = {'barn': read_card('barn', 'logistics'), 'market': read_card('market', 'trade')}
    barn_card, market_card = cards['barn'], cards['market']
    check("S29.1a 建造目录含仓库/市集卡片（含成本与说明）",
          barn_card is not None and market_card is not None
          and '仓库' in barn_card['text'] and '30 木材 + 10 石料' in barn_card['text']
          and '市集' in market_card['text'] and '25 木材 + 5 石料' in market_card['text']
          and '3×3 仓库' in barn_card['title'] and '3×3 市集' in market_card['title'],
          {"cards": cards})
    if market_card and not market_card['disabled']:
        page.locator('#pageContent [data-build-card="market"]').click()
        page.wait_for_timeout(120)
    mode = page.evaluate("() => window.__frost.mode")
    panel_closed = page.evaluate("() => !document.getElementById('pagePanel').classList.contains('open')")
    check("S29.1b 点击市集卡片进入 market 放置模式并收起面板", mode == 'market' and panel_closed,
          {"mode": mode, "panelClosed": panel_closed})
    page.evaluate("() => window.__frost.setMode('select')")

    # ---- S29.2 建造页目录仍含仓库/市集两行（卡片文本与说明） ----------------------------
    check("S29.2 建造页含仓库(30木10石)与市集(25木5石)卡片",
          barn_card is not None and '30 木材 + 10 石料' in barn_card['text'] and
          market_card is not None and '25 木材 + 5 石料' in market_card['text'],
          {"cards": cards})

    # ---- S29.3 默认总览行 + 6 卡 + 既有食物构成行 --------------------------------------
    ov0 = _overview(page)
    check("S29.3a 默认总览追加仓储与市集行（0/5），且仍恰 6 张 statCard",
          ov0['line'] == '仓储与市集 · 仓库 0 · 市集 0 · 覆盖居民 0/5' and ov0['cards'] == 6,
          ov0)
    check("S29.3b 既有食物构成行保持唯一", len(ov0['comp']) == 1, {"comp": ov0['comp']})
    check("S29.3c 默认无市集：健康卡营养 75%，总览行无营养分发后缀",
          ov0['nutritionPct'] == 75 and '营养分发' not in (ov0['line'] or ''),
          {"pct": ov0['nutritionPct'], "line": ov0['line'], "cards": ov0['cardTexts']})

    # ---- S29.4 免费放置完工；容量与覆盖；人员页白名单 -----------------------------------
    barn_spot = _place_complete(page, 'barn')
    market_spot = _place_complete(page, 'market')
    check("S29.4a 免费放置并完工仓库与市集", barn_spot is not None and market_spot is not None,
          {"barn": barn_spot, "market": market_spot})

    cap = page.evaluate("() => window.__frost.foodCap()")
    check("S29.4b 仓库完工后食物上限 270→300", cap == 300, {"cap": cap})

    # 安排一名小贩到市集并把居民放到半径内（gameSpeed=0，位置不会被模拟移动）。
    staffed = page.evaluate(r"""() => {
      const F = window.__frost;
      const m = F.buildings.find(b => b.type === 'market' && b.progress >= 1);
      const v = F.villagers[0];
      v.x = m.x; v.z = m.z; v.job = m; m.workers = [v]; v.state = 'working';
      F.renderPage();
      return { m: { x: m.x, z: m.z }, workers: m.workers.length, pop: F.villagers.length };
    }""")
    ov1 = _overview(page)
    m = re.match(r"仓储与市集 · 仓库 (\d+) · 市集 (\d+) · 覆盖居民 (\d+)/(\d+)", ov1['line'] or '')
    check("S29.4c 完工后总览行变为 仓库1 · 市集1 · 覆盖 1/N，且仍 6 卡",
          bool(m) and m.group(1) == '1' and m.group(2) == '1' and m.group(3) == '1'
          and m.group(4) == str(staffed['pop']) and ov1['cards'] == 6,
          {"line": ov1['line'], "staffed": staffed, "cards": ov1['cards']})

    # R5：初始食物为 3 个品类（水果 0）、1/5 居民被覆盖，
    # extra=0.05×(1/5)×(3/4)=0.0075；营养满足 75%→76%，总览行给可见后缀。
    check("S29.4e 在岗覆盖且有品类库存：健康卡营养升至 76%",
          ov1['nutritionPct'] == 76, {"pct": ov1['nutritionPct'], "cards": ov1['cardTexts']})
    check("S29.4f 总览行出现「营养分发 +0.8%」后缀（前缀与覆盖数不变）",
          bool(re.match(r"仓储与市集 · 仓库 1 · 市集 1 · 覆盖居民 1/\d+ · 营养分发 \+0\.8%$",
                        ov1['line'] or '')),
          {"line": ov1['line']})

    # 生产/人员页白名单：市集出现在居民页「生产岗位分配」。
    people = page.evaluate(r"""() => {
      const F = window.__frost;
      if (F.activePage !== 'people') document.querySelector('[data-page="people"]').click();
      F.renderPage();
      const more = document.querySelector('#pageContent [data-mobile-details="true"]');
      if (more) { more.click(); F.renderPage(); }
      return document.getElementById('pageContent').textContent;
    }""")
    check("S29.4d 居民页生产岗位分配出现市集（白名单）", '市集' in people, {"hasMarket": '市集' in people})

    # ---- S29.5 存档→重载：建筑与上限持久化，总览行可重新渲染 ----------------------------
    page.evaluate("() => window.__frost.save()")
    page.reload()
    page.wait_for_function(
        "() => window.__frost && document.getElementById('loading').classList.contains('hide')",
        timeout=30000)
    ov2 = _overview(page)
    cap2 = page.evaluate("() => window.__frost.foodCap()")
    check("S29.5a 重载后仓库/市集仍在、食物上限 300，总览行重新渲染",
          ov2['barns'] == 1 and ov2['markets'] == 1 and cap2 == 300 and
          bool(re.match(r"仓储与市集 · 仓库 1 · 市集 1 · 覆盖居民 \d+/\d+", ov2['line'] or '')),
          {"ov": ov2, "cap": cap2})
    check("S29.5b 读档后市集工人清空、营养加成归零（健康卡回到 75%，无后缀）",
          ov2['nutritionPct'] == 75 and '营养分发' not in (ov2['line'] or ''),
          {"pct": ov2['nutritionPct'], "line": ov2['line']})

    # ---- S29.7 仓库存量拆除守卫（R5）：有粮拦截且不丢食物，清空后可拆 ----------------
    guard = page.evaluate(r"""() => {
      const F = window.__frost;
      const barn = F.buildings.find(b => b.type === 'barn' && b.progress >= 1);
      const foodBefore = F.resources.food;
      barn.foodStock = 10;
      F.inspect(barn);
      document.getElementById('demolish').click();
      const retained = F.buildings.includes(barn);
      const stockAfter = barn.foodStock;
      const blockedMsg = document.getElementById('status').textContent;
      barn.foodStock = 0;
      F.inspect(barn);
      document.getElementById('demolish').click();
      const removed = !F.buildings.includes(barn);
      return {
        retained, stockAfter, foodBefore, foodAfter: F.resources.food,
        blockedMsg, removed,
        barnsLeft: F.buildings.filter(b => b.type === 'barn').length,
      };
    }""")
    check("S29.7a 有存量仓库不可拆，存量与总食物不变，并提示先清空",
          guard['retained'] and guard['stockAfter'] == 10 and
          guard['foodAfter'] == guard['foodBefore'] and '仓库' in guard['blockedMsg'],
          guard)
    check("S29.7b 清空后仓库可拆除", guard['removed'] and guard['barnsLeft'] == 0, guard)

    # ---- S29.6 无页面错误 --------------------------------------------------------------
    check("S29.6 全程无 pageerror", len(errs) == 0, errs[:3])

    b.close()
    ctx.close()

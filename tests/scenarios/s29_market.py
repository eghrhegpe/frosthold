"""S29: Phase 3.4 仓储与市集垂直切片（src/21-storage-market.js）。

锁定：
  S29.1 建造条出现仓库/市集按钮；点击市集进入放置模式。
  S29.2 建造页「新建建筑」含仓库/市集两行（成本与说明）。
  S29.3 总览页追加唯一一行「仓储与市集 · 仓库 n · 市集 m · 覆盖居民 x/y」，
        且仍恰 6 张 statCard、既有「食物构成」行不被破坏。
  S29.4 免费放置并完工仓库/市集；仓库使食物上限 +30；安排小贩后覆盖居民数变化，
        生产/人员页白名单出现市集。
  S29.5 存档→重载后建筑与食物上限仍在，总览行可重新渲染（工人不持久化，读档后由 AI 重新分配）。
  S29.6 全程无 pageerror。

注意：本场景只验证加法切片的可见行为与存档往返；具体数值/容量/覆盖边界由
tests/verify_market_r4.mjs 锁定，默认不建仓库/市集时的模拟逐位不变由 core 132 项保证。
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
      const secs = [...document.querySelectorAll('#pageContent .pageSection')].map(el => el.textContent.trim());
      return {
        secs,
        line: secs.find(s => s.startsWith('仓储与市集')) || null,
        comp: secs.filter(s => s.startsWith('食物构成')),
        cards: document.querySelectorAll('#pageContent .statCard').length,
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

    # ---- S29.1 建造条按钮 + 点击进入放置模式 -------------------------------------------
    bar = page.evaluate(r"""() => [...document.querySelectorAll('#buildbar [data-build]')]
        .map(el => ({ type: el.dataset.build, text: el.textContent.trim() }))""")
    barn_btn = next((x for x in bar if x['type'] == 'barn'), None)
    market_btn = next((x for x in bar if x['type'] == 'market'), None)
    check("S29.1a 建造条含仓库/市集按钮",
          barn_btn is not None and market_btn is not None and '30木10石' in barn_btn['text']
          and '25木5石' in market_btn['text'],
          {"bar": bar})
    page.click('#buildbar [data-build="market"]')
    mode = page.evaluate("() => window.__frost.mode")
    check("S29.1b 点击市集按钮进入 market 放置模式", mode == 'market', {"mode": mode})
    page.click('#buildbar [data-build="select"]')

    # ---- S29.2 建造页新建行 ------------------------------------------------------------
    build = page.evaluate(r"""() => {
      const F = window.__frost;
      if (F.activePage !== 'build') document.querySelector('[data-page="build"]').click();
      F.renderPage();
      const cat = document.querySelector('.buildChoices');
      return cat ? cat.textContent : '';
    }""")
    check("S29.2 建造页含仓库(30木10石)与市集(25木5石)新建行",
          '仓库' in build and '30 木材 + 10 石料' in build and
          '市集' in build and '25 木材 + 5 石料' in build,
          {"catalog": build[:300]})

    # ---- S29.3 默认总览行 + 6 卡 + 既有食物构成行 --------------------------------------
    ov0 = _overview(page)
    check("S29.3a 默认总览追加仓储与市集行（0/5），且仍恰 6 张 statCard",
          ov0['line'] == '仓储与市集 · 仓库 0 · 市集 0 · 覆盖居民 0/5' and ov0['cards'] == 6,
          ov0)
    check("S29.3b 既有食物构成行保持唯一", len(ov0['comp']) == 1, {"comp": ov0['comp']})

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

    # 生产/人员页白名单：市集出现在居民页「生产岗位分配」。
    people = page.evaluate(r"""() => {
      const F = window.__frost;
      if (F.activePage !== 'people') document.querySelector('[data-page="people"]').click();
      F.renderPage();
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

    # ---- S29.6 无页面错误 --------------------------------------------------------------
    check("S29.6 全程无 pageerror", len(errs) == 0, errs[:3])

    b.close()
    ctx.close()

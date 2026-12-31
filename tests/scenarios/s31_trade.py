"""S31: R5 Phase 4.1 贸易站最小可运行原型。

锁定：
  S31.1 当前建造目录「聚落」分类有贸易站卡片与 35 木材 + 15 石料成本，点击进入放置模式。
  S31.2 免费放置并完工 3×3 贸易站；商队周期到达后总览出现报价/库存/批次 UI。
  S31.3 真实点击成交按钮会扣木材、加石料、递减库存并写入 merchant_trade 账本。
  S31.4 总览仍恰有 6 张 statCard，未新增卡片；存档重载后贸易站与报价恢复。
  S31.5 全程无 pageerror。

默认无贸易站时不渲染贸易区块，模拟数值/golden 不变由 tests/core.mjs 与
tests/verify_trade_r5.mjs 覆盖。
"""
from audit import check, open_game, launch


def _overview(page):
    return page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
      const trade = document.querySelector('[data-trade-panel]');
      const deal = document.querySelector('[data-trade-action="deal"][data-trade-id="wood_to_stone"]');
      return {
        statCards: document.querySelectorAll('#pageContent .statCard').length,
        tradeText: trade ? trade.textContent.replace(/\s+/g, ' ').trim() : '',
        dealText: deal ? deal.textContent.trim() : '',
        dealDisabled: deal ? deal.disabled : null,
        sections: [...document.querySelectorAll('#pageContent .pageSection')].map(el => el.textContent.trim()),
      };
    }""")


def _place_complete(page):
    return page.evaluate(r"""() => {
      const F = window.__frost;
      const before = {wood: F.resources.wood, stone: F.resources.stone};
      for (let x = -9; x <= 9; x++) for (let z = -9; z <= 9; z++) {
        if (!F.canPlace('tradingPost', x, z, 0)) continue;
        const ok = F.placeBuilding('tradingPost', x, z, 0, true);
        if (ok) {
          const b = F.buildings[F.buildings.length - 1];
          b.progress = 1;
          b.stage = 'complete';
          if (b.site) b.site.visible = false;
          const cells = F.footprintCells('tradingPost', x, z, 0);
          return {x, z, id: b.id, before, after: {wood: F.resources.wood, stone: F.resources.stone},
                  cells: cells.length, jobs: b.staffLimit};
        }
      }
      return null;
    }""")


def scenario(pw, url):
    print("\n=== S31 R5 trading post / merchant batch deals ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    page.evaluate("() => { const F = window.__frost; if (F.p2 && F.p2.buildSequence) { F.p2.buildSequence.unlockAll(true); F.refreshHUD(); } }")

    # ---- S31.1 当前建造目录入口与成本 -------------------------------------------------------
    card = page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.wood = 100; F.resources.stone = 50;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'build') document.querySelector('#navPages [data-page="build"]').click();
      const tab = document.querySelector('#pageContent [data-category="village"]');
      if (tab) tab.click();
      F.renderPage();
      const btn = document.querySelector('#pageContent [data-build-card="tradingPost"]');
      if (!btn) return null;
      const out = {text: btn.textContent.replace(/\s+/g, ' ').trim(), title: btn.title,
                   disabled: btn.disabled, mode: null, closed: null};
      btn.click();
      out.mode = F.mode; out.closed = !panel.classList.contains('open');
      F.setMode('select');
      return out;
    }""")
    print("  tradingPost card:", card)
    check("S31.1a 建造目录「聚落」分类出现贸易站卡片并标明 35 木材 + 15 石料",
          card is not None and not card['disabled'] and '贸易站' in card['text']
          and '35 木材 + 15 石料' in card['text'],
          card)
    check("S31.1b 贸易站卡片说明含 3×3 与 1 个商人岗位，点击进入放置模式并关闭面板",
          card is not None and '3×3' in card['title'] and '1 个商人岗位' in card['title']
          and card['mode'] == 'tradingPost' and card['closed'] is True,
          card)

    # ---- S31.2 免费放置、完工、等待商队 ----------------------------------------------------
    spot = _place_complete(page)
    check("S31.2a 免费放置并完工 3×3 贸易站，放置不扣资源",
          spot is not None and spot['cells'] == 9 and spot['jobs'] == 1
          and spot['before']['wood'] == spot['after']['wood']
          and spot['before']['stone'] == spot['after']['stone'],
          spot)

    # 首个商队在 20 游戏秒后到达；快进 25 秒，不依赖真实计时器。
    page.evaluate("() => { window.__frost.fast(25, 0.05); window.__frost.renderPage(); }")
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.wood = 100;
      F.resources.stone = 50;
      F.resources.food = 120;
      F.renderPage();
    }""")
    ov = _overview(page)
    check("S31.2b 商队驻留时总览出现贸易站报价与库存",
          '贸易站' in ov['tradeText'] and '10 木材 → 3 石料' in ov['tradeText']
          and '商队库存 8 批' in ov['tradeText'] and ov['dealDisabled'] is False,
          {"trade": ov['tradeText'][:500], "deal": ov['dealText'], "disabled": ov['dealDisabled']})

    # ---- S31.3 真实点击成交 ---------------------------------------------------------------
    before = page.evaluate("() => ({wood: window.__frost.resources.wood, stone: window.__frost.resources.stone})")
    page.locator('[data-trade-action="deal"][data-trade-id="wood_to_stone"]').first.click()
    after = page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.querySelector('[data-trade-panel]');
      const ev = (F.resources.eventLog || []).filter(e => e.type === 'merchant_trade').at(-1);
      return {
        wood: F.resources.wood,
        stone: F.resources.stone,
        panel: panel ? panel.textContent.replace(/\s+/g, ' ').trim() : '',
        event: ev ? {type: ev.type, costKey: ev.costKey, gainKey: ev.gainKey,
                     cost: ev.cost, gain: ev.gain, batches: ev.batches, station: ev.station} : null,
      };
    }""")
    check("S31.3 点击成交扣 10 木、加 3 石、库存变 7 批且账本正确",
          before['wood'] == 100 and before['stone'] == 50
          and after['wood'] == 90 and after['stone'] == 53
          and '商队库存 7 批' in after['panel']
          and after['event'] == {
              'type': 'merchant_trade', 'costKey': 'wood',
              'gainKey': 'stone', 'cost': 10, 'gain': 3, 'batches': 1, 'station': True,
          },
          {"before": before, "after": after})

    # ---- S31.4 六张卡不回归 + 存档重载 ------------------------------------------------------
    ov_after = _overview(page)
    check("S31.4a 贸易站区块是额外行，总览仍恰有 6 张 statCard",
          ov_after['statCards'] == 6 and '贸易站' in ov_after['tradeText'],
          {"cards": ov_after['statCards'], "trade": ov_after['tradeText'][:200]})

    page.evaluate("() => window.__frost.save()")
    page.reload()
    page.wait_for_function(
        "() => window.__frost && document.getElementById('loading').classList.contains('hide')",
        timeout=30000)
    reloaded = page.evaluate(r"""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('#navPages [data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
      const b = F.buildings.find(x => x.type === 'tradingPost' && x.progress >= 1);
      return {
        hasPost: !!b,
        quotes: F.resources.trade && F.resources.trade.visit
          ? F.resources.trade.visit.quotes.length : 0,
        deals: F.resources.trade ? F.resources.trade.deals : -1,
        panel: (document.querySelector('[data-trade-panel]') || {}).textContent || '',
      };
    }""")
    check("S31.4b 存档重载恢复贸易站、报价库存与成交统计，并可重新渲染",
          reloaded['hasPost'] and reloaded['quotes'] == 9 and reloaded['deals'] >= 1
          and '贸易站' in reloaded['panel'],
          reloaded)

    # ---- S31.5 无页面错误 ----------------------------------------------------------------
    check("S31.5 全程无 pageerror", len(errs) == 0, errs[:5])

    b.close()
    ctx.close()

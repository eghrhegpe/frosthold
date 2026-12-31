"""S25: deterministic seasonal almanac — early-frost warning edge, merchant offer (accept/decline),
save/reload idempotency and legacy backfill.

Files under test: src/19-almanac.js (resources.almanac, p2.almanac, overview line, click delegation),
src/17-causal-ledger.js (eventLog mirror).

Locks:
  S25.1 fresh boot: resources.almanac backfilled ({fired:{}, offer:null}), no announcement DOM,
        6 statCards and the first-year goal chips still present.
  S25.2 autumn last 10s with a standing crop -> exactly one frost_warning event + overview text;
        stepping within the window does not duplicate; crossing into winter removes the banner.
  S25.3 year>=2 autumn with leather -> merchant offer appears; accepting deducts 2 leather and
        adds 12 food, logs merchant_trade and clears the offer.
  S25.4 decline clears the offer and logs merchant_decline; same year does not re-prompt.
  S25.5 save/reload keeps almanac.fired/offer; a legacy save without resources.almanac backfills.
  S25.6 no page errors.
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
      const secs = [...document.querySelectorAll('#pageContent .pageSection')].map(el => el.textContent.trim());
      const almBtns = [...document.querySelectorAll('#pageContent [data-almanac-action]')].map(b => ({
        act: b.dataset.almanacAction, opt: b.dataset.almanacOpt ?? null,
        disabled: b.disabled, text: b.textContent.trim()
      }));
      return {secs, almBtns, statCards: document.querySelectorAll('#pageContent .statCard').length};
    }""")


def _place_ripe_plot(page):
    """Place a free plot on valid ground and force a standing mature crop (heat!=null)."""
    return page.evaluate(r"""() => {
      const F = window.__frost;
      for (let z = -8; z <= 8; z++) for (let x = -8; x <= 8; x++) {
        if (F.canPlace('plot', x + 0.5, z + 0.5, 0)) {
          const ok = F.placeBuilding('plot', x + 0.5, z + 0.5, 0, true);
          if (ok) {
            const b = F.buildings.find(q => q.type === 'plot' && Math.abs(q.x - (x + 0.5)) < 0.1);
            if (b) { b.sown = [{id: 'barley', start: F.gameTime - 200, duration: 145, heat: 145}]; }
            return {ok: true, x, z};
          }
        }
      }
      return {ok: false};
    }""")


def scenario(pw, url):
    print("\n=== S25 deterministic almanac: frost warning + merchant offer ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S25.1 fresh state + no announcement + regression of goal/statCards -------------------
    fresh = page.evaluate(r"""() => {
      const a = window.__frost.resources.almanac;
      return {has: !!a, fired: a && typeof a.fired === 'object', offer: a ? a.offer : 'missing'};
    }""")
    ov0 = _overview(page)
    goal_ok = any("当前目标" in s for s in ov0["secs"])
    check("S25.1 fresh boot backfills resources.almanac and shows no almanac banner; goal chips + 6 cards intact",
          fresh["has"] and fresh["fired"] and fresh["offer"] is None
          and not any(("早霜预警" in s or "行商来访" in s) for s in ov0["secs"])
          and ov0["statCards"] == 6 and goal_ok,
          {"fresh": fresh, "statCards": ov0["statCards"], "goal": goal_ok})

    # ---- S25.2 frost warning edge, dedupe, winter clear ----------------------------------------
    placed = _place_ripe_plot(page)
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 2; F.seasonTime = 82; F.resources.firewood = 30;
      F.step(0.05);
    }""")
    after_warn = page.evaluate(r"""() => {
      const F = window.__frost;
      const types = F.resources.eventLog.map(e => e.type);
      return {n: types.filter(t => t === 'frost_warning').length, last: types[types.length - 1]};
    }""")
    ov1 = _overview(page)
    warn_text = next((s for s in ov1["secs"] if "早霜预警" in s), None)
    print("  frost warn:", after_warn, "| banner:", warn_text)
    check("S25.2a autumn last 10s + standing crop logs exactly one frost_warning and shows banner",
          placed["ok"] and after_warn["n"] == 1 and warn_text is not None and "畦" in warn_text,
          {"placed": placed, "log": after_warn, "banner": warn_text})

    page.evaluate("() => { window.__frost.fast(5) }")   # 82 -> 87, still autumn
    dedupe = page.evaluate(r"""() => window.__frost.resources.eventLog.filter(e => e.type === 'frost_warning').length""")
    check("S25.2b stepping inside the warning window does not duplicate the edge event",
          dedupe == 1, {"count": dedupe})

    page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonTime = 89.5; F.fast(1);
    }""")
    ov2 = _overview(page)
    # 注意：账本历史行（最近事件）也含「早霜预警」字样，这里只判定实时横幅的独有文案与按钮。
    live_gone = not any("畦作物仍在地里" in s for s in ov2["secs"]) and len(ov2["almBtns"]) == 0
    winter_count = page.evaluate(r"""() => window.__frost.resources.eventLog.filter(e => e.type === 'frost_warning').length""")
    check("S25.2c crossing into winter removes the live warning banner without a second log",
          live_gone and winter_count == 1, {"gone": live_gone, "count": winter_count, "secs": ov2["secs"]})

    # advance winter -> spring of year 2
    page.evaluate("() => window.__frost.fast(90)")

    # ---- S25.3 merchant accept -----------------------------------------------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 2; F.seasonTime = 12;
      F.resources.leather = 2; F.resources.tools = 0;
      F.resources.food = 100;
      F.step(0.05);
    }""")
    offer = page.evaluate(r"""() => {
      const F = window.__frost;
      const o = F.resources.almanac.offer;
      return o ? {year: o.year, season: o.season, opts: o.options.map(x => x.kind)} : null;
    }""")
    ov3 = _overview(page)
    trade_btn = next((b for b in ov3["almBtns"] if b["act"] == "trade"), None)
    print("  merchant offer:", offer, "| buttons:", ov3["almBtns"])
    check("S25.3a year>=2 autumn with leather creates a merchant offer with an accept button",
          offer is not None and offer["year"] == 2 and "leather_food" in offer["opts"]
          and trade_btn is not None and not trade_btn["disabled"],
          {"offer": offer, "btns": ov3["almBtns"]})

    food_before = page.evaluate("() => window.__frost.resources.food")
    click = page.evaluate(r"""() => {
      const btn = document.querySelector('#pageContent [data-almanac-action="trade"]');
      if (!btn) return false;
      btn.click();
      return true;
    }""")
    after_trade = page.evaluate(r"""() => {
      const F = window.__frost;
      return {
        leather: F.resources.leather, food: F.resources.food,
        offer: F.resources.almanac.offer,
        last: F.resources.eventLog.map(e => e.type).slice(-3)
      };
    }""")
    check("S25.3b accepting deducts 2 leather, adds 12 food, logs merchant_trade and clears offer",
          click and after_trade["leather"] == 0 and abs(after_trade["food"] - food_before - 12) < 0.01
          and after_trade["offer"] is None and "merchant_trade" in after_trade["last"],
          {"before": food_before, "after": after_trade})

    # ---- S25.4 decline on a fresh page; no same-year re-prompt ----------------------------------
    page.close()
    page2, errs2, logs2 = open_game(ctx, url)
    page2.evaluate("() => { window.__frost.gameSpeed = 0 }")
    page2.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 3; F.seasonTime = 89.5; F.resources.firewood = 30; F.fast(1);  // -> spring y2
      F.seasonIndex = 2; F.seasonTime = 12; F.resources.leather = 2; F.step(0.05);
    }""")
    ov4 = _overview(page2)
    decl = next((b for b in ov4["almBtns"] if b["act"] == "decline"), None)
    page2.evaluate(r"""() => document.querySelector('#pageContent [data-almanac-action="decline"]').click()""")
    declined = page2.evaluate(r"""() => {
      const F = window.__frost;
      return {offer: F.resources.almanac.offer,
              types: F.resources.eventLog.map(e => e.type).filter(t => t === 'merchant_decline')};
    }""")
    # step well into autumn: fired merchant:2 must prevent a second offer
    page2.evaluate("() => window.__frost.fast(60)")
    reoffer = page2.evaluate("() => window.__frost.resources.almanac.offer")
    check("S25.4 decline clears the offer, logs merchant_decline and does not re-prompt same year",
          decl is not None and declined["offer"] is None and len(declined["types"]) == 1 and reoffer is None,
          {"declineBtn": decl, "declined": declined, "reoffer": reoffer})

    # ---- S25.5 persistence + legacy backfill ----------------------------------------------------
    page2.evaluate("() => window.__frost.save()")
    saved = page2.evaluate(r"""() => {
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      return {almanac: raw.resources.almanac, logTypes: raw.resources.eventLog.map(e => e.type)};
    }""")
    page2.close()
    page3, errs3, logs3 = open_game(ctx, url)
    page3.evaluate("() => { window.__frost.gameSpeed = 0 }")
    kept = page3.evaluate(r"""() => {
      const a = window.__frost.resources.almanac;
      return {fired: a.fired, offer: a.offer,
              hasDecline: window.__frost.resources.eventLog.some(e => e.type === 'merchant_decline')};
    }""")
    check("S25.5a save/reload preserves almanac.fired and the decline ledger event",
          kept["fired"] == saved["almanac"]["fired"] and kept["offer"] is None and kept["hasDecline"],
          {"saved": saved["almanac"], "kept": kept})
    page3.close()

    # legacy save without almanac (same-origin 404 editor avoids save-on-close overwrite)
    editor = ctx.new_page()
    editor.goto(url.rsplit('/', 1)[0] + '/__legacy_edit__', wait_until="domcontentloaded")
    editor.evaluate(r"""() => {
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      // 切到夏季且季节时间归零：避免读档后首个 tick 因仍处秋季窗口而补触发旅商/预警。
      raw.seasonIndex = 1; raw.seasonTime = 0;
      delete raw.resources.almanac;
      localStorage.setItem('frosthold-three-save', JSON.stringify(raw));
    }""")
    editor.close()
    page4, errs4, logs4 = open_game(ctx, url)
    page4.evaluate("() => { window.__frost.gameSpeed = 0 }")
    legacy = page4.evaluate(r"""() => {
      const a = window.__frost.resources.almanac;
      return {isObj: !!a, fired: a && typeof a.fired === 'object', offer: a ? a.offer : 'missing'};
    }""")
    check("S25.5b legacy save without resources.almanac backfills {fired:{}, offer:null}",
          legacy["isObj"] and legacy["fired"] and legacy["offer"] is None, legacy)

    # ---- S25.6 no page errors ------------------------------------------------------------------
    check("S25.6 no page errors",
          len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0 and len(errs4) == 0,
          (errs + errs2 + errs3 + errs4)[:4])
    b.close(); ctx.close()

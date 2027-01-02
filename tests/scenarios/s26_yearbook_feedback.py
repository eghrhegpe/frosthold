"""S26: 第一年回顾模态 + 稳定卡点解除正反馈（17b-feedback-yearbook.js MVP）。

Files under test: src/17b-feedback-yearbook.js.

Locks:
  S26.1 fresh boot: no yearbook modal shown; overview still has exactly 6 .statCard and the
        「当前目标」 line is intact (modal is outside #pageContent, uses yb-* classes).
  S26.2 crossing winter->spring (year 1->2) once shows 「第 1 年回顾」 with the five stat boxes,
        and resources.yearbookShownYear becomes 2; a winter edge event is listed when present.
  S26.3 closing the modal hides it and a second spring tick does not re-pop.
  S26.4 save+reload keeps the marker and does NOT pop again.
  S26.5 legacy save without yearbookShownYear aligns to current year and does not backfill a modal.
  S26.6 tools blocker clears -> one 「目标达成…工具」 status message; firewood never toasts.
  S26.7 no page errors.
  S26.8 attached challenge archives the year without a free-mode overlay.
"""
from audit import check, open_game, launch


def _modal(page):
    return page.evaluate(r"""() => {
      const ov = document.getElementById('yearbookModal');
      if (!ov) return {exists: false, shown: false};
      const h2 = ov.querySelector('.yb-head h2');
      const stats = [...ov.querySelectorAll('.yb-stat')].map(s => s.textContent.replace(/\s+/g, ' ').trim());
      const events = (ov.querySelector('.yb-events') || {}).textContent || '';
      const chips = [...ov.querySelectorAll('.yb-chip')].map(c => c.textContent.trim());
      return {exists: true, shown: ov.classList.contains('show'), title: h2 ? h2.textContent.trim() : '',
              stats, events, chips, display: getComputedStyle(ov).display};
    }""")


def scenario(pw, url):
    print("\n=== S26 yearbook + blocker-clear feedback ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S26.1 fresh boot: hidden modal, 6 statCards, goal line intact -----------------------
    boot = page.evaluate(r"""() => {
      const F = window.__frost;
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
      return {
        statCards: document.querySelectorAll('#pageContent .statCard').length,
        goal: [...document.querySelectorAll('#pageContent .pageSection')].map(e => e.textContent.trim())
          .find(t => t.startsWith('当前目标')) || null,
        modal: (() => { const o = document.getElementById('yearbookModal'); return o ? o.className : null; })(),
        marker: F.resources.yearbookShownYear
      };
    }""")
    check("S26.1 fresh overview keeps 6 statCards + 当前目标; yearbook modal not shown",
          boot["statCards"] == 6 and boot["goal"] is not None and boot["modal"] is None
          and boot["marker"] in (None, 1), boot)

    # ---- S26.2 winter end -> spring: modal once, marker=2 --------------------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 3; F.seasonTime = 89.5;
      F.resources.food = 200; F.resources.foodTypes = {grain: 120, vegetable: 40, protein: 20, fruit: 20};
      F.resources.firewood = 0; F.resources.health = 85; F.resources.happiness = 85;
      F.fast(2, 0.05);
    }""")
    m1 = _modal(page)
    marker1 = page.evaluate("() => window.__frost.resources.yearbookShownYear")
    print("  modal:", m1)
    check("S26.2 spring crossing shows 第 1 年回顾 with 5 stat boxes and sets marker=2",
          m1["exists"] and m1["shown"] and "第 1 年回顾" in m1["title"]
          and len(m1["stats"]) == 5 and marker1 == 2,
          {"modal": m1, "marker": marker1})

    # ---- S26.3 close + no re-pop on continued spring ------------------------------------------
    page.click('#yearbookModal [data-yb-close]')
    page.evaluate("() => window.__frost.fast(2, 0.05)")
    m2 = _modal(page)
    check("S26.3 closing hides modal and it does not re-pop within the same spring",
          m2["exists"] and not m2["shown"], m2)

    # ---- S26.4 reload: marker persists, no modal ------------------------------------------------
    page.close()
    page2, errs2, logs2 = open_game(ctx, url)
    page2.evaluate("() => { window.__frost.gameSpeed = 0 }")
    m3 = _modal(page2)
    marker3 = page2.evaluate("() => window.__frost.resources.yearbookShownYear")
    check("S26.4 save+reload keeps yearbookShownYear=2 and does not pop again",
          marker3 == 2 and not (m3["exists"] and m3["shown"]),
          {"marker": marker3, "modal": m3})

    # ---- S26.5 legacy save without marker aligns to current year, no backfill ----------------
    page2.close()
    editor = ctx.new_page()
    editor.goto(url.rsplit('/', 1)[0] + '/__legacy_yb_edit__', wait_until="domcontentloaded")
    editor.evaluate(r"""() => {
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      delete raw.resources.yearbookShownYear;
      localStorage.setItem('frosthold-three-save', JSON.stringify(raw));
    }""")
    editor.close()
    page3, errs3, logs3 = open_game(ctx, url)
    page3.evaluate("() => { window.__frost.gameSpeed = 0 }")
    legacy = page3.evaluate(r"""() => ({
      marker: window.__frost.resources.yearbookShownYear,
      year: window.__frost.year,
      modalShown: (() => { const o = document.getElementById('yearbookModal'); return !!(o && o.classList.contains('show')); })()
    })""")
    check("S26.5 legacy save without yearbookShownYear aligns to current year and never backfills a modal",
          legacy["marker"] == legacy["year"] and legacy["modalShown"] is False, legacy)
    page3.close()

    # ---- S26.6 tools blocker clear -> one positive status; firewood excluded ------------------
    # Fresh context: the shared ctx carries the S26.4 save, whose afterLoad marks already-resolved
    # tools as fired (no retroactive toast); this case needs a clean first-time edge.
    # Same browser context (warm CDN cache) but wipe the save so afterLoad starts clean;
    # opening a brand-new context forced a cold jsDelivr fetch and could time out in the cloud.
    editor4 = ctx.new_page()
    editor4.goto(url.rsplit('/', 1)[0] + '/__fresh_yb_edit__', wait_until="domcontentloaded")
    editor4.evaluate("() => localStorage.removeItem('frosthold-three-save')")
    editor4.close()
    page4, errs4, logs4 = open_game(ctx, url)
    page4.evaluate("() => { window.__frost.gameSpeed = 0 }")
    tools = page4.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.tools = 0;
      F.fast(1, 0.05);                 // 0.5s throttle: blocker becomes active
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden && document.querySelector('#pageContent [data-quick-page]')) { more.click(); F.renderPage(); }
      const blocker = [...document.querySelectorAll('#pageContent .listCard b')]
        .some(b => b.textContent.trim() === '工具不足');
      F.resources.tools = 99;
      F.fast(1, 0.05);                 // blocker clears and resolver confirms
      const status = document.getElementById('status').textContent;
      return {blocker, status};
    }""")
    print("  tools clear:", tools)
    check("S26.6 tools blocker first-clear shows a 目标达成 status (firewood never toasts)",
          tools["blocker"] is True and "目标达成" in tools["status"]
          and "工具" in tools["status"], tools)

    # firewood seasonal flip must not produce a success toast: wait out the 3.2s status fade,
    # then drive autumn firewood shortage and confirm no 目标达成/柴火 success line appears.
    page4.wait_for_timeout(3400)
    fw = page4.evaluate(r"""() => {
      const F = window.__frost;
      document.getElementById('status').textContent = '';  // message() 淡出只移除 class，不清文本
      F.seasonIndex = 2; F.seasonTime = 0; F.resources.firewood = 0;
      F.fast(1, 0.05);
      return document.getElementById('status').textContent;
    }""")
    check("S26.6b autumn firewood shortage does not emit a goal-clear toast",
          "目标达成" not in fw, {"status": fw})
    page4.close()

    # ---- S26.7 no page errors ------------------------------------------------------------------
    check("S26.7 no page errors across reloads",
          len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0 and len(errs4) == 0,
          (errs + errs2 + errs3 + errs4)[:4])

    # ---- S26.8 challenge uses its own archive, not the free-mode overlay -----------------------
    page5 = ctx.new_page()
    page5.add_init_script("localStorage.clear()")
    page5.goto(url + '?first30', wait_until='load', timeout=60000)
    page5.wait_for_function("window.__frost && window.__frost.challengeActive", timeout=20000)
    crossed = page5.evaluate(r"""() => {
      const F = window.__frost;
      F.gameSpeed = 0;
      F.seasonIndex = 3; F.seasonTime = 89.5;
      F.fast(2, 0.05);
      return {active: F.challengeActive, marker: F.resources.yearbookShownYear,
              archived: F.lesson.years.map(a => a.year)};
    }""")
    check("S26.8 attached challenge archives year 1 without a free-mode overlay",
          crossed["active"] and crossed["marker"] == 2 and crossed["archived"] == [1]
          and not _modal(page5)["shown"], crossed)
    page5.locator('[data-lesson="tab:book"]').first.click()
    check("S26.8b challenge yearbook is still available on demand",
          "第 1 年" in page5.locator('#pageContent').inner_text(), {})
    page5.close()

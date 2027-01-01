"""S32: Formal early-frost damage.

Reuses 19-almanac's frost_warning banner/ledger and p2.onStep; no parallel disaster
system. The default world already has this rule:
the warning window is followed by a deterministic frost hit, uncovered standing
crops take a yield-loss marker, and the wood cover action protects a bed.

Files under test: src/24-frost.js, src/19-almanac.js, src/50-world-step.js,
src/16-fields.js, src/60-persistence-loop.js, src/70-pages.js.

Locks:
  S32.1 default rule: crossing the frost time logs one frost_damage and shows no
        cover action; overview keeps exactly 6 .statCard.
  S32.2 default warning: warning ledger + cover button; clicking cover spends wood and
        records frost_cover with crop.covered=true.
  S32.3 a second uncovered bed takes frostLoss at the hit time; frost_damage is
        logged once and the post-hit banner explains the reduction; 6 cards intact.
  S32.4 save/reload keeps the rules version, fired state and bed frostLoss.
  S32.5 no page errors.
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
      const frostBtns = [...document.querySelectorAll('#pageContent [data-frost-action]')].map(b => ({
        act: b.dataset.frostAction, disabled: b.disabled, text: b.textContent.trim()
      }));
      return {secs, frostBtns, statCards: document.querySelectorAll('#pageContent .statCard').length};
    }""")


def _clear_crops(page):
    """Remove any naturally sown starter crops so bed counts are deterministic."""
    return page.evaluate(r"""() => {
      const F = window.__frost;
      for (const v of F.villagers) v.readyAt=1e9;
      for (const b of F.buildings) {
        if (b.type === 'plot' || b.type === 'farm') {
          b.sown = []; b.sownYears = [];
          if (b.frostLoss) delete b.frostLoss;
        }
      }
      return true;
    }""")


def _place_ripe_plot(page):
    """Place a free plot on valid ground and force a standing mature crop."""
    return page.evaluate(r"""() => {
      const F = window.__frost;
      for (let z = -8; z <= 8; z++) for (let x = -8; x <= 8; x++) {
        if (F.canPlace('plot', x + 0.5, z + 0.5, 0)) {
          const ok = F.placeBuilding('plot', x + 0.5, z + 0.5, 0, true);
          if (ok) {
            const b = F.buildings.find(q => q.type === 'plot' && Math.abs(q.x - (x + 0.5)) < 0.1);
            if (b) { b.sown = [{id: 'barley', start: F.gameTime - 200, duration: 145, heat: 145}]; }
            return {ok: true, x: x + 0.5, z: z + 0.5};
          }
        }
      }
      return {ok: false};
    }""")


def _plot_at(page, x, z):
    return page.evaluate(r"""([x, z]) => {
      const b = window.__frost.buildings.find(q => q.type === 'plot' && Math.abs(q.x - x) < 0.1 && Math.abs(q.z - z) < 0.1);
      if (!b) return null;
      return {
        x: b.x, z: b.z,
        covered: !!(b.sown && b.sown[0] && b.sown[0].covered),
        cropLoss: b.sown && b.sown[0] ? b.sown[0].frostLoss ?? null : null,
        bedLoss: b.frostLoss ? b.frostLoss[0] ?? null : null,
        heat: b.sown && b.sown[0] ? b.sown[0].heat : null,
      };
    }""", [x, z])


def scenario(pw, url):
    print("\n=== S32 formal early frost: warning -> cover -> damage ===")

    # ---- S32.1 default frost: damage, closed coverage window, 6 cards -------------------
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    _clear_crops(page)
    placed = _place_ripe_plot(page)
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 2; F.seasonTime = 82; F.resources.firewood = 30;
      F.step(0.05);
      F.fast(6); // 82 -> 88, crosses the formal 86s hit time
    }""")
    first = page.evaluate(r"""() => ({
      version: window.__frost.resources.frost.rulesVersion,
      oldFlag: Object.hasOwn(window.__frost.resources,"frostExperiment"),
      damage: window.__frost.resources.eventLog.filter(e => e.type === 'frost_damage').length,
      cover: window.__frost.resources.eventLog.filter(e => e.type === 'frost_cover').length,
      bedLoss: (window.__frost.buildings.find(q => q.frostLoss) || {}).frostLoss || null,
    })""")
    ov0 = _overview(page)
    check("S32.1 default crossing frost time logs one damage, no cover and closes button; 6 cards",
          placed["ok"] and first["version"] == 1 and first["oldFlag"] is False and first["damage"] == 1 and first["cover"] == 0
          and first["bedLoss"] and near_loss(first["bedLoss"].get("0")) and len(ov0["frostBtns"]) == 0 and ov0["statCards"] == 6,
          {"placed": placed, "default": first, "btns": ov0["frostBtns"], "cards": ov0["statCards"]})
    page.close()
    ctx.close()

    # ---- S32.2 default warning: warning + cover action -------------------------------
    ctx = b.new_context(viewport={"width": 1280, "height": 800})
    page2, errs2, logs2 = open_game(ctx, url)
    page2.evaluate("() => { window.__frost.gameSpeed = 0 }")
    _clear_crops(page2)
    a = _place_ripe_plot(page2)
    page2.evaluate(r"""() => {
      const F = window.__frost;
      F.seasonIndex = 2; F.seasonTime = 82; F.resources.firewood = 30; F.resources.wood = 5;
      F.step(0.05);
    }""")
    warn = page2.evaluate(r"""() => {
      const F = window.__frost;
      const types = F.resources.eventLog.map(e => e.type);
      return {warn: types.filter(t => t === 'frost_warning').length,
              firstWarn: types.indexOf('frost_warning')};
    }""")
    ov1 = _overview(page2)
    cover_btn = next((x for x in ov1["frostBtns"] if x["act"] == "cover"), None)
    check("S32.2a default autumn warning shows exactly one cover button with cost",
          a["ok"] and warn["warn"] == 1 and cover_btn is not None and not cover_btn["disabled"]
          and "1 畦" in cover_btn["text"] and "耗 1 木" in cover_btn["text"],
          {"a": a, "warn": warn, "btns": ov1["frostBtns"]})

    wood_before = page2.evaluate("() => window.__frost.resources.wood")
    clicked = page2.evaluate(r"""() => {
      const btn = document.querySelector('#pageContent [data-frost-action="cover"]');
      if (!btn) return false;
      btn.click();
      return true;
    }""")
    covered = page2.evaluate(r"""() => {
      const F = window.__frost;
      const b = F.buildings.find(q => q.type === 'plot' && q.sown && q.sown[0]);
      return {wood: F.resources.wood, covered: b?.sown?.[0]?.covered === true,
              coverEvents: F.resources.eventLog.filter(e => e.type === 'frost_cover').length};
    }""")
    check("S32.2b cover click spends 1 wood, marks the crop and logs frost_cover",
          clicked and covered["wood"] == wood_before - 1 and covered["covered"] is True
          and covered["coverEvents"] == 1,
          {"clicked": clicked, "before": wood_before, "after": covered})

    # ---- S32.3 second uncovered bed takes damage; post-hit banner -------------
    bplot = _place_ripe_plot(page2)
    page2.evaluate("() => window.__frost.fast(6)")  # ~82 -> 88, crosses hitAt 86
    damage = page2.evaluate(r"""() => {
      const F = window.__frost;
      const evs = F.resources.eventLog.filter(e => e.type === 'frost_damage');
      const order = F.resources.eventLog.map(e => e.type);
      return {count: evs.length, last: evs.at(-1) || null,
              warnBeforeDamage: order.indexOf('frost_warning') < order.indexOf('frost_damage'),
              fired: F.resources.frost.fired};
    }""")
    a_state = _plot_at(page2, a["x"], a["z"])
    b_state = _plot_at(page2, bplot["x"], bplot["z"])
    ov2 = _overview(page2)
    banner = next((s for s in ov2["secs"] if "早霜" in s), None)
    check("S32.3a exactly one frost_damage for the uncovered bed, after the warning",
          bplot["ok"] and damage["count"] == 1 and damage["warnBeforeDamage"]
          and damage["last"] and damage["last"]["amount"] == 1 and near_loss(damage["last"]["loss"]),
          {"bplot": bplot, "damage": damage})
    check("S32.3b covered bed is untouched; uncovered bed carries 0.5 loss",
          a_state is not None and a_state["covered"] is True and a_state["bedLoss"] is None
          and b_state is not None and abs(b_state["bedLoss"] - 0.5) < 0.01
          and abs(b_state["cropLoss"] - 0.5) < 0.01,
          {"a": a_state, "b": b_state})
    check("S32.3c post-hit overview banner explains the reduction and 6 cards remain",
          banner is not None and "减产" in banner and ov2["statCards"] == 6,
          {"banner": banner, "cards": ov2["statCards"]})

    # ---- S32.4 persistence: rules version + fired + bed loss survive reload ------------
    page2.evaluate("() => window.__frost.save()")
    saved_raw = page2.evaluate(r"""() => {
      const raw = JSON.parse(localStorage.getItem('frosthold-three-save'));
      return {version: raw.resources.frost.rulesVersion, oldFlag:Object.hasOwn(raw.resources,"frostExperiment"), fired: raw.resources.frost?.fired,
              frostLoss: raw.buildings.map(b => b.frostLoss).filter(Boolean),
              covered: raw.buildings.map(b => b.sown?.[0]?.covered).filter(Boolean)};
    }""")
    page2.close()
    page3, errs3, logs3 = open_game(ctx, url)
    page3.evaluate("() => { window.__frost.gameSpeed = 0 }")
    kept = page3.evaluate(r"""() => {
      const F = window.__frost;
      const lossBeds = F.buildings.filter(b => b.frostLoss).map(b => b.frostLoss[0]);
      return {version: F.resources.frost.rulesVersion, oldFlag:Object.hasOwn(F.resources,"frostExperiment"), fired: F.resources.frost?.fired,
              lossBeds, covered: F.buildings.some(b => b.sown?.[0]?.covered)};
    }""")
    check("S32.4 save/reload keeps formal rules version, fired year and frostLoss marker",
          saved_raw["version"] == 1 and saved_raw["oldFlag"] is False and saved_raw["fired"] and len(saved_raw["frostLoss"]) == 1
          and kept["version"] == 1 and kept["oldFlag"] is False and kept["fired"] and abs(kept["lossBeds"][0] - 0.5) < 0.01
          and kept["covered"] is True,
          {"saved": saved_raw, "kept": kept})

    # ---- S32.5 no page errors --------------------------------------------------
    check("S32.5 no page errors",
          len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0,
          (errs + errs2 + errs3)[:4])
    b.close(); ctx.close()


def near_loss(v):
    return isinstance(v, (int, float)) and abs(v - 0.5) < 0.01

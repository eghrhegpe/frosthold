"""S33: 建造阶段序列 —— 建造菜单按聚落进度分阶段解锁，建造进度与建议放进「建造阶段」图标浮层。

UI 现状（上游 867c1c1 起）：建造页是分类页签 + 4 列图标（[data-quick]），点图标弹出 #quickInfo 浮层：
  <strong>标题 · 数值</strong> + <p>多行说明</p> + .quickActions 按钮。本模块贡献第一个图标（📜 建造阶段 · 1/4），
  浮层说明由 buildSeqStageHint() 生成（阶段/目标/建议/下一阶段），按钮由 buildSeqBannerHtml() 生成（金色「建民居」）。

覆盖：
  S33.1 自由经营开局（第 1 阶段）：各分类里能见到的建筑图标只有 6 个已解锁建筑（house/plot/lumber/woodcutter/gather/stonePit）；
        底部 #buildbar 后期建筑仍在 DOM 里但 hidden。
  S33.1b 建造阶段浮层：标题「建造阶段 · 1/4」，正文四行（阶段 1/4 · 站稳脚跟 / 目标 0/2 / 建议：民居 · 25 木材 / 下一阶段：加工与防御），
        动作为金色 primary 按钮「建民居」（data-build-advice=house）。
  S33.1c 点「建民居」直接进入该建筑模式。
  S33.2 试图进入未解锁建筑（setMode('mill')）被拒绝并在状态条说明属于哪个阶段、还差什么；已解锁的正常进入。
  S33.3 建成民居 + 采集小屋后进入阶段 2：建筑图标多出粮仓/水磨/哨塔，状态条提示解锁内容，
        浮层变成「建造阶段 · 2/4」、目标 0/1、下一阶段「分工」；矿场/裁缝铺仍不出现。
  S33.4 unlockAll() 调试开关：阶段图标隐藏、16 个建筑图标全开；关掉后回到阶段 2。
  S33.5 刷新重载后阶段由已完工建筑重新推导（无新存档字段）：仍为阶段 2。
  S33.6 移动端 390x844 同一流程：浮层完整落在视口内（不越界、不被裁切），正文可读。
"""
from audit import check, open_game, launch

STAGE1 = ["gather", "house", "lumber", "plot", "stonePit", "woodcutter"]
STAGE2 = sorted(STAGE1 + ["granary", "mill", "watch"])
# 建造页图标盘里实际出现的 16 个建筑（school/dorm 不在建造页 build.items() 里，不参与断言）
ALL_BUILDINGS = sorted(STAGE2 + ["mine", "blacksmith", "hunter", "tailor", "barn", "market", "tradingPost"])

BAR_JS = r"""() => {
  const items = [...document.querySelectorAll('#buildbar [data-build]')].map(b => ({
    id: b.dataset.build,
    hidden: !!b.hidden,
    locked: b.getAttribute('data-locked'),
    title: b.title || '',
  }));
  return {items, mode: window.__frost.mode, status: document.getElementById('status').textContent};
}"""

CATS_JS = r"""() => {
  const F = window.__frost;
  if (F.activePage !== 'build') document.querySelector('#navPages [data-page="build"]').click();
  const keys = new Set();
  const ids = [...document.querySelectorAll('#pageContent [data-category]')].map(t => t.dataset.category);
  for (const id of ids) {
    document.querySelector(`#pageContent [data-category="${id}"]`)?.click();   // re-query: each click re-renders the panel
    for (const b of document.querySelectorAll('#pageContent [data-quick]')) keys.add(b.dataset.quick);
  }
  document.querySelector('#pageContent [data-category="village"]')?.click();
  return {all: [...keys], hasStage: !!document.querySelector('#pageContent [data-quick="stage"]')};
}"""

OPEN_STAGE_JS = r"""() => {
  const F = window.__frost;
  if (F.activePage !== 'build') document.querySelector('#navPages [data-page="build"]').click();
  const b = document.querySelector('#pageContent [data-quick="stage"]');
  if (!b) return {missing: true};
  b.click();
  const pop = document.getElementById('quickInfo');
  const stage = pop.querySelector('[data-build-stage]');
  const next = pop.querySelector('[data-build-next]');
  const adv = pop.querySelector('[data-build-advice]');
  const p = pop.querySelector('p');
  const box = (el) => { if (!el) return null; const x = el.getBoundingClientRect(); return {w: Math.round(x.width), h: Math.round(x.height), left: Math.round(x.left), top: Math.round(x.top), right: Math.round(x.right), bottom: Math.round(x.bottom)}; };
  return {open: pop.matches(':popover-open'), title: pop.querySelector('strong').textContent.replace(/\s+/g, ' ').trim(),
    text: p.textContent.replace(/\s+/g, ' ').trim(), stage: stage ? stage.textContent.trim() : null,
    stageBox: box(stage), popBox: box(pop), btnMode: adv ? adv.dataset.mode : null, btnText: adv ? adv.textContent.trim() : null,
    btnPrimary: adv ? adv.classList.contains('primary') : false, next: next ? next.textContent.trim() : null,
    overflowX: document.documentElement.scrollWidth - window.innerWidth};
}"""

BUILD_TWO_JS = r"""() => {
  const F = window.__frost;
  F.gameSpeed = 0;
  for (const t of F.grid) if (t.type !== 'water') t.owned = true;
  const spot = (type) => {
    for (let x = -9; x <= 9; x++) for (let z = -9; z <= 9; z++) {
      if (F.canPlace(type, x, z, 0) === true) return {x, z};
    }
    return null;
  };
  F.resources.wood = 300; F.resources.stone = 300; F.resources.food = 500;
  F.raidTimer = 1e9; F.popTimer = 1e9;
  const hs = spot('house');
  const hp = hs ? F.placeBuilding('house', hs.x, hs.z, 0, true) : false;
  const gs = spot('gather');                       // after the house occupies its tiles
  const gp = gs ? F.placeBuilding('gather', gs.x, gs.z, 0, true) : false;
  const built = () => F.buildings.filter(b => (b.type === 'house' || b.type === 'gather') && b.progress >= 1).length;
  let steps = 0;
  for (; steps < 12000 && built() < 2; steps++) F.stepWorld(0.05);
  F.refreshHUD();
  const unlockMsg = document.getElementById('status').textContent;   // toast shown on stage-up (before setMode overwrites it)
  F.setMode('select');
  return {hp, gp, built: built(), steps, stage: F.p2.buildSequence.state().index, unlockMsg};
}"""


HUD_JS = r"""() => {
  const hud = document.getElementById('taskHud');
  if (!hud) return {exists: false};
  const card = hud.querySelector('.taskHudCard');
  const r = card ? card.getBoundingClientRect() : null;
  const probe = r ? document.elementFromPoint(r.left + 12, r.top + 12) : null;
  const btn = hud.querySelector('[data-build-advice]');
  const stage = hud.querySelector('[data-build-stage]');
  const prog = hud.querySelector('[data-build-progress]');
  return {exists: true, hidden: !!hud.hidden, title: stage ? stage.textContent.trim() : null,
    prog: prog ? prog.textContent.trim() : null, text: hud.textContent.replace(/\s+/g, ' ').trim(),
    btnMode: btn ? btn.dataset.mode : null, btnText: btn ? btn.textContent.trim() : null,
    box: r ? {left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom)} : null,
    hitSelf: !!(probe && hud.contains(probe))};
}"""

BACKDROP_JS = r"""() => {
  const pop = document.getElementById('quickInfo');
  const cs = getComputedStyle(pop, '::backdrop');
  return {bg: cs.backgroundColor, pe: cs.pointerEvents};
}"""


def _hidden(bar):
    return {it["id"] for it in bar["items"] if it["hidden"]}


def _build_keys(cats):
    return sorted(k for k in cats["all"] if k in ALL_BUILDINGS)


def scenario(pw, url):
    print("\n=== S33 build stage sequence (quick-panel UI) ===")
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S33.1 default free-play start: stage 1 only ------------------------------------------
    bar = page.evaluate(BAR_JS)
    hidden = _hidden(bar)
    cats = page.evaluate(CATS_JS)
    print("  start hidden:", sorted(hidden), "category keys:", cats["all"])
    check("S33.1 fresh settlement hides late buildings in the buildbar and across all build categories only the 6 stage-1 building "
          "icons are reachable (house/plot/lumber/woodcutter/gather/stonePit) plus the 建造阶段 tile",
          hidden == {'granary', 'mill', 'watch', 'mine', 'blacksmith', 'hunter', 'tailor', 'stoneHouse', 'barn', 'market', 'tradingPost'}
          and _build_keys(cats) == STAGE1 and cats["hasStage"], {"hidden": sorted(hidden), "keys": cats["all"]})

    hud1 = page.evaluate(HUD_JS)
    print("  task hud:", {k: hud1.get(k) for k in ("exists", "hidden", "title", "prog", "btnMode", "btnText", "hitSelf", "box")})
    check("S33.1a persistent task HUD in the corner shows stage 1/4 title, 0/2 progress, advice with cost and a gold 建民居 button; its card "
          "is pointer-transparent (elementFromPoint passes through to the map panel/canvas underneath)",
          hud1.get("exists") and hud1.get("hidden") is False and hud1.get("title") == "📜 1/4 · 站稳脚跟" and hud1.get("prog") == "0/2"
          and "建议：民居 · 25 木材" in hud1.get("text", "") and hud1.get("btnMode") == "house" and hud1.get("btnText") == "建民居"
          and hud1.get("hitSelf") is False, hud1)

    pop1 = page.evaluate(OPEN_STAGE_JS)
    bd = page.evaluate(BACKDROP_JS)
    print("  stage popover:", {k: pop1.get(k) for k in ("open", "title", "stage", "text", "btnMode", "btnText", "btnPrimary", "next")}, "backdrop:", bd)
    check("S33.1b 建造阶段 popover: title 建造阶段 · 1/4, four plain text lines (stage line, goal 0/2, advice with cost, next stage "
          "unlock), and one gold primary action button 建民居 (data-build-advice=house)",
          pop1.get("open") is True and pop1["title"] == "建造阶段 · 1/4" and pop1["stage"] == "阶段 1/4 · 站稳脚跟"
          and "目标：建成任意 2 座 民居/采集小屋/劈柴场（0/2）" in pop1["text"]
          and "建议：民居 · 25 木材" in pop1["text"]
          and pop1["next"] and "下一阶段 · 加工与防御：解锁 粮仓、水磨、哨塔" in pop1["next"]
          and pop1["btnMode"] == "house" and pop1["btnText"] == "建民居" and pop1["btnPrimary"] is True
          and pop1["stageBox"] and pop1["stageBox"]["h"] > 10 and pop1["popBox"] and pop1["popBox"]["h"] > 80,
          pop1)

    entered = page.evaluate(r"""() => {
      const F = window.__frost;
      const btn = document.querySelector('#quickInfo [data-build-advice]');
      btn.click();
      const mode = F.mode;
      F.setMode('select');
      return {mode};
    }""")
    check("S33.1c clicking the gold 建民居 button in the quick popover enters that building mode directly", entered["mode"] == "house", entered)

    # S33.1d: non-modal popover has no dim scrim, and an outside control stays clickable in one go.
    outside = page.evaluate(r"""() => {
      const F = window.__frost;
      document.querySelector('#navPages [data-page="build"]').click();
      document.querySelector('#pageContent [data-quick="stage"]')?.click();
      return F.mode;
    }""")
    page.click('#navPages [data-page="economy"]')
    after_out = page.evaluate(r"""() => ({page: window.__frost.activePage, pop: document.getElementById('quickInfo').matches(':popover-open')})""")
    page.click('#navPages [data-page="build"]')
    page.click('[data-category="village"]')
    hud_click = page.evaluate(r"""() => { const F = window.__frost; F.setMode('select'); return F.mode; }""")
    page.locator('#taskHud [data-build-advice]').click()
    mode_from_hud = page.evaluate("() => window.__frost.mode")
    page.evaluate("() => window.__frost.setMode('select')")
    print("  outside click while popover open:", after_out, "hud button ->", mode_from_hud)
    check("S33.1d quick popover backdrop is transparent (no global dim), an outside nav button stays one-click usable while the popover is "
          "open (popover light-dismisses), and the persistent HUD's gold button is really clickable and enters house mode",
          bd["bg"] in ("rgba(0, 0, 0, 0)", "transparent") and after_out["page"] == "economy" and after_out["pop"] is False
          and mode_from_hud == "house", {"backdrop": bd, "after_out": after_out, "mode_from_hud": mode_from_hud})

    # ---- S33.2 locked mode is refused with a stage-aware reason --------------------------------
    denied = page.evaluate(r"""() => {
      const F = window.__frost;
      F.setMode('select');
      F.setMode('mill');
      const afterLocked = F.mode, status = document.getElementById('status').textContent;
      F.setMode('gather');
      const afterOpen = F.mode;
      F.setMode('select');
      return {afterLocked, status, afterOpen};
    }""")
    print("  locked setMode:", denied)
    check("S33.2 setMode on a locked building is refused with the owning stage and progress; an unlocked building still enters its mode",
          denied["afterLocked"] == "select" and "「水磨」属于阶段 2「加工与防御」" in denied["status"] and "（0/2）" in denied["status"]
          and denied["afterOpen"] == "gather", denied)

    # ---- S33.3 completing 2 stage-1 buildings advances to stage 2 ------------------------------
    prog = page.evaluate(BUILD_TWO_JS)
    print("  progression:", prog)
    bar2 = page.evaluate(BAR_JS)
    hidden2 = _hidden(bar2)
    cats2 = page.evaluate(CATS_JS)
    pop2 = page.evaluate(OPEN_STAGE_JS)
    hud2 = page.evaluate(HUD_JS)
    print("  stage2 popover:", {k: pop2.get(k) for k in ("title", "stage", "text", "btnMode", "btnText", "next")}, "hud2:", {k: hud2.get(k) for k in ("title", "prog", "btnMode", "btnText")})
    check("S33.3 after a completed house + gather hut the stage advances to 2: build categories add granary/mill/watch icons, the "
          "status bar announces the unlock, the popover reads 2/4 with goal 0/1 and next stage 分工; mine/tailor stay locked",
          prog["built"] == 2 and prog["stage"] == 1
          and hidden2 == {'mine', 'blacksmith', 'hunter', 'tailor', 'stoneHouse', 'barn', 'market', 'tradingPost'}
          and "进入阶段 2「加工与防御」" in prog["unlockMsg"] and "粮仓、水磨、哨塔" in prog["unlockMsg"]
          and _build_keys(cats2) == STAGE2 and cats2["hasStage"]
          and pop2["title"] == "建造阶段 · 2/4" and pop2["stage"] == "阶段 2/4 · 加工与防御"
          and "目标：建成任意 1 座 粮仓/水磨/哨塔（0/1）" in pop2["text"]
          and ("建议：" in pop2["text"]) and pop2["btnMode"] in STAGE2 and pop2["btnText"].startswith("建")
          and pop2["next"] and "下一阶段 · 分工" in pop2["next"]
          and hud2.get("hidden") is False and hud2.get("title") == "📜 2/4 · 加工与防御" and hud2.get("prog") == "0/1"
          and hud2.get("btnMode") in STAGE2 and hud2.get("btnText", "").startswith("建"),
          {"prog": prog, "hidden": sorted(hidden2), "keys": cats2["all"], "title": pop2["title"], "text": pop2["text"],
           "btn": [pop2["btnMode"], pop2["btnText"]], "next": pop2["next"], "hud": hud2})

    # ---- S33.4 unlockAll debug switch ---------------------------------------------------------
    dbg = page.evaluate(r"""() => {
      const F = window.__frost;
      F.p2.buildSequence.unlockAll(true);
      document.getElementById('quickInfo')?.hidePopover?.();
      const bar = [...document.querySelectorAll('#buildbar [data-build]')];
      const shownAll = bar.filter(b => !b.hidden).map(b => b.dataset.build);
      F.renderPage();
      const stageWhile = !!document.querySelector('#pageContent [data-quick="stage"]');
      const hudWhile = !!document.getElementById('taskHud')?.hidden;
      const keys = new Set();
      const ids = [...document.querySelectorAll('#pageContent [data-category]')].map(t => t.dataset.category);
      for (const id of ids) {
        document.querySelector(`#pageContent [data-category="${id}"]`)?.click();
        for (const b of document.querySelectorAll('#pageContent [data-quick]')) keys.add(b.dataset.quick);
      }
      document.querySelector('#pageContent [data-category="village"]')?.click();
      F.p2.buildSequence.unlockAll(false);
      F.renderPage();
      return {shownAll, barTotal: bar.length, stageWhile, hudWhile, allKeys: [...keys],
              hasStageBack: !!document.querySelector('#pageContent [data-quick="stage"]')};
    }""")
    hud_off = page.evaluate(HUD_JS)
    print("  unlockAll:", {"shown": len(dbg["shownAll"]), "bar": dbg["barTotal"], "keys": len(dbg["allKeys"]), "stageWhile": dbg["stageWhile"],
                            "hudWhile": dbg.get("hudWhile"), "hudAfter": hud_off.get("hidden"),
                            "unmatched": sorted(set(dbg["allKeys"]) - set(ALL_BUILDINGS)),
                            "missing": sorted(set(ALL_BUILDINGS) - set(dbg["allKeys"]))})
    check("S33.4 unlockAll shows every buildbar button and every building icon across categories (16) and removes the 建造阶段 tile; "
          "turning it off restores the stage tile and the stage-2 lock state",
          len(dbg["shownAll"]) == dbg["barTotal"] and dbg["barTotal"] >= 19
          and dbg["stageWhile"] is False and sorted(k for k in dbg["allKeys"] if k in ALL_BUILDINGS) == ALL_BUILDINGS
          and dbg["hasStageBack"] is True and dbg.get("hudWhile") is True and hud_off.get("hidden") is False,
          {k: (len(v) if isinstance(v, list) else v) for k, v in dbg.items()})
    check("S33.4b unlockAll(false) restores the exact stage-2 lock set in the buildbar",
          {it["id"] for it in page.evaluate(BAR_JS)["items"] if not it["hidden"]} == {it["id"] for it in bar2["items"] if not it["hidden"]},
          "barBack differs")

    # ---- S33.5 reload: stage is derived, no new save field --------------------------------------
    saved = page.evaluate(r"""() => {
      const F = window.__frost;
      F.save();
      const raw = localStorage.getItem('frosthold-three-save') || '';
      return {hasSeq: /buildSeq|buildStageSeen|buildSeqSeen/.test(raw), len: raw.length};
    }""")
    page.reload(wait_until="load")
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.wait_for_timeout(300)
    page.evaluate("() => { window.__frost.gameSpeed = 0; window.__frost.refreshHUD() }")
    cats_r = page.evaluate(CATS_JS)
    pop_r = page.evaluate(OPEN_STAGE_JS)
    reloaded = page.evaluate(r"""() => {
      const F = window.__frost;
      const st = F.p2.buildSequence.state();
      return {index: st.index, id: st.def.id,
              built: F.buildings.filter(b => (b.type === 'house' || b.type === 'gather') && b.progress >= 1).length};
    }""")
    hud_r = page.evaluate(HUD_JS)
    print("  reload:", reloaded, "keys:", _build_keys(cats_r), "hud:", {k: hud_r.get(k) for k in ("hidden", "title", "prog", "btnMode")})
    check("S33.5 reload keeps stage 2 derived from completed buildings (save has no transient build-sequence fields beyond buildStage); the build "
          "categories and popover show stage 2 again",
          saved["hasSeq"] is False and reloaded["built"] == 2 and reloaded["index"] == 1 and reloaded["id"] == "process"
          and _build_keys(cats_r) == STAGE2 and pop_r.get("title") == "建造阶段 · 2/4"
          and hud_r.get("hidden") is False and hud_r.get("title") == "📜 2/4 · 加工与防御" and hud_r.get("prog") == "0/1",
          {"saved": saved, "reloaded": reloaded, "keys": _build_keys(cats_r), "title": pop_r.get("title"), "hud": hud_r})
    check("S33.5b desktop session produced no page errors", len(errs) == 0, errs[:3])

    # ---- S33.6 mobile 390x844: same quick panel, popover fits the viewport ---------------------
    b2, ctx2 = launch(pw, 390, 844)
    mpage, merrs, mlogs = open_game(ctx2, url)
    mpage.evaluate("() => { window.__frost.gameSpeed = 0 }")
    mc = mpage.evaluate(CATS_JS)
    mp = mpage.evaluate(OPEN_STAGE_JS)
    print("  mobile popover:", {k: mp.get(k) for k in ("open", "title", "stage", "popBox", "overflowX")})
    pb = mp.get("popBox") or {}
    check("S33.6 mobile (390x844) shows only the 6 stage-1 building icons + stage tile; the stage popover is open, fits inside the "
          "390px viewport without horizontal overflow, and carries the same four lines + gold button",
          _build_keys(mc) == STAGE1 and mc["hasStage"]
          and mp.get("open") is True and mp["title"] == "建造阶段 · 1/4" and mp["stage"] == "阶段 1/4 · 站稳脚跟"
          and "建议：民居 · 25 木材" in mp["text"] and "下一阶段 · 加工与防御" in (mp["next"] or "")
          and mp["btnMode"] == "house" and mp["btnText"] == "建民居" and mp["btnPrimary"] is True
          and pb.get("left", -1) >= 0 and pb.get("right", 999) <= 390 and pb.get("top", -1) >= 0 and pb.get("bottom", 999) <= 844
          and mp["overflowX"] <= 0, mp)
    mhud = mpage.evaluate(HUD_JS)
    print("  mobile hud:", {k: mhud.get(k) for k in ("hidden", "title", "prog", "btnMode", "hitSelf", "box")})
    mb = mhud.get("box") or {}
    check("S33.6a mobile persistent HUD sits inside the 390x844 viewport, shows the same stage-1 progress and 建民居 button, and does "
          "not intercept pointer hits on its card area",
          mhud.get("hidden") is False and mhud.get("title") == "📜 1/4 · 站稳脚跟" and mhud.get("prog") == "0/2"
          and mhud.get("btnMode") == "house" and mhud.get("btnText") == "建民居" and mhud.get("hitSelf") is False
          and mb.get("left", -1) >= 0 and mb.get("right", 999) <= 390 and mb.get("top", -1) >= 0 and mb.get("bottom", 999) <= 844,
          mhud)
    check("S33.6b mobile session produced no page errors", len(merrs) == 0, merrs[:3])
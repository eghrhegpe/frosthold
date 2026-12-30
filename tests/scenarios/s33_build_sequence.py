"""S33: 建造阶段序列 —— 建造菜单按聚落进度分阶段解锁，并给出本阶段先造什么。

UI 现状（上游 6e1721f 起）：桌面与手机共用「建造」工具盘（.toolPicker：#pageContent 内 data-mobile-tool 图标 + #mobileToolInfo 文案），
建造页不再有长列表；阶段横幅/建议卡/下一阶段卡由 buildSeqBannerHtml() 插在工具盘顶部。

覆盖：
  S33.1 自由经营开局（第 1 阶段）：工具盘只列 5 个已解锁建筑图标（民居/耕地/伐木场/劈柴场/采集小屋）；
        底部 #buildbar 里后期建筑仍在 DOM 里但 hidden；工具盘顶部有「建造阶段 1/4 · 站稳脚跟」、建议卡（带放置按钮）、下一阶段预告。
  S33.2 试图进入未解锁建筑（setMode('mill')）被拒绝并在状态条说明属于哪个阶段、还差什么；已解锁的正常进入。
  S33.3 建成民居 + 采集小屋后进入阶段 2：图标变为 8 个（多出粮仓/水磨/哨塔），状态条提示解锁内容，
        横幅变成「建造阶段 2/4 · 加工与防御」，下一阶段提示「分工」；矿场/裁缝铺仍不出现。
  S33.4 unlockAll() 调试开关：15 个图标全部出现、横幅隐藏；关掉后回到阶段 2。
  S33.5 刷新重载后阶段由已完工建筑重新推导（无新存档字段）：仍为阶段 2。
  S33.6 移动端 390x844 同一工具盘：5 个图标、横幅可见、信息行有阶段+建议。
"""
from audit import check, open_game, launch

BAR_JS = r"""() => {
  const items = [...document.querySelectorAll('#buildbar [data-build]')].map(b => ({
    id: b.dataset.build,
    hidden: !!b.hidden,
    locked: b.getAttribute('data-locked'),
    title: b.title || '',
  }));
  return {items, mode: window.__frost.mode, status: document.getElementById('status').textContent};
}"""

PAGE_JS = r"""() => {
  const F = window.__frost;
  const panel = document.getElementById('pagePanel');
  if (!panel.classList.contains('open')) panel.classList.add('open');
  if (F.activePage !== 'build' || F.mobileToolDetails) {
    const nav = document.querySelector('#navPages [data-page="build"]');
    if (F.activePage !== 'build') nav.click(); else { F.mobileToolDetails = false; F.renderPage(); }
  }
  F.renderPage();
  const content = document.getElementById('pageContent');
  const picker = content.querySelector('.toolPicker');
  const stage = content.querySelector('[data-build-stage]');
  const advice = content.querySelector('[data-build-advice]');
  const next = content.querySelector('[data-build-next]');
  const advBtn = advice ? advice.querySelector('button[data-mode]') : null;
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return {w: r.width, h: r.height}; };
  return {
    stage: stage ? stage.textContent.replace(/\s+/g, ' ').trim() : null,
    stageBox: box(stage),
    adviceType: advice ? advice.getAttribute('data-build-advice') : null,
    adviceText: advice && advice.querySelector('b') ? advice.querySelector('b').textContent.trim() : null,
    adviceDetail: advice && advice.querySelector('small') ? advice.querySelector('small').textContent.replace(/\s+/g, ' ').trim() : null,
    adviceBtn: advBtn ? advBtn.dataset.mode : null,
    adviceBox: box(advice),
    next: next ? next.textContent.replace(/\s+/g, ' ').trim() : null,
    icons: [...content.querySelectorAll('[data-mobile-tool]')].map(b => b.dataset.mobileTool),
    info: (document.getElementById('mobileToolInfo') || {}).textContent ? document.getElementById('mobileToolInfo').textContent.replace(/\s+/g, ' ').trim() : '',
    toolPicker: !!picker,
  };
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


def _ids(bar, key='hidden'):
    return [it['id'] for it in bar['items'] if it[key]]


def scenario(pw, url):
    print("\n=== S33 build stage sequence ===")
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S33.1 default free-play start: stage 1 only ------------------------------------------
    bar = page.evaluate(BAR_JS)
    hidden = _ids(bar, 'hidden')
    page1 = page.evaluate(PAGE_JS)
    print("  start bar hidden:", hidden)
    print("  start picker:", page1)
    check("S33.1 fresh settlement locks late buildings in the buildbar (hidden) and the shared build tool picker lists only "
          "the 6 stage-1 icons: house/plot/lumber/woodcutter/gather/stonePit",
          set(hidden) == {'granary', 'mill', 'watch', 'mine', 'blacksmith', 'hunter', 'tailor', 'barn', 'market', 'tradingPost'}
          and page1["toolPicker"] and page1["icons"] == ["house", "plot", "lumber", "woodcutter", "gather", "stonePit"],
          {"hidden": hidden, "icons": page1["icons"]})
    check("S33.1b picker header: stage 1/4 banner, advice card with one-click place button, next-stage tease, and the info line "
          "carries stage + advice; all three blocks have real height on desktop",
          page1["stage"] == "建造阶段 1/4 · 站稳脚跟"
          and page1["adviceType"] == "house" and page1["adviceBtn"] == "house"
          and page1["adviceText"].startswith("建议：") and "民居" in page1["adviceText"]
          and "阶段目标" in (page1["adviceDetail"] or "")
          and page1["next"] is not None and "下一阶段 · 加工与防御" in page1["next"]
          and all(n in page1["next"] for n in ["粮仓", "水磨", "哨塔"])
          and "阶段 1/4 · 站稳脚跟" in page1["info"] and "建议：" in page1["info"]
          and all(page1[k] and page1[k]["h"] > 10 for k in ("stageBox", "adviceBox")),
          page1)

    # tapping an icon shows its cost + a 放置 button that enters that mode
    picked = page.evaluate(r"""() => {
      const F = window.__frost;
      const btn = document.querySelector('#pageContent [data-mobile-tool="house"]');
      btn.click();
      const info = document.getElementById('mobileToolInfo');
      const pub = info.querySelector('button[data-mode]');
      const modeBtn = pub ? pub.dataset.mode : null;
      if (pub) pub.click();
      const mode = F.mode;
      F.setMode('select');
      return {text: info.textContent.replace(/\s+/g, ' ').trim(), modeBtn, mode};
    }""")
    check("S33.1c tapping a stage-1 icon shows its name/cost and the 放置 button enters that building mode",
          picked["modeBtn"] == "house" and picked["mode"] == "house" and "民居" in picked["text"] and "木材" in picked["text"], picked)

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
    page2 = page.evaluate(PAGE_JS)
    hidden2 = _ids(bar2, 'hidden')
    print("  stage2 bar hidden:", hidden2)
    print("  stage2 picker:", page2)
    check("S33.3 after a completed house + gather hut the stage advances to 2: the picker grows to 8 icons (granary/mill/watch "
          "appear), the status bar announces the unlock, the banner shows 加工与防御 and next-stage tease is 分工; mine/tailor stay out",
          prog["built"] == 2 and prog["stage"] == 1
          and set(hidden2) == {'mine', 'blacksmith', 'hunter', 'tailor', 'barn', 'market', 'tradingPost'}
          and "进入阶段 2「加工与防御」" in prog["unlockMsg"] and "粮仓、水磨、哨塔" in prog["unlockMsg"]
          and page2["stage"] == "建造阶段 2/4 · 加工与防御"
          and page2["adviceType"] is not None and page2["adviceType"] in page2["icons"]
          and page2["next"] is not None and "下一阶段 · 分工" in page2["next"]
          and page2["icons"] == ["house", "granary", "mill", "plot", "lumber", "woodcutter", "gather", "watch", "stonePit"]
          and "阶段 2/4 · 加工与防御" in page2["info"],
          {"prog": prog, "hidden": hidden2, "icons": page2["icons"], "stage": page2["stage"], "advice": page2["adviceType"],
           "next": page2["next"], "info": page2["info"], "unlockMsg": prog["unlockMsg"]})

    # ---- S33.4 unlockAll debug switch ---------------------------------------------------------
    dbg = page.evaluate(r"""() => {
      const F = window.__frost;
      F.p2.buildSequence.unlockAll(true);
      const rowTotal = F.p2.pages.newBuild.length;
      const bar = [...document.querySelectorAll('#buildbar [data-build]')];
      const barTotal = bar.length;
      const shownAll = bar.filter(b => !b.hidden).map(b => b.dataset.build);
      F.renderPage();
      const content = document.getElementById('pageContent');
      const banner = !!content.querySelector('[data-build-stage]');
      const iconsAll = [...content.querySelectorAll('[data-mobile-tool]')].map(b => b.dataset.mobileTool);
      const infoAll = document.getElementById('mobileToolInfo').textContent.replace(/\s+/g, ' ').trim();
      F.p2.buildSequence.unlockAll(false);
      F.renderPage();
      const iconsBack = [...content.querySelectorAll('[data-mobile-tool]')].map(b => b.dataset.mobileTool);
      const barBack = [...document.querySelectorAll('#buildbar [data-build]')].filter(b => !b.hidden).map(b => b.dataset.build);
      return {shownAll, barTotal, rowTotal, banner, iconsAll, infoAll, iconsBack, barBack};
    }""")
    print("  unlockAll:", {k: (len(v) if isinstance(v, list) else v) for k, v in dbg.items()})
    check("S33.4 unlockAll shows every buildbar button and every picker icon (same totals as the catalog) and hides the banner "
          "(info line returns to the neutral hint); turning it off returns to the stage-2 lock state",
          len(dbg["shownAll"]) == dbg["barTotal"] and dbg["barTotal"] >= 19
          and dbg["banner"] is False and len(dbg["iconsAll"]) == dbg["rowTotal"] and dbg["rowTotal"] >= 16
          and dbg["infoAll"].startswith("轻点建筑查看用途和成本")
          and dbg["iconsBack"] == page2["icons"], dbg)
    # barBack 与 hidden2 互补：hidden2 里没有的都在 barBack 里
    check("S33.4b unlockAll(false) restores the exact stage-2 lock set in the buildbar",
          set(dbg["barBack"]) == set(it['id'] for it in bar2['items'] if not it['hidden']), dbg["barBack"])

    # ---- S33.5 reload: stage is derived, no new save field --------------------------------------
    saved = page.evaluate(r"""() => {
      const F = window.__frost;
      F.save();
      const raw = localStorage.getItem('frosthold-three-save') || '';
      return {hasSeq: /buildSeq|buildStage|buildSeqSeenStage/.test(raw), len: raw.length};
    }""")
    page.reload(wait_until="load")
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.wait_for_timeout(300)
    page.evaluate("() => { window.__frost.gameSpeed = 0; window.__frost.refreshHUD() }")
    reloaded = page.evaluate(r"""() => {
      const F = window.__frost;
      const st = F.p2.buildSequence.state();
      const shown = [...document.querySelectorAll('#buildbar [data-build]')].filter(b => !b.hidden).map(b => b.dataset.build);
      if (F.activePage !== 'build') document.querySelector('#navPages [data-page="build"]').click();
      const icons = [...document.querySelectorAll('#pageContent [data-mobile-tool]')].map(b => b.dataset.mobileTool);
      return {index: st.index, id: st.def.id, shown, icons, built: F.buildings.filter(b => (b.type === 'house' || b.type === 'gather') && b.progress >= 1).length};
    }""")
    print("  reload:", reloaded, "save fields:", saved)
    check("S33.5 reload keeps stage 2 derived from completed buildings (no build-sequence fields written to the save); "
          "the picker hides tailor again",
          saved["hasSeq"] is False and reloaded["built"] == 2 and reloaded["index"] == 1 and reloaded["id"] == "process"
          and "mill" in reloaded["shown"] and "tailor" not in reloaded["shown"] and "granary" in reloaded["shown"]
          and reloaded["icons"] == page2["icons"],
          {"saved": saved, "reloaded": reloaded})
    check("S33.5b desktop session produced no page errors", len(errs) == 0, errs[:3])

    # ---- S33.6 mobile 390x844: same picker, banner visible, info line carries stage + advice ---
    b2, ctx2 = launch(pw, 390, 844)
    mpage, merrs, mlogs = open_game(ctx2, url)
    mpage.evaluate("() => { window.__frost.gameSpeed = 0 }")
    mob = mpage.evaluate(r"""() => {
      document.querySelector('#navPages [data-page="build"]').click();
      const content = document.getElementById('pageContent');
      const stage = content.querySelector('[data-build-stage]');
      const advice = content.querySelector('[data-build-advice]');
      const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return {w: Math.round(b.width), h: Math.round(b.height), top: Math.round(b.top)}; };
      const info = document.getElementById('mobileToolInfo');
      return {tools: [...content.querySelectorAll('[data-mobile-tool]')].map(b => b.dataset.mobileTool),
              stage: stage ? stage.textContent.trim() : null, stageBox: r(stage), adviceBox: r(advice),
              info: info ? info.textContent.replace(/\s+/g, ' ').trim() : ''};
    }""")
    print("  mobile:", mob)
    check("S33.6 mobile (390x844) build picker lists only the 6 unlocked stage-1 icons, the stage/advice cards render with real "
          "size (not clipped) and the info line shows stage 1 + advice",
          mob["tools"] == ["house", "plot", "lumber", "woodcutter", "gather", "stonePit"]
          and mob["stage"] == "建造阶段 1/4 · 站稳脚跟"
          and mob["stageBox"] and mob["stageBox"]["h"] > 10 and mob["adviceBox"] and mob["adviceBox"]["h"] > 20
          and "阶段 1/4 · 站稳脚跟" in mob["info"] and "建议：" in mob["info"], mob)
    check("S33.6b mobile session produced no page errors", len(merrs) == 0, merrs[:3])
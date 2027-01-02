"""S33: 建筑目录全开放、发展建议 HUD 与无阶段存档（旧阶段解锁规则已移除）。"""
from audit import check, open_game, launch

PLACEABLE_BUILDINGS = sorted(["gather", "house", "lumber", "plot", "stonePit", "woodcutter",
                              "granary", "mill", "bakery", "watch", "mine", "blacksmith", "hunter",
                              "tailor", "barn", "market", "tradingPost"])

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
  if (!document.querySelector('#pageContent [data-category]')) document.querySelector('#navPages [data-page="build"]').click();
  const cards = {};
  for (const id of [...document.querySelectorAll('#pageContent [data-category]')].map(t => t.dataset.category)) {
    document.querySelector(`#pageContent [data-category="${id}"]`).click();
    for (const b of document.querySelectorAll('#pageContent [data-build-card]')) {
      cards[b.dataset.buildCard] = {
        disabled: b.disabled, text: b.textContent.trim(), title: b.title || '',
        stageLocked: b.dataset.stageLocked ?? null,
      };
    }
  }
  document.querySelector('#pageContent [data-category="village"]')?.click();
  const content = document.getElementById('pageContent');
  return {cards, popover: !!content.querySelector('#quickInfo'), overflow: content.scrollWidth > content.clientWidth};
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
  const gs = spot('gather');
  const gp = gs ? F.placeBuilding('gather', gs.x, gs.z, 0, true) : false;
  const built = () => F.buildings.filter(b => (b.type === 'house' || b.type === 'gather') && b.progress >= 1).length;
  let steps = 0;
  for (; steps < 12000 && built() < 2; steps++) F.stepWorld(0.05);
  F.raidTimer = 1e9; F.popTimer = 1e9;
  // 走完首年春播窗口：时间窗建议（plot）让位给常规未建建筑（woodcutter）
  for (let i = 0; i < 80 && F.seasonIndex === 0; i++) F.stepWorld(0.5);
  F.refreshHUD();
  F.setMode('select');
  return {hp, gp, built: built(), steps, season: F.seasonIndex};
}"""

HUD_JS = r"""() => {
  const hud = document.getElementById('taskHud');
  if (!hud) return {exists: false};
  const card = hud.querySelector('.taskHudCard');
  const r = card ? card.getBoundingClientRect() : null;
  const probe = r ? document.elementFromPoint(r.left + 12, r.top + 12) : null;
  const btn = hud.querySelector('[data-build-advice]');
  return {
    exists: true, hidden: !!hud.hidden,
    guide: !!hud.querySelector('[data-build-guide]'),
    stagePresent: !!hud.querySelector('[data-build-stage]'),
    progPresent: !!hud.querySelector('[data-build-progress]'),
    text: hud.textContent.replace(/\s+/g, ' ').trim(),
    btnMode: btn ? btn.dataset.mode : null, btnText: btn ? btn.textContent.trim() : null,
    box: r ? {left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom)} : null,
    hitSelf: !!(probe && hud.contains(probe)),
  };
}"""

def scenario(pw, url):
    print("\n=== S33 all-open build catalog and free development advice ===")
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S33.1 可直接建造的建筑全部可见；仅限升级的石基住宅不在建造目录 ----
    cats = page.evaluate(CATS_JS)
    all_cards = cats["cards"]
    locked_meta = {k: c["stageLocked"] for k, c in all_cards.items() if c.get("stageLocked") is not None}
    check("S33.1 catalog shows all directly placeable buildings but no stone house card or stage locks; mill needs stone",
          set(PLACEABLE_BUILDINGS) <= all_cards.keys() and "stoneHouse" not in all_cards and not locked_meta
          and "阶段" not in all_cards["mill"]["text"] and "+6面粉 · 5s" in all_cards["mill"]["text"]
          and not cats["popover"], {"locked_meta": locked_meta, "mill": all_cards.get("mill")})

    hud1 = page.evaluate(HUD_JS)
    print("  task hud:", {k: hud1.get(k) for k in ("exists", "hidden", "guide", "stagePresent", "progPresent", "btnMode", "btnText", "hitSelf", "box")})
    check("S33.1a strict zero-stock opening HUD recommends the free gather camp with spring countdown, no stage/progress fields; card is pointer-transparent",
          hud1.get("exists") and hud1.get("hidden") is False and hud1.get("guide") is True
          and hud1.get("stagePresent") is False and hud1.get("progPresent") is False
          and "发展建议" in hud1.get("text", "") and "建议：采集小屋 · 0 木材（首座营地，仅一次）" in hud1.get("text", "")
          and "春播剩 90 秒：尚无耕地" in hud1.get("text", "")
          and hud1.get("btnMode") == "gather" and hud1.get("btnText") == "建采集小屋"
          and hud1.get("hitSelf") is False, hud1)

    page.evaluate("""() => {
      document.querySelector('#navPages [data-page="build"]')?.click();
      document.querySelector('#pageContent [data-category="food"]')?.click();
    }""")
    page.locator('[data-build-card="gather"]').click()
    check("S33.1c free gather card enters placement without a popover", page.evaluate("window.__frost.mode") == "gather")
    page.evaluate("window.__frost.setMode('select')")
    page.locator('#taskHud [data-build-advice]').click()
    check("S33.1d development HUD advice still opens gather placement", page.evaluate("window.__frost.mode") == "gather")
    page.evaluate("window.__frost.setMode('select')")

    # ---- S33.2 资源不足禁用卡片；补足后可直接进入放置，不再被阶段拦截 ----
    denied = page.evaluate(r"""() => {
      const F = window.__frost;
      F.setMode('select');
      const fieldsTab = document.querySelector('#navPages [data-page="build"]');
      fieldsTab?.click();
      const cat = document.querySelector('#pageContent [data-category="food"]');
      cat?.click();
      F.renderPage();
      const card = document.querySelector('#pageContent [data-build-card="mill"]');
      const before = {disabled: card ? card.disabled : null, text: card ? card.textContent.trim() : null};
      if (card) card.click();
      const afterDisabled = F.mode;
      F.resources.wood = 100; F.resources.stone = 100;
      F.renderPage();
      const card2 = document.querySelector('#pageContent [data-build-card="mill"]');
      const afterEnabled = card2 ? {disabled: card2.disabled} : null;
      if (card2) card2.click();
      const afterClick = F.mode;
      F.setMode('select');
      return {before, afterDisabled, afterEnabled, afterClick};
    }""")
    print("  setMode without stage lock:", denied)
    check("S33.2 mill card is disabled only by stone shortage and cannot enter placement; adding stone lets it enter mill placement directly",
          denied["before"]["disabled"] is True and denied["afterDisabled"] == "select"
          and denied["afterEnabled"]["disabled"] is False and denied["afterClick"] == "mill", denied)

    # ---- S33.3 建成民居+采集小屋后发展建议按当前建筑重算，不写阶段进度 ----
    prog = page.evaluate(BUILD_TWO_JS)
    print("  progression:", prog)
    hud2 = page.evaluate(HUD_JS)
    cats2 = page.evaluate(CATS_JS)
    check("S33.3 after house and gather finish, advice moves to the next unbuilt affordable building (woodcutter), still no stage/progress UI",
          prog["built"] == 2 and hud2.get("stagePresent") is False and hud2.get("progPresent") is False
          and hud2.get("btnMode") == "woodcutter" and "建议：劈柴场" in hud2.get("text", "")
          and all(c.get("stageLocked") is None for c in cats2["cards"].values()),
          {"prog": prog, "hud": hud2})

    # ---- S33.4 阶段旁路 API 已移除；建造栏不再隐藏/标记锁定按钮 ----
    page.evaluate("() => { window.__frost.refreshHUD() }")
    state = page.evaluate(r"""() => {
      const F = window.__frost;
      const items = [...document.querySelectorAll('#buildbar [data-build]')];
      return {hasSequence: !!F.p2.buildSequence, hasAdvice: !!F.p2.buildAdvice,
              hidden: items.filter(b => b.hidden || b.getAttribute('data-locked')).map(b => b.dataset.build), count: items.length};
    }""")
    bar = page.evaluate(BAR_JS)
    check("S33.4 p2.buildSequence is gone; buildbar has no stone house shortcut or locked building buttons",
          state["hasSequence"] is False and state["hasAdvice"] is True
          and state["hidden"] == [] and state["count"] > 0
          and all(item["id"] != "stoneHouse" and not item["hidden"] and item["locked"] is None for item in bar["items"]),
          {"state": state, "bar": bar["items"][:5]})

    # ---- S33.5 读取存档不恢复阶段/不收紧目录：建议由世界状态重新推导 ----
    saved = page.evaluate(r"""() => {
      const F = window.__frost;
      F.save();
      const raw = localStorage.getItem('frosthold-three-save') || '';
      return {hasStage: /"buildStage"|"buildSeqSeenStage"/.test(raw), len: raw.length};
    }""")
    page.reload(wait_until="load")
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.wait_for_timeout(300)
    page.evaluate("() => { window.__frost.gameSpeed = 0; window.__frost.refreshHUD() }")
    cats_r = page.evaluate(CATS_JS)
    reloaded = page.evaluate(r"""() => {
      const F = window.__frost;
      return {built: F.buildings.filter(b => (b.type === 'house' || b.type === 'gather') && b.progress >= 1).length};
    }""")
    hud_r = page.evaluate(HUD_JS)
    check("S33.5 reload has no buildStage fields, keeps placeable cards visible and re-derives woodcutter advice",
          saved["hasStage"] is False and reloaded["built"] == 2
          and hud_r.get("btnMode") == "woodcutter" and hud_r.get("stagePresent") is False
          and set(PLACEABLE_BUILDINGS) <= cats_r["cards"].keys() and "stoneHouse" not in cats_r["cards"]
          and all(c.get("stageLocked") is None for c in cats_r["cards"].values()), reloaded)
    check("S33.5b desktop session produced no page errors", len(errs) == 0, errs[:3])

    # ---- S33.6 mobile 390x844: full catalog fits viewport; advice HUD fits ----
    b2, ctx2 = launch(pw, 390, 844)
    mpage, merrs, mlogs = open_game(ctx2, url)
    mpage.evaluate("() => { window.__frost.gameSpeed = 0 }")
    mc = mpage.evaluate(CATS_JS)
    check("S33.6 mobile catalog shows all placeable buildings, no stone house, stage lock, popover or horizontal overflow",
          set(PLACEABLE_BUILDINGS) <= mc["cards"].keys() and "stoneHouse" not in mc["cards"]
          and all(c.get("stageLocked") is None for c in mc["cards"].values())
          and not mc["overflow"] and not mc["popover"], mc)
    mhud = mpage.evaluate(HUD_JS)
    print("  mobile hud:", {k: mhud.get(k) for k in ("hidden", "guide", "btnMode", "hitSelf", "box")})
    mb = mhud.get("box") or {}
    check("S33.6a mobile persistent HUD sits inside 390x844, shows the free-camp advice and does not intercept card-area pointer hits",
          mhud.get("hidden") is False and mhud.get("guide") is True and mhud.get("stagePresent") is False
          and mhud.get("btnMode") == "gather" and mhud.get("btnText") == "建采集小屋" and mhud.get("hitSelf") is False
          and mb.get("left", -1) >= 0 and mb.get("right", 999) <= 390 and mb.get("top", -1) >= 0 and mb.get("bottom", 999) <= 844,
          mhud)
    check("S33.6b mobile session produced no page errors", len(merrs) == 0, merrs[:3])

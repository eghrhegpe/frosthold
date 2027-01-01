"""S33: 阶段规则、可见建造目录、地图任务提示与存档进度。"""
from audit import check, open_game, launch

STAGE1 = ["gather", "house", "lumber", "plot", "stonePit", "woodcutter"]
STAGE2 = sorted(STAGE1 + ["granary", "mill", "bakery"])
# 只断言默认建筑；可选学校和宿舍不计入。
ALL_BUILDINGS = sorted(set(STAGE2 + ["watch", "mine", "blacksmith", "hunter", "tailor", "stoneHouse", "barn", "market", "tradingPost"]))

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
      cards[b.dataset.buildCard] = {disabled: b.disabled, text: b.textContent.trim(), title: b.title || ''};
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

def _locked(cats):
    return sorted(k for k, card in cats["cards"].items() if k in ALL_BUILDINGS and card["disabled"])


def _enabled(cats):
    return sorted(k for k, card in cats["cards"].items() if k in ALL_BUILDINGS and not card["disabled"])


def scenario(pw, url):
    print("\n=== S33 build stage sequence (quick-panel UI) ===")
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # ---- S33.1 default free-play start: stage 1 only ------------------------------------------
    cats = page.evaluate(CATS_JS)
    check("S33.1 catalog shows all buildings with only stage-1 cards enabled and stage-2+ cards locked",
          _locked(cats) == sorted(set(ALL_BUILDINGS) - set(STAGE1)) and set(ALL_BUILDINGS) <= cats["cards"].keys()
          and _enabled(cats) == STAGE1 and not cats["popover"], cats)
    check("S33.1b watermill has an inline stage and current requirement",
          "第 2 阶段解锁" in cats["cards"]["mill"]["text"] and "（0/2）" in cats["cards"]["mill"]["text"], cats["cards"]["mill"])

    hud1 = page.evaluate(HUD_JS)
    print("  task hud:", {k: hud1.get(k) for k in ("exists", "hidden", "title", "prog", "btnMode", "btnText", "hitSelf", "box")})
    check("S33.1a persistent task HUD in the corner shows stage 1/4 title, 0/2 progress, advice with cost and a gold 建民居 button; its card "
          "is pointer-transparent (elementFromPoint passes through to the map panel/canvas underneath)",
          hud1.get("exists") and hud1.get("hidden") is False and hud1.get("title") == "📜 1/4 · 站稳脚跟" and hud1.get("prog") == "0/2"
          and "建议：民居 · 25 木材" in hud1.get("text", "") and hud1.get("btnMode") == "house" and hud1.get("btnText") == "建民居"
          and hud1.get("hitSelf") is False, hud1)

    page.locator('[data-build-card="house"]').click()
    check("S33.1c house card enters placement without a popover", page.evaluate("window.__frost.mode") == "house")
    page.evaluate("window.__frost.setMode('select')")
    page.locator('#taskHud [data-build-advice]').click()
    check("S33.1d task HUD still opens house placement", page.evaluate("window.__frost.mode") == "house")
    page.evaluate("window.__frost.setMode('select')")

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
          denied["afterLocked"] == "select" and "「水磨」属于阶段 2「储藏与加工」" in denied["status"] and "（0/2）" in denied["status"]
          and denied["afterOpen"] == "gather", denied)

    # ---- S33.3 completing 2 stage-1 buildings advances to stage 2 ------------------------------
    prog = page.evaluate(BUILD_TWO_JS)
    print("  progression:", prog)
    cats2 = page.evaluate(CATS_JS)
    hud2 = page.evaluate(HUD_JS)
    check("S33.3 after the house and hut finish, stage-2 cards become enabled and stage-3 cards remain gray",
          prog["built"] == 2 and prog["stage"] == 1 and _locked(cats2) == sorted(set(ALL_BUILDINGS) - set(STAGE2))
          and "进入阶段 2「储藏与加工」" in prog["unlockMsg"] and _enabled(cats2) == STAGE2
          and "第 3 阶段解锁" in cats2["cards"]["mine"]["text"]
          and hud2.get("title") == "📜 2/4 · 储藏与加工" and hud2.get("prog") == "0/2", {"prog": prog, "hud": hud2})

    page.evaluate("window.__frost.p2.buildSequence.unlockAll(true)")
    unlocked = page.evaluate(CATS_JS)
    check("S33.4 unlockAll enables every catalog building and hides HUD", _enabled(unlocked) == ALL_BUILDINGS
          and page.evaluate(HUD_JS).get("hidden") is True, unlocked)
    page.evaluate("window.__frost.p2.buildSequence.unlockAll(false)")
    check("S33.4b turning off unlockAll restores stage-2 locks", _locked(page.evaluate(CATS_JS)) == sorted(set(ALL_BUILDINGS) - set(STAGE2))
          and _enabled(page.evaluate(CATS_JS)) == STAGE2)

    # ---- S33.5 reload: persisted stage --------------------------------------
    saved = page.evaluate(r"""() => {
      const F = window.__frost;
      F.save();
      const raw = localStorage.getItem('frosthold-three-save') || '';
      return {hasSeq: /"buildStage"/.test(raw), len: raw.length};
    }""")
    page.reload(wait_until="load")
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.wait_for_timeout(300)
    page.evaluate("() => { window.__frost.gameSpeed = 0; window.__frost.refreshHUD() }")
    cats_r = page.evaluate(CATS_JS)
    reloaded = page.evaluate(r"""() => {
      const F = window.__frost;
      const st = F.p2.buildSequence.state();
      return {index: st.index, id: st.def.id,
              built: F.buildings.filter(b => (b.type === 'house' || b.type === 'gather') && b.progress >= 1).length};
    }""")
    hud_r = page.evaluate(HUD_JS)
    check("S33.5 reload restores the saved stage and card availability",
          saved["hasSeq"] and reloaded["built"] == 2 and reloaded["index"] == 1 and reloaded["id"] == "process"
          and _enabled(cats_r) == STAGE2 and hud_r.get("title") == "📜 2/4 · 储藏与加工", reloaded)
    check("S33.5b desktop session produced no page errors", len(errs) == 0, errs[:3])

    # ---- S33.6 mobile 390x844: full catalog fits the viewport ---------------------
    b2, ctx2 = launch(pw, 390, 844)
    mpage, merrs, mlogs = open_game(ctx2, url)
    mpage.evaluate("() => { window.__frost.gameSpeed = 0 }")
    mc = mpage.evaluate(CATS_JS)
    check("S33.6 mobile catalog shows locked buildings in place with no horizontal overflow or popover",
          _enabled(mc) == STAGE1 and set(ALL_BUILDINGS) <= mc["cards"].keys()
          and not mc["overflow"] and not mc["popover"], mc)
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
"""S34: 发展建议与生存卡点拆层：低粮只警告，不顶替建造建议。"""
from audit import check, open_game, launch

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
  F.refreshHUD();
  F.setMode('select');
  return {
    hp, gp, built: built(), steps,
    pop: F.villagers.length, cap: F.popCap(),
  };
}"""

FILL_POP_JS = r"""() => {
  const F = window.__frost;
  F.gameSpeed = 0;
  F.raidTimer = 1e9; F.popTimer = 1e9;
  F.resources.food = 500;
  let guard = 0;
  while (F.villagers.length < F.popCap() && guard < 100) {
    F.spawnVillager();
    guard++;
  }
  // 让春季窗口走完，避免「春播剩余 1 秒」的时间窗建议排在住房缺口之前
  for (let i = 0; i < 60 && F.seasonIndex === 0; i++) F.stepWorld(0.5);
  F.refreshHUD();
  return {pop: F.villagers.length, cap: F.popCap(), food: F.resources.food, season: F.seasonIndex};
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
  const warns = [...hud.querySelectorAll('[data-build-warn]')].map(w => ({
    text: w.textContent.replace(/\s+/g, ' ').trim(),
    visible: !!(w.offsetWidth || w.offsetHeight || w.getClientRects().length),
  }));
  return {
    exists: true,
    hidden: !!hud.hidden,
    guide: !!hud.querySelector('[data-build-guide]'),
    stagePresent: !!stage,
    progPresent: !!prog,
    text: hud.textContent.replace(/\s+/g, ' ').trim(),
    adviceAttr: btn ? btn.dataset.buildAdvice : null,
    btnMode: btn ? btn.dataset.mode : null,
    btnText: btn ? btn.textContent.trim() : null,
    disabled: btn ? btn.disabled : null,
    warns,
    box: r ? {left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom)} : null,
    card: card ? {
      scrollWidth: card.scrollWidth, clientWidth: card.clientWidth,
      scrollHeight: card.scrollHeight, clientHeight: card.clientHeight,
    } : null,
    doc: {scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth},
    hitSelf: !!(probe && hud.contains(probe)),
    probe: probe ? `${probe.tagName}.${String(probe.className || '')}` : null,
  };
}"""


def _console_errors(logs):
    return [x for x in logs if x.startswith("[error]")]


def scenario(pw, url):
    print("\n=== S34 stage advice vs survival warning split ===")

    # ---- S34.1 桌面开局：建议行正常，口粮充足时没有警告 ---------------------------------------
    b, ctx = launch(pw, 1360, 800)
    bad_responses = []
    failed_requests = []
    console_errors = []

    def _on_response(response):
        if response.status >= 400:
            bad_responses.append((response.status, response.url))

    def _on_request_failed(request):
        failed_requests.append((request.failure, request.url))

    def _on_console(message):
        if message.type == "error":
            console_errors.append({
                "text": message.text,
                "url": (message.location or {}).get("url", ""),
            })

    ctx.on("response", _on_response)
    ctx.on("requestfailed", _on_request_failed)
    ctx.on("console", _on_console)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0; window.__frost.refreshHUD(); }")
    hud = page.evaluate(HUD_JS)
    print("  desktop initial:", {k: hud.get(k) for k in ("guide", "stagePresent", "btnMode", "btnText", "warns", "box", "hitSelf")})
    check("S34.1 strict desktop initial HUD shows free-camp advice + spring countdown without stage/progress fields; food=0 truthfully warns",
          hud.get("exists") and not hud.get("hidden") and hud.get("guide") is True
          and hud.get("stagePresent") is False and hud.get("progPresent") is False
          and "发展建议" in hud.get("text", "") and "建议：采集小屋 · 0 木材（首座营地，仅一次）" in hud.get("text", "")
          and "春播剩 90 秒：尚无耕地" in hud.get("text", "")
          and hud.get("adviceAttr") == "gather" and hud.get("btnMode") == "gather"
          and hud.get("btnText") == "建采集小屋" and hud.get("disabled") is False
          and [w["text"] for w in hud.get("warns", [])] == ["⚠ 存粮告急：口粮 0"]
          and hud.get("hitSelf") is False, hud)

    # ---- S34.2 低粮只追加生存警示，不顶替阶段建议；卡片仍点击穿透 -------------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.food = 19;
      F.refreshHUD();
    }""")
    low = page.evaluate(HUD_JS)
    print("  desktop low food:", {k: low.get(k) for k in ("text", "adviceAttr", "btnMode", "warns", "box", "hitSelf", "probe")})
    import re
    warn_low = low["warns"][0]["text"] if len(low.get("warns", [])) == 1 else ""
    m_low = re.search(r"口粮 (\d+(?:\.\d+)?)", warn_low)
    # 实时循环在两次 evaluate 之间可能再扣一点口粮（19 -> 18.9），只要求显示值 < 20 且向下取到 0.1。
    check("S34.2 low food keeps exactly one 存粮告急 row (with the current value) while free-camp advice stays unchanged",
          len(low.get("warns", [])) == 1
          and "存粮告急" in warn_low and m_low is not None and 18 <= float(m_low.group(1)) < 20
          and "口粮 20" not in low.get("text", "")
          and "建议：采集小屋" in low.get("text", "")
          and low.get("adviceAttr") == "gather" and low.get("btnMode") == "gather"
          and low.get("hitSelf") is False, low)

    # ---- S34.3 恢复口粮后警示消失，建议仍在 ---------------------------------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.food = 100;
      F.refreshHUD();
    }""")
    recovered = page.evaluate(HUD_JS)
    check("S34.3 restoring food to >=20 removes the warning and keeps the development advice",
          recovered.get("warns") == [] and "建议：采集小屋" in recovered.get("text", "")
          and recovered.get("btnMode") == "gather", recovered)

    # ---- S34.4 民居/采集建成后建议继续按未建顺序推进到劈柴场，不被阶段或住房 blocker 固定 ----
    progress = page.evaluate(BUILD_TWO_JS)
    print("  build progress:", progress)
    filled = page.evaluate(FILL_POP_JS)
    print("  population fill:", filled)
    stage2 = page.evaluate(HUD_JS)
    print("  after house+gather:", {k: stage2.get(k) for k in ("guide", "stagePresent", "text", "btnMode", "warns", "box")})
    check("S34.4 after one house fills up again, advice repeats 民居 (same type recommended by real bed shortage) with no stage UI or food warning",
          progress.get("built") == 2
          and filled.get("pop") == filled.get("cap")
          and stage2.get("guide") is True and stage2.get("stagePresent") is False
          and "建议：民居 · 7 木材" in stage2.get("text", "")
          and stage2.get("adviceAttr") == "house" and stage2.get("btnMode") == "house"
          and stage2.get("btnText") == "建民居" and stage2.get("warns") == []
          and stage2.get("hitSelf") is False,
          {"progress": progress, "filled": filled, "hud": stage2})

    page.locator('#taskHud [data-build-advice="house"]').click(timeout=5000)
    check("S34.4b repeated house advice button is actually clickable and enters house placement",
          page.evaluate("() => window.__frost.mode") == "house",
          page.evaluate("() => window.__frost.mode"))
    page.evaluate("() => window.__frost.setMode('select')")

    # ---- S34.5 资源不足文案来自 buildingShortage；沿用入口守卫：缺口直接写出且按钮禁用 ---------------------------
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.wood = 3;
      F.refreshHUD();
    }""")
    shortage = page.evaluate(HUD_JS)
    print("  wood shortage:", {k: shortage.get(k) for k in ("text", "btnMode", "disabled", "warns")})
    check("S34.5 insufficient wood shows the shortage wording from buildingShortage and disables the house advice button",
          "建议：民居 · 7 木材" in shortage.get("text", "")
          and "可用木材还差 4" in shortage.get("text", "")
          and "前置行动：清障伐木" in shortage.get("text", "")
          and shortage.get("adviceAttr") == "house" and shortage.get("btnMode") == "house"
          and shortage.get("disabled") is True, shortage)
    page.locator('#taskHud [data-build-advice="house"]').click(force=True, timeout=5000)
    check("S34.5b a disabled advice button cannot enter placement while wood is short",
          page.evaluate("() => window.__frost.mode") != "house",
          page.evaluate("() => window.__frost.mode"))
    page.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.wood = 300;
      F.refreshHUD();
    }""")
    page.locator('#taskHud [data-build-advice="house"]').click(timeout=5000)
    check("S34.5c once wood is available the advice button enters house placement again",
          page.evaluate("() => window.__frost.mode") == "house",
          page.evaluate("() => window.__frost.mode"))
    page.evaluate("() => window.__frost.setMode('select')")

    # 仓库未提供 favicon；浏览器自动探测产生的资源加载错误是环境噪声，不是应用脚本错误。
    network_failures = bad_responses + failed_requests
    unexpected_network = [item for item in network_failures if "favicon.ico" not in str(item)]
    app_console_errors = [
        item for item in console_errors
        if not (item["text"].startswith("Failed to load resource")
                and item["url"].endswith("/favicon.ico"))
    ]
    check("S34.6 desktop session has no pageerror or application console error",
          len(errs) == 0 and len(app_console_errors) == 0 and len(unexpected_network) == 0,
          {"pageerrors": errs[:3], "consoleErrors": console_errors[:3],
           "badResponses": bad_responses[:5], "failedRequests": failed_requests[:5],
           "unexpectedNetwork": unexpected_network[:5]})

    # ---- S34.7 手机 360x740：低粮警示完整落在视口内且不横向溢出 --------------------------------
    b2, ctx2 = launch(pw, 360, 740)
    mpage, merrs, mlogs = open_game(ctx2, url)
    mpage.evaluate("() => { window.__frost.gameSpeed = 0; window.__frost.refreshHUD(); }")
    mobile_before = mpage.evaluate(HUD_JS)
    mpage.evaluate(r"""() => {
      const F = window.__frost;
      F.resources.food = 19;
      F.refreshHUD();
    }""")
    mobile = mpage.evaluate(HUD_JS)
    mb = mobile.get("box") or {}
    mc = mobile.get("card") or {}
    print("  mobile low food:", {k: mobile.get(k) for k in ("guide", "stagePresent", "btnMode", "warns", "box", "card", "doc", "hitSelf")})
    check("S34.7 mobile HUD shows advice and low-food warning inside 360x740 without horizontal overflow",
          mobile_before.get("exists") and not mobile_before.get("hidden")
          and mobile_before.get("adviceAttr") == "gather" and mobile.get("guide") is True
          and mobile.get("stagePresent") is False
          and mobile.get("adviceAttr") == "gather" and mobile.get("btnMode") == "gather"
          and len(mobile.get("warns", [])) == 1
          and "存粮告急" in mobile["warns"][0]["text"]
          and mb.get("left", -1) >= 0 and mb.get("top", -1) >= 0
          and mb.get("right", -1) <= 360 and mb.get("bottom", -1) <= 740
          and mc.get("scrollWidth", 0) <= mc.get("clientWidth", 0) + 1
          and mobile.get("doc", {}).get("scrollWidth", 999) <= 360
          and mobile.get("hitSelf") is False, mobile)
    m_console_errors = _console_errors(mlogs)
    check("S34.8 mobile session has no pageerror or console error",
          len(merrs) == 0 and len(m_console_errors) == 0,
          {"pageerrors": merrs[:3], "consoleErrors": m_console_errors[:3]})

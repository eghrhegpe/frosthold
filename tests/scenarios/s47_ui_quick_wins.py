"""S47: 快捷开关直切、农田单一作物选择、世界管理入口与移动端 HUD 布局。"""
from audit import check, open_game, launch


def open_tab(page, name):
    is_open = page.evaluate("() => document.getElementById('pagePanel').classList.contains('open')")
    current = page.evaluate("() => document.querySelector('#pageContent')?.dataset.page || ''")
    if not (is_open and current == name):
        page.click(f'#navPages [data-page="{name}"]')
    page.wait_for_timeout(220)


def scenario(pw, url):
    print("\n=== S47 UI quick wins ===")
    b, ctx = launch(pw, 1280, 800)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # S47.1 聚落快捷页显示开关直接生效，不依赖详情里的第二个按钮。
    open_tab(page, 'overview')
    toggles = page.evaluate("""() => {
      const F = window.__frost, out = {};
      for (const key of ['crops', 'grid']) {
        const b = document.querySelector(`[data-quick="${key}"]`);
        const before = {on: !!F.workOptions[key], checked: b.getAttribute('aria-checked'),
          role: b.getAttribute('role'), pressed: b.getAttribute('aria-pressed'), text: b.querySelector('small').textContent};
        b.click();
        const after = {on: !!F.workOptions[key], checked: b.getAttribute('aria-checked'),
          text: b.querySelector('small').textContent,
          quickOpen: !document.getElementById('quickInfo').hidden,
          actions: document.querySelectorAll('#quickInfo [data-action^="work:"]').length};
        b.click();
        out[key] = {before, after};
      }
      return out;
    }""")
    check("S47.1 overview display switches toggle directly as role=switch without opening quickInfo or duplicating actions",
          all(t['before']['role'] == 'switch' and t['before']['pressed'] is None
              and t['after']['on'] != t['before']['on']
              and t['after']['checked'] != t['before']['checked']
              and t['after']['text'] != t['before']['text']
              and not t['after']['quickOpen'] and t['after']['actions'] == 0
              for t in toggles.values()), toggles)

    # S47.2 农田检查面板：概况页直接展示信息，设置页只保留一份作物品种单选组。
    page.evaluate("""() => { const F = window.__frost;
      if (!F.buildings.some(b => b.type === 'plot' && b.progress >= 1)) {
        for (const t of F.grid) { if (t && t.type !== 'water' && !t.build && !t.road) { try { if (F.canPlace('plot', t.x, t.z, 0)) { F.seedBuild('plot', t.x, t.z); break; } } catch (e) {} } }
      }
      F.inspect(F.buildings.find(b => b.type === 'plot'));
    }""")
    page.wait_for_timeout(200)
    crop_before = page.evaluate("""() => ({
      siteCrop: document.querySelectorAll('#siteCrop').length,
      infoTiles: document.querySelectorAll('#inspectStats .statTile').length,
      infoText: !!document.querySelector('#inspectText')?.offsetParent,
      visibleGroups: [...document.querySelectorAll('#inspect [role="radiogroup"][aria-label="作物品种"]')].filter(e => e.offsetParent).length
    })""")
    page.click('#inspectTabSettings')
    crop_after = page.evaluate("""() => ({
      siteCrop: document.querySelectorAll('#siteCrop').length,
      groups: [...document.querySelectorAll('#inspect [role="radiogroup"][aria-label="作物品种"]')].filter(e => e.offsetParent).length,
      controlsVisible: !!document.querySelector('#cropControls')?.offsetParent
    })""")
    page.click('#cropBeans')
    checked = page.get_attribute('#cropBeans', 'aria-checked')
    page.click('#cropBarley')
    check("S47.2 farm inspector shows info tiles on overview and exactly one crop radiogroup in settings",
          crop_before['siteCrop'] == 0 and crop_before['infoTiles'] >= 2 and crop_before['infoText']
          and crop_before['visibleGroups'] == 0
          and crop_after['siteCrop'] == 0 and crop_after['groups'] == 1 and crop_after['controlsVisible']
          and checked == 'true', {'before': crop_before, 'after': crop_after, 'checked': checked})
    page.click('#closeInspect')

    # S47.3 管理世界入口把目标滚入桌面面板；世界级操作集中到世界管理，底部不再常驻。
    open_tab(page, 'overview')
    page.click('[data-action="world:manage"]')
    page.wait_for_timeout(260)
    world = page.evaluate("""() => {
      const p = document.querySelector('#pagePanel'), m = document.querySelector('[data-world-manager]');
      const pr = p.getBoundingClientRect(), mr = m ? m.getBoundingClientRect() : null;
      return {scrollTop: p.scrollTop, panelTop: pr.top, panelBottom: pr.bottom, managerTop: mr && mr.top,
        reset: document.querySelectorAll('[data-action="world:reset"]').length,
        bottomReset: document.querySelectorAll('#buildbar #reset').length,
        bottomNew: document.querySelectorAll('#buildbar #newWorld').length};
    }""")
    check("S47.3 desktop Manage Worlds scrolls the panel to the world section and keeps reset/new only in world management",
          world['reset'] == 1 and world['bottomReset'] == 0 and world['bottomNew'] == 0
          and world['scrollTop'] > 0 and world['managerTop'] is not None
          and world['panelTop'] <= world['managerTop'] < world['panelBottom'] - 10, world)
    check("S47.3b desktop session has no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

    # S47.4 手机端 HUD 不再压住地图控制区；面板打开时隐藏；免费经营可从世界管理重置当前世界。
    b2, ctx2 = launch(pw, 390, 844)
    mp, merrs, _ = open_game(ctx2, url)
    mp.evaluate("() => { window.__frost.gameSpeed = 0; window.__frost.refreshHUD(); }")
    mp.wait_for_timeout(220)
    layout = mp.evaluate("""() => {
      const r = sel => { const e = document.querySelector(sel); if (!e) return null;
        const b = e.getBoundingClientRect(); return {top: b.top, bottom: b.bottom, left: b.left, right: b.right, width: b.width, height: b.height}; };
      return {top: r('#top'), controls: r('#mapControls'), hud: r('#taskHud'), card: r('#taskHud .taskHudCard'),
        head: getComputedStyle(document.querySelector('#taskHud .taskHudHead')).display};
    }""")
    check("S47.4 mobile advice HUD sits below the top bar without overlapping map controls and collapses its heading",
          layout['hud'] and layout['controls'] and layout['top']
          and layout['hud']['top'] >= layout['top']['bottom'] - 0.5
          and layout['hud']['top'] >= layout['controls']['bottom'] - 0.5
          and layout['hud']['bottom'] <= 844 and layout['head'] == 'none'
          and layout['card']['height'] <= 110, layout)  # 上游新增金色 hint 行后，移动卡片约 99px

    open_tab(mp, 'overview')
    hidden_on_panel = mp.evaluate("() => document.getElementById('taskHud').offsetParent === null")
    mp.click('[data-action="world:manage"]')
    mp.wait_for_timeout(220)
    mobile_world = mp.evaluate("""() => {
      const c = document.querySelector('#pageContent'), m = document.querySelector('[data-world-manager]'), btn = document.querySelector('[data-action="world:reset"]');
      const cr = c.getBoundingClientRect(), mr = m ? m.getBoundingClientRect() : null, br = btn ? btn.getBoundingClientRect() : null;
      return {scrollTop: c.scrollTop, managerTop: mr && mr.top, contentTop: cr.top, contentBottom: cr.bottom,
        resetVisible: !!btn && br.width > 0 && br.height > 0 && br.top >= cr.top && br.bottom <= cr.bottom};
    }""")
    check("S47.5 mobile HUD hides while a management panel is open; Manage Worlds scrolls and exposes reset in free play",
          hidden_on_panel and mobile_world['resetVisible'] and mobile_world['scrollTop'] >= 0
          and mobile_world['managerTop'] is not None and mobile_world['contentTop'] <= mobile_world['managerTop'] < mobile_world['contentBottom'],
          {'hidden_on_panel': hidden_on_panel, 'world': mobile_world})

    mp.on('dialog', lambda d: d.accept())
    mp.evaluate("() => { const F=window.__frost; F.resources.wood = 1; F.save(); }")
    before = mp.evaluate("() => ({...window.__frost.worldMeta, wood: window.__frost.resources.wood})")
    with mp.expect_navigation():
        mp.click('[data-action="world:reset"]')
    mp.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    after = mp.evaluate("() => ({...window.__frost.worldMeta, wood: window.__frost.resources.wood})")
    check("S47.6 mobile free-play Reset Current World restarts the same world identity/seed with fresh resources",
          after['id'] == before['id'] and after['seed'] == before['seed'] and after['name'] == before['name']
          and after['wood'] != before['wood'], {'before': before, 'after': after})
    check("S47.6b mobile session has no page errors", len(merrs) == 0, merrs[:3])
    b2.close(); ctx2.close()

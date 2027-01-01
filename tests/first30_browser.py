import json, pathlib
import harness
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
import harness
from playwright.sync_api import sync_playwright

READY = 'window.__frost && document.getElementById("loading").classList.contains("hide")'

def core(f):
    return f.evaluate('''() => {
      const f = window.__frost;
      return {
        world:{...f.worldMeta}, boot:{...f.worldBoot}, saveSlot:f.saveSlot,
        lesson:!!f.lesson, active:f.challengeActive, paused:f.lessonPaused,
        gameTime:f.gameTime, seed:f.worldMeta.seed,
        inventory:{stone:f.resources.stone,tools:f.resources.tools},
        buildings:f.buildings.map(b => [b.id,b.type,b.x,b.z,b.rot,Math.round((b.progress||0)*1000)]),
        roads:f.grid.filter(t => t.road).map(t => [t.x,t.z]),
        grid:f.grid.map(t => t.type + ':' + (t.rock?1:0) + ':' + (t.road?1:0)).join(''),
        lessonYears:f.lesson ? f.lesson.years.length : null,
        pending:f.lesson ? f.lessonPending().map(p => p.id) : null,
        challenge:f.lesson ? (f.lesson.years.length || Object.keys(f.lesson.season||{}).length) : 0,
        saved:JSON.parse(localStorage.getItem('frosthold-three-save')||'null'),
        legacy:JSON.parse(localStorage.getItem('frosthold-first30-v1')||'null'),
        search:location.search,
        button:document.querySelector('[data-lesson="enter"]')?.textContent || null,
        panel:document.getElementById('pageContent')?.innerText?.slice(0,400) || '',
      };
    }''')

def main():
    server, url = harness.serve('frosthold-threejs.html')
    try:
        with sync_playwright() as pw:
            browser, _ = harness.launch(pw)
            ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))

            # 1) 自由经营入口：默认世界 + 附加挑战按钮
            page.goto(url)
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            free = core(page)
            assert not free['lesson'] and not free['active'] and free['saveSlot'] == 'frosthold-three-save', free
            assert free['world']['seed'] == 719 and len(free['roads']) == 24, free
            assert free['inventory'] == {'stone': 0, 'tools': 0}, free['inventory']
            assert any(b[1] == 'lumber' and b[2] == 8 and b[3] == -3 for b in free['buildings']), free['buildings']
            assert '附加五年挑战' in (free['button'] or ''), free['button']

            # 2) 点击附加：同一世界、同一存档，只多一个任务对象；URL 不切世界
            page.locator('[data-lesson="enter"]').first.click()
            page.wait_for_function('window.__frost && window.__frost.lesson', timeout=5000)
            page.evaluate('window.__frost.gameSpeed=0')
            attached = core(page)
            assert attached['active'] and attached['lesson'] and attached['world']['id'] == free['world']['id'], attached
            assert attached['seed'] == 719 and attached['buildings'] == free['buildings'] and attached['roads'] == free['roads']
            assert attached['grid'] == free['grid']
            assert attached['inventory'] == free['inventory'], attached['inventory']
            assert attached['saved'] and 'challenge' in attached['saved'] and 'lesson' not in attached['saved']
            assert attached['search'] == '', attached['search']
            assert '本季' in attached['panel'] and '年账' in attached['panel'], attached['panel']
            pathlib.Path('/tmp/first30_attached.png').parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path='/tmp/first30_attached.png', full_page=False)
            # 年账页提供解除任务按钮（保留当前世界）
            page.locator('[data-lesson="tab:book"]').first.click()
            page.wait_for_function("window.__frost && document.body.innerText.includes('解除挑战任务（保留世界）')", timeout=5000)
            page.screenshot(path='/tmp/first30_book.png', full_page=False)

            # 3) 刷新恢复：任务随世界存档回来，世界身份/地形/建筑不变
            page.reload()
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            restored = core(page)
            assert restored['lesson'] and restored['active'] and restored['world']['id'] == free['world']['id'], restored
            assert restored['buildings'] == free['buildings'] and restored['roads'] == free['roads'] and restored['grid'] == free['grid']

            # 4) 解除挑战：保留世界继续玩，刷新后不再自动附加
            page.locator('[data-lesson="tab:book"]').first.click()
            page.wait_for_selector('[data-lesson="leave"]', timeout=5000)
            page.locator('[data-lesson="leave"]').first.click()
            page.wait_for_function('window.__frost && !window.__frost.lesson', timeout=5000)
            page.evaluate('window.__frost.gameSpeed=0')
            left = core(page)
            assert not left['lesson'] and left['world']['id'] == free['world']['id']
            assert left['buildings'] == free['buildings'] and left['roads'] == free['roads']
            assert left['saved'] and 'challenge' not in left['saved']
            page.reload()
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            after_reload = core(page)
            assert not after_reload['lesson'] and after_reload['world']['id'] == free['world']['id'], after_reload

            # 5) 全新 ?first30 入口：从与自由经营完全相同的默认世界开始（不再有独立挑战布局）
            page.close()
            page = ctx.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.add_init_script('localStorage.clear()')
            page.goto(url + '?first30')
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            fresh_chal = core(page)
            assert fresh_chal['lesson'] and fresh_chal['active']
            assert fresh_chal['inventory'] == {'stone': 0, 'tools': 0}, fresh_chal['inventory']
            assert 'quarry' in fresh_chal['pending'], fresh_chal['pending']
            assert fresh_chal['world']['seed'] == 719 and fresh_chal['buildings'] == free['buildings'], fresh_chal['buildings']
            assert fresh_chal['roads'] == free['roads'] and fresh_chal['grid'] == free['grid']
            assert fresh_chal['saved'] and 'challenge' in fresh_chal['saved'] and fresh_chal['search'] == '', fresh_chal['search']
            page.screenshot(path='/tmp/first30_fresh.png', full_page=False)

            # 6) 旧挑战槽只读迁移：统一槽为空时读旧槽真实世界，保存写统一槽，旧槽不被改
            legacy = json.loads(json.dumps(fresh_chal['saved']))
            legacy['lesson'] = legacy['challenge']; legacy.pop('challenge', None)
            legacy['gameTime'] = 33.25
            legacy['resources']['stone'] = 7; legacy['resources']['tools'] = 3
            legacy_raw = json.dumps(legacy, ensure_ascii=False)
            page.close()
            page = ctx.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.add_init_script("localStorage.clear(); localStorage.setItem('frosthold-first30-v1', %s);" % json.dumps(legacy_raw))
            page.goto(url + '?first30')
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            migrated = core(page)
            assert migrated['boot']['fromLegacy'] is True, migrated['boot']
            assert migrated['lesson'] and migrated['world']['id'] == fresh_chal['world']['id']
            assert migrated['inventory'] == {'stone': 7, 'tools': 3}, migrated['inventory']
            assert [[b[1],b[2],b[3],b[4]] for b in migrated['buildings']] == [[b[1],b[2],b[3],b[4]] for b in fresh_chal['buildings']] and abs(migrated['gameTime'] - 33.25) < 0.5, migrated['gameTime']
            assert migrated['legacy'] and 'lesson' in migrated['legacy']
            page.evaluate('window.__frost.save()')
            saved2 = core(page)
            assert saved2['saved'] and 'challenge' in saved2['saved'] and saved2['legacy'] == migrated['legacy'], 'legacy slot changed'
            page.close()
            page = ctx.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(url)
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            reloaded = core(page)
            assert reloaded['lesson'] and reloaded['world']['id'] == fresh_chal['world']['id']
            assert [[b[1],b[2],b[3],b[4]] for b in reloaded['buildings']] == [[b[1],b[2],b[3],b[4]] for b in fresh_chal['buildings']]
            page.screenshot(path='/tmp/first30_legacy.png', full_page=False)

            assert not errors, errors
            print('PASS attached challenge shares world/save, detach keeps world, fresh entry matches free starter, legacy slot migrates:', json.dumps({
                'world': reloaded['world'], 'challengeActive': reloaded['active'], 'freeBuildings': len(free['buildings']),
                'roads': len(free['roads']), 'savedSlot': reloaded['saveSlot']
            }, ensure_ascii=False))
            browser.close()
    finally:
        server.shutdown()

if __name__ == '__main__':
    main()

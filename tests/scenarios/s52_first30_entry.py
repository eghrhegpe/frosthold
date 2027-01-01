"""S52: 自由经营入口附加/解除五年挑战、统一世界存档、?first30 新入口与旧挑战槽只读迁移。"""
import json
import pathlib
from audit import check, step_check, ScenarioStepFailed, launch

ROOT = pathlib.Path(__file__).resolve().parents[2]
SHOTS = ROOT / 'tests' / 'artifacts' / 'ui_quality'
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


def scenario(pw, url):
    print("\n=== S52 first30 challenge entry shares the free world ===")
    SHOTS.mkdir(parents=True, exist_ok=True)
    b, _ = launch(pw, 1280, 800)
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    errors = []
    try:
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url, wait_until='load', timeout=60000)
        page.wait_for_function(READY, timeout=20000)
        page.evaluate('window.__frost.gameSpeed=0')
        free = core(page)

        with step_check("S52.1 free entry owns the default world/save slot and offers an attach-challenge button"):
            assert not free['lesson'] and not free['active'] and free['saveSlot'] == 'frosthold-three-save', free
            assert free['world']['seed'] == 719 and len(free['roads']) == 24, free
            assert free['inventory'] == {'stone': 0, 'tools': 0}, free['inventory']
            assert any(b[1] == 'lumber' and b[2] == 8 and b[3] == -3 for b in free['buildings']), free['buildings']
            assert '附加五年挑战' in (free['button'] or ''), free['button']

        with step_check("S52.2 attaching challenge keeps the same world/save/buildings/roads and only adds the task object"):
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
            page.screenshot(path=str(SHOTS / 'first30_attached.png'), full_page=False)
            exit_box = page.evaluate('''() => { const b=document.querySelector('#pageContent [data-lesson="leave"]'); if(!b) return null; const r=b.getBoundingClientRect(); const pp=document.getElementById('pagePanel'); return {text:b.textContent.trim(), visible:r.width>0&&r.height>0&&r.top>=0&&r.bottom<=innerHeight, top:Math.round(r.top), bottom:Math.round(r.bottom), scrollTop:pp.scrollTop}; }''')
            assert exit_box and exit_box['visible'] and '解除挑战' in exit_box['text'] and exit_box['scrollTop'] == 0, exit_box
            page.locator('[data-lesson="tab:book"]').first.click()
            page.wait_for_function("window.__frost && document.body.innerText.includes('解除挑战 · 继续自由经营')", timeout=5000)
            page.screenshot(path=str(SHOTS / 'first30_book.png'), full_page=False)

        with step_check("S52.3 reload restores the attached challenge with unchanged world id/terrain/buildings"):
            page.reload()
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            restored = core(page)
            assert restored['lesson'] and restored['active'] and restored['world']['id'] == free['world']['id'], restored
            assert restored['buildings'] == free['buildings'] and restored['roads'] == free['roads'] and restored['grid'] == free['grid']

        with step_check("S52.4 detaching challenge keeps the world and does not reattach after reload"):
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

        with step_check("S52.5 fresh ?first30 entry starts from the identical default world and skips the free-mode check"):
            page.close()
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.add_init_script('localStorage.clear()')
            page.goto(url + '?first30', wait_until='load', timeout=60000)
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            fresh_chal = core(page)
            assert fresh_chal['lesson'] and fresh_chal['active']
            assert fresh_chal['inventory'] == {'stone': 0, 'tools': 0}, fresh_chal['inventory']
            assert 'quarry' in fresh_chal['pending'], fresh_chal['pending']
            assert fresh_chal['world']['seed'] == 719 and fresh_chal['buildings'] == free['buildings'], fresh_chal['buildings']
            assert fresh_chal['roads'] == free['roads'] and fresh_chal['grid'] == free['grid']
            assert fresh_chal['saved'] and 'challenge' in fresh_chal['saved'] and fresh_chal['search'] == '', fresh_chal['search']
            page.screenshot(path=str(SHOTS / 'first30_fresh.png'), full_page=False)

        with step_check("S52.6 legacy first30 slot migrates once into unified save, preserves old slot bytes, and restores challenge after reload"):
            legacy = json.loads(json.dumps(fresh_chal['saved']))
            legacy['lesson'] = legacy['challenge']; legacy.pop('challenge', None)
            legacy['gameTime'] = 33.25
            legacy['resources']['stone'] = 7; legacy['resources']['tools'] = 3
            legacy_raw = json.dumps(legacy, ensure_ascii=False)
            page.close()
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.add_init_script("localStorage.clear(); localStorage.setItem('frosthold-first30-v1', %s);" % json.dumps(legacy_raw))
            page.goto(url + '?first30', wait_until='load', timeout=60000)
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            migrated = core(page)
            assert migrated['boot']['fromLegacy'] is True, migrated['boot']
            assert migrated['lesson'] and migrated['world']['id'] == fresh_chal['world']['id']
            assert migrated['inventory'] == {'stone': 7, 'tools': 3}, migrated['inventory']
            assert [[b[1], b[2], b[3], b[4]] for b in migrated['buildings']] == [[b[1], b[2], b[3], b[4]] for b in fresh_chal['buildings']] and abs(migrated['gameTime'] - 33.25) < 0.5, migrated['gameTime']
            assert migrated['legacy'] and 'lesson' in migrated['legacy']
            page.evaluate('window.__frost.save()')
            saved2 = core(page)
            assert saved2['saved'] and 'challenge' in saved2['saved'] and saved2['legacy'] == migrated['legacy'], 'legacy slot changed'
            page.close()
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(url, wait_until='load', timeout=60000)
            page.wait_for_function(READY, timeout=20000)
            page.evaluate('window.__frost.gameSpeed=0')
            reloaded = core(page)
            assert reloaded['lesson'] and reloaded['world']['id'] == fresh_chal['world']['id']
            assert [[b[1], b[2], b[3], b[4]] for b in reloaded['buildings']] == [[b[1], b[2], b[3], b[4]] for b in fresh_chal['buildings']]
            page.screenshot(path=str(SHOTS / 'first30_legacy.png'), full_page=False)
            assert not errors, errors
    except ScenarioStepFailed:
        pass
    finally:
        ctx.close()

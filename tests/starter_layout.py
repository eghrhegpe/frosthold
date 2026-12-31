import json
import harness
from playwright.sync_api import sync_playwright

server, url = harness.serve('frosthold-threejs.html')
try:
    with sync_playwright() as pw:
        browser, _ = harness.launch(pw)
        page = browser.new_page(viewport={'width': 390, 'height': 706}, is_mobile=True, has_touch=True)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url)
        page.wait_for_function('window.__frost && document.getElementById("loading").classList.contains("hide")', timeout=20000)
        state = page.evaluate('''() => {
          const f = window.__frost;
          f.gameSpeed = 0;
          const depot = f.cellAt(1.8, 1.8);
          const roads = f.grid.filter(t => t.road);
          const lumber = f.buildings.find(b => b.type === 'lumber');
          const forestSites = [['gather',5,-4], ['woodcutter',6,-1]].map(([type,x,z]) => ({
            legal:f.canPlace(type,x,z,0), cells:f.footprintCells(type,x,z,0)
          }));
          const geometry = {
            roads:roads.map(t => [t.wx-.5,t.wz-.5]), obstacle:roads.some(t=>t.build||t.type!=='grass'||t===depot),
            plots:f.buildings.filter(b=>b.type==='plot').map(b=>[b.x,b.z]), lumber:[lumber.x,lumber.z],
            sites:forestSites.every(s=>s.legal&&s.cells.every(c=>c.type==='grass'&&!c.road&&!c.build))
          };
          f.save();
          const key = 'frosthold-three-save';
          const saved = JSON.parse(localStorage.getItem(key));
          f.fast(60);
          const deliveredWood=f.deliveries.wood;
          const old = {...saved, roads:[], buildings:saved.buildings.map(b=>b.type==='lumber'?{...b,x:3,z:-2}:b.type==='plot'?{...b,x:b.x+1}:b)};
          localStorage.setItem(key,JSON.stringify(old));
          f.load();
          return {
            ...geometry, savedRoads:saved.roads.length, deliveredWood,
            oldSaveKept:!f.grid.some(t=>t.road||t.roadMesh)&&f.buildings.some(b=>b.type==='lumber'&&b.x===3&&b.z===-2)
          };
        }''')
        ring = {(x, z) for x in range(-3, 3) for z in range(-3, 3) if x in (-3, 2) or z in (-3, 2)}
        spur = {(x, -3) for x in range(3, 7)}
        assert {tuple(t) for t in state['roads']} == ring | spur, state
        assert not state['obstacle'] and state['savedRoads'] == 24, state
        assert {tuple(t) for t in state['plots']} == {(x, z) for x in range(-5, -2) for z in range(1, 4)}, state
        assert state['lumber'] == [8, -3] and state['sites'], state
        assert state['oldSaveKept'] and state['deliveredWood'] > 0, state
        assert not errors, errors
        print('PASS mobile starter ring, forestry sites, save and timber delivery:', json.dumps(state, ensure_ascii=False))
        browser.close()
finally:
    server.shutdown()

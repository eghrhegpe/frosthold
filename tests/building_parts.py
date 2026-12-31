#!/usr/bin/env python3
"""建筑套件首批零件（doors/windows/foundations/frame）的能力与复用回归测试。

与 tests/test_building_sheets.py 的外观哈希回归互补：这里验证
- 每个零件都接收材质参数、不读取全局 mats、不修改传入材质；
- 尺寸参数直接决定几何尺寸与比例；
- 可选部件（门把手/门楣/玻璃/窗台）可正确开关；
- 局部坐标约定（门底中心+Z、窗框中心、基础底面中心、角柱四角）；
- 多个现有建筑确实调用同一个零件函数。
"""
import pathlib, sys
HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
import building_viewer as bv  # noqa: E402
from harness import launch  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

JS = r"""
() => {
  const P = window.__viewer.parts;
  const errors = [];
  const check = (ok, msg, detail) => { if (!ok) errors.push(msg + (detail !== undefined ? ' :: ' + JSON.stringify(detail) : '')); };
  const boxM = (m) => { const p = m.geometry.parameters; return {w:p.width,h:p.height,d:p.depth,x:m.position.x,y:m.position.y,z:m.position.z,mat:m.material}; };
  const matsOf = (g) => { const a=[]; g.traverse(o=>{ if(o.isMesh) a.push(o); }); return a; };

  // ---- createDoor ----
  const slab = {color: 0x111111}, panel = {color: 0x222222}, handle = {color: 0x333333}, lintel = {color: 0x444444};
  const snap = JSON.stringify([slab,panel,handle,lintel]);
  let threw = false;
  try { P.createDoor({}); } catch (e) { threw = /slabMaterial/.test(String(e)); }
  check(threw, 'createDoor 缺少材质必须抛错');
  const d = P.createDoor({width:.54, height:1, depth:.1, slabMaterial:slab, panelMaterial:panel, panelWidth:.438, panelHeight:.914, panelDepth:.06, panelY:.465, panelZ:.073, handleMaterial:handle, handleSize:.052, handleDepth:.045, handleX:.145, handleY:.435, handleZ:.117});
  let ms = matsOf(d);
  check(ms.length === 3, 'createDoor 完整门应有 门板+门框+把手 3 个网格', ms.length);
  let b = boxM(ms[0]);
  check(Math.abs(b.w-.54)<1e-9 && Math.abs(b.h-1)<1e-9 && Math.abs(b.d-.1)<1e-9 && Math.abs(b.y-.5)<1e-9 && b.x===0 && b.z===0, 'createDoor 门框尺寸/局部原点错误', b);
  check(ms[0].material === slab && ms[1].material === panel && ms[2].material === handle, 'createDoor 材质必须按参数注入');
  let bp = boxM(ms[1]);
  check(Math.abs(bp.w-.438)<1e-9 && Math.abs(bp.y-.465)<1e-9 && Math.abs(bp.z-.073)<1e-9, 'createDoor 门板参数错误', bp);
  check(JSON.stringify([slab,panel,handle,lintel]) === snap, 'createDoor 不得修改传入材质');
  // 尺寸/比例变化
  const d2 = P.createDoor({width:.8, height:1.4, depth:.12, slabMaterial:panel});
  const b2 = boxM(matsOf(d2)[0]);
  check(Math.abs(b2.w-.8)<1e-9 && Math.abs(b2.h-1.4)<1e-9 && b2.mat===panel && matsOf(d2).length===1, 'createDoor 只传门框时应只有 1 件且尺寸随参数变化', b2);
  // 可选部件开关
  const dNoHandle = P.createDoor({width:.5, height:1, depth:.08, slabMaterial:slab, panelMaterial:panel, handleMaterial:handle, handle:false});
  check(matsOf(dNoHandle).length === 2, 'createDoor handle:false 应关闭把手', matsOf(dNoHandle).length);
  const dLintel = P.createDoor({width:.5, height:.98, depth:.12, slabMaterial:slab, lintelMaterial:lintel, lintelWidth:.62, lintelHeight:.1, lintelDepth:.14, lintelY:1.03});
  const lm = matsOf(dLintel);
  check(lm.length === 2 && lm[1].material === lintel && Math.abs(boxM(lm[1]).y-1.03)<1e-9 && Math.abs(boxM(lm[1]).w-.62)<1e-9, 'createDoor lintel 参数未生效', lm.map(boxM));

  // ---- createWindow ----
  const frame = {color:0x515151}, glass = {color:0x616161}, sill = {color:0x717171};
  const wSnap = JSON.stringify([frame,glass,sill]);
  let wThrew=false; try { P.createWindow({}); } catch(e){ wThrew=/frameMaterial/.test(String(e)); }
  check(wThrew, 'createWindow 缺少 frameMaterial 必须抛错');
  const w = P.createWindow({width:.34, height:.43, depth:.08, frameMaterial:frame, glassMaterial:glass, glassWidth:.255, glassHeight:.33, glassDepth:.04, glassZ:.055, sillMaterial:sill, sillWidth:.4, sillHeight:.056, sillDepth:.15, sillY:-.227, sillZ:.04});
  const wm = matsOf(w);
  check(wm.length===3 && wm[0].material===frame && wm[1].material===glass && wm[2].material===sill, 'createWindow 窗框/玻璃/窗台材质注入错误', wm.length);
  const wf=boxM(wm[0]), wg=boxM(wm[1]), ws=boxM(wm[2]);
  check(Math.abs(wf.w-.34)<1e-9 && Math.abs(wf.y)<1e-9 && Math.abs(wg.z-.055)<1e-9 && Math.abs(ws.y+.227)<1e-9 && Math.abs(ws.z-.04)<1e-9, 'createWindow 局部坐标/尺寸错误', {wf,wg,ws});
  check(JSON.stringify([frame,glass,sill])===wSnap, 'createWindow 不得修改传入材质');
  const wSimple = P.createWindow({width:.5, height:.6, depth:.1, frameMaterial:frame});
  check(matsOf(wSimple).length===1 && Math.abs(boxM(matsOf(wSimple)[0]).w-.5)<1e-9, 'createWindow 可关闭玻璃/窗台');
  const wGlass = P.createWindow({width:.5, height:.6, depth:.1, frameMaterial:frame, glassMaterial:glass});
  check(matsOf(wGlass).length===2 && matsOf(wGlass)[1].material===glass, 'createWindow 只开启玻璃');

  // ---- foundations: 三个独立几何 ----
  const soilM={color:0x121212}, stoneM={color:0x343434};
  let sThrew=false; try { P.createSoilPad({width:1,depth:1}); } catch(e){ sThrew=/material/.test(String(e)); }
  check(sThrew, 'createSoilPad 缺少 material 必须抛错');
  const sp = P.createSoilPad({width:2.7, depth:2.5, thickness:.14, material:soilM, x:.1, z:-.2});
  const sm=boxM(matsOf(sp)[0]);
  check(Math.abs(sm.w-2.7)<1e-9 && Math.abs(sm.d-2.5)<1e-9 && Math.abs(sm.h-.14)<1e-9 && Math.abs(sm.y-.07)<1e-9 && Math.abs(sm.x-.1)<1e-9 && Math.abs(sm.z+.2)<1e-9 && sm.mat===soilM, 'createSoilPad 尺寸/厚度/偏移错误', sm);
  const sp2 = P.createSoilPad({width:1, depth:1, thickness:.3, material:stoneM});
  check(Math.abs(boxM(matsOf(sp2)[0]).h-.3)<1e-9, 'createSoilPad 厚度可配置');
  const pl = P.createStonePlinth({width:2.9, depth:2.7, height:.16, material:stoneM});
  const pm=boxM(matsOf(pl)[0]);
  check(Math.abs(pm.w-2.9)<1e-9 && Math.abs(pm.h-.16)<1e-9 && Math.abs(pm.y-.08)<1e-9 && pm.mat===stoneM, 'createStonePlinth 尺寸/原点错误', pm);
  const piers = P.createStonePiers({spanX:1.36, spanZ:1.36, width:.28, depth:.28, height:.42, material:stoneM});
  const pms=matsOf(piers).map(boxM);
  check(pms.length===4 && pms.every(m=>Math.abs(m.y-.21)<1e-9 && m.mat===stoneM) && new Set(pms.map(m=>`${m.x},${m.z}`)).size===4, 'createStonePiers 应生成四角独立石墩', pms);

  // ---- frame ----
  const woodM={color:0x777777};
  let cThrew=false; try { P.createCornerPosts({}); } catch(e){ cThrew=/material/.test(String(e)); }
  check(cThrew, 'createCornerPosts 缺少 material 必须抛错');
  const cp = P.createCornerPosts({width:.14, depth:.14, height:1.78, spanX:2.4, spanZ:2.2, baseY:.16, material:woodM});
  const cms=matsOf(cp).map(boxM);
  check(cms.length===4 && cms.every(m=>Math.abs(m.h-1.78)<1e-9 && Math.abs(m.y-(.16+.89))<1e-9 && m.mat===woodM) && new Set(cms.map(m=>`${m.x},${m.z}`)).size===4, 'createCornerPosts 四柱位置/高度/材质错误', cms);
  const br = P.createTimberBrace({width:.068, length:.91, depth:.105, material:woodM});
  const brm=boxM(matsOf(br)[0]);
  check(Math.abs(brm.w-.068)<1e-9 && Math.abs(brm.h-.91)<1e-9 && Math.abs(brm.d-.105)<1e-9 && brm.x===0 && brm.y===0 && brm.z===0 && brm.mat===woodM, 'createTimberBrace 尺寸/中心原点错误', brm);

  // ---- 组合验证：用零件拼出一栋新的小屋骨架，而不是复用旧建筑模型 ----
  const kitRoot = P.createSoilPad({width:3.2, depth:2.6, thickness:.12, material:soilM});
  kitRoot.add(P.createStonePlinth({width:2.4, depth:2.0, height:.24, material:stoneM}));
  kitRoot.add(P.createCornerPosts({width:.12, depth:.12, height:1.7, spanX:2.0, spanZ:1.6, baseY:.24, material:woodM}));
  const kitDoor = P.createDoor({width:.55, height:.95, depth:.09, slabMaterial:{color:0xaa3322}, panelMaterial:{color:0x882211}, handleMaterial:{color:0xd9b45f}});
  kitDoor.position.set(0,.24,1.0); kitRoot.add(kitDoor);
  const kitWin = P.createWindow({width:.36, height:.4, depth:.07, frameMaterial:woodM, glassMaterial:{color:0x88ccff}, sillMaterial:woodM});
  kitWin.position.set(.55,1.15,1.0); kitRoot.add(kitWin);
  const kitBrace = P.createTimberBrace({width:.08, length:1.2, depth:.08, material:woodM});
  kitBrace.position.set(-.5,1.0,.98); kitRoot.add(kitBrace);
  let kitMeshes = 0; kitRoot.traverse(o => { if (o.isMesh) kitMeshes++; });
  // 不锁死具体网格数：只要求六个组合部件全部挂载且各自至少含一个可视网格。
  check(kitRoot.children.length === 6 && kitMeshes >= 6, '新建筑组合部件缺失或为空', { children: kitRoot.children.length, meshes: kitMeshes });

  return {errors, counts: {door: matsOf(d).length, window: matsOf(w).length, piers: pms.length, posts: cms.length, kit: kitMeshes}};
}
"""

def static_checks():
    arch = ROOT / 'src/buildings/parts/architecture'
    expected = ['doors.js','windows.js','foundations.js','frame.js']
    for f in expected:
        p = arch / f
        assert p.is_file(), f'缺少零件文件 {f}'
        src = p.read_text(encoding='utf-8')
        # 去注释后再检查是否隐式读取全局材质/调色板
        body = '\n'.join(l for l in src.splitlines() if not l.strip().startswith('//'))
        for bad in ('mats.', 'cottagePaint', 'cottageStyles'):
            assert bad not in body, f'{f} 不应隐式依赖全局 {bad}'
    users = {
        'createDoor': ['residential/house.js', 'core/generic.js', 'production/mill.js', 'production/hunter.js', 'production/tailor.js', 'civic/school.js', 'residential/dorm.js', 'storage/granary.js'],
        'createWindow': ['residential/house.js', 'core/generic.js', 'production/mill.js', 'civic/school.js', 'residential/dorm.js', 'civic/hall.js'],
        'createSoilPad': ['civic/school.js', 'storage/barn.js', 'production/gather.js', 'production/hunter.js', 'production/woodcutter.js', 'production/blacksmith.js', 'production/lumber.js', 'production/mine.js', 'production/tailor.js', 'civic/tradingPost.js', 'agriculture/farm.js'],
        'createStonePlinth': ['residential/house.js', 'core/generic.js', 'storage/barn.js', 'civic/hall.js', 'production/mill.js'],
        'createStonePiers': ['storage/granary.js'],
        'createCornerPosts': ['residential/house.js', 'core/generic.js', 'storage/granary.js', 'civic/hall.js', 'defense/watch.js'],
        'createTimberBrace': ['residential/house.js', 'core/generic.js', 'defense/watch.js'],
    }
    for fn, files in users.items():
        for rel in files:
            src = (ROOT / 'src/buildings' / rel).read_text(encoding='utf-8')
            assert fn + '(' in src, f'{rel} 未调用共享零件 {fn}'
    print('PASS 静态复用检查：4 个零件文件存在、无全局 mats 依赖，多建筑实际调用同一函数')


def browser_checks():
    html = ROOT / 'building-viewer.html'
    if not html.is_file():
        sys.exit('FATAL: building-viewer.html 不存在，先运行 node tools/build-viewer.mjs')
    httpd, url = bv.serve_viewer(html)
    try:
        with sync_playwright() as pw:
            b, ctx = launch(pw, 900, 700)
            page, errors = bv.open_viewer(ctx, url + '?ui=0', 900, 700)
            res = page.evaluate(JS)
            assert not errors and not res['errors'], res
            print('PASS 浏览器零件能力检查', res['counts'])
            b.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    static_checks()
    browser_checks()
    print('BUILDING PARTS TESTS: PASS')

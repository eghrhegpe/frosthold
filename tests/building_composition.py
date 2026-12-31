#!/usr/bin/env python3
"""建筑作品组合测试：面包房（building-viewer 预览候选）。

在零件能力测试（tests/building_parts.py）和全建筑外观哈希（tests/test_building_baseline.py）之间，
验证新建筑作品本身：确实复用共享零件、烤炉/烟囱/招牌等独有结构存在、4 个方向与施工阶段一致、
整体尺寸落在 3×3 占地内，并导出透明 PNG。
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
  const errors = [];
  const check = (ok, msg, detail) => { if (!ok) errors.push(msg + (detail !== undefined ? ' :: ' + JSON.stringify(detail) : '')); };
  const V = window.__viewer;
  check(V.types.includes('bakery'), '预览器类型列表缺少 bakery', V.types);
  const states = [];
  let struct = null;
  for (let rot = 0; rot < 4; rot++) {
    V.set({ type: 'bakery', variant: '', rot, progress: 1, season: 'spring', outline: true, grid: true, ground: true, shadow: true }, true);
    const st = V.getState();
    states.push({ rot, triangles: st.stats.triangles, meshes: st.stats.meshes });
    // 不锁死具体三角/网格数：只要求是有效模型、四向旋转几何统计一致。
    check(st.stats.triangles > 100 && st.stats.meshes > 10, `rot ${rot} 模型为空或异常`, st.stats);
    if (rot === 0) struct = V.structure();
    else check(st.stats.triangles === states[0].triangles && st.stats.meshes === states[0].meshes,
      `rot ${rot} 旋转后几何统计与 rot 0 不一致`, { rot0: states[0], got: st.stats });
  }
  check(struct.size.x <= 3.02 && struct.size.z <= 3.02, '面包房超出 3×3 占地', struct.size);
  check(struct.size.y > 2.40 && struct.size.y < 3.00, '面包房高度不在合理轮廓内（2.40–3.00）', struct.size.y);
  const c = struct.colors;
  check(c['ff8c3a'] === 1, '缺少可识别的烤炉火光', c);
  check((c['a84e36'] || 0) >= 5 && (c['e6cfa0'] || 0) >= 5, '缺少红瓦/暖色灰泥主屋配色', c);
  check((c['5d3e2c'] || 0) >= 20, '木框架/招牌构件数量不足', c['5d3e2c']);
  check((c['d9b45f'] || 0) >= 4, '门把手/展示窗/阁楼窗的金色细节不足', c['d9b45f']);
  check((struct.stages.roof || 0) >= 10, '屋顶阶段网格不足（施工进度应隐藏屋顶）', struct.stages);
  V.set({ progress: .3 }, true);
  const low = V.getState();
  check(low.stats.roofHidden >= 10, '施工进度 30% 时应隐藏屋顶阶段网格', low.stats);
  V.set({ progress: 1 }, true);
  const png = V.exportPNG();
  check(typeof png === 'string' && png.startsWith('data:image/png;base64,') && png.length > 20000, '透明 PNG 导出失败', png && png.length);
  return { errors, states, struct, pngBytesApprox: png.length };
}
"""

def static_checks():
    p = ROOT / 'src/buildings/production/bakery.js'
    assert p.is_file(), '缺少面包房源码 src/buildings/production/bakery.js'
    src = p.read_text(encoding='utf-8')
    for fn in ('createSoilPad', 'createStonePlinth', 'createDoor', 'createWindow', 'createCornerPosts', 'createTimberBrace'):
        assert fn + '(' in src, f'面包房未复用共享零件 {fn}'
    for fn in ('createDoor', 'createWindow', 'createSoilPad', 'createStonePlinth', 'createCornerPosts', 'createTimberBrace'):
        assert f'function {fn}' not in src, f'面包房不应重新定义零件 {fn}'
    assert 'registerBuildingModel(\'bakery\'' in src, '面包房未注册模型'
    assert 'mats.fire' in src and 'roofPart' in src and 'gable(' in src, '缺少烤炉火光/屋顶阶段/双坡顶'
    assert '.color.set' not in src, '模型不应修改共享材质颜色'
    print('PASS 静态检查：面包房复用 6 个共享零件，独有烤炉/烟囱/招牌保留在建筑模型内')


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
            print('PASS 面包房组合检查', {
                'rotations': [s['rot'] for s in res['states']],
                'triangles': res['struct']['triangles'],
                'meshes': res['struct']['meshes'],
                'size': {k: round(v, 3) for k, v in res['struct']['size'].items()},
                'roofStaged': res['struct']['stages'].get('roof', 0),
            })
            b.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    static_checks()
    browser_checks()
    print('BUILDING COMPOSITION TESTS: PASS')

#!/usr/bin/env python3
"""建筑构造正确性（Architectural Geometry Integrity）回归测试。

调用离线工具 tools/building_geometry_audit.py：
  - SAT 自检：相交盒子必报交集、分离盒子不误报、0.32 偏移屋顶必被检出
  - 面包房四向真实 THREE 网格审查：屋顶/墙体中心对齐、屋面与烟囱/烤炉无相交、
    烟囱与烤炉实体连接、墙/台基/垫层连接、占地边界
只用于开发/验收，不接入游戏运行时。
"""
import pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import building_geometry_audit as bga  # noqa: E402


def main():
    bga.synthetic_self_test()
    rep = bga.run_audit('bakery')
    assert rep['allPassed'], '面包房几何审查未通过'
    assert rep['localPassed'] and rep['worldPassed'], rep
    r0 = rep['local']
    assert r0['roofCenter']['absMax'] <= 0.01, r0['roofCenter']
    rc = r0['roofComponents']
    assert rc['count'] == 6 and all(c['mirrorXMatched'] for c in rc['components']), rc
    assert all(abs(c['dzFromWall']) <= 0.01 for c in rc['components']), rc
    gc = r0['gableComponents']
    assert gc['count'] >= 1 and all(c['aligned'] for c in gc['components']), gc
    assert all(c['trianglePairsIntersecting'] == 0 for c in r0['collisions']), r0['collisions']
    assert r0['connections']['chimneyOven']['trianglePairsIntersecting'] > 0, r0['connections']
    worlds = rep['worldOrientations']
    assert [w['rotation'] for w in worlds] == [0, 1, 2, 3], worlds
    assert all(w['passed'] for w in worlds), worlds
    print('BUILDING GEOMETRY TESTS: PASS')


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""离线建筑几何审查（Architectural Geometry Integrity V1）。

只用于开发/测试/建筑作品验收，不接入游戏运行时。
通过 building-viewer 提取真实 THREE 网格（模型局部坐标，去掉整体 Group 位移/旋转），在 Python 做
不依赖物理引擎的三角网格级检查：

  1. 中心对齐：屋面（roof）/ 山墙（gableWall）包围盒中心 vs 主墙（wall），容差 0.01
  2. 实体碰撞：屋面三角形 vs 烟囱/烤炉（oven）实体三角形，采用三角面 SAT（11 分离轴），不允许相交
  3. 连接关系：烟囱与烤炉实体相交；墙体坐落在石台基上；烤炉落在垫层上；屋顶/山墙贴合墙顶
  4. 空间边界：全部网格包围盒不越出建筑占地（w×d）
  5. 四向验证：0°/90°/180°/270° 逐一提取真实几何并重跑全部检查

用法：
  node build.mjs && node tools/build-viewer.mjs
  python3 tools/building_geometry_audit.py bakery [--json out.json]
  python3 tools/building_geometry_audit.py bakery --self-test
"""
import argparse, json, math, pathlib, sys

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / 'tests'))
import building_viewer as bv  # noqa: E402
from harness import launch  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

EPS = 1e-6

def vsub(a, b): return (a[0]-b[0], a[1]-b[1], a[2]-b[2])
def cross(a, b): return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])
def dot(a, b): return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]

def tri_from_row(row):
    return (row[0:3], row[3:6], row[6:9])

def tri_aabb(t):
    xs = (t[0][0], t[1][0], t[2][0]); ys = (t[0][1], t[1][1], t[2][1]); zs = (t[0][2], t[1][2], t[2][2])
    return (min(xs), min(ys), min(zs), max(xs), max(ys), max(zs))

def aabb_overlap(a, b, eps=1e-6):
    return not (a[3] < b[0]-eps or b[3] < a[0]-eps or a[4] < b[1]-eps or b[4] < a[1]-eps or a[5] < b[2]-eps or b[5] < a[2]-eps)

def tri_tri_intersect(t1, t2):
    """两个三角形是否相交或接触（Möller 风格 SAT：2 个面法线 + 9 个边叉积）。"""
    n1 = cross(vsub(t1[1], t1[0]), vsub(t1[2], t1[0]))
    if dot(n1, n1) < 1e-14: return False
    d = [dot(n1, vsub(p, t1[0])) for p in t2]
    if min(d) > EPS or max(d) < -EPS: return False
    n2 = cross(vsub(t2[1], t2[0]), vsub(t2[2], t2[0]))
    if dot(n2, n2) < 1e-14: return False
    d = [dot(n2, vsub(p, t2[0])) for p in t1]
    if min(d) > EPS or max(d) < -EPS: return False
    e1 = [(t1[0], t1[1]), (t1[1], t1[2]), (t1[2], t1[0])]
    e2 = [(t2[0], t2[1]), (t2[1], t2[2]), (t2[2], t2[0])]
    for a0, a1 in e1:
        ea = vsub(a1, a0)
        for b0, b1 in e2:
            axis = cross(ea, vsub(b1, b0))
            if dot(axis, axis) < 1e-14: continue
            p1 = [dot(axis, p) for p in t1]; p2 = [dot(axis, p) for p in t2]
            if max(p1) < min(p2)-EPS or max(p2) < min(p1)-EPS: return False
    return True

def mesh_bbox(tris):
    boxes = [tri_aabb(t) for t in tris]
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), min(b[2] for b in boxes),
            max(b[3] for b in boxes), max(b[4] for b in boxes), max(b[5] for b in boxes))

def group_meshes(meshes, role):
    return [m for m in meshes if m['role'] == role]

def role_bbox(meshes, role):
    tris = [tri_from_row(row) for m in group_meshes(meshes, role) for row in m['tris']]
    return mesh_bbox(tris) if tris else None

def box_center_xz(b):
    return ((b[0]+b[3])/2, (b[2]+b[5])/2)

def box_overlap_axis(a, b, axis, eps=0.0):
    lo, hi = axis, axis + 3
    return min(a[hi], b[hi]) - max(a[lo], b[lo]) > eps

def triangle_collision(meshes_a, meshes_b, label=''):
    """返回成对相交的三角面数量（三角面级 SAT，非 AABB 近似）。"""
    hits = 0; pairs_checked = 0
    tris_b = []
    for m in meshes_b:
        for row in m['tris']:
            tb = tri_from_row(row); tris_b.append((tb, tri_aabb(tb)))
    for ma in meshes_a:
        for tb_row in ma['tris']:
            ta = tri_from_row(tb_row); ba = tri_aabb(ta)
            for tb, bb in tris_b:
                if not aabb_overlap(ba, bb): continue
                pairs_checked += 1
                if tri_tri_intersect(ta, tb): hits += 1
    return {'label': label, 'trianglePairsIntersecting': hits, 'trianglePairsTestedAfterAABB': pairs_checked}

def audit_geometry(geo, definition):
    meshes = geo['meshes']
    violations = []
    roles = {}
    for r in ('wall', 'roof', 'gableWall', 'oven', 'chimney', 'foundation', 'pad'):
        roles[r] = role_bbox(meshes, r)
        if roles[r] is None:
            violations.append(f'缺少语义部件 role={r}（模型需为离线几何审查标注 userData.auditPart）')
    wall, roof, gable, oven, chimney = (roles[k] for k in ('wall', 'roof', 'gableWall', 'oven', 'chimney'))
    foundation, pad = roles['foundation'], roles['pad']

    result = {'triangles': geo['triangles'], 'meshes': len(meshes)}
    if wall and roof:
        wc = box_center_xz(wall); rc = box_center_xz(roof)
        dx, dz = rc[0]-wc[0], rc[1]-wc[1]
        result['roofCenter'] = {'roof': rc, 'wall': wc, 'dx': round(dx, 5), 'dz': round(dz, 5),
                                'absMax': round(max(abs(dx), abs(dz)), 5), 'tolerance': 0.01}
        if max(abs(dx), abs(dz)) > 0.01:
            violations.append(f'屋顶中心未对齐墙体中心：dx={dx:.4f}, dz={dz:.4f}（容差 0.01）')
    if wall and gable:
        gc = box_center_xz(gable)
        result['gableCenter'] = {'gable': gc, 'dx': round(gc[0]-wc[0], 5), 'dz': round(gc[1]-wc[1], 5)}
        if max(abs(gc[0]-wc[0]), abs(gc[1]-wc[1])) > 0.01:
            violations.append(f'山墙中心未对齐墙体中心：dx={gc[0]-wc[0]:.4f}, dz={gc[1]-wc[1]:.4f}')

    # 实体碰撞：屋面 vs 烟囱 / 烤炉
    collisions = []
    if roof:
        if chimney:
            c = triangle_collision(group_meshes(meshes, 'roof'), group_meshes(meshes, 'chimney'), 'roof×chimney')
            collisions.append(c)
            if c['trianglePairsIntersecting'] > 0:
                violations.append(f'屋顶与烟囱发生非预期实体相交：{c["trianglePairsIntersecting"]} 对三角面')
        if oven:
            c = triangle_collision(group_meshes(meshes, 'roof'), group_meshes(meshes, 'oven'), 'roof×oven')
            collisions.append(c)
            if c['trianglePairsIntersecting'] > 0:
                violations.append(f'屋顶与烤炉发生非预期实体相交：{c["trianglePairsIntersecting"]} 对三角面')
    result['collisions'] = collisions

    # 连接：烟囱-烤炉、墙-台基、烤炉-垫层、屋顶-墙
    connections = {}
    if chimney and oven:
        c = triangle_collision(group_meshes(meshes, 'chimney'), group_meshes(meshes, 'oven'), 'chimney×oven')
        overlap = [box_overlap_axis(chimney, oven, ax) for ax in range(3)]
        connections['chimneyOven'] = {'trianglePairsIntersecting': c['trianglePairsIntersecting'], 'aabbOverlapXYZ': overlap}
        if c['trianglePairsIntersecting'] <= 0:
            violations.append('烟囱与烤炉未实体连接（三角面相交数为 0）')
    if wall and foundation:
        gap = wall[1] - foundation[4]
        connections['wallFoundation'] = {'verticalGap': round(gap, 5), 'xzOverlap': box_overlap_axis(wall, foundation, 0) and box_overlap_axis(wall, foundation, 2)}
        if abs(gap) > 0.02 or not connections['wallFoundation']['xzOverlap']:
            violations.append(f'墙体未坐落在台基上：竖向间隙={gap:.4f}')
    if oven and pad:
        gap = oven[1] - pad[4]
        connections['ovenPad'] = {'verticalGap': round(gap, 5), 'xzOverlap': box_overlap_axis(oven, pad, 0) and box_overlap_axis(oven, pad, 2)}
        if gap > 0.02 or not connections['ovenPad']['xzOverlap']:
            violations.append(f'烤炉悬空/未接触垫层：竖向间隙={gap:.4f}')
    if roof and wall:
        roofMinVsWallTop = roof[1] - wall[4]
        gableGap = (gable[1] - wall[4]) if gable else None
        contacts = {'roofMinYVsWallTop': round(roofMinVsWallTop, 5), 'gableMinYVsWallTop': None if gableGap is None else round(gableGap, 5),
                    'roofCoversWallXZ': roof[0] <= wall[0]+.03 and roof[3] >= wall[3]-.03 and roof[2] <= wall[2]+.03 and roof[5] >= wall[5]-.03}
        connections['roofWall'] = contacts
        if not (roof[1] <= wall[4] + 0.02 and roof[4] > wall[4] + 0.2 and contacts['roofCoversWallXZ']):
            violations.append('屋顶未合理贴合/覆盖墙体')
        if gable and abs(gableGap) > 0.02:
            violations.append(f'山墙底部未贴合墙顶：间隙={gableGap:.4f}')
    result['connections'] = connections

    # 空间边界：全部网格（不含线框 outline，LineSegments 不进入 geometry）落在 w×d 占地内
    all_box = mesh_bbox([tri_from_row(row) for m in meshes for row in m['tris']])
    w, d = definition['w'], definition['d']
    limits = {'minX': -w/2-0.02, 'maxX': w/2+0.02, 'minZ': -d/2-0.02, 'maxZ': d/2+0.02, 'minY': -0.05}
    boundary = {'bbox': {'min': [round(all_box[0],4), round(all_box[1],4), round(all_box[2],4)],
                          'max': [round(all_box[3],4), round(all_box[4],4), round(all_box[5],4)]},
                'footprint': {'w': w, 'd': d}, 'limits': limits}
    if all_box[0] < limits['minX'] or all_box[3] > limits['maxX'] or all_box[2] < limits['minZ'] or all_box[5] > limits['maxZ'] or all_box[1] < limits['minY']:
        violations.append('存在超出占地/地面边界的构件')
    if all_box[4] > 4.0:
        violations.append(f'建筑高度异常：{all_box[4]:.3f}')
    result['boundary'] = boundary
    result['violations'] = violations
    result['passed'] = not violations
    return result

def synthetic_self_test():
    """验证 SAT 碰撞检测本身：相交盒子必报交集，分离盒子不误报，偏移中心必被检测。"""
    def box_tris(cx, cy, cz, w, h, d):
        x0,x1,y0,y1,z0,z1 = cx-w/2,cx+w/2,cy-h/2,cy+h/2,cz-d/2,cz+d/2
        v = [(x,y,z) for x in (x0,x1) for y in (y0,y1) for z in (z0,z1)]
        quads = [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
        out = []
        for a,b,c,e in quads:
            out.append((v[a],v[b],v[c])); out.append((v[a],v[c],v[e]))
        return out
    def mesh(tris): return [{'role':'x','tris':[sum((list(p) for p in t),[]) for t in tris]}]
    a = mesh(box_tris(0,0,0,1,1,1)); b = mesh(box_tris(2,0,0,1,1,1)); c = mesh(box_tris(0.5,0,0,1,1,1))
    assert triangle_collision(a,b,'sep')['trianglePairsIntersecting'] == 0
    assert triangle_collision(a,c,'hit')['trianglePairsIntersecting'] > 0
    # 偏移屋顶用例：屋顶中心 x=0.32 vs 墙体 x=0，应被 0.01 容差判违规
    geo = {'triangles': 24, 'meshes': [{'role':'wall','tris':mesh(box_tris(0,1,0,1,1,1))[0]['tris']},
      {'role':'roof','tris':mesh(box_tris(.32,2,0,1,1,1))[0]['tris']},
      {'role':'gableWall','tris':mesh(box_tris(.32,2,0,1,1,1))[0]['tris']},
      {'role':'oven','tris':mesh(box_tris(2,.5,0,1,1,1))[0]['tris']},
      {'role':'chimney','tris':mesh(box_tris(2,2,0,1,1,1))[0]['tris']},
      {'role':'foundation','tris':mesh(box_tris(0,.25,0,1,.5,1))[0]['tris']},
      {'role':'pad','tris':mesh(box_tris(0,.05,0,3,.1,3))[0]['tris']}]}
    r = audit_geometry(geo, {'w':6,'d':6})
    assert any('屋顶中心未对齐' in v for v in r['violations']), r
    print('PASS geometry audit self-test: SAT detects box overlap, rejects separation, flags 0.32 roof offset')

def run_audit(type_name, json_path=None):
    html = ROOT / 'building-viewer.html'
    if not html.is_file():
        sys.exit('FATAL: building-viewer.html 不存在，先运行 node tools/build-viewer.mjs')
    httpd, url = bv.serve_viewer(html)
    reports = []
    try:
        with sync_playwright() as pw:
            b, ctx = launch(pw, 900, 700)
            page, errors = bv.open_viewer(ctx, url + '?ui=0', 900, 700)
            page.evaluate("(t) => window.__viewer.set({type:t, variant:'', rot:0, progress:1, season:'spring', outline:false, grid:false, ground:false, shadow:false}, true)", type_name)
            definition = page.evaluate("(t) => window.__viewer.def(t)", type_name)
            for rot in range(4):
                page.evaluate("(rot) => window.__viewer.set({rot, progress:1}, true)", rot)
                geo = page.evaluate("() => window.__viewer.geometry()")
                rep = audit_geometry(geo, definition)
                rep['rotation'] = rot
                reports.append(rep)
            assert not errors, errors
            b.close()
    finally:
        httpd.shutdown()
    summary = {
        'type': type_name, 'definition': {'w': definition['w'], 'd': definition['d']},
        'allPassed': all(r['passed'] for r in reports),
        'rotations': reports,
    }
    if json_path:
        pathlib.Path(json_path).write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'GEOMETRY AUDIT {type_name}: {"PASS" if summary["allPassed"] else "FAIL"} ({len(reports)} rotations)')
    for r in reports:
        c = r.get('roofCenter', {})
        conn = r.get('connections', {})
        coll = {x['label']: x['trianglePairsIntersecting'] for x in r.get('collisions', [])}
        print(f'  rot {r["rotation"]*90:3d}°: center Δ=({c.get("dx",0):.5f},{c.get("dz",0):.5f}) max={c.get("absMax",0):.5f} '
              f'collisions={coll} chimney×oven={conn.get("chimneyOven",{}).get("trianglePairsIntersecting",0)} '
              f'{"PASS" if r["passed"] else "FAIL " + str(r["violations"])}')
    return summary

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('type', nargs='?', default='bakery')
    ap.add_argument('--json', default=None)
    ap.add_argument('--self-test', action='store_true')
    a = ap.parse_args()
    if a.self_test:
        synthetic_self_test()
    else:
        rep = run_audit(a.type, a.json)
        sys.exit(0 if rep['allPassed'] else 1)

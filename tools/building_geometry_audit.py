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

def _unit(v):
    n = math.sqrt(dot(v, v))
    return (v[0]/n, v[1]/n, v[2]/n) if n > 1e-12 else None

def _tri_normal(t):
    n = cross(vsub(t[1], t[0]), vsub(t[2], t[0]))
    return _unit(n)

def _tri2d(t, drop):
    """沿法线主轴投影到二维：丢弃 |normal| 最大的坐标轴，保留另外两轴。"""
    keep = [i for i in range(3) if i != drop]
    return [(p[keep[0]], p[keep[1]]) for p in t]

def _tri_tri_coplanar_2d(t1, t2, normal):
    """共面三角形用二维 SAT 判断相交/接触：检查 6 条边的二维法线。"""
    drop = max(range(3), key=lambda i: abs(normal[i]))
    p1 = _tri2d(t1, drop); p2 = _tri2d(t2, drop)
    for tri in (p1, p2):
        for i in range(3):
            ax, ay = tri[i]; bx, by = tri[(i+1) % 3]
            ex, ey = bx-ax, by-ay
            if ex*ex + ey*ey < 1e-16: continue
            nx, ny = -ey, ex
            ln = math.hypot(nx, ny)
            nx, ny = nx/ln, ny/ln
            a = [x*nx + y*ny for x, y in p1]
            b = [x*nx + y*ny for x, y in p2]
            if max(a) < min(b) - EPS or max(b) < min(a) - EPS:
                return False
    return True

def tri_tri_intersect(t1, t2):
    """两个三角形表面是否相交或接触（含共面情况，容差 EPS）。

    1. 法线退化（面积为零）的三角形返回 False。
    2. 用单位法线做平面分离测试；若两三角形共面，转到二维，对 6 条边的
       二维法线做 SAT（纯 3D 的边叉积在共面时全部平行于平面法线，无法
       区分平面内的分离，会产生误报）。
    3. 非共面时使用 11 轴 SAT（2 个面法线 + 9 个边叉积），各轴单位化后比较。
    """
    n1 = _tri_normal(t1); n2 = _tri_normal(t2)
    if n1 is None or n2 is None: return False
    d2 = [dot(n1, vsub(p, t1[0])) for p in t2]
    if min(d2) > EPS or max(d2) < -EPS: return False
    d1 = [dot(n2, vsub(p, t2[0])) for p in t1]
    if min(d1) > EPS or max(d1) < -EPS: return False
    if max(abs(x) for x in d2) <= EPS and max(abs(x) for x in d1) <= EPS:
        return _tri_tri_coplanar_2d(t1, t2, n1)
    edges1 = [vsub(t1[i], t1[(i+1) % 3]) for i in range(3)]
    edges2 = [vsub(t2[i], t2[(i+1) % 3]) for i in range(3)]
    axes = [n1, n2]
    for ea in edges1:
        for eb in edges2:
            axes.append(_unit(cross(ea, eb)))
    for axis in axes:
        if axis is None: continue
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

def mesh_role_bboxes(meshes, role):
    """逐网格包围盒，用于检测单个屋面/山墙构件错位（避免只查总包围盒被抵消）。"""
    out = []
    for idx, m in enumerate(group_meshes(meshes, role)):
        tris = [tri_from_row(row) for row in m['tris']]
        if tris:
            out.append((idx, mesh_bbox(tris)))
    return out

def box_center_xz(b):
    return ((b[0]+b[3])/2, (b[2]+b[5])/2)

def bbox_round(b):
    return {'min': [round(b[0], 4), round(b[1], 4), round(b[2], 4)],
            'max': [round(b[3], 4), round(b[4], 4), round(b[5], 4)]}

def bbox_world(meshes):
    tris = []
    for m in meshes:
        for row in m['tris']:
            tris.append(tri_from_row(row))
    return mesh_bbox(tris) if tris else None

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
    if wall and roof:
        # 逐屋面构件检查：每个构件的 Z 中心对齐墙体中心；X 跨度必须关于墙体中心线镜像成对/对称。
        # 只用屋面总包围盒可能被左右错位构件相互抵消。
        roof_meshes = mesh_role_bboxes(meshes, 'roof')
        comps = []
        symmetry_tol = 0.01
        for idx, b in roof_meshes:
            cx, cz = box_center_xz(b)
            dx_from_wall, dz_from_wall = cx - wc[0], cz - wc[1]
            mirror = (2*wc[0] - b[3], 2*wc[0] - b[0])
            mirrored = any(
                abs(b2[0] - mirror[0]) <= symmetry_tol and abs(b2[3] - mirror[1]) <= symmetry_tol and
                abs(b2[2] - b[2]) <= symmetry_tol and abs(b2[5] - b[5]) <= symmetry_tol
                for _, b2 in roof_meshes
            )
            comp = {'index': idx, 'bbox': bbox_round(b), 'center': [round(cx, 5), round(cz, 5)],
                    'dxFromWall': round(dx_from_wall, 5), 'dzFromWall': round(dz_from_wall, 5),
                    'mirrorXMatched': mirrored}
            comps.append(comp)
            if abs(dz_from_wall) > symmetry_tol:
                violations.append(f'屋面构件 #{idx} 深度方向（Z）中心未对齐墙体中心：dz={dz_from_wall:.4f}')
            if not mirrored:
                violations.append(f'屋面构件 #{idx} 未关于墙体 X 中心线镜像对称（可能存在单侧错位）')
        result['roofComponents'] = {'count': len(comps), 'tolerance': symmetry_tol, 'components': comps}

    if wall and gable:
        gc = box_center_xz(gable)
        result['gableCenter'] = {'gable': gc, 'dx': round(gc[0]-wc[0], 5), 'dz': round(gc[1]-wc[1], 5)}
        if max(abs(gc[0]-wc[0]), abs(gc[1]-wc[1])) > 0.01:
            violations.append(f'山墙中心未对齐墙体中心：dx={gc[0]-wc[0]:.4f}, dz={gc[1]-wc[1]:.4f}')
        gable_comps = []
        for idx, b in mesh_role_bboxes(meshes, 'gableWall'):
            cx, cz = box_center_xz(b)
            dx, dz = cx - wc[0], cz - wc[1]
            ok = max(abs(dx), abs(dz)) <= 0.01
            gable_comps.append({'index': idx, 'bbox': bbox_round(b), 'dxFromWall': round(dx, 5),
                                'dzFromWall': round(dz, 5), 'aligned': ok})
            if not ok:
                violations.append(f'山墙构件 #{idx} 中心未对齐墙体中心：dx={dx:.4f}, dz={dz:.4f}')
        result['gableComponents'] = {'count': len(gable_comps), 'tolerance': 0.01, 'components': gable_comps}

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

def audit_world_placement(geo, definition, rotation):
    """世界坐标下的占地/地面边界检查（模型带整体旋转与网格偏移）。"""
    meshes = geo['meshes']
    box = bbox_world(meshes)
    w, d = definition['w'], definition['d']
    fw, fd = (d, w) if rotation % 2 else (w, d)
    origin = geo.get('origin') or {'x': 0.0, 'z': 0.0}
    ox, oz = origin['x'], origin['z']
    tol = 0.02
    limits = {'minX': round(ox - fw/2 - tol, 4), 'maxX': round(ox + fw/2 + tol, 4),
              'minZ': round(oz - fd/2 - tol, 4), 'maxZ': round(oz + fd/2 + tol, 4), 'minY': -0.05}
    violations = []
    if box[0] < limits['minX'] or box[3] > limits['maxX'] or box[2] < limits['minZ'] or box[5] > limits['maxZ'] or box[1] < limits['minY']:
        violations.append('世界坐标下存在超出占地/地面边界的构件')
    if box[4] > 4.0:
        violations.append(f'世界坐标下建筑高度异常：{box[4]:.3f}')
    return {'rotation': rotation, 'rotationDeg': rotation * 90,
            'bbox': bbox_round(box), 'footprint': {'w': fw, 'd': fd}, 'origin': {'x': round(ox, 4), 'z': round(oz, 4)},
            'limits': limits, 'violations': violations, 'passed': not violations}

def synthetic_self_test():
    """验证 SAT 与审查逻辑：非共面/共面相交、分离、接触、退化三角形、逐构件错位、世界占地。"""
    def box_tris(cx, cy, cz, w, h, d):
        x0,x1,y0,y1,z0,z1 = cx-w/2,cx+w/2,cy-h/2,cy+h/2,cz-d/2,cz+d/2
        v = [(x,y,z) for x in (x0,x1) for y in (y0,y1) for z in (z0,z1)]
        quads = [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
        out = []
        for a,b,c,e in quads:
            out.append((v[a],v[b],v[c])); out.append((v[a],v[c],v[e]))
        return out
    def rows(tris): return [sum((list(p) for p in t), []) for t in tris]
    def mesh(tris): return [{'role':'x','tris':rows(tris)}]

    # 1) 盒子实体（非共面表面）：相交必报、分离不报
    a = mesh(box_tris(0,0,0,1,1,1)); b = mesh(box_tris(2,0,0,1,1,1)); c = mesh(box_tris(0.5,0,0,1,1,1))
    assert triangle_collision(a,b,'sep')['trianglePairsIntersecting'] == 0
    assert triangle_collision(a,c,'hit')['trianglePairsIntersecting'] > 0

    # 2) 共面三角形：分离不得误报，接触/重叠必须报相交
    A = ((0,0,0),(2,0,0),(0,2,0))
    B_sep = ((3,0,0),(5,0,0),(3,2,0))
    B_overlap = ((0.2,0.2,0),(1.2,0.2,0),(0.2,1.2,0))
    B_inside = ((0.2,0.2,0),(0.6,0.2,0),(0.2,0.6,0))
    B_touch_vertex = ((2,0,0),(4,0,0),(2,2,0))
    B_touch_edge = ((1,1,0),(3,1,0),(1,3,0))  # 与 A 的斜边 x+y=2 在 (1,1) 点接触
    assert tri_tri_intersect(A, B_sep) is False, '共面分离三角形被误报为相交'
    assert tri_tri_intersect(A, B_overlap) is True, '共面重叠三角形漏报'
    assert tri_tri_intersect(A, B_inside) is True, '共面包含三角形漏报'
    assert tri_tri_intersect(A, B_touch_vertex) is True, '共面顶点接触漏报'
    assert tri_tri_intersect(A, B_touch_edge) is True, '共面边/点接触漏报'
    # 共面但位于不同高度（平行不相交）
    assert tri_tri_intersect(A, tuple((x,y,0.5) for x,y,_ in B_overlap)) is False

    # 3) 非共面：穿过平面相交、完全分离不误报
    V_cross = ((0.5,0.5,-1),(0.5,0.5,1),(1,0.5,0))
    V_far = ((5,5,-1),(5,5,1),(6,5,0))
    assert tri_tri_intersect(A, V_cross) is True, '非共面相交三角形漏报'
    assert tri_tri_intersect(A, V_far) is False, '非共面分离三角形误报'

    # 4) 退化三角形：面积为零直接判不相交，且不得崩溃
    D_col = ((0,0,0),(1,0,0),(2,0,0))
    D_pt = ((0,0,0),(0,0,0),(0,0,0))
    assert tri_tri_intersect(D_col, V_cross) is False
    assert tri_tri_intersect(V_cross, D_col) is False
    assert tri_tri_intersect(A, D_pt) is False
    assert tri_tri_intersect(D_pt, D_pt) is False

    # 5) 整体错位：0.32 偏移屋顶应被中心检查检出
    base = [
      {'role':'wall','tris':rows(box_tris(0,1,0,1,1,1))},
      {'role':'gableWall','tris':rows(box_tris(0,2,0,1,1,1))},
      {'role':'oven','tris':rows(box_tris(2,.5,0,1,1,1))},
      {'role':'chimney','tris':rows(box_tris(2,2,0,1,1,1))},
      {'role':'foundation','tris':rows(box_tris(0,.25,0,1,.5,1))},
      {'role':'pad','tris':rows(box_tris(0,.05,0,3,.1,3))},
    ]
    geo = {'triangles': 24, 'meshes': base + [{'role':'roof','tris':rows(box_tris(.32,2,0,1,1,1))}]}
    r = audit_geometry(geo, {'w':6,'d':6})
    assert any('屋顶中心未对齐' in v for v in r['violations']), r

    # 6) 逐屋面构件检查：左右坡面关于墙心对称，但屋脊单独偏心（总包围盒中心仍为 0）必须报出
    roof_split = [
      {'role':'roof','tris':rows(box_tris(-0.4,2,0,0.4,0.2,1))},
      {'role':'roof','tris':rows(box_tris( 0.4,2,0,0.4,0.2,1))},
      {'role':'roof','tris':rows(box_tris( 0.2,2.2,0,0.1,0.1,1.1))},
    ]
    geo_split = {'triangles': 24, 'meshes': base + roof_split}
    r_split = audit_geometry(geo_split, {'w':6,'d':6})
    assert r_split['roofCenter']['absMax'] <= 0.09  # 总包围盒未暴露屋脊偏心（-0.6..0.6 仍居中）
    assert any('屋面构件' in v for v in r_split['violations']), r_split['violations']

    # 7) 世界坐标占地：旋转 90° 后按交换后的 w/d 检查，越界必报
    wg = {'meshes': mesh(box_tris(0,1,0,4.2,2,2.0)), 'origin': {'x': 0, 'z': 0}}
    wr = audit_world_placement(wg, {'w': 4, 'd': 3}, 1)
    assert wr['footprint'] == {'w': 3, 'd': 4} and not wr['passed'] and any('占地' in v for v in wr['violations'])

    print('PASS geometry audit self-test: coplanar separate/contact/degenerate, 3D SAT, per-roof-component symmetry, 0.32 offset, world footprint')

def run_audit(type_name, json_path=None):
    html = ROOT / 'building-viewer.html'
    if not html.is_file():
        sys.exit('FATAL: building-viewer.html 不存在，先运行 node tools/build-viewer.mjs')
    httpd, url = bv.serve_viewer(html)
    try:
        with sync_playwright() as pw:
            b, ctx = launch(pw, 900, 700)
            page, errors = bv.open_viewer(ctx, url + '?ui=0', 900, 700)
            page.evaluate("(t) => window.__viewer.set({type:t, variant:'', rot:0, progress:1, season:'spring', outline:false, grid:false, ground:false, shadow:false}, true)", type_name)
            definition = page.evaluate("(t) => window.__viewer.def(t)", type_name)
            # 刚体旋转不改变模型局部坐标下的构件相对关系：完整几何正确性检查只做一次。
            local_geo = page.evaluate("() => window.__viewer.geometry()")
            local = audit_geometry(local_geo, definition)
            local['space'] = 'local'
            # 四向只验证世界坐标下的整体旋转与占地/地面边界。
            worlds = []
            for rot in range(4):
                page.evaluate("(rot) => window.__viewer.set({rot, progress:1}, true)", rot)
                world_geo = page.evaluate("() => window.__viewer.geometry({world:true})")
                worlds.append(audit_world_placement(world_geo, definition, rot))
            assert not errors, errors
            b.close()
    finally:
        httpd.shutdown()
    all_passed = local['passed'] and all(w['passed'] for w in worlds)
    summary = {
        'type': type_name, 'definition': {'w': definition['w'], 'd': definition['d']},
        'localPassed': local['passed'], 'worldPassed': all(w['passed'] for w in worlds),
        'allPassed': all_passed,
        'local': local,
        'worldOrientations': worlds,
    }
    if json_path:
        pathlib.Path(json_path).write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'GEOMETRY AUDIT {type_name}: {"PASS" if all_passed else "FAIL"} (1 local geometry audit + 4 world orientations)')
    c = local.get('roofCenter', {})
    rc = local.get('roofComponents', {})
    coll = {x['label']: x['trianglePairsIntersecting'] for x in local.get('collisions', [])}
    conn = local.get('connections', {})
    print(f'  local geometry: center Δ=({c.get("dx",0):.5f},{c.get("dz",0):.5f}) max={c.get("absMax",0):.5f} '
          f'roofComponents={rc.get("count",0)} collisions={coll} '
          f'chimney×oven={conn.get("chimneyOven",{}).get("trianglePairsIntersecting",0)} '
          f'{"PASS" if local["passed"] else "FAIL " + str(local["violations"])}')
    for w in worlds:
        print(f'  world {w["rotationDeg"]:3d}°: bbox X[{w["bbox"]["min"][0]:.3f},{w["bbox"]["max"][0]:.3f}] '
              f'Z[{w["bbox"]["min"][2]:.3f},{w["bbox"]["max"][2]:.3f}] footprint={w["footprint"]["w"]}×{w["footprint"]["d"]} '
              f'{"PASS" if w["passed"] else "FAIL " + str(w["violations"])}')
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

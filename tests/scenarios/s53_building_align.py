"""S53: 建筑视觉网格中心与占地格质心对齐（原 tests/check_align.py 的浏览器契约）。"""
from audit import check, open_game, launch

JS = r"""
() => {
  const F = window.__frost;
  F.gameSpeed = 0;
  const out = [];
  function measure(b, note) {
    const cells = F.footprintCells(b.type, b.x, b.z, b.rot).filter(Boolean);
    const cx = cells.reduce((s, t) => s + t.wx, 0) / cells.length;
    const cz = cells.reduce((s, t) => s + t.wz, 0) / cells.length;
    const dx = +(b.mesh.position.x - cx).toFixed(3), dz = +(b.mesh.position.z - cz).toFixed(3);
    let sdx = null, sdz = null;
    if (b.site) { sdx = +(b.site.position.x - cx).toFixed(3); sdz = +(b.site.position.z - cz).toFixed(3); }
    return { type: b.type, x: b.x, z: b.z, rot: b.rot, n: cells.length, dx, dz, sdx, sdz, note: note || '' };
  }
  for (const b of F.buildings) out.push(measure(b, 'starter'));
  for (const type of ['farm', 'house', 'watch', 'lumber']) {
    F.resources.wood = 999; F.resources.stone = 999;
    let placed = null;
    outer: for (let rot = 0; rot < 4 && !placed; rot++) {
      for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) {
        if (F.canPlace(type, x, z, rot)) { if (F.placeBuilding(type, x, z, rot, true)) { placed = F.buildings[F.buildings.length - 1]; break outer; } }
      }
    }
    if (!placed) { out.push({ type, skipped: true }); continue; }
    out.push(measure(placed, 'placed'));
    F.inspect(placed);
    for (let i = 0; i < 4; i++) {
      document.getElementById('rotateInspect').click();
      out.push(measure(placed, 'after rotate click ' + (i + 1)));
    }
  }
  return out;
}
"""


def scenario(pw, url):
    print("\n=== S53 building mesh alignment on occupied tiles ===")
    b, ctx = launch(pw, 1280, 800)
    page, errs, _ = open_game(ctx, url)
    page.wait_for_timeout(500)
    rows = page.evaluate(JS)
    for i, r in enumerate(rows, 1):
        if r.get("skipped"):
            check(f"S53.{i} skipped placement {r.get('type')}", False, r)
            continue
        ok = abs(r["dx"]) < 0.01 and abs(r["dz"]) < 0.01 and (r["sdx"] is None or (abs(r["sdx"]) < 0.01 and abs(r["sdz"]) < 0.01))
        check(f"S53.{i} {r['type']} {r['note']} mesh centred (dx={r['dx']}, dz={r['dz']})", ok, r)
    check("S53.pageerrors no page errors during placement/rotation alignment audit", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

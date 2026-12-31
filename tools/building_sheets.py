#!/usr/bin/env python3
"""建筑资产批量生产工具（复用独立预览器 building-viewer.html）。

用法（先运行 node tools/build-viewer.mjs 生成页面）：
  python3 tools/building_sheets.py sheet out.png [--types all|house,mill,...] [--season spring] [--rot 0] [--progress 1] [--cell 360x280] [--cols 4] [--transparent] [--include-variants]
  python3 tools/building_sheets.py variants house out.png   # 同一建筑的全部已登记变体对比
  python3 tools/building_sheets.py export out_dir [--types ...] [--season ...] [--rot ...] [--progress ...] [--baseline old_dir]

说明：
- 所有图片都由页面 __viewer.exportPNG() 以透明底导出，再在 Pillow 里排版/加底色，因此同一参数重复生成字节一致。
- export 会写 manifest.json（每张图的 sha256、三角形数、网格数、绘制调用数）；--baseline 给出旧目录时逐图比对哈希，有差异退出码 1。
- --transparent 仅影响 sheet 排版底色（透明 PNG），单张导出始终带 alpha。
"""
import argparse, base64, hashlib, io, json, pathlib, sys
from PIL import Image, ImageDraw, ImageFont

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "tests"))
from building_viewer import serve_viewer, open_viewer  # noqa: E402
from harness import launch  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

FONT_CANDIDATES = [
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
SEASONS = ("spring", "summer", "autumn", "winter")


def _font(size):
    for p in FONT_CANDIDATES:
        try:
            return ImageFont.truetype(p, size)
        except Exception:
            pass
    return ImageFont.load_default()


def _viewer_html():
    html = ROOT / "building-viewer.html"
    if not html.is_file():
        sys.exit("FATAL: building-viewer.html 不存在，先运行 node tools/build-viewer.mjs")
    return html


def _parse_types(page, types_arg):
    all_types = page.evaluate("() => window.__viewer.types")
    if not types_arg or types_arg == "all":
        return all_types, all_types
    wanted = [t.strip() for t in types_arg.split(",") if t.strip()]
    unknown = [t for t in wanted if t not in all_types]
    if unknown:
        sys.exit(f"未知建筑类型：{unknown}（可用：{all_types}）")
    return wanted, all_types


def _capture(page, type_, variant, season, rot, progress, transparent=False):
    opts = {"type": type_, "variant": variant or "", "rot": int(rot), "progress": progress, "season": season}
    page.evaluate("(o) => window.__viewer.set(o, true)", opts)
    page.wait_for_timeout(40)
    st = page.evaluate("() => window.__viewer.getState()")
    label = page.evaluate("""() => {
      const t = document.querySelector('#selType option:checked');
      const v = document.querySelector('#selVariant option:checked');
      return {type: t ? t.textContent : '', variant: v ? v.textContent : ''};
    }""")
    data_url = page.evaluate("() => window.__viewer.exportPNG()")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    return raw, st, label


def _hex(b):
    return hashlib.sha256(b).hexdigest()


def _compose(cells, cols, cell_w, cell_h, title, transparent, labelsize=20):
    label_h = 42
    pad = 16
    title_h = 46 if title else 0
    rows = (len(cells) + cols - 1) // cols
    W = pad + cols * (cell_w + pad)
    H = title_h + pad + rows * (cell_h + label_h + pad)
    bg = (0, 0, 0, 0) if transparent else (24, 26, 30, 255)
    sheet = Image.new("RGBA", (W, H), bg)
    draw = ImageDraw.Draw(sheet)
    f_title, f_label = _font(24), _font(labelsize)
    if title:
        draw.text((pad, 12), title, font=f_title, fill=(240, 240, 240, 255))
    for i, (png_bytes, label) in enumerate(cells):
        r, c = divmod(i, cols)
        x = pad + c * (cell_w + pad)
        y = title_h + pad + r * (cell_h + label_h + pad)
        im = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        if im.size != (cell_w, cell_h):
            # 等比例 contain：绝不拉伸改宽高比；剩余空间留给底色
            scale = min(cell_w / im.width, cell_h / im.height)
            nw, nh = max(1, round(im.width * scale)), max(1, round(im.height * scale))
            im = im.resize((nw, nh), Image.LANCZOS)
            dx, dy = (cell_w - nw) // 2, (cell_h - nh) // 2
        else:
            dx = dy = 0
        sheet.alpha_composite(im, (x + dx, y + dy))
        draw.text((x + 4, y + cell_h + 6), label, font=f_label, fill=(225, 228, 232, 255) if not transparent else (30, 30, 30, 255))
    return sheet


def cmd_sheet(args):
    html = _viewer_html()
    httpd, url = serve_viewer(html)
    with sync_playwright() as pw:
        w, h = args.cell
        b, ctx = launch(pw, w, h)
        page, errors = open_viewer(ctx, url + "?ui=0", w, h)
        page.evaluate("() => { window.__viewer.set({ui:0}, true); }")
        types, all_types = _parse_types(page, args.types)
        cells = []
        for t in types:
            variants = [] if args.include_variants else [""]
            if args.include_variants:
                variants = [""] + [v["key"] for v in page.evaluate("(t) => window.__viewer.variants(t)", t)]
            for v in variants:
                raw, st, label = _capture(page, t, v, args.season, args.rot, args.progress)
                name = t + (f" · {label['variant']}" if v else "")
                cells.append((raw, f"{name}  [{st['stats']['triangles']} tri]"))
                print(f"  {name:22s} tris={st['stats']['triangles']:6d} sha={_hex(raw)[:12]}")
        title = args.title or f"Frosthold 建筑联系表 · {args.season} · rot {args.rot}"
        sheet = _compose(cells, args.cols, w, h, title, args.transparent)
        out = pathlib.Path(args.out); out.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(out)
        print(json.dumps({"out": str(out), "cells": len(cells), "types": len(types), "bytes": out.stat().st_size, "errors": errors}, ensure_ascii=False))
        b.close()
    httpd.shutdown()
    if errors: sys.exit(1)


def cmd_variants(args):
    html = _viewer_html()
    httpd, url = serve_viewer(html)
    with sync_playwright() as pw:
        w, h = args.cell
        b, ctx = launch(pw, w, h)
        page, errors = open_viewer(ctx, url + "?ui=0", w, h)
        variants = [""] + [v["key"] for v in page.evaluate("(t) => window.__viewer.variants(t)", args.type)]
        cells = []
        for v in variants:
            raw, st, label = _capture(page, args.type, v, args.season, args.rot, args.progress)
            name = f"{args.type} · {label['variant'] or '默认'}"
            cells.append((raw, f"{name}  [{st['stats']['triangles']} tri · {_hex(raw)[:8]}]"))
            print(f"  {name:22s} tris={st['stats']['triangles']:6d} sha={_hex(raw)[:12]}")
        title = args.title or f"变体对比 · {args.type} · {args.season} · rot {args.rot}"
        sheet = _compose(cells, len(cells), w, h, title, args.transparent)
        out = pathlib.Path(args.out); out.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(out)
        print(json.dumps({"out": str(out), "variants": variants[1:], "bytes": out.stat().st_size, "errors": errors}, ensure_ascii=False))
        b.close()
    httpd.shutdown()
    if errors: sys.exit(1)


def cmd_export(args):
    html = _viewer_html()
    httpd, url = serve_viewer(html)
    out_dir = pathlib.Path(args.out); out_dir.mkdir(parents=True, exist_ok=True)
    manifest = {"season": args.season, "rot": args.rot, "progress": args.progress, "files": {}}
    with sync_playwright() as pw:
        b, ctx = launch(pw, 900, 700)
        page, errors = open_viewer(ctx, url + "?ui=0")
        types, _ = _parse_types(page, args.types)
        for t in types:
            variants = [""] + ([v["key"] for v in page.evaluate("(t) => window.__viewer.variants(t)", t)] if args.include_variants else [])
            for v in variants:
                raw, st, _ = _capture(page, t, v, args.season, args.rot, args.progress)
                fn = t + (f"__{v}" if v else "") + ".png"
                (out_dir / fn).write_bytes(raw)
                manifest["files"][fn] = {
                    "type": t, "variant": v or None, "sha256": _hex(raw),
                    "triangles": st["stats"]["triangles"], "meshes": st["stats"]["meshes"], "calls": st["render"]["calls"],
                }
        b.close()
    httpd.shutdown()
    if errors: sys.exit(1)
    (out_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"exported {len(manifest['files'])} png → {out_dir}")
    if args.baseline:
        base_dir = pathlib.Path(args.baseline)
        bm_path = base_dir / "manifest.json"
        if not bm_path.is_file():
            sys.exit(f"baseline manifest 不存在：{bm_path}")
        bm = json.loads(bm_path.read_text(encoding="utf-8"))["files"]
        diffs, missing, extra = [], [], []
        for fn, info in manifest["files"].items():
            if fn not in bm: extra.append(fn); continue
            if bm[fn]["sha256"] != info["sha256"]: diffs.append(fn)
        for fn in bm:
            if fn not in manifest["files"]: missing.append(fn)
        for fn in diffs: print(f"  DIFF {fn}: {bm[fn]['sha256'][:12]} → {manifest['files'][fn]['sha256'][:12]}")
        for fn in missing: print(f"  MISSING {fn}")
        for fn in extra: print(f"  NEW {fn}")
        same = len(manifest["files"]) - len(diffs) - len(extra)
        print(f"baseline compare: {same} 相同 / {len(diffs)} 不同 / {len(missing)} 缺失 / {len(extra)} 新增")
        if diffs or missing: sys.exit(1)
    else:
        for fn, info in manifest["files"].items():
            print(f"  {fn:28s} sha={info['sha256'][:12]} tri={info['triangles']:6d}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)

    def common(p):
        p.add_argument("--season", default="spring", choices=SEASONS)
        p.add_argument("--rot", type=int, default=0)
        p.add_argument("--progress", type=float, default=1.0)
        p.add_argument("--cell", default="360x280")
        p.add_argument("--transparent", action="store_true")
        p.add_argument("--title", default="")

    p = sub.add_parser("sheet"); p.add_argument("out"); common(p)
    p.add_argument("--types", default="all"); p.add_argument("--cols", type=int, default=4); p.add_argument("--include-variants", action="store_true")
    p = sub.add_parser("variants"); p.add_argument("type"); p.add_argument("out"); common(p)
    p = sub.add_parser("export"); p.add_argument("out"); common(p)
    p.add_argument("--types", default="all"); p.add_argument("--include-variants", action="store_true"); p.add_argument("--baseline", default="")
    a = ap.parse_args()
    a.cell = tuple(int(x) for x in a.cell.lower().split("x"))
    {"sheet": cmd_sheet, "variants": cmd_variants, "export": cmd_export}[a.cmd](a)

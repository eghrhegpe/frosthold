#!/usr/bin/env python3
"""building_sheets.py 图像比例回归测试。

两类检查：
1) _compose 的 contain 缩放：给 580x400 源图（内含 2:1 实心矩形）排进 360x280 格，
   排版后主体宽高比必须仍为 2:1（直接 resize 会变成 580/400→360/280 压扁）。
2) 预览器导出尺寸：sheet/variants 的浏览器视口必须等于 --cell，导出的源 PNG 尺寸与 cell 完全一致。
"""
import io, pathlib, sys, tempfile
from PIL import Image, ImageDraw

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(HERE))
import building_sheets as bs  # noqa: E402


def test_compose_keeps_aspect():
    src = Image.new("RGBA", (580, 400), (0, 0, 0, 0))
    d = ImageDraw.Draw(src)
    d.rectangle((190, 150, 389, 249), fill=(255, 0, 0, 255))  # 200x100 → 2:1
    buf = io.BytesIO(); src.save(buf, "PNG")
    sheet = bs._compose([(buf.getvalue(), "ratio")], 1, 360, 280, "", True)
    # 只取第一格区域（不含下方标签）
    cell = sheet.crop((16, 16, 16 + 360, 16 + 280))
    alpha = cell.split()[3].point(lambda a: 255 if a > 128 else 0)
    bbox = alpha.getbbox()
    assert bbox is not None, "找不到主体像素"
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    ratio = w / h
    assert abs(ratio - 2.0) < 0.04, f"主体比例失真：bbox={bbox} ratio={ratio:.3f}"
    # 源图整体按 min(360/580, 280/400)=0.6207 缩放：200x100 矩形应约 124x62
    assert abs(w - 124) <= 2 and abs(h - 62) <= 2, f"contain 缩放尺寸异常：{(w, h)}"
    print(f"PASS compose contains aspect: bbox={(w, h)} ratio={ratio:.3f}")


def test_viewer_export_size_and_sheet():
    html = bs._viewer_html()
    httpd, url = bs.serve_viewer(html)
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            w, h = 320, 240
            b, ctx = bs.launch(pw, w, h)
            page, errors = bs.open_viewer(ctx, url + "?ui=0", w, h)
            raw, st, _ = bs._capture(page, "house", "", "spring", 0, 1.0)
            im = Image.open(io.BytesIO(raw))
            assert im.size == (w, h), f"导出尺寸 {im.size} != cell {(w, h)}"
            assert not errors, errors
            b.close()
    finally:
        httpd.shutdown()
    print(f"PASS viewer export size == cell {(w, h)}")

    # 走完整 CLI：联系表 + 变体对比，输出尺寸正确、无报错
    out = pathlib.Path(tempfile.mkdtemp(prefix="sheets_test_"))
    rc = bs.main if hasattr(bs, "main") else None
    import subprocess
    for cmd in (
        [sys.executable, str(ROOT / "tools/building_sheets.py"), "sheet", str(out / "sheet.png"), "--types", "house,mill", "--cell", "320x240", "--cols", "2"],
        [sys.executable, str(ROOT / "tools/building_sheets.py"), "variants", "house", str(out / "variants.png"), "--cell", "320x240"],
    ):
        r = subprocess.run(cmd, capture_output=True, text=True)
        assert r.returncode == 0, r.stdout + r.stderr
    sh = Image.open(out / "sheet.png")
    # pad=16：2 列 ×(320+16)+16 = 688；标题 46 + pad16 + 一行(240+42+16)=360 → 360
    assert sh.size == (688, 360), f"sheet 尺寸异常 {sh.size}"
    vv = Image.open(out / "variants.png")
    # 2 个变体：pad16 + 2*(320+16)=688；标题 46+pad16+(240+42+16)=360 → 360
    assert vv.size == (688, 360), f"variants 尺寸异常 {vv.size}"
    print("PASS CLI sheet/variants output sizes")


if __name__ == "__main__":
    test_compose_keeps_aspect()
    test_viewer_export_size_and_sheet()
    print("BUILDING SHEETS TESTS: PASS")

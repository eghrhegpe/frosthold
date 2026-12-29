# -*- coding: utf-8 -*-
"""
scan-c-decode-docs.py — 只读解码 Banished 安装目录的中文 txt/ini 文档。
尝试 utf-8-sig / gb18030 / utf-16，把原文汇总写到 part-c-docs-decoded.txt。
不修改安装目录。
"""
import pathlib, datetime, sys

ROOT = pathlib.Path(r'C:\Program Files (x86)\Banished')
TARGETS = [
    ROOT / '更新说明.txt',
    ROOT / '使用说明.doc',  # 二进制 OLE，仅做字符串提取尝试
    ROOT / '运行库' / '更新日志.txt',
    ROOT / '运行库' / '技术文档.txt',
    ROOT / '运行库' / '使用说明.txt',
    ROOT / '运行库' / '常见问题解答.txt',
    ROOT / '运行库' / '致Windows XP用户.txt',
    ROOT / '运行库' / 'Settings.ini',
    ROOT / '运行库' / 'log.dat',
]

def decode_best(raw: bytes):
    for enc in ('utf-8-sig', 'gb18030', 'utf-16', 'latin-1'):
        try:
            txt = raw.decode(enc)
            # 简单质量判断：替换字符少、中文/可读比例高
            bad = txt.count('\ufffd')
            if bad == 0 or enc in ('gb18030', 'utf-8-sig'):
                return txt, enc
        except UnicodeDecodeError:
            continue
    return raw.decode('gb18030', 'replace'), 'gb18030-replace'

def extract_ole_strings(raw: bytes):
    """对 .doc (OLE) 提取 UTF-16LE 与 GBK 连续可读片段（仅取证用）。"""
    import re
    out = []
    for enc in ('utf-16-le', 'gb18030'):
        try:
            txt = raw.decode(enc, 'ignore')
        except Exception:
            continue
        runs = re.findall(r'[\u4e00-\u9fff\u3000-\u303f\uff00-\uffefA-Za-z0-9_ \.\:\-\(\)（）/、，。；：！？\n\r]{4,}', txt)
        out.append((enc, runs))
    return out

def main():
    lines = [f'# Banished 文档解码汇总  生成于 {datetime.datetime.now():%Y-%m-%d %H:%M:%S}', '']
    for p in TARGETS:
        lines.append('=' * 80)
        lines.append(f'## {p.relative_to(ROOT)}  ({p.stat().st_size} bytes)')
        if not p.exists():
            lines.append('[缺失]')
            continue
        raw = p.read_bytes()
        if p.suffix.lower() == '.doc':
            lines.append('[.doc 为 OLE 复合文档，以下为字符串提取（可能乱码/截断）]')
            for enc, runs in extract_ole_strings(raw):
                lines.append(f'--- 提取编码 {enc}，{len(runs)} 段 ---')
                for r in runs[:200]:
                    r = r.strip()
                    if r:
                        lines.append(r)
            continue
        txt, enc = decode_best(raw)
        lines.append(f'[解码编码: {enc}]')
        lines.append(txt)
        lines.append('')

    out = pathlib.Path(__file__).parent / 'part-c-docs-decoded.txt'
    out.write_text('\n'.join(lines), encoding='utf-8')
    print(f'saved {out} ({out.stat().st_size} bytes)')

if __name__ == '__main__':
    main()

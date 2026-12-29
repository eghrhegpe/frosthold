# -*- coding: utf-8 -*-
"""
scan-c-inspect.py — Banished 包格式取证（只读）
用法:
  python scan-c-inspect.py <file> [bytes]
输出文件头部 hex+ascii（默认前 768 字节），并在头部范围内统计可打印 ASCII 串。
"""
import sys, re, pathlib

def hexdump(data: bytes, base: int = 0) -> str:
    lines = []
    for i in range(0, len(data), 16):
        chunk = data[i:i+16]
        hexs = ' '.join(f'{b:02X}' for b in chunk)
        asc = ''.join(chr(b) if 32 <= b < 127 else '.' for b in chunk)
        lines.append(f'{base+i:08X}  {hexs:<47}  {asc}')
    return '\n'.join(lines)

def main():
    path = pathlib.Path(sys.argv[1])
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 768
    with open(path, 'rb') as f:
        data = f.read(n)
    print(f'== {path.name} size={path.stat().st_size} ==')
    print(hexdump(data))
    print('\n-- ASCII runs >=5 in head --')
    for m in re.finditer(rb'[\x20-\x7e]{5,}', data):
        print(f'{m.start():06X}  {m.group().decode("ascii", "replace")}')

if __name__ == '__main__':
    main()

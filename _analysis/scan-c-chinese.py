# -*- coding: utf-8 -*-
"""
scan-c-chinese.py — 从指定包中提取连续 UTF-8 中文片段（只读流式），去重导出。
用法: python scan-c-chinese.py <file> [max_runs]
输出: 控制台 + part-c-chinese-samples-<name>.txt
"""
import sys, re, pathlib, collections

CJK_RUN = re.compile(rb'(?:[\xE4-\xE9][\x80-\xBF]{2}){2,}')

def main():
    p = pathlib.Path(sys.argv[1])
    maxruns = int(sys.argv[2]) if len(sys.argv) > 2 else 400
    seen = collections.OrderedDict()
    total = 0
    chunk = 8*1024*1024
    overlap = 64
    with open(p, 'rb') as f:
        carry = b''
        while True:
            data = f.read(chunk)
            if not data:
                break
            buf = carry + data
            for m in CJK_RUN.finditer(buf):
                total += 1
                try:
                    s = m.group(0).decode('utf-8')
                except UnicodeDecodeError:
                    continue
                s = s.strip()
                if len(s) >= 2 and s not in seen:
                    seen[s] = seen.get(s, 0) + 1
            carry = buf[-overlap:]
            if len(seen) >= maxruns:
                break
    out = pathlib.Path(__file__).parent / f'part-c-chinese-samples-{p.stem}.txt'
    lines = [f'# {p.name}  UTF-8 连续中文片段（去重前 {len(seen)} 条；原始匹配 {total} 次）', '']
    for s, c in list(seen.items())[:maxruns]:
        lines.append(f'{s}\t(×{c})')
    out.write_text('\n'.join(lines), encoding='utf-8')
    print(f'total_runs={total} unique={len(seen)} saved={out}')
    for s in list(seen)[:80]:
        print(' ', s)

if __name__ == '__main__':
    main()

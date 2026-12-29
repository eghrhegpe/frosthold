# -*- coding: utf-8 -*-
"""
scan-c-textprobe.py — 定向文本取证（只读流式）
- 对指定文件统计中文关键词在 UTF-8 / GB18030 / UTF-16LE 下的字节命中，并给上下文。
- 统计 Map/地图/save 相关明文片段。
用法: python scan-c-textprobe.py <file> [<file> ...]
"""
import sys, re, pathlib

WORDS = ['建筑','资源','木材','食物','市场','学校','医院','仓库','贸易','地图','存档',
         '伐木','采集','猎人','农民','铁匠','裁缝','医院','教堂','水井','小麦','土豆','玉米']

def variants(w):
    return {
        'utf8': w.encode('utf-8'),
        'gbk': w.encode('gb18030'),
        'u16': w.encode('utf-16-le'),
    }

def ctx(buf, i, n=60, enc='ascii'):
    s=max(0,i-n); e=min(len(buf), i+n)
    raw=buf[s:e]
    if enc=='u16':
        return raw.decode('utf-16-le','replace')
    if enc=='gbk':
        return raw.decode('gb18030','replace')
    return ''.join(chr(b) if 32<=b<127 else '.' for b in raw)

def scan(p):
    size=p.stat().st_size
    counts={w:{k:0 for k in ('utf8','gbk','u16')} for w in WORDS}
    samples={}
    map_hits=[]
    sav_hits=[]
    chunk=8*1024*1024; overlap=256
    with open(p,'rb') as f:
        carry=b''; base=0
        while True:
            data=f.read(chunk)
            if not data: break
            buf=carry+data
            for w in WORDS:
                for enc,b in variants(w).items():
                    c=buf.count(b)
                    if c:
                        counts[w][enc]+=c
                        if w not in samples or len(samples[w])<2:
                            i=buf.find(b)
                            samples.setdefault(w,[]).append(
                                {'enc':enc,'off':base+i,'ctx':ctx(buf,i,50,enc)})
            # 地图/存档明文
            for m in re.finditer(rb'[A-Za-z0-9_ \\.\-]{0,60}(?:Map|Maps|Save|Saves|Scenario)[A-Za-z0-9_ \\.\-]{0,80}', buf):
                s=m.group(0)
                if len(map_hits)<30 and b'\\' in s or b'.' in s:
                    map_hits.append(s.decode('ascii','replace'))
            for m in re.finditer(rb'[A-Za-z0-9_ \\.\-]{0,80}\.sav', buf):
                if len(sav_hits)<10:
                    sav_hits.append(m.group(0).decode('ascii','replace'))
            base+=len(data)
            carry=buf[-overlap:]
    return size, counts, samples, sorted(set(map_hits))[:30], sorted(set(sav_hits))[:10]

for arg in sys.argv[1:]:
    p=pathlib.Path(arg)
    size,counts,samples,maps,savs=scan(p)
    print('='*70)
    print(p.name, f'{size/1048576:.1f}MB')
    nz={w:c for w,c in counts.items() if any(c.values())}
    print('中文词命中:', nz if nz else '无（UTF8/GBK/UTF16LE 均为 0）')
    for w,ss in samples.items():
        for s in ss[:1]:
            print(f'  [{w}/{s["enc"]}@{s["off"]}] {s["ctx"][:120]!r}')
    print(' Map类片段:', maps[:15])
    print(' .sav片段:', savs)

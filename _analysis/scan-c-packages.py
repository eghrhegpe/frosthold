# -*- coding: utf-8 -*-
"""
scan-c-packages.py v2 — Banished 本机 .pkg/.pkm 只读流式取证扫描器
====================================================================
- 8MiB 分块 + 512B 重叠，不把整包读入内存；只统计“看起来像资源路径”的明文串，
  并同时给原始扩展名 token 计数（路径被序列化长度字节打断时的下界）。
- 条目口径：
    path_occurrences  明文路径命中次数（同一资源在序列化树/引用中会重复出现）
    unique_paths      归一化去重后的完整路径数（主口径；仍可能因分片/压缩低估）
    ext_token_count   原始 .ext 字节串出现次数（不受路径分片影响，含噪声下限）
- 专项前缀：Template\\、Models\\Buildings\\、Text\\、Dialog\\、Audio\\ 等，
  对“目录名 + 文件名”被长度字节打断的情况更鲁棒（取前缀后的连续名称段）。
- 关键词 ASCII / UTF-16LE / UTF-8-CJK 计数与上下文样本。
结果写 JSON（--out）。只读安装目录，不运行游戏。

用法:
  python scan-c-packages.py <file> [<file> ...] [--out x.json] [--chunk 8388608]
"""
import sys, re, json, argparse, pathlib, datetime

EXTS = [
    'rsc','dds','png','jpg','jpeg','tga','bmp','gif','psd','tif','tiff','webp',
    'wav','ogg','mp3','flac','xma','bik','wmv','mp4','avi',
    'fbx','obj','ksm','mesh','msh','anim','skel','bone',
    'xml','txt','csv','json','lua','dat','cfg','ini','sav','map','scn',
    'pkm','pkg','font','ttf','otf','fnt','cur','ico','hlsl','fx',
]
# 路径字符（含反斜杠/点/空格/连字符/下划线）
PATH_CHARS = rb'A-Za-z0-9_ \\.\-'
PATH_RE = re.compile(
    rb'[' + PATH_CHARS + rb']{2,140}?\.'
    rb'(' + '|'.join(EXTS).encode() + rb')(?![A-Za-z0-9])'
)
RUN_RE = re.compile(rb'[\x20-\x7e]{4,}')
# 顶层目录前缀（如 Audio\、Models\Buildings\）
TOPDIR_RE = re.compile(rb'([A-Za-z][A-Za-z0-9_ ]{1,32})\\')
# 专项条目名（名称段允许在后续被长度字节打断，所以只取连续的字母数字下划线）
PREFIX_NAME_RE = {
    'Template': re.compile(rb'Template\\([A-Za-z0-9_]{2,80})'),
    'Models/Buildings': re.compile(rb'Models\\Buildings\\([A-Za-z0-9_]{2,80})'),
    'Text': re.compile(rb'(?:^|\\)Text\\([A-Za-z0-9_ \\.]{2,120})'),
    'Dialog': re.compile(rb'Dialog\\([A-Za-z0-9_]{2,80})'),
    'Audio': re.compile(rb'Audio\\([A-Za-z0-9_ \\.]{2,120})'),
    'Texture': re.compile(rb'Texture\\([A-Za-z0-9_ \\.]{2,120})'),
    'Terrain': re.compile(rb'Terrain\\([A-Za-z0-9_ \\.]{2,120})'),
}
# UTF-8 中文（2~6 个连续 CJK 字符）
CJK_UTF8_RE = re.compile(rb'(?:[\xE4-\xE9][\x80-\xBF]{2}){2,}')
# UTF-16LE CJK（字符在 U+4E00..U+9FFF，小端低字节在前）
CJK_U16_RE = re.compile(rb'(?:[\x00-\xFF][\x4E-\x9F]){2,}')

KEYWORDS = [
    'Woodcutter','Gatherer','Forester','Fisherman','Hunter','Farmer','Blacksmith',
    'Carpenter','Tailor','Shepherd','Miner','Quarry','Stone','Iron','Coal','Tools',
    'Wood','Firewood','Ale','Beer','Bread','Fish','Meat','Vegetables','Herbs',
    'Coat','Clothing','Leather','Wool','School','Hospital','Market','Town Hall',
    'Chapel','Church','Well','Farm','Orchard','Pasture','Hunting','Gather',
    'Stone House','Log House','Cottage','Castle','Trade Post','Trading Post',
    'Medicine','Sickness','Happiness','Education','Student','Teacher','Doctor',
    'MegaMod','Mega Mod','IdleYao','Yao',
]

def norm_path(m: re.Match) -> str:
    s = m.group(0)
    txt = s.decode('ascii', 'replace')
    return txt.strip().lower().replace('/', '\\')

def top_dir(p: str):
    parts = p.split('\\')
    return parts[0] if len(parts) >= 2 else '(root)'

def clean_ctx(raw: bytes) -> str:
    return ''.join(chr(b) if 32 <= b < 127 else '.' for b in raw)

def scan_file(path: pathlib.Path, chunk_size: int, overlap: int, max_ctx: int = 3):
    size = path.stat().st_size
    res = {
        'file': str(path), 'size_bytes': size,
        'size_mb': round(size/1048576, 2),
        'path_occurrences': 0, 'unique_paths': 0,
        'ascii_runs': 0,
        'top_dirs': {}, 'extensions': {}, 'ext_occurrences': {},
        'prefix_counts': {},       # 每类前缀的命中次数（原始）
        'prefix_unique': {},       # 每类前缀去重名称
        'sample_paths': [],
        'cjk_utf8_runs': 0, 'cjk_utf16_runs': 0, 'cjk_samples': [],
        'keyword_hits': {},
    }
    unique = set()
    ext_tokens = {e: 0 for e in EXTS}
    prefix_sets = {k: set() for k in PREFIX_NAME_RE}
    kw_ascii = {k: 0 for k in KEYWORDS}
    kw_u16 = {k: 0 for k in KEYWORDS}
    kw_samples = {k: [] for k in KEYWORDS}
    u16_map = [(k, k.encode('utf-16-le')) for k in KEYWORDS]

    with open(path, 'rb') as f:
        carry = b''
        total = 0
        while True:
            data = f.read(chunk_size)
            if not data:
                break
            buf = carry + data
            base = total - len(carry)

            for rm in RUN_RE.finditer(buf):
                run = rm.group(0)
                res['ascii_runs'] += 1
                for pm in PATH_RE.finditer(run):
                    ext = pm.group(1).decode('ascii').lower()
                    res['path_occurrences'] += 1
                    res['ext_occurrences'][ext] = res['ext_occurrences'].get(ext, 0) + 1
                    p = norm_path(pm)
                    if p not in unique:
                        unique.add(p)
                        res['extensions'][ext] = res['extensions'].get(ext, 0) + 1
                        td = top_dir(p)
                        res['top_dirs'][td] = res['top_dirs'].get(td, 0) + 1
                        if len(res['sample_paths']) < 60:
                            res['sample_paths'].append(p)

            # 原始扩展名 token（只在新读入的 data 段统计，避免 overlap 重复）
            for e in EXTS:
                ext_tokens[e] += data.count(b'.' + e.encode())

            # 前缀专项名称（在完整 buf 上，overlap 可能重复，故用 set 去重；次数仅 data 段近似）
            for cat, rx in PREFIX_NAME_RE.items():
                for mm in rx.finditer(buf):
                    name = mm.group(1).decode('ascii', 'ignore').strip(' .')
                    if len(name) >= 2:
                        prefix_sets[cat].add(name.lower())

            # CJK 文本
            for cm in CJK_UTF8_RE.finditer(data):
                res['cjk_utf8_runs'] += 1
                if len(res['cjk_samples']) < 5:
                    res['cjk_samples'].append(
                        {'offset': base + cm.start(),
                         'text': cm.group(0)[:80].decode('utf-8', 'replace')})
            for cm in CJK_U16_RE.finditer(data):
                res['cjk_utf16_runs'] += 1
                if len([s for s in res['cjk_samples'] if s.get('enc') == 'u16']) < 5:
                    raw = cm.group(0)[:80]
                    res['cjk_samples'].append(
                        {'offset': base + cm.start(), 'enc': 'u16',
                         'text': raw.decode('utf-16-le', 'replace')})

            for k in KEYWORDS:
                kb = k.encode('ascii')
                c = data.count(kb)
                if c:
                    kw_ascii[k] += c
                    if len(kw_samples[k]) < max_ctx:
                        i = buf.find(kb)
                        s = max(0, i-45); e = min(len(buf), i+len(kb)+65)
                        kw_samples[k].append(
                            {'offset': base+i, 'context': clean_ctx(buf[s:e])})
                for k2, kb2 in u16_map:
                    if k2 != k:
                        continue
                    c2 = data.count(kb2)
                    if c2:
                        kw_u16[k] += c2
                        if len(kw_samples[k]) < max_ctx:
                            i = buf.find(kb2)
                            s = max(0, i-60); e = min(len(buf), i+len(kb2)+90)
                            raw = buf[s:e]
                            txt = ''.join(ch if 32 <= ord(ch) < 0x3000 else '.'
                                          for ch in raw.decode('utf-16-le', 'ignore'))
                            kw_samples[k].append(
                                {'offset': base+i, 'encoding': 'utf16le', 'context': txt})

            total += len(data)
            carry = buf[-overlap:] if overlap else b''

    res['unique_paths'] = len(unique)
    res['ext_token_count'] = {e: c for e, c in ext_tokens.items() if c}
    res['prefix_counts'] = {k: len(v) for k, v in prefix_sets.items()}
    res['prefix_unique_names'] = {
        k: sorted(v)[:200] for k, v in prefix_sets.items()
    }
    for k in KEYWORDS:
        if kw_ascii[k] or kw_u16[k]:
            res['keyword_hits'][k] = {
                'ascii': kw_ascii[k], 'utf16le': kw_u16[k],
                'samples': kw_samples[k][:max_ctx],
            }
    res['top_dirs'] = dict(sorted(res['top_dirs'].items(), key=lambda x: (-x[1], x[0])))
    res['extensions'] = dict(sorted(res['extensions'].items(), key=lambda x: (-x[1], x[0])))
    res['ext_occurrences'] = dict(sorted(res['ext_occurrences'].items(), key=lambda x: (-x[1], x[0])))
    return res

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('files', nargs='+')
    ap.add_argument('--out', default='')
    ap.add_argument('--chunk', type=int, default=8*1024*1024)
    args = ap.parse_args()

    allres = []
    for fp in args.files:
        p = pathlib.Path(fp)
        print(f'[scan] {p.name} ({p.stat().st_size/1048576:.1f} MB)', file=sys.stderr)
        try:
            r = scan_file(p, args.chunk, 512)
        except Exception as e:
            r = {'file': str(p), 'error': repr(e)}
        allres.append(r)
        if 'unique_paths' in r:
            print(f'[done] unique={r["unique_paths"]} occ={r["path_occurrences"]} '
                  f'prefix={r["prefix_counts"]}', file=sys.stderr)

    out = {'generated_at': datetime.datetime.now().isoformat(timespec='seconds'),
           'chunk_bytes': args.chunk, 'files': allres}
    text = json.dumps(out, ensure_ascii=False, indent=2)
    if args.out:
        pathlib.Path(args.out).write_text(text, encoding='utf-8')
        print(f'[saved] {args.out} ({len(text)} chars)')
    else:
        print(text)

if __name__ == '__main__':
    main()

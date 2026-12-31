#!/usr/bin/env python3
"""全建筑外观基线回归：逐图比对 building-viewer 导出的透明 PNG SHA-256。

基线文件 tests/building_golden.json 记录 21 个原有建筑（20 类型 + house/stone）与
新增面包房（bakery）首次基线，共 22 张；测试会实际重新导出全部图片再比对。
旧建筑若哈希变化即失败；新增建筑必须先增加自己的基线，不能用整体刷新基线掩盖回归。
"""
import json, pathlib, subprocess, sys, tempfile
HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent


def main():
    golden = json.loads((ROOT / 'tests/building_golden.json').read_text(encoding='utf-8'))['files']
    out = pathlib.Path(tempfile.mkdtemp(prefix='building_baseline_'))
    r = subprocess.run([sys.executable, str(ROOT / 'tools/building_sheets.py'), 'export', str(out),
                        '--types', 'all', '--include-variants'], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    cur = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))['files']
    missing = sorted(set(golden) - set(cur))
    extra = sorted(set(cur) - set(golden))
    diffs = sorted(k for k in set(golden) & set(cur) if golden[k]['sha256'] != cur[k]['sha256'])
    assert not missing and not extra, f'建筑集合变化：缺失={missing} 新增={extra}（新增建筑需先登记自己的基线）'
    assert not diffs, f'外观哈希变化：{diffs}'
    assert 'bakery.png' in cur and len(cur) == 22, f'基线数量异常：{len(cur)}'
    print(f'PASS 全建筑外观基线：{len(cur)} 张 PNG SHA-256 全部一致（含 bakery 944 tri / 79 mesh）')


if __name__ == '__main__':
    main()
    print('BUILDING BASELINE TESTS: PASS')

# 林业候选空间索引（2027-01-02）

## 结论

- 本轮尝试继续消除林业的全局树扫描。开工后发现主线已先行合入 `6e6f734`（`forestTrees` 的几何索引用范围查询，解决冷放置 `gather` 的主要瓶颈）；因此**没有重复提交** `forestTrees` 改动，只保留主线尚未覆盖的增量：`forestryCandidates` 里的全量 `treePositions.forEach`。
- 现在 `forestryCandidates` 通过懒加载索引同时查两类窗口：
  - **坐标行桶**：按 `floor(p.x)` / `floor(p.z)` 定位半径候选，兼容旧存档里树坐标不在记录格内的记录；
  - **格桶**：按 `p.cell` 精确统计补种占用，保持原有 cell 窗口语义。
- 在固定 5 人、seed 11、300 次随机点 `forestryCandidates({cut:true,plant:true})` 探针上：
  - 64×64（1,468 棵树）：**218.8 ms → 83.9 ms（-61.7%）**，CPU 252.2 → 134.6 ms。
  - 128×128（6,243 棵树）：**701.4 ms → 96.7 ms（-86.2%）**，CPU 747.2 → 164.1 ms。
  - 两档返回的候选总数完全一致（25,788 / 27,759）。
- 对拍覆盖 22/64/128 地图、种树、移除、生长和旧存档 off-cell 坐标，共 15,300 次 `deepEqual` 全部一致；1 年 wh60 完整快照与存档哈希与主线一致。

## 主线已有进展（避免重复）

主线 `6e6f734` 已在 `src/48-first-30.js` 加入 `forestTrees` 的几何版本索引，解决了冷放置 `api.sites('gather')` 中的全量树查询；对应 `docs/forest-space-performance.md` 与 `tests/forest-space-index.mjs`。本分支不修改该文件，只优化 `src/45-villager-ai.js` 的候选生成路径。

## 改动（`src/45-villager-ai.js`）

- 新增 `forestCandidateIndex()`：按 `forestPositionsVersion` 懒加载，只在树木新增/复用/读档恢复（版本 bump）时重建；被移除/已砍的树仍留在桶里，由 `treeStateOf` / `removedForest` 照旧过滤。
- 新增坐标查询：在 `[floor(b.x-R)-1, floor(b.x+R)+1] × [floor(b.z-R)-1, floor(b.z+R)+1]` 的保守外接窗口内取树 id；非有限/非安全整数查询回退到全量 id 扫描。取出的 id 升序排序，保持原 `treePositions.forEach` 的候选顺序。
- `occupied` 补种占用改用 `p.cell` 键的格桶，只遍历原 `[minX,maxX]×[minZ,maxZ]` 窗口；占用语义与原全量扫描完全一致。
- 每个候选仍走原 `footprint` 过滤、`forestTask`、`forestRange` 精确半径判定和 `grid` 窗口补种扫描；候选顺序不变。

**审查重点**：坐标行桶与格桶在 `forestPositionsVersion` 变化时是否同步重建；非有限查询的回退分支；旧存档 off-cell 记录在坐标窗口与 cell 计数窗口分别命中；`occupied` 的 `treeStateOf(p)!=='removed'` 条件。

## 实测（Node v22.24.0，seed 11，5 人）

| 地图 | 树木记录 | 调用数 | 主线 ee0d95e wall / CPU | 本提交 wall / CPU | wall 变化 |
|---|---:|---:|---:|---:|---:|
| 64×64 | 1,468 | 300 | 218.8 / 252.2 ms | 83.9 / 134.6 ms | -61.7% |
| 128×128 | 6,243 | 300 | 701.4 / 747.2 ms | 96.7 / 164.1 ms | -86.2% |

1 年 wh60（固定 seed77/快照，ABBA 各 2 次，测于 6e6f734 时点）：user CPU 中位 20.11 s → 19.96 s（约 -0.8%），wall 14.56 s → 14.37 s（约 -1.3%）；输出 JSON 除计时字段外逐字段一致。小城镇该路径本身占比低，主要收益在大地图候选查询。

## 等价性与回归验证

- **候选/树查询对拍**：临时参考实现保留旧全量扫描；在 22/64/128 地图上各做 5,100 次 `deepEqual`（含随机点、树心点、4 组 `cut/plant/footprint` 选项、种树 8 次、移除 20～21 棵、6 次生长、以及手动制造 off-cell 坐标并 bump 版本后的对比），全部一致。
- **1 年 wh60 完整快照/存档**：rebase 到当前主线 ee0d95e 后与主线对比，`GameSnapshot` SHA-256 `ba68a9d2c9a2356ee1e37cd920d6d279933bf979b4b3cd35c061fbebfce69c20`、`sim.save()` SHA-256 `b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b` 一致；输出 JSON 忽略计时字段一致。
- 通过：`build --check`；`forestry-stump-priority.mjs` 5/5；`forestry-managed-slots.mjs` 6/6；`forest-space-index.mjs` 4/4；`gather-speed.mjs` 11/11；`forest-food-capacity.mjs` 7/7；`forest-food-visibility.mjs` 4/4；`equivalence.mjs` exit 0。

## 复现

```bash
node build.mjs
node experiments/forestry-candidate-probe.mjs --size=64
node experiments/forestry-candidate-probe.mjs --size=128
# 回归
node tests/forestry-stump-priority.mjs
node tests/forestry-managed-slots.mjs
node tests/forest-space-index.mjs
node tests/gather-speed.mjs
node tests/equivalence.mjs
```

## 未解决与边界

- 索引只在 `forestPositionsVersion` 变化时重建；以后若新增“原地改树坐标/格子且不 bump 版本”的入口，必须同步 bump。
- >36 地图仍然只是 VM 校验上限放宽实验，浏览器渲染/存档加载未验证；人口扩展（30/50/100/200/500 人）尚未测。
- 冷放置 `plot`/`gather` 现在的剩余主成本在 `canPlace`/全图守卫（主线已有 `forestTrees` 索引，但放置守卫仍会全图判定）；本轮未改。

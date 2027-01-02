# V2 经营策略实验记录（L3）

- **历史固定表复测，非当前增长基准**。当前入口：[阶段验收](staged-growth-checkpoints.md)。
- 运行方式：`node build.mjs && node experiments/challenge-strategy-eval.mjs --seeds=11`
- 结果：seed 11，pop 15，tools 0，dry 0，cold 0，lost 0，food 70.49，wood 79；`won=false`、`challenge=false`。
- 解释：旧固定行动计划在 V2 实体材料经济下未达成历史自给目标（工具未形成）；该实验默认只报告，不参与 core 通过率；传 `--strict` 才作为硬门禁。

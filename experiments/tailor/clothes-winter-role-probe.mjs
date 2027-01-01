// 裁缝铺成衣对冬季取暖/健康/户外劳动的作用研究（实验脚本，不修改生产规则/不修改构建产物）
// 运行：node build.mjs && node experiments/tailor/clothes-winter-role-probe.mjs [--out=...]
// 1) 真实冬季夹具（seed37 存档，冬季 89s）：clothes=0 vs clothes=人口（满覆盖）vs 零柴满覆盖，
//    量实际取暖柴耗、健康/幸福与温暖标记；
// 2) 源码事实核对：当前成衣唯一接线是冬季取暖柴耗倍率 1-k*coverage（k=0.30），
//    没有接入冬季户外劳动速度、寒冷健康掉血或额外取暖等级；
// 3) 汇总取暖收益与候选机制（户外劳动/寒冷健康）的量化边界，供后续设计而不改 k。
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { bootGame } from '../game-api.mjs';

const args = {}; for (const a of process.argv.slice(2)) { if (a.startsWith('--')) { const i = a.indexOf('='); args[a.slice(2, i < 0 ? undefined : i)] = i < 0 ? true : a.slice(i + 1); } }
const SEED = 37, DT = 0.05, WINTER_SECONDS = 89;
const r3 = v => Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;

function winterRun({ clothes, firewood }) {
  const { sim } = bootGame(SEED, { tutorial: false });
  sim.save();
  const raw = JSON.parse(sim.savedRaw);
  const pop = raw.villagers?.length || raw.population || 5;
  raw.seasonIndex = 3; raw.seasonTime = 0;
  raw.resources.firewood = firewood;
  raw.resources.clothes = clothes === 'pop' ? pop : clothes;
  raw.resources.health = 85; raw.resources.happiness = 85;
  raw.resources.food = 100000;
  if (raw.resources.foodTypes) for (const k of Object.keys(raw.resources.foodTypes)) raw.resources.foodTypes[k] = k === 'grain' ? 100000 : 0;
  const { sim: s, api } = bootGame(SEED, { tutorial: false, nativeRaw: JSON.stringify(raw) });
  const popNow = s.villagers.length;
  const stock = () => s.p2.housingHeat.stock();
  const fw0 = stock();
  const health0 = s.resources.health, happy0 = s.resources.happiness;
  // 只跑冬季 89s，避免跨到春季改变口径；用住房供暖总池（全村库存+住宅/议事厅本地柴垛）计实际柴耗。
  const ticks = Math.round(WINTER_SECONDS / DT);
  for (let i = 0; i < ticks; i++) s.stepWorld(DT);
  const target = s.p2.wellbeing.targets();
  return {
    pop: popNow, clothes: s.resources.clothes, firewoodPoolStart: r3(fw0), firewoodPoolEnd: r3(stock()),
    firewoodUsed: r3(fw0 - stock()),
    health: [health0, r3(s.resources.health)], happiness: [happy0, r3(s.resources.happiness)],
    warm: target?.warm ?? null, winter: target?.winter ?? null,
  };
}

// ---- 1) 真实冬季取暖实验 ----
const pop = (() => { const { sim } = bootGame(SEED, { tutorial: false }); return sim.villagers.length; })();
const arms = {
  bare: winterRun({ clothes: 0, firewood: 500 }),
  full: winterRun({ clothes: 'pop', firewood: 500 }),
  half: winterRun({ clothes: Math.floor(pop / 2), firewood: 500 }),
  bareNoFuel: winterRun({ clothes: 0, firewood: 0 }),
  fullNoFuel: winterRun({ clothes: 'pop', firewood: 0 }),
};
const savedFull = arms.bare.firewoodUsed - arms.full.firewoodUsed;
const expectedFull = arms.bare.firewoodUsed * 0.30;
assert.ok(Math.abs(arms.bare.firewoodUsed - arms.full.firewoodUsed * (1 / 0.7)) < 0.05, '满覆盖柴耗应为基础 70%');
assert.ok(savedFull > 0 && Math.abs(savedFull - expectedFull) < 0.15);
assert.equal(arms.bareNoFuel.warm, false);
assert.equal(arms.fullNoFuel.warm, false, '无柴时满覆盖衣物也不能把温暖标记变真');
assert.equal(arms.bare.health[1], arms.full.health[1], '衣物当前不改变冬季健康值');
assert.equal(arms.bareNoFuel.health[1], arms.fullNoFuel.health[1], '无柴时衣物也不改变健康值');
assert.equal(arms.bare.happiness[1], arms.full.happiness[1], '有柴时衣物不改变幸福值');

// ---- 2) 源码接线事实 ----
const root = path.resolve(import.meta.dirname, '..', '..');
const src = Object.fromEntries(['18-tailor.js', '50-world-step.js', '15-p2-wellbeing.js', '45-villager-ai.js', '49-economy.js'].map(f => [f, fs.readFileSync(path.join(root, 'src', f), 'utf8')]));
const k = Number((src['18-tailor.js'].match(/const\s+P2_CLOTHES_FUEL_K\s*=\s*([0-9.]+)/) || [])[1]);
assert.equal(k, 0.30);
const workIntervalBody = (src['15-p2-wellbeing.js'].match(/function p2WorkInterval\(\)\{[^}]*\}/) || [''])[0];
const winterMentions = ['45-villager-ai.js', '49-economy.js'].flatMap(f => src[f].split('\n').map((line, i) => ({ f, line: i + 1, text: line.trim() })).filter(x => /winter|seasonIndex/i.test(x.text)));
const laborClothesLines = ['45-villager-ai.js', '49-economy.js'].flatMap(f => src[f].split('\n').map((line, i) => ({f, line: i + 1, text: line.trim()})).filter(x => /clothes/i.test(x.text)));
// 唯一允许的经济模块衣物引用：裁缝铺生产停止条件（成衣已覆盖人口），不是劳动速度接线。
const nonTailorStopClothesLines = laborClothesLines.filter(x => !/b\.type==='tailor'.*tailorNeedsClothes\(\)/.test(x.text));
const wiring = {
  clothesFuelMult_refs: (src['50-world-step.js'].match(/housingHeatMultiplier\(\)/g) || []).length,
  villageLaborMentionsClothes: nonTailorStopClothesLines.length > 0,
  laborClothesLines,
  wellbeingUsesClothes: /clothes/i.test(src['15-p2-wellbeing.js']),
  workIntervalMentionsSeasonOrClothes: /winter|season|clothes/i.test(workIntervalBody),
  winterMentionsInLaborEconomy: winterMentions,
};
assert.equal(wiring.villageLaborMentionsClothes, false, '劳动/生产速度未接入成衣');
assert.equal(wiring.wellbeingUsesClothes, false, '健康/幸福公式未直接接入成衣');
assert.equal(wiring.workIntervalMentionsSeasonOrClothes, false, '工作间隔不区分季节/成衣（无冬季户外速度惩罚）');

// ---- 3) 量化边界 ----
const perPopWinter = pop * 90 * 0.012; // 冬季 90s 满柴基础消耗（与现有 clothes-impact-probe 同口径）
const tailorSrc = fs.readFileSync(new URL('../../src/18-tailor.js', import.meta.url), 'utf8');
const tailorWoodCost = Number((tailorSrc.match(/const P2_TAILOR_WOOD_COST=(\d+)/) || [])[1]);
assert.ok(Number.isFinite(tailorWoodCost), '能从源码读取裁缝木料造价');
const template = [
  { pop: 5, fullSaved: perPopWinter * k, woodEquiv: perPopWinter * k / 8 },
  { pop: 11, fullSaved: 11 * 90 * 0.012 * k, woodEquiv: 11 * 90 * 0.012 * k / 8 },
  { pop: 20, fullSaved: 20 * 90 * 0.012 * k, woodEquiv: 20 * 90 * 0.012 * k / 8 },
].map(r => ({ ...r, fullSaved: r3(r.fullSaved), woodEquiv: r3(r.woodEquiv), tailorPaybackYears: r3(tailorWoodCost / r.woodEquiv) }));
const report = {
  kind: 'tailor-clothes-winter-role-probe',
  seed: SEED, winterSecondsTested: WINTER_SECONDS,
  constants: { k, winterDrainPerPopSecond: 0.012, winterSeconds: 90, woodToFirewood: 8, tailorWoodCost },
  arms,
  savedFull: r3(savedFull),
  wiring,
  perWinterTable: template,
  notes: [
    '当前衣物唯一作用：冬季取暖柴耗乘数 1-k*coverage（k=0.30，coverage=clothes/pop 封顶1）。',
    '衣物不改变健康（仅营养/饥饿驱动）、不改变劳动速度、不影响无柴时的温暖标记（warm=false 仍为 false）。',
    `冬季只占一年 90/360 秒=25%；满覆盖每 11 人一年省 3.564 柴≈0.446 木，${tailorWoodCost} 木裁缝铺单靠节柴需约 ${r3(tailorWoodCost / (11 * 90 * 0.012 * k / 8))} 年回本（未计建造人工与制皮人工）。`,
    '寒冷户外劳动/健康机制当前不存在；若未来加入，应独立设计暴露模型，而不是继续调高 k 或把衣物硬接到现有健康公式。',
  ],
};
console.log(JSON.stringify(report, null, 2));
if (args.out) { const abs = path.resolve(args.out); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, JSON.stringify(report, null, 2)); console.log('WROTE', abs); }

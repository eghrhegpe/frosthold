// ===== R3 机制审议 D：福祉原因分解（只读诊断原型）=====
// 来源：_analysis/mech-r3-wellbeing.md（Q2 结论：反馈完善先做，机制改动待多 seed 标定）。
// 本文件只做派生展示：挂到 p2.pages.overviewLines，在总览「全村库存」行之后追加一个 .pageSection。
//   - 不新增 .statCard（S23.1 精确断言总览恰好 6 张卡）；
//   - 不改 src/15-p2-wellbeing.js 的任何常量、公式、阈值与漂移速度；
//   - 不写 resources、不写 localStorage、不新增存档字段（随 save 落盘的只有既有 resources）；
//   - 不调用 rnd()，不改变随机序列；
//   - 所有数值都来自 p2.wellbeing.targets()/nutritionCoverage()/mood() 的当前派生结果，
//     与 70-pages.js 健康/幸福卡片同源，卡片文案保持不变。
// 口径（以 15-p2-wellbeing.js 为准）：
//   健康目标 = clamp(40 + 60×营养满足率 − 断粮40, 0, 100)；营养满足率 = 四品类人均覆盖均值（τ=20s EMA）。
//   幸福目标 = clamp(70 + 温暖(非冬或有柴 +10 / 冬无柴 −25) + 工具(有 +5 / 无 −15) − 破门120s内20, 0, 100)。
//   后果：健康<50 阻断增长；健康≤25 每 40s 流失 1 人（至少留 1）；幸福<30 工作间隔 6→9s。
(function () {
  if (typeof p2 === 'undefined' || !p2 || !p2.pages || !Array.isArray(p2.pages.overviewLines)) return;

  const KIND_LABEL = { grain: '谷物', vegetable: '蔬菜', protein: '肉类', fruit: '水果' };
  const KIND_ORDER = ['grain', 'vegetable', 'protein', 'fruit'];
  const pct = (x) => Math.round((Number(x) || 0) * 100) + '%';

  p2.pages.overviewLines.push(function wellbeingDiagnosticLine() {
    let t, cov, mood;
    try {
      t = p2.wellbeing.targets();
      cov = p2.wellbeing.nutritionCoverage ? p2.wellbeing.nutritionCoverage() : null;
      mood = p2.wellbeing.mood();
    } catch (err) {
      return '福祉原因分解 · 暂时无法计算';
    }

    const healthNow = Math.round(resources.health ?? 85);
    const happyNow = Math.round(resources.happiness ?? 85);
    const hTarget = Math.round(t.health);
    const hpTarget = Math.round(t.happiness);

    const kinds = cov
      ? KIND_ORDER.map((k) => `${KIND_LABEL[k] || k}${pct(cov[k])}`).join('/')
      : '—';

    const healthFactors = [
      `营养满足 ${t.nutritionPct}%（${kinds}）`,
      t.starving ? '断粮 −40（食物为 0）' : (t.foodZero && t.famineGrace > 0 ? `断粮宽限剩余 ${Math.ceil(t.famineGrace)}s` : '断粮 −40 未触发'),
    ];

    const warmFactor = t.warm
      ? (t.winter ? '取暖 +10（冬季仍有柴）' : '温暖 +10（非冬季）')
      : '取暖 −25（冬季柴尽）';
    const toolFactor = t.hasTools ? '工具 +5' : '无工具 −15';
    const breachFactor = t.breach ? '破门 −20（120 秒内）' : '破门 −20 未触发';

    // 阈值后果（只读状态，不在这里执行任何增减员/改间隔逻辑）。
    const growthOk = resources.health >= 50;
    const declineWarn = resources.health <= 25;
    const consequence = [
      `增长门槛 ${growthOk ? '通过（健康≥50，另需住房与口粮）' : '阻断（健康<50）'}`,
      declineWarn ? '减员警戒（≤25，持续每 40 秒流失 1 人，至少留 1）' : '减员警戒未触发',
      mood.low
        ? `摸鱼中（幸福<30，工作间隔 ${mood.interval} 秒）`
        : `工作节奏正常（间隔 ${mood.interval} 秒）`,
    ].join('；');

    // 缺柴当前只作用于幸福目标；健康/减员公式没有温度项。仅在冬季柴尽时显示这条规则说明，避免常态噪声。
    const coldNote = (t.winter && !t.warm)
      ? '<br><span style="color:#f0b429">缺柴规则：当前仅把幸福的温暖项由 +10 改为 −25；健康与减员只由营养/断粮驱动，缺柴本身不直接扣健康或劳力。是否增加缺柴硬后果待多 seed 对照标定（R3-D，默认未启用）。</span>'
      : '';

    const body = `<span style="text-transform:none;letter-spacing:normal;line-height:1.7">`
      + `<b>福祉原因分解</b><br>`
      + `健康 ${healthNow} → 目标 ${hTarget}：${healthFactors.join('；')}<br>`
      + `幸福 ${happyNow} → 目标 ${hpTarget}：${[warmFactor, toolFactor, breachFactor].join('；')}<br>`
      + `后果：${consequence}`
      + coldNote
      + `</span>`;
    return overviewFoldHtml(
      'wellbeing-diagnostic',
      `福祉诊断 · 健康 ${healthNow} / 幸福 ${happyNow}`,
      body
    );
  });
})();

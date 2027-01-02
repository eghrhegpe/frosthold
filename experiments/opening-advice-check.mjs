// 开局发展建议定向验证（5 种子 × 360s，零库存正式开局）：
// 只通过公开 GameAPI + p2.buildAdvice（HUD 同一函数）驱动：免费营地可推荐/可建造、
// 春播窗口提示（缺口+前置+倒计时）、播种后提示消失、春播窗关闭后建议及时换挡。
// 用法：node experiments/opening-advice-check.mjs [--seeds=11,23,37,88,5] [--out=/tmp/x.json]
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';

const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const seeds = arg('seeds', '11,23,37,88,5').split(',').map(Number);
const outPath = arg('out', '');

function snapshotAdvice(sim, api) {
  const adv = sim.p2.buildAdvice.advice();
  const html = adv ? sim.p2.buildAdvice.hudHtml(adv) : '';
  const diag = api.observe().diagnostics.advice;
  return {
    t: +api.observe().time, type: adv?.type || null, id: adv?.id || null, title: adv?.title || '',
    affordable: !!adv?.affordable, shortage: adv?.shortage || '', prerequisite: adv?.prerequisite || '',
    hint: adv?.hint || '', springLeft: adv?.springLeft ?? null,
    buttonType: (/data-build-advice="([A-Za-z]+)"/.exec(html) || [])[1] || null,
    disabled: /data-build-advice="[A-Za-z]+" disabled/.test(html),
    action: adv?.action || null, diagTitle: diag?.title || null, diagLevel: diag?.level || null, diagId: diag?.id || null,
  };
}

function runSeed(seed, { withPlot }) {
  const { sim, api } = bootGame(seed, { tutorial: false });
  const problems = [];
  const events = [];
  let prevKey = '';
  const record = (tag, s) => {
    const key = [s.type, s.id, s.hint, s.shortage, s.disabled, s.diagTitle].join('|');
    if (key !== prevKey) { prevKey = key; events.push({ t: s.t, tag, ...s }); }
  };
  const t0 = snapshotAdvice(sim, api);
  const tutorial0 = api.tutorial.advice();
  if (!(t0.type === 'gather' && t0.id === 'free-camp' && t0.affordable && t0.buttonType === 'gather' && !t0.disabled))
    problems.push({ at: 't0', what: 't=0 应推荐免费采集营地且按钮可点', t0 });
  if (!(t0.diagId === 'free-camp' && t0.diagLevel === 'danger' && t0.action && t0.action.type === 'gather'))
    problems.push({ at: 't0', what: 't=0 诊断应与 HUD 同一瓶颈(free-camp → gather)', t0 });
  if (JSON.stringify(api.observe().diagnostics.advice) !== JSON.stringify(tutorial0))
    problems.push({ at: 't0', what: 'observe.diagnostics.advice 应等于 tutorial.advice' });

  let gatherOrder = null, gatherDoneAt = null, plotOrder = null, plotDoneAt = null, fellCount = 0, sowAt = null;
  let sawSpringPlot = null, sawPlotShortage = null, sawPlotAffordable = null, sawSowHint = null, sawHintClearedAfterSow = null;
  let adviceAfterSow = null, adviceAtSpringClose = null, hintAfterSpringClose = null, diagAfterSpringClose = null;
  let sawSpringPlotDiag = null, repeatPlotRecommendation = null, houseRepeat = null;
  let prevSeason = 0;
  for (let i = 0; i < 720; i++) { // 0.5s × 720 = 360s
    const adv = sim.p2.buildAdvice.advice();
    const s = snapshotAdvice(sim, api);
    record('tick', s);
    // 1) 免费营地
    if (!gatherOrder && adv && adv.id === 'free-camp' && adv.affordable) {
      const site = api.sites('gather', 1)[0];
      const r = api.execute({ type: 'build', building: 'gather', x: site[0], z: site[1], rot: site[2] });
      gatherOrder = { t: s.t, ok: r.ok, site: site.slice(0, 2) };
      if (!r.ok) problems.push({ at: s.t, what: '免费营地按建议无法下单', r, s });
    }
    if (gatherOrder && gatherDoneAt === null && sim.buildings.some(b => b.type === 'gather' && b.progress >= 1)) gatherDoneAt = s.t;
    // 2) 春播窗：耕地
    if (withPlot && gatherDoneAt !== null && !plotOrder) {
      if (adv && adv.id === 'spring-plot') {
        if (!sawSpringPlot) sawSpringPlot = { t: s.t, s };
        if (!adv.affordable) {
          if (!sawPlotShortage) sawPlotShortage = { t: s.t, s };
          // 缺木 → 前置行动：清障伐木一棵
          if (fellCount < 6) {
            const c = api.clearingSites('fell', 12)[0];
            if (c) { const r = api.execute({ type: 'clearCells', tool: 'fell', cells: [{ x: c.x, z: c.z }] }); if (r.ok) fellCount++; }
          }
        } else {
          if (!sawPlotAffordable) sawPlotAffordable = { t: s.t, s };
          const site = api.sites('plot', 1)[0];
          const r = api.execute({ type: 'build', building: 'plot', x: site[0], z: site[1], rot: site[2] });
          plotOrder = { t: s.t, ok: r.ok, site: site.slice(0, 2), woodAtOrder: api.observe().resources.wood };
          if (!r.ok) problems.push({ at: s.t, what: '耕地按建议无法下单', r, s });
        }
        if (adv && adv.id === 'spring-plot' && s.springLeft <= 30 && api.observe().diagnostics.advice.title === '春播窗口' && !sawSpringPlotDiag)
          sawSpringPlotDiag = { t: s.t, left: s.springLeft, diag: api.observe().diagnostics.advice };
      }
    }
    if (plotOrder && plotDoneAt === null && sim.buildings.some(b => b.type === 'plot' && b.progress >= 1)) plotDoneAt = s.t;
    // 3) 已完工耕地：等“待播种”提示 → 设豆类 → 提示应消失
    if (plotDoneAt !== null && sowAt === null && adv && s.hint.includes('待播种')) {
      if (!sawSowHint) sawSowHint = { t: s.t, hint: s.hint, type: s.type, id: s.id };
      const plot = sim.buildings.find(b => b.type === 'plot' && b.progress >= 1);
      const r = api.execute({ type: 'setFieldCrop', buildingId: plot.id, crop: 'beans' });
      if (r.ok) sowAt = s.t; else problems.push({ at: s.t, what: 'setFieldCrop 失败', r });
    }
    if (sowAt !== null && !sawHintClearedAfterSow) {
      const now = snapshotAdvice(sim, api);
      if (!now.hint.includes('待播种')) {
        sawHintClearedAfterSow = { t: now.t, hint: now.hint, type: now.type, id: now.id };
        adviceAfterSow = now;
      }
    }
    if (withPlot && sowAt !== null && adv && adv.id === 'spring-plot-more' && !repeatPlotRecommendation) {
      repeatPlotRecommendation = { t: s.t, type: s.type, id: s.id, affordable: s.affordable, shortage: s.shortage,
        reason: adv.reason, outlookUnsafe: !api.observe().needs.foodOutlook.safe, wood: api.observe().resources.wood };
    }
    if (!withPlot && gatherDoneAt !== null && adv && adv.id === 'spring-plot' && !sawSpringPlot) {
      sawSpringPlot = { t: s.t, s }; // 窗口关闭实验：只观察不建
    }
    if (adv && adv.id === 'house' && adv.affordable && sawPlotAffordable && !houseRepeat) houseRepeat = { t: s.t, title: adv.title };
    if (api.observe().seasonIndex !== prevSeason) {
      prevSeason = api.observe().seasonIndex;
      if (prevSeason === 1) {
        const closed = snapshotAdvice(sim, api);
        adviceAtSpringClose = closed;
        hintAfterSpringClose = closed.hint;
        diagAfterSpringClose = api.observe().diagnostics.advice;
      }
    }
    if (!withPlot && s.t >= 130) break;
    api.advance(0.5);
    if (withPlot && s.t >= 360) break;
  }
  if (!withPlot) {
    // 延迟臂只跑 0–130s：检查 89.5→90.5 建议是否换挡、提示是否清空
    const at = (sim, api) => snapshotAdvice(sim, api);
    if (!(sawSpringPlot && sawSpringPlot.s.type === 'plot' && sawSpringPlot.s.id === 'spring-plot')) problems.push({ what: '延迟臂未出现 spring-plot 建议', sawSpringPlot });
    if (sawSpringPlot && !sawSpringPlot.s.shortage) problems.push({ what: '延迟臂应显示缺木短板', sawSpringPlot: sawSpringPlot.s });
    if (!adviceAtSpringClose || adviceAtSpringClose.id === 'spring-plot' || adviceAtSpringClose.type === 'plot' || hintAfterSpringClose !== '')
      problems.push({ what: '春播关窗后建议未及时换挡/提示未清空', adviceAtSpringClose, hintAfterSpringClose });
    if (diagAfterSpringClose && diagAfterSpringClose.title === '春播窗口') problems.push({ what: '春播关窗后诊断仍提示春播窗口', diagAfterSpringClose });
    return { seed, pass: 'window-close', problems, sawSpringPlot, adviceAtSpringClose, hintAfterSpringClose,
      diagAtSpringClose: adviceAtSpringClose?.diagTitle, diagAfter: diagAfterSpringClose?.title, events };
  }
  // 跟建议臂的断言
  if (!(gatherOrder && gatherOrder.ok)) problems.push({ what: '免费营地未按建议下单', gatherOrder });
  if (!(gatherDoneAt !== null && sawSpringPlot && sawSpringPlot.s.type === 'plot' && sawSpringPlot.s.disabled && /可用木材还差 1/.test(sawSpringPlot.s.shortage) && sawSpringPlot.s.prerequisite.includes('清障伐木')))
    problems.push({ what: '采集营完工后春季应推荐耕地，并写出缺 1 木+砍树前置', gatherDoneAt, sawSpringPlot });
  if (!(sawPlotAffordable && sawPlotAffordable.s.affordable && sawPlotAffordable.s.buttonType === 'plot' && !sawPlotAffordable.s.disabled && plotOrder && plotOrder.ok))
    problems.push({ what: '伐木后耕地应变为可建并成功下单', sawPlotAffordable, plotOrder });
  if (!(sawSowHint && sawSowHint.hint.includes('1 格耕地待播种') && sowAt !== null && sawHintClearedAfterSow && !sawHintClearedAfterSow.hint.includes('待播种')))
    problems.push({ what: '耕地完工后应提示待播种，播种后提示消失', sawSowHint, sowAt, sawHintClearedAfterSow });
  if (!(adviceAfterSow && adviceAfterSow.type && adviceAfterSow.id !== 'spring-plot'))
    problems.push({ what: '播种后主建议应换到下一瓶颈（非 spring-plot）', adviceAfterSow });
  if (!(adviceAtSpringClose && adviceAtSpringClose.id !== 'spring-plot' && adviceAtSpringClose.type !== 'plot' && hintAfterSpringClose === ''))
    problems.push({ what: '春播关窗后建议应换挡且无春播提示', adviceAtSpringClose, hintAfterSpringClose });
  return { seed, pass: 'follow', problems, t0, gatherOrder, gatherDoneAt, sawSpringPlot: sawSpringPlot?.s || null,
    fellCount, sawPlotAffordable: sawPlotAffordable?.s || null, plotOrder, plotDoneAt, sowAt, sawSowHint,
    sawHintClearedAfterSow, adviceAfterSow, adviceAtSpringClose, hintAfterSpringClose,
    springPlotDiagNearClose: sawSpringPlotDiag, repeatPlotRecommendation, houseRepeat,
    end: { pop: sim.villagers.length, food: +sim.resources.food.toFixed(2), wood: +sim.resources.wood.toFixed(2),
      buildings: sim.buildings.filter(b => b.progress >= 1).map(b => b.type) }, events };
}

const runs = [];
for (const seed of seeds) {
  runs.push(runSeed(seed, { withPlot: true }));
  runs.push(runSeed(seed, { withPlot: false }));
}
const failed = runs.filter(r => r.problems.length);
const result = { kind: 'opening-advice-check', generatedAt: new Date().toISOString(), seeds, runs };
if (outPath) fs.writeFileSync(outPath, JSON.stringify(result, null, 1));
for (const r of runs) {
  console.log(`${r.pass.padEnd(12)} seed=${String(r.seed).padStart(3)} problems=${r.problems.length}`
    + (r.pass === 'follow'
      ? ` gather=${r.gatherOrder?.t}s plot=${r.sawSpringPlot?.t}s fell=${r.fellCount} plotOrder=${r.plotOrder?.t}s plotDone=${r.plotDoneAt}s sow=${r.sowAt}s adviceAfterSow=${r.adviceAfterSow?.id || r.adviceAfterSow?.type} close=${r.adviceAtSpringClose?.type}/${r.adviceAtSpringClose?.id || '-'}`
      : ` springPlot@${r.sawSpringPlot?.t}s close→${r.adviceAtSpringClose?.type}/${r.adviceAtSpringClose?.id || '-'} hint='${r.hintAfterSpringClose}'`));
  if (r.problems.length) console.log('   problems:', JSON.stringify(r.problems).slice(0, 900));
}
console.log(`OPENING-ADVICE-CHECK ${runs.length - failed.length}/${runs.length} passes`);
process.exit(failed.length ? 1 : 0);

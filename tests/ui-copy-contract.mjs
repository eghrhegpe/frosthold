// 用户可见 UI 文案契约快照（与玩法状态断言分离；改动文案时集中更新这里并跑 T12.3m）。
export const UI_COPY_CONTRACT = {
  taskHudFresh: `<div class="taskHudCard">`
    + `<div class="taskHudHead"><b data-build-stage="settle">📜 1/4 · 站稳脚跟</b>`
    + `<span class="taskHudProg" data-build-progress>0/2</span></div>`
    + `<div class="taskHudRow"><span>建议：民居 · 25 木材</span>`
    + `<button class="primary" data-mode="house" data-build-advice="house">建民居</button></div>`
    + `</div>`,
  taskHudShortageWood15: '建议：民居 · 25 木材<br>可用木材还差 15',
  taskHudDisabledAdvice: 'data-build-advice="house" disabled',
  taskHudFoodWarn19_9: '<div class="taskHudWarn" data-build-warn="1">⚠ 存粮告急：口粮 19.9</div>',
  warningFoodTokens: ['存粮告急', '19.9'],
  warningFoodExcludes: ['20（低于'],
  warningFirewoodTokens: ['柴火不足', '木柴 0'],
  warningHealthTokens: ['健康不足'],
  ledgerFoodLowIncludes: ['19.9', '低于 20'],
  ledgerFoodLowExcludes: ['口粮 20（低于 20）'],
};

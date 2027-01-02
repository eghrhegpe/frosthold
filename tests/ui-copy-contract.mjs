// 用户可见 UI 文案契约快照（与玩法状态断言分离；改动文案时集中更新这里并跑 T12.3m）。
import { BALANCE } from './balance-contracts.mjs';
const HOUSE_WOOD = BALANCE.buildingCosts.house.wood;
const WOOD_AVAILABLE = 3;
export const UI_COPY_CONTRACT = {
  taskHudFresh: `<div class="taskHudCard">`
    + `<div class="taskHudHead"><b data-build-guide="1">💡 发展建议</b></div>`
    + `<div class="taskHudHint" data-build-hint="1">春播剩 90 秒：9 格耕地待播种（豆类 72 秒成熟）</div>`
    + `<div class="taskHudRow"><span>建议：民居 · ${HOUSE_WOOD} 木材</span><button class="primary" data-mode="house" data-build-advice="house">建民居</button></div>`
    + `</div>`,
  taskHudShortageWood15: `建议：民居 · ${HOUSE_WOOD} 木材<br>可用木材还差 ${Math.max(0, HOUSE_WOOD - WOOD_AVAILABLE)}`,
  taskHudDisabledAdvice: 'data-build-advice="house" disabled',
  taskHudFoodWarn19_9: '<div class="taskHudWarn" data-build-warn="1">⚠ 存粮告急：口粮 19.9</div>',
  warningFoodTokens: ['存粮告急', '19.9'],
  warningFoodExcludes: ['20（低于'],
  warningFirewoodTokens: ['柴火不足', '木柴 0'],
  warningHealthTokens: ['健康不足'],
  ledgerFoodLowIncludes: ['19.9', '低于 20'],
  ledgerFoodLowExcludes: ['口粮 20（低于 20）'],
};

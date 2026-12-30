// ===== Phase 4.1 最小贸易站：复用 19-almanac 商队事件与 17-causal-ledger =====
// 设计约束（详见 _analysis/r5-trade.md）：
//   * 默认没有 tradingPost：本文件不初始化 resources.trade、不注册新 rnd()、不改变
//     19-almanac 的年度旅商触发/文案/成交路径；19 仅在贸易站营业时把旧的单批口粮换货
//     让给本文件的周期商队会话。
//   * 贸易站是 3×3、35 木 15 石、1 岗位的建筑；完工且未暂停即视为营业（“有人/开启”
//     中的开启分支），岗位人数单独显示。玩家可在总览页反复成交，每批有商队库存/限额。
//   * 不另起账本类型：商队抵达、成交、离开分别复用 merchant_offer / merchant_trade /
//     merchant_decline；成交额外写 gainKey/gain/batches/quoteId 等结构化字段。
//   * 商队计时挂在 p2.onStep（19 之后注册），不新增 setInterval 或第二套事件系统。
//   * resources.trade 仅在存在贸易站或已有 trade 存档时惰性创建；旧档无贸易站时不回填新键。

const TRADE_POST_COST = { wood: 35, stone: 15 };
const TRADE_WHEEL_GEO = new THREE.CylinderGeometry(.2, .2, .09, 8);
const TRADE_POST_W = 3;
const TRADE_POST_D = 3;
const TRADE_POST_JOBS = 1;
const TRADE_FIRST_DELAY = 20;     // 建成并开始营业后，首个商队 20 游戏秒内到达
const TRADE_VISIT_DURATION = 75;  // 单次商队驻留窗口
const TRADE_VISIT_INTERVAL = 150; // 商队离开后，下一批约 150 游戏秒
const TRADE_BATCH_OPTIONS = [1, 5, 10];

const TRADE_RESOURCE_NAMES = {
  wood: '木材',
  stone: '石料',
  food: '口粮',
  firewood: '木柴',
  leather: '皮革',
  clothes: '衣物',
  tools: '工具',
  ore: '铁矿石',
};

// 每一项都是“一批”的固定报价。maxBatches 同时表示本批商队可供应的成交批数/库存限额；
// 玩家输入库存、食物仓容、工具上限和该限额共同决定一次最多能成交多少批。
const TRADE_QUOTES = [
  { id: 'wood_to_stone', fromKey: 'wood', fromCost: 10, toKey: 'stone', toAmount: 3, maxBatches: 8,
    label: '10 木材 → 3 石料' },
  { id: 'stone_to_wood', fromKey: 'stone', fromCost: 8, toKey: 'wood', toAmount: 4, maxBatches: 8,
    label: '8 石料 → 4 木材' },
  { id: 'food_to_wood', fromKey: 'food', fromCost: 8, toKey: 'wood', toAmount: 3, maxBatches: 6,
    label: '8 口粮 → 3 木材' },
  { id: 'food_to_stone', fromKey: 'food', fromCost: 6, toKey: 'stone', toAmount: 2, maxBatches: 6,
    label: '6 口粮 → 2 石料' },
  { id: 'leather_to_food', fromKey: 'leather', fromCost: 2, toKey: 'food', toAmount: 12, maxBatches: 4,
    label: '2 皮革 → 12 口粮' },
  { id: 'tools_to_food', fromKey: 'tools', fromCost: 1, toKey: 'food', toAmount: 14, maxBatches: 3,
    label: '1 工具 → 14 口粮' },
  { id: 'clothes_to_food', fromKey: 'clothes', fromCost: 2, toKey: 'food', toAmount: 18, maxBatches: 3,
    label: '2 衣物 → 18 口粮' },
  { id: 'leather_to_clothes', fromKey: 'leather', fromCost: 3, toKey: 'clothes', toAmount: 1, maxBatches: 2,
    label: '3 皮革 → 1 衣物' },
  { id: 'ore_to_tools', fromKey: 'ore', fromCost: 4, toKey: 'tools', toAmount: 1, maxBatches: 2,
    label: '4 铁矿石 → 1 工具' },
];

function tradeResourceName(key) {
  return TRADE_RESOURCE_NAMES[key] || key || '物资';
}
function tradeResourceAmount(key) {
  const v = resources ? resources[key] : 0;
  return Number.isFinite(v) ? v : 0;
}
function tradeEnsureState() {
  if (!resources.trade || typeof resources.trade !== 'object' || Array.isArray(resources.trade)) {
    resources.trade = {};
  }
  const st = resources.trade;
  if (!Number.isFinite(st.nextVisitAt)) st.nextVisitAt = null;
  if (!st.visit || typeof st.visit !== 'object' || Array.isArray(st.visit)) st.visit = null;
  if (!Number.isFinite(st.deals)) st.deals = 0;
  if (!Number.isFinite(st.totalBatches)) st.totalBatches = 0;
  if (!Number.isFinite(st.lastDealAt)) st.lastDealAt = null;
  if (!TRADE_BATCH_OPTIONS.includes(Number(st.qty))) st.qty = 1;
  return st;
}

function tradePosts() {
  return buildings.filter(b => b && b.type === 'tradingPost' && b.progress >= 1 && b.active !== false);
}
function tradePost() {
  return tradePosts()[0] || null;
}
// 19-almanac 通过这个全局函数判断是否把年度旧商队让给贸易站会话。
function p2TradeStationOpen() {
  return !!tradePost();
}
function tradeStaffedCount() {
  return tradePosts().reduce((n, b) => n + (Array.isArray(b.workers) ? b.workers.length : 0), 0);
}
function tradeActiveVisit() {
  const st = resources.trade;
  const v = st && st.visit;
  if (!v || typeof v !== 'object' || !Array.isArray(v.quotes)) return null;
  if (Number.isFinite(v.expiresAt) && gameTime >= v.expiresAt) return null;
  return v;
}

function tradeOpenVisit() {
  const st = tradeEnsureState();
  if (st.visit && Array.isArray(st.visit.quotes)) return st.visit;
  const visit = {
    id: `trade-${Math.round(gameTime * 100)}-${tradePosts().length}`,
    openedAt: gameTime,
    expiresAt: gameTime + TRADE_VISIT_DURATION,
    quotes: TRADE_QUOTES.map(q => ({ ...q, remaining: q.maxBatches })),
  };
  st.visit = visit;
  st.nextVisitAt = gameTime + TRADE_VISIT_INTERVAL;
  try {
    if (typeof p2LedgerPush === 'function') {
      p2LedgerPush('merchant_offer', 'merchant', { amount: visit.quotes.length, station: true });
    }
  } catch (e) { /* 账本异常不影响交易主流程 */ }
  if (typeof message === 'function') message('贸易站商队已抵达，可在总览页查看报价与库存。');
  return visit;
}

function tradeCloseVisit(logDecline) {
  const st = resources.trade;
  if (!st || !st.visit) return;
  st.visit = null;
  st.nextVisitAt = gameTime + TRADE_VISIT_INTERVAL;
  if (logDecline) {
    try {
      if (typeof p2LedgerPush === 'function') {
        p2LedgerPush('merchant_decline', 'merchant', { station: true });
      }
    } catch (e) { /* 同上 */ }
  }
}

function tradeTick() {
  const post = tradePost();
  // 拆除、暂停或读档后没有营业中的贸易站：不调度商队；残留会话只做内存清理，不补账本。
  if (!post) {
    if (resources.trade && resources.trade.visit) resources.trade.visit = null;
    return;
  }
  const st = tradeEnsureState();
  if (st.nextVisitAt == null || !Number.isFinite(st.nextVisitAt)) {
    st.nextVisitAt = gameTime + TRADE_FIRST_DELAY;
  }
  if (!st.visit && gameTime >= st.nextVisitAt) tradeOpenVisit();
  if (st.visit && Number.isFinite(st.visit.expiresAt) && gameTime >= st.visit.expiresAt) {
    tradeCloseVisit(false);
  }
}
p2.onStep(tradeTick);

function tradeOutputRoom(q) {
  if (q.toKey === 'food') {
    return Math.max(0, (typeof foodCap === 'function' ? foodCap() : 0) - tradeResourceAmount('food'));
  }
  if (q.toKey === 'tools') {
    const cap = typeof p2ToolCap === 'function' ? p2ToolCap() : 30;
    return Math.max(0, cap - tradeResourceAmount('tools'));
  }
  return Infinity;
}

function tradeAvailable(key){return key==='wood'?woodPolicy.available():tradeResourceAmount(key)}
function tradeMaxBatches(q) {
  if (!q) return 0;
  let n = Math.floor(tradeAvailable(q.fromKey) / q.fromCost);
  n = Math.min(n, Number.isFinite(q.remaining) ? q.remaining : 0);
  const room = tradeOutputRoom(q);
  if (Number.isFinite(room)) n = Math.min(n, Math.floor(room / q.toAmount));
  return Math.max(0, n);
}

function tradeExecute(quoteId, requestedBatches) {
  const post = tradePost();
  if (!post) return { ok: false, reason: '贸易站未营业。' };
  const visit = tradeActiveVisit();
  if (!visit) return { ok: false, reason: '商队已经离开。' };
  const q = visit.quotes.find(item => item.id === quoteId);
  if (!q) return { ok: false, reason: '报价不存在。' };

  const batches = Math.floor(Number(requestedBatches) || 0);
  if (batches <= 0) return { ok: false, reason: '请选择成交批次。' };
  if ((q.remaining || 0) < batches) return { ok: false, reason: '商队库存不足，无法成交这么多批。' };

  const inputCost = q.fromCost * batches;
  const outputAmount = q.toAmount * batches;
  if (tradeAvailable(q.fromKey) + 1e-6 < inputCost) {
    return { ok: false, reason: `${tradeResourceName(q.fromKey)}不足，需要 ${inputCost}。` };
  }
  const room = tradeOutputRoom(q);
  if (Number.isFinite(room) && room + 1e-6 < outputAmount) {
    return {
      ok: false,
      reason: q.toKey === 'food' ? '粮仓空间不足，无法接收这么多口粮。' : '工具库存已达上限。',
    };
  }

  // 先扣输入。食物统一走 p2.food.consume（保留品类守恒与既有账本观察）；
  // 若后续输出入账失败，按实际扣除量回滚。
  let consumed = inputCost;
  if (q.fromKey === 'food') {
    consumed = p2.food.consume(inputCost);
    if (consumed + 1e-6 < inputCost) {
      if (consumed > 0) p2.food.add('grain', consumed);
      return { ok: false, reason: '口粮扣除失败，交易未完成。' };
    }
  } else {
    if(q.fromKey==='wood'){
      if(!woodPolicy.spend(inputCost))return {ok:false,reason:'可用木材不足。'};
    }else resources[q.fromKey] = tradeResourceAmount(q.fromKey) - inputCost;
  }

  let gained = outputAmount;
  if (q.toKey === 'food') {
    gained = p2.food.add('grain', outputAmount);
    if (gained + 1e-6 < outputAmount) {
      if (q.fromKey === 'food') p2.food.add('grain', consumed);
      else resources[q.fromKey] = tradeResourceAmount(q.fromKey) + inputCost;
      return { ok: false, reason: '粮仓空间不足，交易已回滚。' };
    }
  } else {
    resources[q.toKey] = tradeResourceAmount(q.toKey) + outputAmount;
  }

  q.remaining = Math.max(0, (q.remaining || 0) - batches);
  const st = tradeEnsureState();
  st.deals += 1;
  st.totalBatches += batches;
  st.lastDealAt = gameTime;

  try {
    if (typeof p2LedgerPush === 'function') {
      p2LedgerPush('merchant_trade', 'merchant', {
        amount: gained,
        cost: inputCost,
        costKey: q.fromKey,
        gainKey: q.toKey,
        gain: gained,
        batches,
        quoteId: q.id,
        station: true,
      });
    }
  } catch (e) { /* 账本异常不回滚已完成交易 */ }

  return { ok: true, batches, cost: inputCost, gain: gained, quoteId: q.id };
}

function tradeCurrentQty() {
  const select = typeof document !== 'undefined' && document.querySelector
    ? document.querySelector('[data-trade-qty]')
    : null;
  const raw = select ? select.value : (resources.trade && resources.trade.qty);
  const n = Math.floor(Number(raw) || 1);
  return TRADE_BATCH_OPTIONS.includes(n) ? n : 1;
}

function tradePanelHtml() {
  const post = tradePost();
  if (!post) return '';
  const st = tradeEnsureState();
  const visit = tradeActiveVisit();
  const staffed = tradeStaffedCount();
  const qty = TRADE_BATCH_OPTIONS.includes(Number(st.qty)) ? Number(st.qty) : 1;
  const left = visit
    ? Math.max(0, Math.ceil(visit.expiresAt - gameTime))
    : (st.nextVisitAt == null ? 0 : Math.max(0, Math.ceil(st.nextVisitAt - gameTime)));

  let body = '';
  if (visit) {
    const rows = visit.quotes.map(q => {
      const max = tradeMaxBatches(q);
      const disabled = max < qty;
      const fromNow = Math.floor(tradeAvailable(q.fromKey) * 10) / 10;
      const toNow = Math.floor(tradeResourceAmount(q.toKey) * 10) / 10;
      return `<div class="listCard" style="align-items:flex-start;gap:8px">
        <div style="flex:1;min-width:0">
          <b>${q.label}</b>
          <small>商队库存 ${q.remaining} 批 · 现有${tradeResourceName(q.fromKey)} ${fromNow} / ${tradeResourceName(q.toKey)} ${toNow}</small>
        </div>
        <button type="button" data-trade-action="deal" data-trade-id="${q.id}"${disabled ? ' disabled' : ''}>成交 ×${qty}</button>
      </div>`;
    }).join('');
    body = `<div class="pageActions" style="grid-template-columns:1fr auto">
        <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)">每单批次
          <select data-trade-qty>
            ${TRADE_BATCH_OPTIONS.map(n => `<option value="${n}"${n === qty ? ' selected' : ''}>${n}</option>`).join('')}
          </select>
        </label>
        <button type="button" data-trade-action="close">结束接待</button>
      </div>${rows}`;
  } else {
    body = `<div class="listCard"><div><b>贸易站等待商队</b><small>${left > 0 ? `约 ${left} 秒后抵达；抵达后可按固定报价批量成交。` : '商队即将抵达。'}</small></div><span class="tag">${staffed}/${TRADE_POST_JOBS} 商人</span></div>`;
  }

  return `<div data-trade-panel>
    <div class="listCard" style="align-items:center">
      <div style="flex:1;min-width:0">
        <b>贸易站 · ${visit ? '商队驻留中' : '等待商队'}</b>
        <small>${visit ? `驻留剩余约 ${left} 秒；可连续成交，每批受商队库存与本地仓容限制。` : '商队按周期到访；建成并保持营业即可接待。'} · 在岗商人 ${staffed}/${TRADE_POST_JOBS} · 累计 ${st.deals} 笔 / ${st.totalBatches} 批</small>
      </div>
    </div>
    ${body}
  </div>`;
}

// ── 建筑定义/体块/岗位：成本与尺寸在 10-defs-buildings.js，这里只放表现与接线 ─────────────
p2.meshes.tradingPost = (g, { box, roofMesh, wood, roof, mats }) => {
  box(2.55, .16, 2.35, mats.soil, 0, .08, 0);
  box(1.55, .88, 1.22, wood, -.36, .52, -.12);
  roofMesh(1.86, .64, 1.54, roof, -.36, 1.25, -.12);
  /* 贸易站：蓝布幌 + 前摊台 + 货箱 + 手推货车，「交易」看幌子、摊台和车 */
  box(.5, .7, .05, mats.cloth, -1.17, .62, -.12);
  box(.9, .4, .5, mats.wood, .55, .2, .6);
  box(.95, .08, .55, mats.gold, .55, .44, .6);
  box(.48, .42, .48, mats.wood, .78, .29, -.36);
  box(.4, .34, .4, mats.sack, .38, .23, -.58);
  box(.34, .3, .34, mats.sack, -.78, .22, .78);
  /* 手推货车：木斗 + 两个轮子 + 车把 + 车上货箱 */
  box(.9, .26, .42, wood, .35, .36, 1.08);
  box(.3, .26, .26, wood, .15, .6, 1.08);
  box(.28, .24, .24, mats.sack, .48, .59, 1.08);
  const w1=new THREE.Mesh(TRADE_WHEEL_GEO,mats.dark);w1.position.set(.12,.2,1.3);w1.rotation.z=Math.PI/2;w1.castShadow=true;g.add(w1);
  const w2=new THREE.Mesh(TRADE_WHEEL_GEO,mats.dark);w2.position.set(.58,.2,1.3);w2.rotation.z=Math.PI/2;w2.castShadow=true;g.add(w2);
  box(.06, .06, .36, wood, .8, .44, 1.08);
  /* 门前立杆挂金幡 */
  box(.08, .86, .08, wood, 1.05, .55, -.75);
  box(.52, .24, .07, mats.gold, 1.05, .98, -.75);
};

p2.jobs.tradingPost = {
  canAssign() { return true; },
  work(v) { if (v) v.wait = 0; return true; },
};

// 贸易站是服务岗位：R6 起由 12-p2-tools.js 的共享排除名单处理工具岗位/磨损，
// 本文件不再叠加 p2ToolPosts / p2.afterCycle 包装。

p2.addBuildButton('tradingPost', '🏪 贸易站 · 35木15石');
p2.pages.newBuild.push([
  'tradingPost', '贸易站', '35 木材 + 15 石料',
  '3×3 建筑，1 个商人岗位；商队周期到访，可批量交换木、石、食物、皮革、衣物与工具。',
]);
p2.pages.productionTypes.push('tradingPost');
p2.pages.productionDesc.tradingPost = '贸易站不生产物资；商队驻留时在总览页按固定报价成交，库存、仓容和工具上限会阻止超额交易。';
p2.pages.overviewLines.push(tradePanelHtml);

// ── 点击/批次选择：事件委托与 19-almanac 相同，不新增 interval 或全局包装链 ─────────────
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', function (ev) {
    const btn = ev.target && ev.target.closest ? ev.target.closest('[data-trade-action]') : null;
    if (!btn) return;
    ev.preventDefault();
    if (btn.dataset.tradeAction === 'deal') {
      const result = tradeExecute(btn.dataset.tradeId, tradeCurrentQty());
      if (!result.ok && typeof message === 'function') message(result.reason || '交易失败。');
      if (result.ok && typeof save === 'function') save();
      if (typeof renderPage === 'function') renderPage();
    } else if (btn.dataset.tradeAction === 'close') {
      tradeCloseVisit(true);
      if (typeof save === 'function') save();
      if (typeof renderPage === 'function') renderPage();
    }
  });
  document.addEventListener('change', function (ev) {
    if (!ev.target || !ev.target.matches || !ev.target.matches('[data-trade-qty]')) return;
    const st = tradeEnsureState();
    st.qty = TRADE_BATCH_OPTIONS.includes(Number(ev.target.value)) ? Number(ev.target.value) : 1;
    if (typeof save === 'function') save();
    if (typeof renderPage === 'function') renderPage();
  });
}

// ── 读档迁移：只有旧档已有贸易站或已有 trade 状态时才创建/校验；无站旧档不新增键 ─────────
p2.afterLoad.push(function () {
  if (resources.trade && typeof resources.trade === 'object' && !Array.isArray(resources.trade)) {
    tradeEnsureState();
  }
  if (tradePost()) {
    const st = tradeEnsureState();
    if (st.nextVisitAt == null || !Number.isFinite(st.nextVisitAt)) {
      st.nextVisitAt = gameTime + TRADE_FIRST_DELAY;
    }
    if (st.visit && (!Array.isArray(st.visit.quotes) || !st.visit.quotes.length)) {
      st.visit = null;
      st.nextVisitAt = gameTime + TRADE_FIRST_DELAY;
    }
    if (st.visit) {
      for (const q of st.visit.quotes) {
        if (!Number.isFinite(q.remaining)) q.remaining = q.maxBatches || 0;
      }
    }
  }
});

p2.trade = {
  ensureState: tradeEnsureState,
  posts: tradePosts,
  post: tradePost,
  openVisit: tradeOpenVisit,
  closeVisit: tradeCloseVisit,
  execute: tradeExecute,
  maxBatches: tradeMaxBatches,
  activeVisit: tradeActiveVisit,
  currentVisit: () => (resources.trade && resources.trade.visit) || null,
  state: () => resources.trade || null,
  panelHtml: tradePanelHtml,
  tick: tradeTick,
  quotes: TRADE_QUOTES,
};

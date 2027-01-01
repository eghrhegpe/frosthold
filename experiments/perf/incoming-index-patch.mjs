// 实验内存补丁：为 buildingInputIncoming / buildingInputIncomingTotal 维护
// 从 groundLots 派生的在途数量索引（按目标建筑 + 物资类型，及按物资总量）。
// 索引不持久化；push/splice 与批次 amount/dest/kind 修改增量维护，loadOnce 后整体重建。
// 仅实验用：不写入 src/ 或构建产物。
export function incomingIndexPatch() {
  return `
globalThis.__incomingIndexStats = {incomingCalls:0, totalCalls:0, trackedLots:0, rebuilds:0, pushes:0, splices:0, lotMutations:0};
{
 const S = globalThis.__incomingIndexStats;
 const origIncoming = buildingInputIncoming;
 const origTotal = buildingInputIncomingTotal;
 const origPush = groundLots.push;
 const origSplice = groundLots.splice;
 const state = new WeakMap();
 const byBuilding = new Map();
 const totals = new Map();
 const readAmount = v => Number(v) || 0;
 function addContribution(st) {
  const amt = st.amount, key = st.kind, dest = st.dest;
  if (!dest || key == null || !amt) return;
  totals.set(key, (totals.get(key) || 0) + amt);
  let m = byBuilding.get(dest);
  if (!m) { m = new Map(); byBuilding.set(dest, m); }
  m.set(key, (m.get(key) || 0) + amt);
  st.counted = true; st.countedDest = dest; st.countedKey = key; st.countedAmount = amt;
 }
 function removeContribution(st) {
  if (!st.counted) return;
  const key = st.countedKey, dest = st.countedDest, amt = st.countedAmount;
  totals.set(key, (totals.get(key) || 0) - amt);
  const m = byBuilding.get(dest);
  if (m) {
   const n = (m.get(key) || 0) - amt;
   if (Math.abs(n) < 1e-12) m.delete(key); else m.set(key, n);
   if (!m.size) byBuilding.delete(dest);
  }
  st.counted = false; st.countedDest = st.countedKey = null; st.countedAmount = 0;
 }
 function currentState(l) {
  const st = state.get(l);
  if (!st) return null;
  // delete l.dest 会移除访问器；此时按未绑定目标处理，避免索引残留。
  const hasDest = Object.prototype.hasOwnProperty.call(l, 'dest');
  const hasKind = Object.prototype.hasOwnProperty.call(l, 'kind');
  return {amount: st.amount, dest: hasDest ? st.dest : undefined, kind: hasKind ? st.kind : undefined};
 }
 function refresh(l) {
  const st = state.get(l); if (!st || !st.attached) return;
  removeContribution(st);
  const cur = currentState(l);
  st.amount = cur.amount; st.dest = cur.dest; st.kind = cur.kind;
  addContribution(st);
 }
 function defineLot(l) {
  if (!l || typeof l !== 'object' || state.has(l)) return;
  const st = {amount: readAmount(l.amount), dest: l.dest, kind: l.kind, attached: false, counted: false, countedDest: null, countedKey: null, countedAmount: 0};
  state.set(l, st);
  for (const prop of ['amount', 'dest', 'kind']) {
   Object.defineProperty(l, prop, {
    configurable: true, enumerable: true,
    get() { return state.get(this)[prop]; },
    set(v) {
     const s = state.get(this); if (!s) return;
     S.lotMutations++;
     const was = s.attached; if (was) removeContribution(s);
     if (prop === 'amount') s.amount = readAmount(v); else s[prop] = v;
     if (was) addContribution(s);
    },
   });
  }
 }
 function attach(l) {
  if (!l || typeof l !== 'object') return;
  defineLot(l);
  const st = state.get(l); if (!st) return;
  if (st.attached) removeContribution(st);
  st.attached = true; refresh(l);
  S.trackedLots++;
 }
 function detach(l) {
  const st = state.get(l); if (!st || !st.attached) return;
  removeContribution(st); st.attached = false; S.trackedLots--;
 }
 function rebuild() {
  byBuilding.clear(); totals.clear();
  let n = 0;
  for (const l of groundLots) {
   if (!l || typeof l !== 'object') continue;
   const st = state.get(l);
   if (st) { st.attached = false; st.counted = false; st.countedDest = st.countedKey = null; st.countedAmount = 0; st.amount = readAmount(l.amount); st.dest = l.dest; st.kind = l.kind; }
   defineLot(l);
   const s2 = state.get(l); s2.attached = true; refresh(l); n++;
  }
  S.trackedLots = n; S.rebuilds++;
 }
 groundLots.push = function(...items) {
  S.pushes++;
  const r = origPush.apply(this, items);
  for (const l of items) attach(l);
  return r;
 };
 groundLots.splice = function(...args) {
  S.splices++;
  const removed = origSplice.apply(this, args);
  for (const l of removed) detach(l);
  for (let i = 2; i < args.length; i++) attach(args[i]);
  return removed;
 };
 buildingInputIncoming = function(b, key) {
  S.incomingCalls++;
  const m = byBuilding.get(b);
  return m ? (m.get(key) || 0) : 0;
 };
 buildingInputIncomingTotal = function(key) {
  S.totalCalls++;
  return totals.get(key) || 0;
 };
 const origFinishLot = finishLot;
 finishLot = function(v) {
  const l = v && v.lot;
  const r = origFinishLot.apply(this, arguments);
  if (l && state.has(l)) refresh(l);
  return r;
 };
 const origLoadOnce = loadOnce;
 loadOnce = function(...a) {
  const r = origLoadOnce.apply(this, a);
  rebuild();
  return r;
 };
 rebuild();
 function verify() {
  const mismatches = [];
  for (const l of groundLots) {
   const st = state.get(l);
   if (!st || !st.attached) { mismatches.push('untracked lot ' + (l && l.id)); continue; }
  }
  for (const [b, m] of byBuilding) {
   for (const key of m.keys()) {
    const got = m.get(key) || 0, want = origIncoming(b, key);
    if (Math.abs(got - want) > 1e-9) mismatches.push('b:' + (b&&b.type) + ':' + key + ' ' + got + '!=' + want);
   }
   for (const key of new Set(groundLots.filter(l => l && l.dest === b).map(l => l.kind))) {
    if (!m.has(key)) { const want = origIncoming(b, key); if (want) mismatches.push('missing b:' + (b&&b.type) + ':' + key + ' ' + want); }
   }
  }
  for (const key of new Set(groundLots.filter(l => l && l.dest).map(l => l.kind))) {
   const got = totals.get(key) || 0, want = origTotal(key);
   if (Math.abs(got - want) > 1e-9) mismatches.push('t:' + key + ' ' + got + '!=' + want);
  }
  return {ok: mismatches.length === 0, mismatches: mismatches.slice(0, 10)};
 }
 globalThis.__incomingIndexInternals = {byBuilding, totals, state, rebuild, verify, originalIncoming: origIncoming, originalTotal: origTotal};
}
p2.__incomingIndexStats = globalThis.__incomingIndexStats;
p2.__incomingIndex = globalThis.__incomingIndexInternals;
`;
}

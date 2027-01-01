// 实验内存补丁：空闲村民一次完整派工尝试失败后，把下次重试推迟到 delay 秒。
// 这是用于衡量空闲重试频率上限的对照原型，会改变新任务出现时的响应延迟（最多 delay 秒），
// 仅实验用；不可在未确认响应延迟语义前作为生产实现。
export function idleBackoffPatch(delaySeconds = 2) {
  return `
globalThis.__idleBackoffStats = {attempts:0, failed:0, delayed:0, delay:${Number(delaySeconds)}};
{
 const S = globalThis.__idleBackoffStats;
 const origAssignIdle = assignIdle;
 assignIdle = function(v, board) {
  S.attempts++;
  const r = origAssignIdle.apply(this, arguments);
  if (!r) {
   S.failed++;
   const t = gameTime + S.delay;
   if (!(v.retryAt > t)) { v.retryAt = t; S.delayed++; }
  }
  return r;
 };
}
p2.__idleBackoffStats = globalThis.__idleBackoffStats;
`;
}

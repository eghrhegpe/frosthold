// 无副作用内存补丁：把 findPath / reachableApproach 的开放表从“每次 push 后 sort + shift”
// 换为按 (优先级, 插入序号) 出队的最小堆。插入序号保证与 JS 稳定排序完全相同的 tie-break 顺序，
// 用于验证“不改模拟语义”的 CPU 优化候选；不写回 src/ 或构建产物。
const HEAP = `
class __PathMinHeap {
 constructor(items=[]) { this.a=[]; this.seq=0; for (const it of items) this.push(it.item, it.key); }
 get size() { return this.a.length; }
 push(item, key) {
  const node = {item, key, seq: this.seq++}, a = this.a;
  a.push(node); let i = a.length - 1;
  while (i > 0) {
   const p = (i - 1) >> 1, pn = a[p];
   if (pn.key < node.key || (pn.key === node.key && pn.seq < node.seq)) break;
   a[i] = pn; i = p;
  }
  a[i] = node;
 }
 pop() {
  const a = this.a, top = a[0], last = a.pop();
  if (!a.length) return top.item;
  let i = 0; const n = a.length;
  while (true) {
   let c = i * 2 + 1; if (c >= n) break;
   const r = c + 1;
   if (r < n && (a[r].key < a[c].key || (a[r].key === a[c].key && a[r].seq < a[c].seq))) c = r;
   if (last.key < a[c].key || (last.key === a[c].key && last.seq < a[c].seq)) break;
   a[i] = a[c]; i = c;
  }
  a[i] = last;
  return top.item;
 }
}
`;

export function pathHeapPatch(src) {
  // 主线 3e9bf4a 已把稳定堆与稠密网格存储落到 src/40-pathfinding.js；此时补丁为 no-op。
  if (src.includes('function pathOpenQueue(')) return src;
  const anchors = [
    "function findPath(sx,sz,tx,tz){",
    "const key=(x,z)=>z*GRID_W+x,open=[{...s0,g:0,f:hStep*(Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z))}],came=new Map(),cost=new Map([[key(s0.x,s0.z),0]]),closed=new Set();",
    "while(open.length){open.sort((a,b)=>a.f-b.f);const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;",
    "open.push({x,z,g:ng,f:ng+hStep*(Math.abs(goal.x-x)+Math.abs(goal.z-z))})",
    "const key=(x,z)=>z*GRID_W+x,startKey=key(start.x,start.z),dist=new Map([[startKey,0]]),came=new Map(),open=[{x:start.x,z:start.z,g:0}],closed=new Set();",
    "while(open.length){open.sort((a,b)=>a.g-b.g);const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;closed.add(nk);",
    "open.push({x,z,g:ng})",
  ];
  for (const a of anchors) if (!src.includes(a)) throw new Error('pathHeapPatch anchor missing: ' + a.slice(0, 60));
  let s = src.replace(anchors[0], HEAP + anchors[0]);
  s = s.replace(anchors[1], "const key=(x,z)=>z*GRID_W+x,open=new __PathMinHeap([{item:{...s0,g:0},key:hStep*(Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z))}]),came=new Map(),cost=new Map([[key(s0.x,s0.z),0]]),closed=new Set();");
  s = s.replace(anchors[2], "while(open.size){const n=open.pop(),nk=key(n.x,n.z);if(closed.has(nk))continue;");
  s = s.replace(anchors[3], "open.push({x,z,g:ng},ng+hStep*(Math.abs(goal.x-x)+Math.abs(goal.z-z)))");
  s = s.replace(anchors[4], "const key=(x,z)=>z*GRID_W+x,startKey=key(start.x,start.z),dist=new Map([[startKey,0]]),came=new Map(),open=new __PathMinHeap([{item:{x:start.x,z:start.z,g:0},key:0}]),closed=new Set();");
  s = s.replace(anchors[5], "while(open.size){const n=open.pop(),nk=key(n.x,n.z);if(closed.has(nk))continue;closed.add(nk);");
  s = s.replace(anchors[6], "open.push({x,z,g:ng},ng)");
  return s;
}

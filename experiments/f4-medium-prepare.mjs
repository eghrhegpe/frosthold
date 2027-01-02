// 从 experiments/f4-medium-growth.mjs 产出的 32 人合法存档继续合法经营，准备 A3/A4 基线：
// 清理树木与地表岩石、建石料场（quarry 工具），推进到 year17 春起点（t=5760）并保存基线夹具。
// Run: node experiments/f4-medium-growth.mjs --seed=2027 --size=44 --unlock=0,1 --out=/tmp/f4-medium.json --save-dir=/tmp/f4medium
//      node experiments/f4-medium-prepare.mjs --in=/tmp/f4medium/29-to-32-pop32-seed2027-size44-save.json --out=experiments/fixtures/f4-medium/seed2027-32-baseline.json
import fs from 'node:fs';
import path from 'node:path';
import { bootGame } from './game-api.mjs';

const arg = k => process.argv.slice(2).find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
const inPath = arg('in');
const outPath = arg('out') || path.resolve(import.meta.dirname, 'fixtures/f4-medium/seed2027-32-baseline.json');
if (!inPath) throw new Error('use --in=<32p-save.json> --out=<baseline.json>');
const raw = fs.readFileSync(inPath, 'utf8');
const { sim, api } = bootGame(2027, { nativeRaw: raw });
const queued = new Set();
const log = [];
function clear(tool, max) {
  let n = 0;
  for (let i = 0; i < max; i++) {
    const sites = api.clearingSites(tool, 64).filter(s => !queued.has(s.x + ',' + s.z));
    if (!sites.length) break;
    const c = sites[0];
    const r = api.execute({ type: 'clearCells', tool, cells: [{ x: c.x, z: c.z }] });
    if (!r.ok) break;
    queued.add(c.x + ',' + c.z); n++;
  }
  return n;
}
api.advance(5);
log.push({ queuedFell: clear('fell', 24), queuedQuarry: clear('quarry', 8), t: api.observe().time });
let builtPit = false;
for (let i = 0; i < 400; i++) {
  api.advance(5);
  const o = api.observe();
  if (!builtPit && o.resources.wood >= 20 && o.time > 5250) {
    const q = api.explain({ building: 'stonePit' }).building;
    if (q && q.funded && q.hasLegalSite) {
      const [x, z, rot] = q.sites[0];
      const r = api.execute({ type: 'build', building: 'stonePit', x, z, rot });
      if (r.ok) builtPit = true;
      log.push({ buildStonePit: r.ok, error: r.error || null, x, z, t: o.time });
    }
  }
  if (o.year >= 17 && o.seasonIndex === 0) break;
}
const o = api.observe();
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, api.snapshot().raw);
console.log(JSON.stringify({
  out: outPath, bytes: fs.statSync(outPath).size, time: o.time, year: o.year, season: o.season, pop: o.population?.count ?? o.pop,
  health: o.population?.health, food: o.resources?.food, grain: o.resources?.grain, wood: o.resources?.wood, stone: o.resources?.stone,
  tools: o.tools?.stock, coverage: o.tools?.coverage, posts: o.tools?.posts,
  buildings: o.buildings.reduce((m, b) => { m[b.type] = (m[b.type] || 0) + 1; return m; }, {}),
  fields: o.fields.map(f => ({ id: f.id, cells: f.cells.length })), territories: o.territory?.ownedCount, log,
}, null, 2));
if (!(o.year >= 17 && o.seasonIndex === 0 && (o.population?.count ?? o.pop) === 32 && builtPit)) process.exit(1);

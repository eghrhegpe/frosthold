// Research helper: count initial forest cells/trees on the default 22x22 map for a seed range.
// Usage: node experiments/forestry-seed-census.mjs [count=30]
import { bootGame } from './game-api.mjs';

const count = Math.max(1, Number(process.argv[2]) || 30);
const seeds = Array.from({ length: count }, (_, i) => i + 1);
for (const s of [37, 11]) if (!seeds.includes(s)) seeds.push(s);
const rows = [];
for (const seed of seeds) {
  const { sim } = bootGame(seed, { tutorial: false });
  const types = { forest: 0, grass: 0, water: 0, rock: 0 };
  for (const t of sim.grid) if (t && types[t.type] != null) types[t.type]++;
  const records = sim.treeRecords || [];
  const live = records.filter(r => r.state !== 'stump' && r.cell !== undefined);
  const mature = live.filter(r => r.state === 'mature');
  const liveCells = new Set(live.map(r => r.cell));
  rows.push({
    seed, grid: sim.grid.length, ...types,
    trees: records.length, mature: mature.length,
    saplings: records.filter(r => r.state === 'sapling').length,
    stumps: records.filter(r => r.state === 'stump').length,
    liveTreeCells: liveCells.size,
  });
}
const base = rows.filter(r => r.seed <= count);
const sorted = [...base].sort((a, b) => a.forest - b.forest);
const percentile = (seed, key) => {
  const r = rows.find(x => x.seed === seed);
  const less = base.filter(x => x[key] < r[key]).length;
  return Math.round((less / base.length) * 100);
};
console.log(`seeds 1-${count}: forest cells min=${sorted[0].forest} median=${sorted[Math.floor(base.length / 2)].forest} max=${sorted.at(-1).forest} avg=${(base.reduce((n, r) => n + r.forest, 0) / base.length).toFixed(1)}`);
console.log(`forest cells range ${sorted[0].forest}-${sorted.at(-1).forest} out of ${base[0].grid} cells (22x22)`);
for (const seed of [7, 37, 11]) {
  const r = rows.find(x => x.seed === seed);
  if (!r) continue;
  console.log(`seed ${seed}:`, JSON.stringify(r), `forestPercentile=${percentile(seed, 'forest')} maturePercentile=${percentile(seed, 'mature')}`);
}

#!/usr/bin/env node
// Deterministic arithmetic probe for the tailor-clothes winter mitigation (Round 4).
//
// This script does NOT touch the game runtime or production code. It only mirrors the
// constants/formulas in src/18-tailor.js and src/50-world-step.js (extracted by regex so a
// drift in the source fails the extraction) and prints recomputable tables.
//
// Run: node experiments/tailor/clothes-impact-probe.mjs
//
// Formulas (source of truth):
//   coverage(c, pop) = clamp(c / max(1, pop), 0, 1)
//   fuelMult(c, pop) = 1 - k * coverage
//   winter drain    = pop * dt * 0.012 * fuelMult   (src/50-world-step.js, winter branch)
//   clothes output  = floor(leather / 2) per cycle, 1 clothes per 2 leather (P2_TAILOR_LEATHER_COST)
//
// The game itself only applies the multiplied branch when resources.clothes > 0; at
// clothes=0 the raw expression is used and fuelMult is exactly 1, so the two agree.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const tailorSrc = fs.readFileSync(path.join(root, 'src', '18-tailor.js'), 'utf8');
const stepSrc = fs.readFileSync(path.join(root, 'src', '50-world-step.js'), 'utf8');

function extractConst(src, name, fallback) {
  const m = src.match(new RegExp(`const\\s+${name}\\s*=\\s*([0-9]*\\.?[0-9]+)`));
  if (!m) {
    console.warn(`[probe] WARN: could not extract ${name} from source; using fallback ${fallback}`);
    return fallback;
  }
  return Number(m[1]);
}

const K = extractConst(tailorSrc, 'P2_CLOTHES_FUEL_K', 0.30);
const LEATHER_COST = extractConst(tailorSrc, 'P2_TAILOR_LEATHER_COST', 2);
const CLOTHES_PER_CYCLE = extractConst(tailorSrc, 'P2_TAILOR_CLOTHES_PER_CYCLE', 1);
const WOOD_COST = extractConst(tailorSrc, 'P2_TAILOR_WOOD_COST', 25);
const DRAIN_PER_POP_SEC = (() => {
  // src/50-world-step.js: villagers.length*dt*.012*(mult)
  const m = stepSrc.match(/villagers\.length\*dt\*([0-9]*\.?[0-9]+)/);
  return m ? Number(m[1]) : 0.012;
})();
const WINTER_SECONDS = 90; // one in-game season (seasonTime 0..90)

const clamp01 = x => Math.max(0, Math.min(1, x));
const coverage = (clothes, pop) => clamp01(clothes / Math.max(1, pop));
const fuelMult = (clothes, pop) => 1 - K * coverage(clothes, pop);
const winterFirewood = (clothes, pop, seconds = WINTER_SECONDS) =>
  pop * seconds * DRAIN_PER_POP_SEC * fuelMult(clothes, pop);
const clothesFromLeather = leather => Math.floor(leather / LEATHER_COST) * CLOTHES_PER_CYCLE;

function table(headers, rows) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)));
  const line = r => r.map((c, i) => String(c).padEnd(widths[i])).join(' | ');
  console.log(line(headers));
  console.log(widths.map(w => '-'.repeat(w)).join('-|-'));
  for (const r of rows) console.log(line(r));
}

function pct(x) { return `${(100 * x).toFixed(0)}%`; }
function f3(x) { return x.toFixed(3); }

let failures = 0;
function assertEq(label, got, want, eps = 1e-9) {
  const ok = Math.abs(got - want) <= eps;
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}: got ${got}, want ${want}`);
}

console.log('=== tailor clothes-impact deterministic probe ===');
console.log(`source constants: k=${K}, leather/clothes=${LEATHER_COST}/${CLOTHES_PER_CYCLE}, ` +
  `woodCost=${WOOD_COST}, winterRate/pop/s=${DRAIN_PER_POP_SEC}, winterLen=${WINTER_SECONDS}s`);

// ---- 1) clothes stock sweep at pop=5 (the default starter village) -------------------------
console.log('\n[1] clothes stock sweep, pop=5, one full winter (90 s)');
{
  const pop = 5;
  const rows = [0, 5, 10, 20].map(c => {
    const cov = coverage(c, pop);
    const mult = fuelMult(c, pop);
    const fw = winterFirewood(c, pop);
    const base = winterFirewood(0, pop);
    return [c, pct(cov), f3(mult), f3(fw), f3(base - fw), pct(1 - fw / base)];
  });
  table(['clothes', 'coverage', 'fuelMult', 'winterFirewood', 'saved', 'savedPct'], rows);
}

// ---- 2) coverage grid 0/0.25/0.5/1 at pop=8 (integer clothes) --------------------------------
console.log('\n[2] coverage grid, pop=8 (clothes = round(cov*pop)), 90 s');
{
  const pop = 8;
  const rows = [0, 0.25, 0.5, 1].map(target => {
    const c = Math.round(target * pop);
    const cov = coverage(c, pop);
    const mult = fuelMult(c, pop);
    const fw = winterFirewood(c, pop);
    const base = winterFirewood(0, pop);
    return [target.toFixed(2), c, pct(cov), f3(mult), f3(fw), f3(base - fw)];
  });
  table(['targetCov', 'clothes', 'actualCov', 'fuelMult', 'winterFirewood', 'saved'], rows);
}

// ---- 3) leather -> clothes throughput and saturation ----------------------------------------
console.log('\n[3] leather throughput (2 leather per clothes, 6 s cycle)');
{
  const rows = [0, 2, 10, 20, 40, 100].map(l => [
    l, clothesFromLeather(l), l / LEATHER_COST,
  ]);
  table(['leather', 'clothes', 'cycles'], rows);
  const pop = 5;
  const leatherForFull = pop * LEATHER_COST; // 1 clothes/person
  const savedFull = winterFirewood(0, pop) - winterFirewood(pop, pop);
  console.log(`  full coverage for pop=${pop}: ${pop} clothes = ${leatherForFull} leather; ` +
    `winter saving = ${f3(savedFull)} firewood over 90 s`);
  console.log(`  per clothes at full coverage: ${f3(savedFull / pop)} firewood saved per winter ` +
    `(${f3(savedFull / pop / LEATHER_COST)} firewood per leather)`);
}

// ---- 4) pop scaling: same coverage fraction, absolute firewood -----------------------------
console.log('\n[4] full coverage (clothes>=pop) across population, 90 s');
{
  const rows = [1, 5, 10, 20, 40].map(pop => {
    const base = winterFirewood(0, pop);
    const full = winterFirewood(pop, pop);
    return [pop, f3(base), f3(full), f3(base - full)];
  });
  table(['pop', 'bareFirewood', 'coveredFirewood', 'saved'], rows);
}

// ---- invariant self-checks ------------------------------------------------------------------
console.log('\n[5] invariants');
assertEq('coverage(0)=0', coverage(0, 5), 0);
assertEq('coverage(5,5)=1', coverage(5, 5), 1);
assertEq('coverage(10,5) capped at 1', coverage(10, 5), 1);
assertEq('coverage ignores pop=0 (max(1))', coverage(1, 0), 1);
assertEq('mult(0)=1 (default trajectory unchanged)', fuelMult(0, 5), 1);
assertEq('mult(full)=1-k=0.70', fuelMult(5, 5), 1 - K);
assertEq('20 leather -> 10 clothes', clothesFromLeather(20), 10);
assertEq('19 leather -> 9 clothes (floor)', clothesFromLeather(19), 9);
assertEq('bare winter 5 pop 90s = 5.4', winterFirewood(0, 5), 5 * 90 * 0.012);
assertEq('full winter 5 pop 90s = 3.78', winterFirewood(5, 5), 5 * 90 * 0.012 * 0.7);

// ---- calibration verdict (arithmetic only; no balance claim) ---------------------------------
console.log('\n[6] calibration notes (arithmetic, not playtest evidence)');
console.log(`  - k=${K} means full coverage caps winter fuel reduction at ${(K * 100).toFixed(0)}% ` +
  `regardless of extra clothes; for pop=5/90s that is 5.40 -> 3.78 firewood (save 1.62).`);
console.log(`  - First clothes cost ${LEATHER_COST} leather each; a 5-person village needs ` +
  `${5 * LEATHER_COST} leather to saturate coverage, after which extra clothes have no fuel effect` +
  ` (no durability / upper cap / second sink in src/18-tailor.js).`);
console.log('  - Leather is a shared resource: hunter yields ~1 leather per 6 s cycle (src/14),');
console.log('    and the merged almanac can exchange leather for food (src/19-almanac.js).');
console.log('    Whether 0.30 is reasonable needs multi-seed controlled A/B (winter length,');
console.log('    woodcutter supply, hunter uptime, almanac competition); this probe only fixes the');
console.log('    deterministic arithmetic and cannot prove balance. Keep k=0.30 as an uncalibrated');
console.log('    prototype value until such runs exist.');

if (failures) {
  console.error(`\nPROBE FAILED: ${failures} invariant(s) failed`);
  process.exit(1);
}
console.log('\nPROBE OK: all invariants passed.');

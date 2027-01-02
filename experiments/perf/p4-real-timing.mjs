#!/usr/bin/env node
// P4 在真实 1000/128 raised 首派工场景中的同种子 A/B 计时。
// 只在实验进程内包装 reachableApproach；不修改 src/。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../game-api.mjs';
import { P4_RUNTIME_SOURCE } from './p4-distance-field.mjs';
import { buildPressureTown, completeAllBuildings, makeBootSource, runTicks } from './r6-fixture-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

const TIMING_PATCH = `
(function () {
  if (globalThis.__p4TimingInstalled) return;
  globalThis.__p4TimingInstalled = true;
  const orig = reachableApproach;
  const timing = { directMs: 0, p4Ms: 0, calls: 0, eligible: 0, fallback: 0, mismatch: 0, maxDirectMs: 0, maxP4Ms: 0 };
  reachableApproach = function (v, candidates, site, accept, extra) {
    const disabled = p2.reachability && p2.reachability.isDisabled && p2.reachability.isDisabled();
    const eligible = !site && !accept && !extra && !disabled;
    timing.calls++;
    if (!eligible || !globalThis.__p4) {
      const t0 = performance.now();
      const r = orig.apply(this, arguments);
      const dt = performance.now() - t0;
      timing.directMs += dt;
      timing.maxDirectMs = Math.max(timing.maxDirectMs, dt);
      if (eligible) timing.fallback++;
      return r;
    }
    timing.eligible++;
    const t0 = performance.now();
    const r = globalThis.__p4.querySource(v, candidates, { site, accept, extraCostOf: extra });
    const dt = performance.now() - t0;
    timing.p4Ms += dt;
    timing.maxP4Ms = Math.max(timing.maxP4Ms, dt);
    return r;
  };
  globalThis.__p4Timing = timing;
  if (typeof p2 !== 'undefined') p2.__p4Timing = timing;
})();
`;

function parseArgs(argv) {
  const out = {};
  for (const a of argv.slice(2)) {
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    out[a.slice(2, eq < 0 ? a.length : eq)] = eq < 0 ? true : a.slice(eq + 1);
  }
  return out;
}

async function runOne({ useP4, size, pops, seconds, staff, maxFields }) {
  const boot = bootGame(77, {
    tutorial: false,
    search: `?new=1&seed=77&size=${size}&tutorial=0`,
    sourcePatch: makeBootSource({ size }),
    experimentPatch: `globalThis.__p4MaxFields=${Number(maxFields) || 16};` +
      (useP4 ? P4_RUNTIME_SOURCE : '') + TIMING_PATCH
  });
  const sim = boot.sim;
  buildPressureTown(sim, pops, staff, { resources: 'pressure' });
  completeAllBuildings(sim);
  const metrics = runTicks(sim, seconds);
  const timing = sim.p2.__p4Timing;
  const p4 = sim.p2.__p4?.stats || null;
  return {
    useP4,
    metrics: {
      ticks: metrics.ticks,
      totalMs: +metrics.totalMs.toFixed(2),
      firstTickMs: +metrics.firstTickMs.toFixed(2),
      avgTickMs: +metrics.avgTickMs.toFixed(2),
      p95TickMs: +metrics.p95TickMs.toFixed(2),
      lastSecondAvgTickMs: metrics.lastSecondAvgTickMs ? +metrics.lastSecondAvgTickMs.toFixed(2) : null
    },
    timing: {
      ...timing,
      directMs: +timing.directMs.toFixed(2),
      p4Ms: +timing.p4Ms.toFixed(2),
      maxDirectMs: +timing.maxDirectMs.toFixed(3),
      maxP4Ms: +timing.maxP4Ms.toFixed(3)
    },
    p4
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const size = Number(args.size ?? 128);
  const pops = Number(args.pops ?? 1000);
  const seconds = Number(args.seconds ?? 2);
  const staff = String(args.staff ?? 'raised');
  const maxFields = Number(args['max-fields'] ?? 16);
  const mode = String(args.mode ?? 'both');
  const out = args.out ? path.resolve(ROOT, args.out) : path.join(ROOT, 'experiments/fixtures/perf-p4-2027-01-02/real-timing.json');
  const result = { generatedAt: new Date().toISOString(), params: { size, pops, seconds, staff, maxFields }, runs: [] };
  if (mode === 'both' || mode === 'baseline') result.runs.push(await runOne({ useP4: false, size, pops, seconds, staff, maxFields }));
  if (mode === 'both' || mode === 'p4') result.runs.push(await runOne({ useP4: true, size, pops, seconds, staff, maxFields }));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });

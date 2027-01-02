#!/usr/bin/env node
// Single-scenario R6 fixture runner.  The acceptance matrix orchestrator
// invokes this file under the shared benchmark flock.

import { bootGame } from '../game-api.mjs';
import { makeF3SourcePatch, F3_PARAMS } from './f3-wilderness-source.mjs';
import {
  R6_SEED,
  R6_LOT_COUNT,
  F3_SOURCE,
  buildPressureTown,
  completeAllBuildings,
  createInjectedLots,
  forceIdleHaulWorkers,
  reassertUnassignedHaulWorkers,
  hashSave,
  summarizeForest,
  makeBootSource,
  runTicks,
  summarizeLotEvents,
  finalState,
  writeJson,
} from './r6-fixture-lib.mjs';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      const value = eq >= 0 ? a.slice(eq + 1) : true;
      args[key] = value;
    }
  }
  return args;
}

const args = parseArgs(process.argv);
const scenario = String(args.scenario || '');
const seed = Number(args.seed ?? R6_SEED);
const size = Number(args.size ?? 64);
const pops = Number(args.pops ?? 500);
const seconds = Number(args.seconds ?? 30);
const staff = String(args.staff ?? 'default');
const completeAll = Number(args.completeAll ?? 1) === 1;
const lotCount = Number(args.lots ?? R6_LOT_COUNT);
const out = args.out ? String(args.out) : null;

function scenarioPlan() {
  switch (scenario) {
    case 'S1':
      return {
        size: 36,
        pops: 32,
        seconds: 360,
        staff: 'default',
        completeAll: true,
        resources: 'steady',
        granaries: 4,
        barns: 2,
        scope: 'Completed steady-state settlement with a finite food buffer and default staffing. It measures long dispatch/query behavior, not legal bootstrap, population growth, crop seasons, or economic balance.',
      };
    case 'S7':
      return {
        size: 64,
        pops: 500,
        seconds: 90,
        staff: 'default',
        completeAll: true,
        resources: 'pressure',
        forest: 'F3',
        excludeForest: true,
        scope: `F3 wilderness generation (source commit 24f3c87) on seed77/${size}², then the standard 500-person town placed on non-forest cells. The F3 patch is experiment-only and does not change formal forest rules.`,
      };
    case 'S8':
      return {
        size: 64,
        pops: 500,
        seconds: 30,
        staff: 'default',
        completeAll: true,
        resources: 'none',
        lots: R6_LOT_COUNT,
        amount: 0.01,
        storageCapacity: 20000,
        scope: '1000 unique food ground batches on walkable cells, with large fixture-only granary/barn capacity and all workers forced to idle haul state. Claims, carries and deliveries are counted from the real reserve/finish path.',
      };
    default:
      throw new Error(`r6-scenario-runner only supports S1, S7, S8; got ${scenario}`);
  }
}

async function main() {
  const plan = scenarioPlan();
  const effective = {
    size: Number(args.size ?? plan.size),
    pops: Number(args.pops ?? plan.pops),
    seconds: Number(args.seconds ?? plan.seconds),
    staff: String(args.staff ?? plan.staff),
    completeAll: args['complete-all'] == null ? plan.completeAll : Number(args['complete-all']) === 1,
    forest: plan.forest ?? null,
    excludeForest: plan.excludeForest ?? false,
    lots: Number(args.lots ?? plan.lots ?? 0),
    amount: Number(args.amount ?? plan.amount ?? 0.01),
  };

  const f3Patch = scenario === 'S7'
    ? makeF3SourcePatch(effective.size, F3_PARAMS)
    : null;
  const boot = bootGame(seed, {
    tutorial: false,
    search: `?new=1&seed=${seed}&size=${effective.size}&tutorial=0`,
    sourcePatch: makeBootSource({
      size: effective.size,
      storageCapacity: plan.storageCapacity,
      worldPatch: f3Patch,
    }),
  });
  const sim = boot.sim;
  const startedAt = new Date().toISOString();

  const forestInitial = scenario === 'S7' ? summarizeForest(sim) : null;

  const town = buildPressureTown(sim, effective.pops, effective.staff, {
    resources: plan.resources,
    granaries: plan.granaries,
    barns: plan.barns,
    excludeForest: effective.excludeForest,
  });
  const forestAfterTown = scenario === 'S7' ? summarizeForest(sim) : null;
  const incompleteBeforeComplete = sim.buildings.filter((b) => b.progress < 1).length;
  const completedBuildings = effective.completeAll ? completeAllBuildings(sim) : 0;

  let lots = null;
  if (scenario === 'S8') {
    forceIdleHaulWorkers(sim);
    lots = createInjectedLots(sim, { count: effective.lots, amount: effective.amount });
  }

  let carrySamples = 0;
  const metrics = runTicks(sim, effective.seconds, {
    onBeforeTick: () => {
      if (scenario === 'S8') reassertUnassignedHaulWorkers(sim);
    },
    onTick: () => {
      if (scenario !== 'S8') return;
      for (const lot of sim.groundLots) {
        if (!lot._r6Injected || lot._r6Carried) continue;
        if (lot.worker && (lot.worker.carry || lot.worker.carryAmount > 0)) {
          lot._r6Carried = true;
          carrySamples++;
          sim.p2.__r6Stats.lots.carryObserved++;
        }
      }
    },
  });

  const queries = { ...sim.p2.__r6Stats.queries };
  const calls = { ...sim.p2.__r6Stats.calls };
  const lotEvents = scenario === 'S8'
    ? summarizeLotEvents(sim, {
        createdCount: lots.created,
        initialRoomTrue: lots.initialRoomTrue,
        initialRoomFalse: lots.initialRoomFalse,
      })
    : null;

  if (lotEvents) {
    lotEvents.pickedUpEver = sim.p2.__r6Stats.lots.carryObserved;
    lotEvents.carrySamples = carrySamples;
  }

  const forestFinal = scenario === 'S7' ? summarizeForest(sim) : null;
  const forest = scenario === 'S7'
    ? {
        source: F3_SOURCE,
        params: F3_PARAMS,
        initial: forestInitial,
        afterTown: forestAfterTown,
        final: forestFinal,
      }
    : null;

  const result = {
    scenario,
    seed,
    startedAt,
    params: effective,
    plan: {
      scope: plan.scope,
      resources: plan.resources,
      granaries: plan.granaries,
      barns: plan.barns,
      storageCapacity: plan.storageCapacity ?? null,
    },
    construction: {
      townCounts: town.counts,
      placedBuildings: town.placed,
      requestedBuildings: Object.values(town.counts).reduce((a, b) => a + b, 0),
      staffMode: town.staffMode,
      resources: town.resources,
      incompleteBeforeComplete,
      completedBuildings,
      incompleteBuildingsAtEnd: sim.buildings.filter((b) => b.progress < 1 || b.upgradeProgress != null).length,
    },
    metrics,
    queries,
    calls,
    forest,
    lots: lotEvents,
    final: finalState(sim),
    saveDigest: hashSave(sim),
  };

  if (out) writeJson(out, result);
  process.stdout.write(JSON.stringify(result) + '\n');
}

main().catch((error) => {
  const payload = {
    scenario,
    seed,
    error: error?.stack || String(error),
    at: new Date().toISOString(),
  };
  if (out) writeJson(out, payload);
  console.error(payload.error);
  process.exitCode = 1;
});

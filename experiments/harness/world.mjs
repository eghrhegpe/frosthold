// 经济实验统一世界封装：启动真实游戏模块，复用 GameSnapshot 分叉，提供真实步进与统一指标。
// 不实现任何玩法规则；所有动作仍走真实 GameAPI 或真实 stepWorld。
import fs from 'node:fs';
import path from 'node:path';
import {bootGame} from '../game-api.mjs';
import {extractMetrics} from './metrics.mjs';

export const GAME_DT = 0.05;

export function createWorld({
  seed = 37,
  historicalFrontierFixture = true,
  tutorial = false,
  nativeRaw = null,
  sourcePatch = null,
  experimentPatch = null,
  ledger = null,
} = {}) {
  const opts = {tutorial};
  if (nativeRaw != null) opts.nativeRaw = nativeRaw;
  if (historicalFrontierFixture && nativeRaw == null) opts.historicalFrontierFixture = true;
  if (sourcePatch) opts.sourcePatch = sourcePatch;
  if (experimentPatch) opts.experimentPatch = experimentPatch;
  if (ledger) opts.ledger = ledger;
  const host = bootGame(seed, opts);
  const {sim, api, snapshot} = host;

  const world = {
    seed, sim, api, snapshot,
    advance(seconds, {dt = GAME_DT, onStep = null} = {}) {
      const ticks = Math.round(seconds / dt);
      if (Math.abs(ticks * dt - seconds) > 1e-6) throw new Error(`seconds=${seconds} 不是 dt=${dt} 的整数倍`);
      for (let i = 0; i < ticks; i++) {
        onStep?.(i, (i + 1) * dt);
        sim.stepWorld(dt);
      }
      return world;
    },
    capture() { return snapshot.capture(); },
    restore(snap) {
      const r = snapshot.restore(snap);
      if (!r.ok) throw new Error(`快照恢复失败：${JSON.stringify(r)}`);
      return r;
    },
    digest(snap = null) { return snapshot.digest(snap || snapshot.capture()); },
    compare(a, b) { return snapshot.compare(a, b); },
    metrics(extra = {}) { return extractMetrics(api, sim, extra); },
  };
  return world;
}

export function snapshotToText(snapshot) {
  return JSON.stringify(snapshot);
}

export function loadSnapshotFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function saveSnapshotFile(file, snapshot) {
  const abs = path.resolve(file);
  fs.mkdirSync(path.dirname(abs), {recursive: true});
  fs.writeFileSync(abs, JSON.stringify(snapshot) + '\n');
  return abs;
}

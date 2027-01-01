// Only T6.4: run complete five-year challenge seeds in one background process.
// A receipt is transport evidence, not a substitute for the parent's original golden comparison.
import { fork } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, realpathSync, existsSync } from 'node:fs';
import {validRecord} from './t64-cache.mjs';

export const seeds = Object.freeze([11, 3, 19]);
export const ticksPerSeed = 36000;
export const sha256 = value => createHash('sha256').update(value).digest('hex');

export function inputIdentity({ htmlPath, htmlBytes, goldenPath, primaryGoldenPath, corePath, campaignPath, policyPath, workerPath }) {
  return {
    htmlPath: realpathSync(htmlPath),
    htmlSha256: sha256(htmlBytes),
    goldenSha256: sha256(readFileSync(goldenPath)),
    primaryGoldenSha256: sha256(readFileSync(primaryGoldenPath)),
    coreSha256: sha256(readFileSync(corePath)),
    campaignSha256: sha256(readFileSync(campaignPath)),
    policySha256: policyPath && existsSync(policyPath) ? sha256(readFileSync(policyPath)) : '',
    workerSha256: workerPath && existsSync(workerPath) ? sha256(readFileSync(workerPath)) : '',
  };
}

// T6.4 is a 90s five-year simulation; run it in the background while the rest
// of core runs. Golden updates and specialized modes stay serial.
export function selectParallel(args, goldenPath, challengePath) {
  if (args.includes('--serial-core')) return { enabled: false, reason: 'serial' };
  const compatible = new Set(['--parallel-core', '--profile-core', '--no-t64-cache']);
  if (args.some(a => a.startsWith('--') && !compatible.has(a))) {
    return { enabled: false, reason: 'specialized, serial or golden-update mode' };
  }
  if (!existsSync(goldenPath) || !existsSync(challengePath)) {
    return { enabled: false, reason: 'missing golden: serial generation only' };
  }
  return { enabled: true, reason: 'parallel T6.4' };
}

// This wrapper counts actual calls; no shortened/replayed ticks, no shared context.
export function requestedSeeds(subset=seeds){
  if(!Array.isArray(subset)||!subset.length||subset.length!==new Set(subset).size||
    JSON.stringify(subset)!==JSON.stringify(seeds.filter(seed=>subset.includes(seed))))
    throw new Error('T6.4 invalid requested seed subset');
  return [...subset];
}

export function parseWorkerRequest(arg){
  const match=/^([a-f0-9]{32})(?::(\d+(?:,\d+)*))?$/.exec(arg);
  if(!match)throw new Error('T6.4 invalid internal worker request');
  return {token:match[1],requested:requestedSeeds(match[2]?match[2].split(',').map(Number):seeds)};
}

export function assertInputIdentity(expected,actual){
  if(JSON.stringify(expected)!==JSON.stringify(actual))throw new Error('T6.4 parent inputs changed during parallel run');
}

export function runRows(boot, runCampaign, checkParent = () => {}, subset=seeds) {
  const records = [];
  for (const seed of requestedSeeds(subset)) {
    let ticks = 0, boots = 0;
    const countedBoot = (...opts) => {
      const sim = boot(...opts);
      boots++;
      const original = sim.stepWorld;
      sim.stepWorld = function (dt) {
        if (dt !== .05) throw new Error('T6.4 unexpected tick delta '+dt);
        if ((ticks & 255) === 0) checkParent();
        ticks++;
        return original.call(sim, dt);
      };
      return sim;
    };
    const start = performance.now();
    const row = runCampaign(countedBoot, seed, 'base', false, null, null, true);
    const record={ seed, ticks, boots, row, wallMs: performance.now() - start };
    if (!validRecord(record,seed)) {
      throw new Error('T6.4 incomplete seed '+JSON.stringify({seed,ticks,boots,rowSeed:row?.seed}));
    }
    records.push(record);
  }
  return records;
}

export function sealReceipt(token, identity, records, metrics) {
  const payload = { version: 1, kind: 'T6.4', token, identity, records, metrics };
  return { payload, sha256: sha256(JSON.stringify(payload)) };
}

export function validateReceipt(receipt, token, identity, subset=seeds) {
  const expected=requestedSeeds(subset);
  const p = receipt?.payload;
  if (!p || typeof p !== 'object' || receipt.sha256 !== sha256(JSON.stringify(p))) {
    throw new Error('invalid T6.4 receipt checksum');
  }
  if (p.version !== 1 || p.kind !== 'T6.4' || p.token !== token ||
      JSON.stringify(p.identity) !== JSON.stringify(identity)) {
    throw new Error('T6.4 receipt input identity mismatch');
  }
  if (!Array.isArray(p.records) || p.records.length !== expected.length) {
    throw new Error('T6.4 receipt missing or extra seeds');
  }
  for (let i = 0; i < expected.length; i++) {
    const record = p.records[i], seed = expected[i];
    if (!validRecord(record,seed)) {
      throw new Error('T6.4 receipt bad seed, duplicate, incomplete ticks or row '+seed);
    }
  }
  if (p.metrics?.actualBoots !== expected.length) throw new Error('T6.4 receipt invalid actual boot count');
  return p.records;
}

// Always resolve to a terminal result (including on error); the parent may be
// synchronously executing another long scenario while the worker exits.
export function launchWorker(scriptPath, args, { timeoutMs = 10*60*1000 } = {}) {
  const child = fork(scriptPath, args, { stdio: ['ignore','inherit','inherit','ipc'] });
  let closed = false, messages = 0, receipt, error = null, exit;
  const kill = signal => {
    if (!closed) { try { child.kill(signal); } catch {} }
  };
  const onExit = () => kill('SIGKILL');
  const onSignal = signal => {
    kill('SIGTERM');
    // Do not abandon the child on a handled signal; wait briefly for its close.
    const exitCode = signal === 'SIGINT' ? 130 : 143;
    child.once('close', () => process.exit(exitCode));
    setTimeout(() => { kill('SIGKILL'); process.exit(exitCode); }, 1500).unref();
  };
  const onInt = () => onSignal('SIGINT'), onTerm = () => onSignal('SIGTERM');
  process.once('exit', onExit);
  process.once('SIGINT', onInt);
  process.once('SIGTERM', onTerm);
  const timer = setTimeout(() => {
    error = 'T6.4 worker timed out';
    kill('SIGKILL');
  }, timeoutMs);
  const done = new Promise(resolve => { exit = resolve; });
  child.on('message', message => {
    if (++messages === 1) receipt = message;
    else { error = 'T6.4 worker sent duplicate receipts'; kill('SIGKILL'); }
  });
  child.on('error', err => { error = String(err?.message || err); });
  // close follows exit and IPC/stdIO closure. Never accept a message alone.
  child.once('close', (code, signal) => {
    closed = true;
    clearTimeout(timer);
    process.removeListener('exit', onExit);
    process.removeListener('SIGINT', onInt);
    process.removeListener('SIGTERM', onTerm);
    if (error || code !== 0 || signal || messages !== 1) {
      exit({ ok: false, error: error || ('T6.4 worker code='+code+' signal='+signal+' receiptCount='+messages),
        code, signal, messages });
    } else exit({ ok: true, receipt, code, signal, messages });
  });
  return { done, pid: child.pid, stop: () => kill('SIGKILL') };
}

export function startT64(corePath, identity, subset=seeds) {
  const requested=requestedSeeds(subset);
  const token = randomBytes(16).toString('hex');
  const job = launchWorker(corePath, [identity.htmlPath, '--internal-t64-worker='+token+':'+requested.join(',')]);
  return { ...job, token, identity, requested };
}

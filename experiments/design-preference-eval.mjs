// 对比不同建筑设计偏好 profile 的真实合法对局：规则与经营策略不变，只重排合法选址。
// 用法：node experiments/design-preference-eval.mjs --profiles=neutral,compact,commons,homestead --seeds=37,11,23 --years=3 --parallel=3 --out=/tmp/design-preference.json
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DESIGN_PROFILES, layoutMetrics } from './design-preference-ai.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => {
  const hit = args.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
const flag = name => args.includes(`--${name}`);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profiles = String(arg('profiles', Object.keys(DESIGN_PROFILES).join(','))).split(',').map(s => s.trim()).filter(Boolean);
const seeds = String(arg('seeds', '37,11,23')).split(',').map(Number).filter(Number.isFinite);
const years = Number(arg('years', 3));
const parallel = Math.max(1, Number(arg('parallel', 3)));
for (const p of profiles) if (!DESIGN_PROFILES[p]) throw new Error(`unknown design profile: ${p}`);
if (![3, 5].includes(years)) throw new Error('years must be 3 or 5');

const avg = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const round = (x, d = 2) => Number.isFinite(x) ? +x.toFixed(d) : x;

function runOne(profile, seed) {
  return new Promise((resolve, reject) => {
    const out = path.join(os.tmpdir(), `frosthold-design-${profile}-${seed}-${process.pid}.json`);
    const child = spawn(process.execPath, ['experiments/legal-free-strategy.mjs', `--seed=${seed}`, `--years=${years}`, `--profile=${profile}`, `--out=${out}`], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', d => { err += d; });
    child.on('close', code => {
      try {
        if (code !== 0 && !fs.existsSync(out)) throw new Error(`exit ${code}: ${err.slice(-400)}`);
        const payload = JSON.parse(fs.readFileSync(out, 'utf8'));
        fs.rmSync(out, { force: true });
        const sample = payload.samples.at(-1), receipt = payload.receipt;
        resolve({ profile, seed, years, assessment: receipt.assessment, end: sample, layout: layoutMetrics(sample.buildings), actions: receipt.actions?.length, rejects: receipt.actions?.filter(a => !a.ok).length || 0 });
      } catch (e) { reject(e); }
    });
  });
}

const jobs = [];
for (const profile of profiles) for (const seed of seeds) jobs.push({ profile, seed });
const rows = [];
let cursor = 0;
async function worker() {
  while (cursor < jobs.length) {
    const job = jobs[cursor++];
    const row = await runOne(job.profile, job.seed);
    rows.push(row);
    console.log(`done ${row.profile} seed=${row.seed} ok=${row.assessment.ok} pop=${row.end.pop} food=${round(row.end.food)} tool=${round(row.end.tools)} layout=${JSON.stringify(row.layout)}`);
  }
}
await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, worker));
rows.sort((a, b) => profiles.indexOf(a.profile) - profiles.indexOf(b.profile) || seeds.indexOf(a.seed) - seeds.indexOf(b.seed));

const summary = profiles.map(profile => {
  const rs = rows.filter(r => r.profile === profile);
  return {
    profile, label: DESIGN_PROFILES[profile].label, n: rs.length,
    ok: rs.filter(r => r.assessment.ok).length,
    survival: rs.filter(r => r.assessment.survival).length,
    target: rs.filter(r => r.assessment.targetYear).length,
    meanPop: round(avg(rs.map(r => r.end.pop))), meanFood: round(avg(rs.map(r => r.end.food))), meanTools: round(avg(rs.map(r => r.end.tools))),
    meanNearest: round(avg(rs.map(r => r.layout.nearestMean))), meanSameType: round(avg(rs.map(r => r.layout.sameTypeMean))),
    meanHouseToProd: round(avg(rs.map(r => r.layout.houseToProdMean))), meanHouseToHall: round(avg(rs.map(r => r.layout.houseToHallMean))),
    meanCentroid: round(avg(rs.map(r => r.layout.centroidRadius))),
    meanActions: round(avg(rs.map(r => r.actions))), rejects: rs.reduce((n, r) => n + r.rejects, 0),
  };
});
console.log('\nprofile\tn\tok\tsurvival\ttarget\tpop\tfood\ttools\tnearest\tsameType\thouseToProd\thouseToHall\tcentroid\tactions\trejects');
for (const s of summary) {
  console.log([s.profile, s.n, `${s.ok}/${s.n}`, `${s.survival}/${s.n}`, `${s.target}/${s.n}`, s.meanPop, s.meanFood, s.meanTools, s.meanNearest, s.meanSameType, s.meanHouseToProd, s.meanHouseToHall, s.meanCentroid, s.meanActions, s.rejects].join('\t'));
}
const out = arg('out', null);
if (out) fs.writeFileSync(out, JSON.stringify({generatedAt: new Date().toISOString(), years, seeds, profiles, rows, summary}, null, 2) + '\n');

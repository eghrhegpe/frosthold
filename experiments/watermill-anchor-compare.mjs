// Compare watermill throughput anchored to a population ration rather than a fixed batch.
// Design study only: no golden, no production changes. Run: node experiments/watermill-anchor-compare.mjs
import { bootGame } from './game-api.mjs';

const { sim } = bootGame(37, { tutorial: false });
const gp = sim.GRAIN_PROCESS;
const jobs = sim.buildingDefs.mill.jobs;
const yearSeconds = gp.yearSeconds;
const foodPerPerson = gp.annualFoodPerPop;
const personRate = foodPerPerson / yearSeconds;
const breadYield = 3 / 2; // bakery: 2 flour -> 3 bread
const bakeryFlourRate = 2 / 6; // base full-tool cycle at full tool coverage
const rows = [
  { id: 'legacy', label: '旧水磨（每批6/5秒，1岗）', jobs: 1, ratePerJob: gp.waterBatch / 5 },
  { id: 'new-6-per-job', label: '6人/岗位（本次实现，2岗）', jobs, ratePerJob: gp.waterRatePerJob },
  { id: 'new-6-total', label: '6人/整栋拆分到2岗', jobs, ratePerJob: gp.waterRatePerJob / jobs },
  { id: 'one-bakery-7.5', label: '7.5人/岗位（1水磨≈1面包房）', jobs, ratePerJob: 7.5 * personRate },
  { id: 'one-bakery-7.5-total', label: '7.5人/整栋拆分到2岗', jobs, ratePerJob: 7.5 * personRate / jobs },
];
const f = n => Number.isFinite(n) ? n.toFixed(3) : '-';
const pct = n => (n * 100).toFixed(0) + '%';
console.log('anchor people=' + gp.waterAnchorPeople + ', jobs=' + jobs + ', yearSeconds=' + yearSeconds + ', foodPerPerson=' + foodPerPerson + ', personRate=' + f(personRate));
console.log('id\tjobs\trate/job\tbuilding rate\tcycle(6)\traw-people/year\tbread-people/year\tbakery coverage');
for (const r of rows) {
  const total = r.jobs * r.ratePerJob;
  const rawPeople = total * yearSeconds / foodPerPerson;
  const breadPeople = total * breadYield * yearSeconds / foodPerPerson;
  const cycle = gp.waterBatch / r.ratePerJob;
  console.log([r.id, r.jobs, f(r.ratePerJob), f(total), cycle.toFixed(2), f(rawPeople), f(breadPeople), pct(total / bakeryFlourRate)].join('\t'));
}

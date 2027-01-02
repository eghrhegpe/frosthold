// A5 体验/路径审查：合法 32 人 F4 基线。
// - 水渠阻路：同一张已清理地图上比较“水渠占用 vs 临时隐藏该占用”的 hall→采集小屋路线（只读探针，不改存档）。
// - 施工体验：通过公开 GameAPI 连续提交 1 水车 + 10 水渠，记录接单与全部完工耗时。
// - 田区拆地力：合法豆类收获→养地，拆除关节格（id 4）把 32 畦拆成 1+30；检查只有一块继承养地。
// - 真机 Chromium/WebGL 截图：施工中、相邻水渠、拆分后养地/普通田区检查器。
// Run: node build.mjs && node experiments/agriculture-a5-review.mjs [--out-dir=docs/assets/agriculture-a5-2027-01-02] [--json-out=experiments/fixtures/f4-medium/agriculture-a5-review-2027-01-02.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { bootGame } from './game-api.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
const fixturePath = path.join(here, 'fixtures/f4-medium/seed2027-32-baseline.json');
const BASE_RAW = fs.readFileSync(fixturePath, 'utf8');
const arg = (k, d) => process.argv.slice(2).find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=') || d;
const outDir = path.resolve(root, arg('out-dir', 'docs/assets/agriculture-a5-2027-01-02'));
const jsonOut = path.resolve(root, arg('json-out', 'experiments/fixtures/f4-medium/agriculture-a5-review-2027-01-02.json'));
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(path.dirname(jsonOut), { recursive: true });

const r4 = v => Math.round(v * 10000) / 10000;
const PLAN = { waterwheel: [-2, 8], channels: [[-3, 8], [-4, 8], [-5, 8], [-5, 7], [-5, 6], [-5, 5], [-5, 4], [-5, 3], [-5, 2], [-5, 1]] };

function installPathProbe(api) {
  return api.__pathProbe;
}

// ---------- 1) Node 可复现路径/施工/拆分数据 ----------
function nodePathAudit() {
  const PATCH = `
GameAPI.__pathProbe={
 path:(sx,sz,tx,tz)=>{const p=findPath(sx,sz,tx,tz);let cost=0;for(const q of p){const t=grid[Math.floor(q.z+HALF_H)*GRID_W+Math.floor(q.x+HALF_W)];cost+=t?travelCost(t):0}return {steps:p.length,cost:+cost.toFixed(2),points:p.map(q=>[+q.x.toFixed(2),+q.z.toFixed(2)])}},
 hide:(id)=>{const t=grid.find(t=>t.build&&t.build.id===id);if(!t)return {ok:false};window.__a5Hidden={t,b:t.build};t.build=null;return {ok:true,tile:[t.x,t.z],wx:t.wx,wz:t.wz,type:window.__a5Hidden.b.type}},
 show:()=>{const h=window.__a5Hidden;if(!h)return false;h.t.build=h.b;window.__a5Hidden=null;return true}
};`;
  const { sim, api } = bootGame(2027, { nativeRaw: BASE_RAW, experimentPatch: PATCH });
  const P = installPathProbe(api);
  const startPath = P.path(0, 0, 4, 5);
  const r = api.execute({ type: 'build', building: 'channel', x: -5, z: 3, rot: 0 });
  if (!r.ok) throw new Error('channel build failed: ' + JSON.stringify(r));
  let completedAt = null;
  for (let i = 0; i < 40; i++) {
    api.advance(5);
    if (api.observe().buildings.some(b => b.type === 'channel' && b.x === -5 && b.z === 3 && b.complete)) { completedAt = api.observe().time; break; }
  }
  const ch = sim.buildings.find(b => b.type === 'channel' && b.x === -5 && b.z === 3);
  const occupiedPath = P.path(0, 0, 4, 5);
  const hide = P.hide(ch.id);
  const hiddenPath = P.path(0, 0, 4, 5);
  P.show();
  const restoredPath = P.path(0, 0, 4, 5);
  return {
    target: 'hall(0,0)→gather(4,5)',
    channel: { x: -5, z: 3, completedAt: r4(completedAt), tile: hide.tile, wx: hide.wx, wz: hide.wz },
    before: { steps: startPath.steps, cost: startPath.cost },
    withChannel: { steps: occupiedPath.steps, cost: occupiedPath.cost },
    withoutChannelOccupancy: { steps: hiddenPath.steps, cost: hiddenPath.cost },
    restored: { steps: restoredPath.steps, cost: restoredPath.cost },
    changedRoute: JSON.stringify(occupiedPath.points) !== JSON.stringify(hiddenPath.points),
    costDeltaVsNoOccupancy: r4(occupiedPath.cost - hiddenPath.cost),
  };
}

function nodeQueueAudit() {
  const { sim, api } = bootGame(2027, { nativeRaw: BASE_RAW });
  const t0 = api.observe().time;
  const actions = [];
  const submit = (building, x, z) => {
    const r = api.execute({ type: 'build', building, x, z, rot: 0 });
    actions.push({ building, x, z, ok: r.ok, error: r.error || null, buildingId: r.result?.buildingId ?? null });
    if (!r.ok) throw new Error(`build ${building}@${x},${z} failed: ${r.error}`);
  };
  submit('waterwheel', ...PLAN.waterwheel);
  for (const [x, z] of PLAN.channels) submit('channel', x, z);
  const ids = actions.map(a => a.buildingId);
  const doneAt = new Map();
  for (let i = 0; i < 120 && doneAt.size < ids.length; i++) {
    api.advance(1);
    const o = api.observe();
    for (const b of o.buildings) if (ids.includes(b.id) && b.complete && !doneAt.has(b.id)) doneAt.set(b.id, r4(o.time - t0));
  }
  const o = api.observe();
  const pending = o.buildings.filter(b => ids.includes(b.id) && !b.complete).map(b => b.id);
  return {
    startTime: t0, accepted: actions.every(a => a.ok), queued: actions.length, pending,
    completionSecondsFromSubmit: Object.fromEntries(actions.map(a => [a.building === 'waterwheel' ? 'waterwheel' : `channel(${a.x},${a.z})`, doneAt.get(a.buildingId) ?? null])),
    allCompletedSeconds: doneAt.size === ids.length ? r4(Math.max(...doneAt.values())) : null,
  };
}

function nodeSplitAudit() {
  const { api } = bootGame(2027, { nativeRaw: BASE_RAW });
  const before = api.observe();
  const fieldIds = before.fields.map(f => f.id);
  api.execute({ type: 'setFallow', buildingId: 3, fallow: false });
  const cropRes = api.execute({ type: 'setFieldCrop', buildingId: 3, crop: 'beans' });
  if (!cropRes.ok) throw new Error('set beans failed: ' + cropRes.error);
  for (let i = 0; i < 16; i++) { api.advance(45); const o = api.observe(); if (o.year >= 18 && o.seasonIndex === 0) break; }
  const fertileObs = api.observe();
  const fieldsBeforeSplit = fertileObs.fields.map(f => ({ id: f.id, n: f.cells.length, soilState: f.soilState, soilBonus: f.soilBonus }));
  const dr = api.execute({ type: 'demolish', buildingId: 4 });
  if (!dr.ok) throw new Error('demolish plot 4 failed: ' + dr.error);
  api.advance(0.1);
  const after = api.observe();
  const fieldsAfter = after.fields.map(f => ({ id: f.id, n: f.cells.length, soilState: f.soilState, soilBonus: f.soilBonus })).sort((a, b) => b.n - a.n);
  return {
    startFields: fieldIds, beansCropAccepted: cropRes.ok,
    afterBeanYear: { time: r4(fertileObs.time), year: fertileObs.year, season: fertileObs.season, fields: fieldsBeforeSplit },
    demolishedPlot: 4, afterSplit: { time: r4(after.time), year: after.year, fields: fieldsAfter },
    onlyOneFragmentFertile: fieldsAfter.filter(f => f.soilState === 'fertile').length === 1,
    restoredFieldCount: fieldsAfter.length,
  };
}

// ---------- 2) 真机浏览器截图与 DOM 审查 ----------
function loadPlaywright() {
  for (const c of ['/opt/vm/preinstall/npm-global/lib/node_modules/playwright/index.js', 'playwright']) {
    try { return require(c); } catch (_) { }
  }
  throw new Error('playwright not found');
}
function findChromium() {
  for (const p of ['/usr/local/bin/chromium', '/usr/local/bin/chromium-browser', '/usr/bin/chromium']) if (fs.existsSync(p)) return p;
  throw new Error('chromium binary not found');
}

async function browserAudit() {
  if (!fs.existsSync(htmlPath)) throw new Error('frosthold-threejs.html missing; run node build.mjs first');
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ executablePath: findChromium(), args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errors = [];
  const shots = {};
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (_) { } }, ['frosthold-three-save', BASE_RAW]);
    await page.goto(pathToFileURL(htmlPath).href);
    await page.waitForFunction(() => window.GameAPI && document.getElementById('loading')?.classList.contains('hide'), null, { timeout: 30000 });
    await page.waitForTimeout(900);
    const readyInfo = await page.evaluate(() => { const o = GameAPI.observe(); return { time: o.time, year: o.year, season: o.season, pop: o.population?.count ?? o.pop, fields: o.fields.length }; });
    // 通过真实滚轮缩放 OrbitControls（不访问闭包内相机）；先点击检查器定位目标，再滚轮拉近到 44×44 的 minDistance。
    const zoomCanvas = async (notches = 16) => {
      await page.mouse.move(720, 430);
      for (let i = 0; i < notches; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(70); }
      await page.waitForTimeout(900);
    };

    // 连续提交水车 + 10 水渠（合法公开 GameAPI）
    const submitted = await page.evaluate((plan) => {
      const out = [];
      const run = (building, x, z) => { const r = GameAPI.execute({ type: 'build', building, x, z, rot: 0 }); out.push({ building, x, z, ok: r.ok, error: r.error || null, id: r.result?.buildingId ?? null }); };
      run('waterwheel', plan.waterwheel[0], plan.waterwheel[1]);
      for (const [x, z] of plan.channels) run('channel', x, z);
      GameAPI.advance(3);
      const o = GameAPI.observe();
      return { out, time: o.time, incomplete: o.buildings.filter(b => ['waterwheel', 'channel'].includes(b.type) && !b.complete).map(b => ({ id: b.id, type: b.type, x: b.x, z: b.z, progress: b.progress })) };
    }, PLAN);
    await zoomCanvas(16);
    shots.construction = path.join(outDir, 'construction-in-progress.png');
    await page.screenshot({ path: shots.construction });

    // 推进到全部完工，同时记录每秒完成的新建筑
    const completion = await page.evaluate(() => {
      const ids = GameAPI.observe().buildings.filter(b => ['waterwheel', 'channel'].includes(b.type)).map(b => b.id);
      const done = {}; const t0 = GameAPI.observe().time;
      for (let i = 0; i < 120; i++) {
        GameAPI.advance(1);
        const o = GameAPI.observe();
        for (const b of o.buildings) if (ids.includes(b.id) && b.complete && done[b.id] === undefined) done[b.id] = +(o.time - t0).toFixed(2);
        if (Object.keys(done).length === ids.length) break;
      }
      const o = GameAPI.observe();
      return { time: o.time, allDone: Object.keys(done).length === ids.length, maxSeconds: Math.max(...Object.values(done)), done, incomplete: o.buildings.filter(b => ids.includes(b.id) && !b.complete).map(b => b.id) };
    });
    await page.waitForTimeout(400);

    // 选中相邻水渠之一（-5,3），打开检查器并聚焦
    const clickInspect = async (pred) => {
      if (!(await page.locator('#pagePanel.open').count())) {
        await page.click('#navPages [data-page="overview"]').catch(() => { });
        await page.waitForTimeout(350);
      }
      if (!(await page.locator('[data-world-manager]').count())) {
        const opened = await page.evaluate(() => { const b = document.querySelector('[data-action="world:manage"]'); if (!b) return false; b.click(); return true; });
        if (opened) await page.waitForTimeout(500);
      }
      const idx = await page.evaluate((expr) => GameAPI.observe().buildings.findIndex(eval(expr)), pred);
      if (idx < 0) throw new Error('building not found for inspect: ' + pred);
      const clicked = await page.evaluate((idx) => {
        const btn = document.querySelector(`#pageContent [data-inspect="${idx}"]`);
        if (!btn) return false;
        btn.click();
        return true;
      }, idx);
      if (!clicked) throw new Error('inspect button missing idx=' + idx);
      await page.waitForTimeout(700);
      return await page.evaluate(() => ({ title: document.getElementById('inspectTitle')?.textContent || '', text: document.getElementById('inspectText')?.textContent || '', status: document.getElementById('status')?.textContent || '' }));
    };
    const channelCard = await clickInspect('b => b.type === "channel" && b.x === -5 && b.z === 3');
    await zoomCanvas(16);
    shots.channels = path.join(outDir, 'channels-adjacent.png');
    await page.screenshot({ path: shots.channels });
    // 再选中水车，记录检查器文字并拍近景
    const wheelCard = await clickInspect('b => b.type === "waterwheel" && b.x === -2 && b.z === 8');
    await zoomCanvas(16);
    shots.wheel = path.join(outDir, 'waterwheel-close.png');
    await page.screenshot({ path: shots.wheel });

    // 田区拆分 + 地力显示：合法豆类跨年→养地，再拆关节格 id4
    const split = await page.evaluate(() => {
      GameAPI.execute({ type: 'setFallow', buildingId: 3, fallow: false });
      const cr = GameAPI.execute({ type: 'setFieldCrop', buildingId: 3, crop: 'beans' });
      for (let i = 0; i < 16; i++) { GameAPI.advance(45); const o = GameAPI.observe(); if (o.year >= 18 && o.seasonIndex === 0) break; }
      const before = GameAPI.observe().fields.map(f => ({ id: f.id, n: f.cells.length, soilState: f.soilState, soilBonus: f.soilBonus }));
      const dr = GameAPI.execute({ type: 'demolish', buildingId: 4 });
      GameAPI.advance(0.1);
      const o = GameAPI.observe();
      return { cropOk: cr.ok, demolishOk: dr.ok, demolishError: dr.error || null, before, after: o.fields.map(f => ({ id: f.id, n: f.cells.length, soilState: f.soilState, soilBonus: f.soilBonus })).sort((a, b) => b.n - a.n), time: o.time, year: o.year };
    });
    // 跨年后可能弹出“上一年回顾”模态框；等它出现后点击继续经营再拍检查器截图。
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => /继续经营/.test(b.textContent || '')), null, { timeout: 4000 }).catch(() => { });
    // A5 顺带发现：年回顾弹层的“继续经营”按钮当前没有绑点击事件（源码只给首个 [data-yb-close] 关闭按钮绑了 ybFbHide）；
    // 先实际点击“继续经营”验证 modal 仍在，再点真正绑了关闭事件的第一个 [data-yb-close]（×）继续截图。
    const okButtonFound = await page.evaluate(() => {
      const ok = [...document.querySelectorAll('button')].find(b => /继续经营/.test(b.textContent || ''));
      ok?.click(); return !!ok;
    });
    await page.waitForTimeout(250);
    const modalStillShownAfterOk = await page.evaluate(() => [...document.querySelectorAll('.yb-card,[role="dialog"]')].some(el => el.offsetParent !== null || el.getClientRects().length));
    const closeButtonClicked = await page.evaluate(() => { const close = document.querySelector('[data-yb-close]'); close?.click(); return !!close; });
    await page.waitForTimeout(800);
    const modalHiddenAfterClose = await page.evaluate(() => ![...document.querySelectorAll('.yb-card,[role="dialog"]')].some(el => el.offsetParent !== null || el.getClientRects().length));
    const yearbookReview = { okButtonFound, modalStillShownAfterOk, closeButtonClicked, modalHiddenAfterClose };
    // 养地片段（30畦，id 8 或实际产出中最新的 fertile group）
    const fertileGroup = split.after.find(f => f.soilState === 'fertile');
    const normalGroup = split.after.find(f => f.soilState === 'normal');
    if (!fertileGroup || !normalGroup) throw new Error('split missing soil groups: ' + JSON.stringify(split));
    const fertileCard = await clickInspect(`b => b.id === ${fertileGroup.id}`);
    await zoomCanvas(16);
    shots.soilFertile = path.join(outDir, 'soil-split-fertile.png');
    await page.screenshot({ path: shots.soilFertile });
    const normalCard = await clickInspect(`b => b.id === ${normalGroup.id}`);
    await zoomCanvas(16);
    shots.soilNormal = path.join(outDir, 'soil-split-normal.png');
    await page.screenshot({ path: shots.soilNormal });

    return { readyInfo, submitted, completion, channelCard, wheelCard, split, yearbookReview, fertileCard, normalCard, shots, errors };
  } finally {
    await browser.close();
  }
}

const reuseNode = process.argv.includes('--reuse-node-json') && fs.existsSync(jsonOut);
const prev = reuseNode ? JSON.parse(fs.readFileSync(jsonOut, 'utf8')) : null;
const result = {
  kind: 'agriculture-a5-review',
  schema: 1,
  date: '2027-01-02',
  fixture: path.relative(root, fixturePath),
  fixtureSha256: (await import('node:crypto')).createHash('sha256').update(BASE_RAW).digest('hex'),
  engineSha256: fs.existsSync(htmlPath) ? (await import('node:crypto')).createHash('sha256').update(fs.readFileSync(htmlPath)).digest('hex') : null,
  pathAudit: prev?.pathAudit ?? nodePathAudit(),
  queueAudit: prev?.queueAudit ?? nodeQueueAudit(),
  splitAudit: prev?.splitAudit ?? nodeSplitAudit(),
  browser: await browserAudit(),
};
fs.writeFileSync(jsonOut, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({
  pathAudit: result.pathAudit,
  queueAudit: result.queueAudit,
  splitAudit: result.splitAudit,
  browser: {
    construction: { incompleteAt3s: result.browser.submitted.incomplete.length, screenshot: result.browser.shots.construction },
    completion: { allDone: result.browser.completion.allDone, maxSeconds: result.browser.completion.maxSeconds, incomplete: result.browser.completion.incomplete },
    channelCard: result.browser.channelCard,
    wheelCard: result.browser.wheelCard,
    split: result.browser.split,
    fertileCard: result.browser.fertileCard,
    normalCard: result.browser.normalCard,
    shots: result.browser.shots,
    errors: result.browser.errors,
  },
  jsonOut: path.relative(root, jsonOut),
}, null, 2));
if (!result.pathAudit.changedRoute || !result.queueAudit.accepted || result.queueAudit.pending.length || !result.browser.completion.allDone || result.browser.errors.length || !result.browser.fertileCard.text.includes('养地') || !result.browser.normalCard.text.includes('普通') || !result.browser.split.demolishOk) process.exit(1);

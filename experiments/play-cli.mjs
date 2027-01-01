// 给 CLI / AI 用的步进式游玩工具：无头加载真实游戏模块，所有观察/动作/解释都走核心 GameAPI。
// 状态文件只保存「种子 + 动作账本 + 历史」；每条命令按动作账本确定性重放，再执行新动作。
// 用法见 help 或 docs/game-api-and-autonomous.md。
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';

const argv = process.argv.slice(2);
let file = null, seedOverride = null, siteLimitOverride = null;
const rest = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--file') { file = argv[++i]; continue; }
  if (a.startsWith('--file=')) { file = a.slice(7); continue; }
  if (a.startsWith('--seed=')) { seedOverride = Number(a.slice(7)); continue; }
  if (a.startsWith('--sites=')) { siteLimitOverride = Number(a.slice(8)); continue; }
  rest.push(a);
}
const cmd = rest[0];
const cmdArgs = rest.slice(1);

function usage(exitCode = 1) {
  console.log(`用法: node experiments/play-cli.mjs --file <state.json> <command> [args]

观察与规则:
  init [--seed=11]                 新建真实世界存档并写入状态文件
  status                           关键经营状态摘要
  observe                          完整 GameAPI.observe()（库存/产能/风险/建筑）
  legal [--sites=N]                列出当前合法动作（含锁定、材料缺口、选址）
  explain                          解释当前经营风险与各建筑阻塞
  explain build <type>             解释某建筑类型的解锁/成本/选址/效果
  explain building <id>            解释某座建筑的状态与阻塞原因

真实玩家动作（与浏览器同规则、同扣料）:
  build <type> [x z [rot]]         下单建造；省略坐标自动选距中心最近的合法点
  buildarea <type> <x1> <z1> <x2> <z2> [rot] 按矩形范围批量下单（顺序部分成功，逐格同 build 规则）
  demolish <id>                    拆除建筑/取消未完工工地
  pause <id> / resume <id>         暂停/恢复建筑
  priority <id> <1-3>              设置优先级
  staff <id> <limit>               设置已完工生产建筑岗位上限
  rolecap <role> <limit|reset>     设置全图职业上限；reset 恢复不限
  stopat <id> <value|auto>         设置库存停产线；auto 恢复自动
  crop <id> <crop>                 设置农田品种（barley/beans）
  fallow <id> <on|off>             暂停/恢复播种
  fieldauto <id>                   农田岗位恢复按面积自动分配
  forest <id> <cut|plant> <on|off> 开关护林小屋采伐/种植
  species <id> <oak|pine>          设置护林小屋补种树种
  work <posts|haul|crops|move> <on|off> 切换作业开关
  step <秒> / advance <秒>         推进模拟时间（0.05s 的整数倍，单次最多 3600 秒）

状态管理:
  spots <type> [n]                 列出合法选址
  history                          查看动作历史
  fork <new-state.json>            复制当前状态文件，用于分支探索
  reset                            删除状态文件`);
  process.exit(exitCode);
}

function readState() {
  if (!file || !fs.existsSync(file)) throw new Error('状态文件不存在；先执行 init（需要 --file <state.json>）');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete state.snapshot; // 旧状态文件可能残留未使用字段；动作账本才是唯一恢复来源
  return state;
}
function writeState(state) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}
function commitAction(api, state, action, label) {
  const r = api.execute(action);
  if (!r.ok) return r;
  state.actions = state.actions || [];
  state.actions.push(action);
  state.history = state.history || [];
  state.history.push({ at: Number((api.observe().time || 0).toFixed(2)), cmd: label });
  if (state.history.length > 300) state.history = state.history.slice(-300);
  writeState(state);
  return { ...r, observation: compactStatus(api) };
}
function compactStatus(api) {
  const o = api.observe();
  const ex = api.explain();
  return {
    time: o.time, year: o.year, season: o.season, seasonTime: o.seasonTime,
    population: o.population, resources: o.resources, needs: o.needs,
    firewood: o.firewood, tools: o.tools, storage: o.storage, labor: o.labor,
    production: o.production, buildSequence: o.buildSequence,
    buildings: o.buildings.map(b => ({ id: b.id, type: b.type, label: b.label, x: b.x, z: b.z, progress: b.progress, active: b.active, priority: b.priority, staffLimit: b.staffLimit, maxJobs: b.maxJobs, jobLimit: b.jobLimit, crew: b.crew, status: b.status, stopAt: b.stopAt, crop: b.crop, fallow: b.fallow })),
    issues: ex.issues || [], recentEvents: o.events.slice(-4),
  };
}
function replay(api, state) {
  for (let i = 0; i < (state.actions || []).length; i++) {
    const a = state.actions[i];
    if (a.type === 'step' || a.type === 'advance') {
      const r = api.advance(Number(a.seconds));
      if (!r.ok) throw new Error(`回放失败 @${i} ${a.type}: ${r.error}`);
    } else {
      const r = api.execute(a);
      if (!r.ok) throw new Error(`回放失败 @${i} ${a.type}: ${r.error}`);
    }
  }
}
function parseOnOff(v) {
  if (v === 'on' || v === '1' || v === 'true') return true;
  if (v === 'off' || v === '0' || v === 'false') return false;
  throw new Error('需要 on/off');
}
function parseNumber(v, name) {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${name} 需要数字`);
  return n;
}

if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help' || !file) usage(cmd && cmd !== 'help' && cmd !== '-h' && cmd !== '--help' ? 1 : 0);

if (cmd === 'reset') {
  if (fs.existsSync(file)) fs.unlinkSync(file);
  console.log(JSON.stringify({ ok: true, removed: file }));
  process.exit(0);
}

if (cmd === 'init') {
  const seed = Number.isFinite(seedOverride) ? seedOverride : 11;
  const { sim, api, worldSeed } = bootGame(seed);
  const state = { format: 'tianyuan-play-cli-v2', seed, worldSeed, actions: [], history: [] };
  writeState(state);
  console.log(JSON.stringify({ ok: true, file, seed, worldSeed, status: compactStatus(api), observation: api.observe() }, null, 2));
  process.exit(0);
}

const state = readState();
const { sim, api } = bootGame(state.worldSeed ?? state.seed ?? 11);
replay(api, state);

if (cmd === 'fork') {
  const dst = cmdArgs[0];
  if (!dst) throw new Error('fork 需要目标文件路径');
  fs.writeFileSync(dst, JSON.stringify(state, null, 2));
  console.log(JSON.stringify({ ok: true, from: file, to: dst, actions: (state.actions || []).length }));
} else if (cmd === 'status') {
  console.log(JSON.stringify({ ok: true, status: compactStatus(api) }, null, 2));
} else if (cmd === 'observe') {
  console.log(JSON.stringify({ ok: true, observation: api.observe() }, null, 2));
} else if (cmd === 'history') {
  console.log(JSON.stringify({ ok: true, history: state.history || [], actions: state.actions || [] }, null, 2));
} else if (cmd === 'legal') {
  const limit = Number.isFinite(siteLimitOverride) ? siteLimitOverride : 2;
  console.log(JSON.stringify({ ok: true, legal: api.legalActions({ sites: limit > 0, siteLimit: limit }) }, null, 2));
} else if (cmd === 'explain') {
  let target = undefined;
  if (cmdArgs[0] === 'build') target = { building: cmdArgs[1] };
  else if (cmdArgs[0] === 'building') target = { buildingId: Number(cmdArgs[1]) };
  else if (cmdArgs[0]) target = { building: cmdArgs[0] };
  const r = api.explain(target);
  console.log(JSON.stringify({ ok: r.ok !== false, ...r }, null, 2));
  if (r.ok === false) process.exitCode = 2;
} else if (cmd === 'spots') {
  const type = cmdArgs[0];
  if (!type) throw new Error('spots 需要建筑类型');
  console.log(JSON.stringify({ ok: true, type, spots: api.sites(type, Number(cmdArgs[1] || 5)) }, null, 2));
} else if (cmd === 'build') {
  const type = cmdArgs[0];
  if (!type) throw new Error('build 需要建筑类型');
  let x, z, rot;
  if (cmdArgs.length >= 3) {
    x = parseNumber(cmdArgs[1], 'x'); z = parseNumber(cmdArgs[2], 'z'); rot = Number.isFinite(Number(cmdArgs[3])) ? Number(cmdArgs[3]) : 0;
  } else {
    const spot = api.sites(type, 1)[0];
    if (!spot) {
      console.log(JSON.stringify({ ok: false, error: `没有找到 ${type} 的合法空地`, status: compactStatus(api) }, null, 2));
      process.exit(2);
    }
    [x, z, rot] = spot;
  }
  const label = `build ${type} ${x} ${z} ${rot}`;
  const r = commitAction(api, state, { type: 'build', building: type, x, z, rot }, label);
  console.log(JSON.stringify({ ok: r.ok, ...r, action: { type: 'build', building: type, x, z, rot } }, null, 2));
  if (!r.ok) process.exitCode = 2;
} else if (cmd === 'buildarea') {
  const type = cmdArgs[0];
  if (!type || cmdArgs.length < 5) throw new Error('buildarea 需要 <type> <x1> <z1> <x2> <z2> [rot]');
  const x1 = parseNumber(cmdArgs[1], 'x1'), z1 = parseNumber(cmdArgs[2], 'z1');
  const x2 = parseNumber(cmdArgs[3], 'x2'), z2 = parseNumber(cmdArgs[4], 'z2');
  const rot = Number.isFinite(Number(cmdArgs[5])) ? Number(cmdArgs[5]) : 0;
  const cells = [];
  for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++)
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) cells.push({ x, z });
  const action = { type: 'buildArea', building: type, cells, rot };
  const label = `buildarea ${type} ${x1} ${z1} ${x2} ${z2} ${rot}`;
  const r = commitAction(api, state, action, label);
  console.log(JSON.stringify({ ok: r.ok, ...r, action }, null, 2));
  if (!r.ok) process.exitCode = 2;
} else if (cmd === 'demolish') {
  const id = parseNumber(cmdArgs[0], 'buildingId');
  const r = commitAction(api, state, { type: 'demolish', buildingId: id }, `demolish ${id}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'pause' || cmd === 'resume' || cmd === 'toggle') {
  const id = parseNumber(cmdArgs[0], 'buildingId');
  let active = cmd === 'pause' ? false : cmd === 'resume' ? true : undefined;
  if (cmd === 'toggle') {
    const b = api.observe().buildings.find(x => x.id === id);
    if (!b) throw new Error('建筑不存在');
    active = !b.active;
  }
  const r = commitAction(api, state, { type: 'setActive', buildingId: id, active }, `${cmd} ${id}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'priority') {
  const id = parseNumber(cmdArgs[0], 'buildingId'), p = parseNumber(cmdArgs[1], 'priority');
  const r = commitAction(api, state, { type: 'setPriority', buildingId: id, priority: p }, `priority ${id} ${p}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'staff') {
  const id = parseNumber(cmdArgs[0], 'buildingId'), limit = parseNumber(cmdArgs[1], 'limit');
  const r = commitAction(api, state, { type: 'setStaff', buildingId: id, limit }, `staff ${id} ${limit}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'rolecap') {
  const role = cmdArgs[0], raw = cmdArgs[1];
  if (!role || raw === undefined) throw new Error('rolecap 需要 role 和 limit|reset');
  const limit = raw === 'reset' || raw === 'auto' ? 'reset' : parseNumber(raw, 'limit');
  const r = commitAction(api, state, { type: 'setRoleCap', role, limit }, `rolecap ${role} ${raw}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'stopat') {
  const id = parseNumber(cmdArgs[0], 'buildingId'), raw = cmdArgs[1];
  if (raw === undefined) throw new Error('stopat 需要 value|auto');
  const value = raw === 'auto' || raw === '∞' ? 'auto' : parseNumber(raw, 'value');
  const r = commitAction(api, state, { type: 'setStopAt', buildingId: id, value }, `stopat ${id} ${raw}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'crop') {
  const id = parseNumber(cmdArgs[0], 'buildingId'), crop = cmdArgs[1];
  const r = commitAction(api, state, { type: 'setFieldCrop', buildingId: id, crop }, `crop ${id} ${crop}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'fallow') {
  const id = parseNumber(cmdArgs[0], 'buildingId'), fallow = parseOnOff(cmdArgs[1]);
  const r = commitAction(api, state, { type: 'setFallow', buildingId: id, fallow }, `fallow ${id} ${fallow}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'fieldauto') {
  const id = parseNumber(cmdArgs[0], 'buildingId');
  const r = commitAction(api, state, { type: 'setFieldAuto', buildingId: id }, `fieldauto ${id}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'forest') {
  const id = parseNumber(cmdArgs[0], 'buildingId'), key = cmdArgs[1], enabled = parseOnOff(cmdArgs[2]);
  if (key !== 'cut' && key !== 'plant') throw new Error('forest key 需要 cut|plant');
  const r = commitAction(api, state, { type: 'setForestOption', buildingId: id, key, enabled }, `forest ${id} ${key} ${enabled}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'species') {
  const id = parseNumber(cmdArgs[0], 'buildingId'), species = cmdArgs[1];
  if (species !== 'oak' && species !== 'pine') throw new Error('species 需要 oak|pine');
  const r = commitAction(api, state, { type: 'setForestSpecies', buildingId: id, species }, `species ${id} ${species}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'work') {
  const key = cmdArgs[0], enabled = parseOnOff(cmdArgs[1]);
  const r = commitAction(api, state, { type: 'setWorkOption', key, enabled }, `work ${key} ${enabled}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else if (cmd === 'step' || cmd === 'advance') {
  const seconds = parseNumber(cmdArgs[0], 'seconds');
  if (seconds <= 0) throw new Error('seconds 必须为正数');
  const r = commitAction(api, state, { type: 'advance', seconds }, `${cmd} ${seconds}`);
  console.log(JSON.stringify({ ok: r.ok, ...r }, null, 2)); if (!r.ok) process.exitCode = 2;
} else {
  throw new Error('未知命令: ' + cmd + '（用 help 查看用法）');
}

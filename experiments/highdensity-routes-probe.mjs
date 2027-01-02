// 高密度住宅与贸易规则的只读探针（不推进模拟、不注入资源、不改规则）。
// 读取 77 人起点存档与 89 人高密度期末存档：民居/石基住宅/公寓升级合法性、
// 3×3/2×2 建筑合法落点、现有旅商与贸易站石料报价、GameAPI 是否暴露 trade 动作，
// 并重算 77→101 床的理论最低石料投资（仅静态推导，不代表实际可达）。
// 用法：node experiments/highdensity-routes-probe.mjs [--out=experiments/fixtures/highdensity-routes-probe/summary.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {bootGame} from './game-api.mjs';

const args = process.argv.slice(2);
const param = k => args.find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
const outPath = param('out') || path.resolve(import.meta.dirname, 'fixtures/highdensity-routes-probe/summary.json');
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;
const s77 = path.resolve(import.meta.dirname, 'fixtures/legal-growth-50-100/final-save.json');
const s89 = path.resolve(import.meta.dirname, 'fixtures/legal-growth-77-highdensity/final-save.json');

function probeSave(label, file) {
  const raw = fs.readFileSync(file, 'utf8');
  const {sim, api} = bootGame(2027, {challenge: true, tutorial: false, nativeRaw: raw});
  const o = api.observe();
  const houses = o.buildings.filter(b => b.type === 'house');
  const variantCounts = {};
  for (const h of houses) variantCounts[h.variant || 'ordinary'] = (variantCounts[h.variant || 'ordinary'] || 0) + 1;
  const upgradeHouseAll = api.legalActions({types: ['upgradeHouse']}).actions || [];
  const upgradeAptAll = api.legalActions({types: ['upgradeApartment']}).actions || [];
  const tradeActions = api.legalActions({types: ['trade'], sites: false}).actions || [];
  const sitesOf = t => api.sites(t, 500).length;
  const houseAccess = houses.map(h => {
    const ex = api.explain({building: 'house', x: h.x, z: h.z, rot: h.rot || 0});
    const acc = ex.building?.constructionExteriorAccess || {};
    return {id: h.id, x: h.x, z: h.z, variant: h.variant || 'ordinary', beds: h.beds || 0,
      exteriorWalkable: acc.exteriorWalkable || 0, villageReachable: acc.villageReachable || 0,
      upgradeHouseAllowed: upgradeHouseAll.some(a => a.buildingId === h.id && a.allowed),
      upgradeApartmentAllowed: upgradeAptAll.some(a => a.buildingId === h.id && a.allowed)};
  });
  const quotes = (sim.p2?.trade?.quotes || []).filter(q => q.fromKey === 'stone' || q.toKey === 'stone')
    .map(q => ({id: q.id, label: q.label, fromKey: q.fromKey, fromCost: q.fromCost, toKey: q.toKey, toAmount: q.toAmount, maxBatches: q.maxBatches}));
  const def = sim.buildingDefs?.tradingPost || null;
  const out = {
    label,
    fixture: {file: path.basename(file), sha256: crypto.createHash('sha256').update(raw).digest('hex')},
    map: `${sim.GRID_W}x${sim.GRID_H}`,
    time: round(o.time), year: o.year, season: o.seasonIndex, seasonTime: round(o.seasonTime, 1),
    pop: o.population.count, cap: o.population.cap,
    resources: {food: round(o.resources.food), wood: round(o.resources.wood), stone: round(o.resources.stone), tools: round(o.tools?.stock || 0), ore: round(o.resources.ore || 0)},
    houses: {total: houses.length, variants: variantCounts, totalBeds: houses.reduce((n, h) => n + (h.beds || 0), 0), exteriorAccessible: houseAccess.filter(h => h.exteriorWalkable > 0 && h.villageReachable > 0).length, detail: houseAccess},
    upgradeHouse: {
      totalActions: upgradeHouseAll.length,
      allowed: upgradeHouseAll.filter(a => a.allowed).length,
      sample: upgradeHouseAll[0] ? {cost: upgradeHouseAll[0].cost, effect: upgradeHouseAll[0].effect, reasons: upgradeHouseAll[0].reasons} : null,
    },
    upgradeApartment: {
      totalActions: upgradeAptAll.length,
      allowed: upgradeAptAll.filter(a => a.allowed).length,
      reasons: [...new Set(upgradeAptAll.flatMap(a => a.reasons || []))],
      sample: upgradeAptAll[0] ? {cost: upgradeAptAll[0].cost, effect: upgradeAptAll[0].effect, allowed: upgradeAptAll[0].allowed, reasons: upgradeAptAll[0].reasons} : null,
    },
    sites: {house: sitesOf('house'), stonePit: sitesOf('stonePit'), tradingPost: sitesOf('tradingPost'), plot: sitesOf('plot')},
    trade: {
      stationCount: (sim.p2?.trade?.posts?.() || []).length,
      stationDef: def ? {label: def.label, w: def.w, d: def.d, cost: def.cost} : null,
      stoneQuotes: quotes,
      gameApiTradeActions: tradeActions.length,
      notes: [
        '旧旅商（无贸易站）只在 year>=2 秋初 seasonTime>=12 每年一次，仅提供 leather→food 或 tools→food，不能用石料交易。',
        '贸易站需 3×3 合法落点与 9 木 8 石建造成本；建成且未暂停后开启周期商队（首批20秒、驻留75秒、离开后约150秒下一批）。',
        '当前 GameAPI legalActions 未暴露 trade 成交动作；p2.trade.execute 仅内部/UI 入口，未计入公开 GameAPI 合法经营路径。',
      ],
    },
  };
  return out;
}

const p77 = probeSave('77-start', s77);
const p89 = probeSave('89-highdensity', s89);

// 静态理论计算：假设所有目标民居满足施工条件，仅比较“需要多少石料买床位”。
const plans77 = [
  {name: '4座公寓（普通→石基→公寓逐级升级）', apartments: 4, stoneHouses: 0, stoneCost: 4 * (8 + 10), addedBeds: 4 * 6, finalBeds: 77 + 24},
  {name: '6座石基 + 3座其中升级公寓', apartments: 3, stoneHouses: 6, stoneCost: 6 * 8 + 3 * 10, addedBeds: 6 * 2 + 3 * 4, finalBeds: 77 + 24},
  {name: '2座公寓 + 1座石基', apartments: 2, stoneHouses: 1, stoneCost: 2 * 18 + 1 * 8, addedBeds: 2 * 6 + 1 * 2, finalBeds: 77 + 14},
  {name: '12座石基（旧方案）', apartments: 0, stoneHouses: 12, stoneCost: 12 * 8, addedBeds: 12 * 2, finalBeds: 77 + 24},
].map(p => ({...p, stoneGapFrom77: p.stoneCost - 49}));
const plans89 = [
  {name: '3座现有石基→公寓（+12床到101）', stoneCost: 3 * 10, addedBeds: 3 * 4, finalBeds: 89 + 12},
  {name: '4座现有石基→公寓（+16床到105）', stoneCost: 4 * 10, addedBeds: 4 * 4, finalBeds: 89 + 16},
].map(p => ({...p, stoneGapFrom89: p.stoneCost - p89.resources.stone}));

const summary = {
  kind: 'frosthold-highdensity-routes-probe',
  methodology: {
    save77: p77.fixture, save89: p89.fixture,
    note: '两存档均只读加载，未逐帧推进；无资源注入、无建筑放置。理论床位只按升级规则累加，不表示粮食/供热/施工可达性足够。',
  },
  saves: {start77: p77, highdensity89: p89},
  theory: {
    from77: {stone: 49, baseBeds: 77, plans: plans77, minimumStoneFor101: 72, minimumGapFor101: 23, maxBedsWithin49Stone: Math.max(...plans77.filter(p => p.stoneCost <= 49).map(p => p.finalBeds))},
    from89: {stone: p89.resources.stone, baseBeds: 89, plans: plans89, minimumStoneFor101: 30, minimumGapFor101: 29},
  },
  conclusions: [
    '三层公寓机制在当前主线存在且 GameAPI 可查询 upgradeApartment；只使用 upgradeHouse 的 89 人上限不能外推到公寓方案。',
    '77 人存档石料 49，达到 101 床的理论最低总成本为 72 石（4 座公寓逐级升级），理论缺口 23 石；在 49 石内理论最高可到 91 床（2 公寓+1 石基，耗 44 石）。',
    '89 人存档已有 6 座石基但石料仅 1；从 89 到 101 床还需 3 座石基升级公寓共 30 石，理论缺口 29 石。',
    '两个存档的 stonePit 与 tradingPost 合法落点均为 0，采石场已耗尽；旧旅商不换石料；贸易站即使规则允许石料贸易，也因缺少 3×3 落点与 8 石建造成本而不可在当前布局落地。',
    'GameAPI 当前没有 trade 成交动作；纯公开 GameAPI 合法经营实验不能执行贸易站成交，需作为能力缺口记录。',
  ],
};
fs.mkdirSync(path.dirname(outPath), {recursive: true});
fs.writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));

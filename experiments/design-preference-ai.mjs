// 建筑设计偏好层：只重排 GameAPI.sites 返回的合法候选点，不改变经营决策、成本或规则。
// 经营策略仍由 adaptive-village-policy 决定“建什么”；本模块只回答“在合法位置里建哪里更符合设计偏好”。
const RESIDENTIAL = new Set(['house', 'dorm']);
const STORAGE = new Set(['granary', 'barn', 'hall']);
const PRODUCTION = new Set(['woodcutter', 'mine', 'blacksmith', 'tailor', 'lumber', 'hunter', 'gather', 'mill', 'bakery', 'stonePit']);

export const DESIGN_PROFILES = Object.freeze({
  neutral: {label: '无偏好（原 GameAPI 顺序）', weights: {}},
  compact: {
    label: '紧凑集镇：靠近中心、同类成簇、少留白',
    weights: {center: .6, hall: .3, houses: .45, sameType: .65, spacing: -.25, storage: .2},
  },
  commons: {
    label: '广场集居：围绕议事厅、住宅区远离作坊、留出间距',
    weights: {center: .35, hall: .75, houses: .25, sameType: .15, spacing: .35, houseBuffer: .35, storage: .15},
  },
  homestead: {
    label: '田园散居：贴近住宅、间距宽松、远离开采与作坊',
    weights: {center: .15, hall: .25, houses: .55, sameType: .35, spacing: .35, houseBuffer: .5, storage: .15},
  },
});

const decay = (d, scale) => Number.isFinite(d) ? Math.exp(-d / scale) : 0;
const nearest = (x, z, list) => {
  let best = Infinity;
  for (const b of list) {
    if (!Number.isFinite(b.x) || !Number.isFinite(b.z)) continue;
    const d = Math.hypot(x - b.x, z - b.z);
    if (d < best) best = d;
  }
  return best;
};

export function siteFeatures(type, spot, observation) {
  const [x, z] = spot;
  const buildings = (observation?.buildings || []).filter(b => b && Number.isFinite(b.x) && Number.isFinite(b.z) && b.type !== 'plot');
  const same = buildings.filter(b => b.type === type);
  const houses = buildings.filter(b => RESIDENTIAL.has(b.type));
  const production = buildings.filter(b => PRODUCTION.has(b.type));
  const storage = buildings.filter(b => STORAGE.has(b.type));
  const others = buildings;
  const nAny = nearest(x, z, others);
  const nSame = nearest(x, z, same);
  const nHouse = nearest(x, z, houses);
  const nProd = nearest(x, z, production);
  const nStorage = nearest(x, z, storage);
  const nHall = nearest(x, z, buildings.filter(b => b.type === 'hall'));
  return {
    center: decay(Math.hypot(x, z), 8),
    hall: decay(nHall, 6),
    houses: decay(nHouse, 6),
    sameType: decay(nSame, 8),
    spacing: Number.isFinite(nAny) ? Math.min(1, nAny / 8) : 1,
    storage: decay(nStorage, 8),
    houseBuffer: RESIDENTIAL.has(type) && Number.isFinite(nProd) ? Math.min(1, nProd / 8) : 0,
  };
}

export function scoreSite(type, spot, observation, profile) {
  const weights = profile?.weights || {};
  const features = siteFeatures(type, spot, observation);
  let score = 0;
  for (const [key, weight] of Object.entries(weights)) score += weight * (features[key] || 0);
  return {score, features};
}

// 返回新的排名与可解释明细；不读 sim、不写世界。
export function rankDesignSites(type, spots, observation, profile, {limit = spots.length, pool = 96} = {}) {
  if (!profile || !Object.keys(profile.weights || {}).length || type === 'plot') return spots.slice(0, limit);
  const ranked = spots.slice(0, pool).map((spot, index) => {
    const {score, features} = scoreSite(type, spot, observation, profile);
    return {spot, score, features, index};
  }).sort((a, b) =>
    b.score - a.score ||
    Math.hypot(a.spot[0], a.spot[1]) - Math.hypot(b.spot[0], b.spot[1]) ||
    a.index - b.index);
  return ranked.slice(0, limit).map(r => r.spot);
}

// 只包装公开 GameAPI.sites；其余调用原样委托，execute/advance/observe 完全未改。
export function withDesignPreference(api, profile) {
  if (!profile || !Object.keys(profile.weights || {}).length) return api;
  const originalSites = api.sites.bind(api);
  const preferenceLog = [];
  const sites = (type, limit = 5) => {
    if (type === 'plot') return originalSites(type, limit);
    const pool = Math.max(limit, 96);
    const candidates = originalSites(type, pool);
    const observation = api.observe();
    const ranked = rankDesignSites(type, candidates, observation, profile, {limit, pool});
    if (ranked[0]) {
      const detail = scoreSite(type, ranked[0], observation, profile);
      preferenceLog.push({time: observation.time, type, spot: ranked[0], score: detail.score, features: detail.features});
    }
    return ranked;
  };
  return new Proxy(api, {
    get(target, prop) {
      if (prop === 'sites') return sites;
      if (prop === 'preferenceLog') return preferenceLog;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

// 独立于决策器的布局指标；只读观察/终局采样，不参与打分。
export function layoutMetrics(buildings) {
  const list = (buildings || []).filter(b => b && Number.isFinite(b.x) && Number.isFinite(b.z) && b.type !== 'plot');
  const houses = list.filter(b => RESIDENTIAL.has(b.type));
  const production = list.filter(b => PRODUCTION.has(b.type));
  const hall = list.find(b => b.type === 'hall');
  const nearestMean = (items, pool) => {
    if (!items.length || !pool.length) return null;
    const vals = items.map(b => {
      let best = Infinity;
      for (const o of pool) {
        if (o === b) continue;
        const d = Math.hypot(b.x - o.x, b.z - o.z);
        if (d < best) best = d;
      }
      return Number.isFinite(best) ? best : null;
    }).filter(v => v !== null);
    return vals.length ? +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2) : null;
  };
  const byType = new Map();
  for (const b of list) { if (!byType.has(b.type)) byType.set(b.type, []); byType.get(b.type).push(b); }
  const sameTypeDists = [];
  for (const group of byType.values()) {
    if (group.length < 2) continue;
    for (const b of group) {
      let best = Infinity;
      for (const o of group) if (o !== b) best = Math.min(best, Math.hypot(b.x - o.x, b.z - o.z));
      if (Number.isFinite(best)) sameTypeDists.push(best);
    }
  }
  const houseToProd = houses.length && production.length
    ? houses.map(h => Math.min(...production.map(p => Math.hypot(h.x - p.x, h.z - p.z)))).reduce((a, b) => a + b, 0) / houses.length
    : null;
  const houseToHall = houses.length && hall
    ? houses.map(h => Math.hypot(h.x - hall.x, h.z - hall.z)).reduce((a, b) => a + b, 0) / houses.length
    : null;
  return {
    buildings: list.length,
    nearestMean: nearestMean(list, list),
    sameTypeMean: sameTypeDists.length ? +(sameTypeDists.reduce((a, b) => a + b, 0) / sameTypeDists.length).toFixed(2) : null,
    houseToProdMean: houseToProd === null ? null : +houseToProd.toFixed(2),
    houseToHallMean: houseToHall === null ? null : +houseToHall.toFixed(2),
    centroidRadius: list.length ? +(list.map(b => Math.hypot(b.x, b.z)).reduce((a, b) => a + b, 0) / list.length).toFixed(2) : null,
  };
}

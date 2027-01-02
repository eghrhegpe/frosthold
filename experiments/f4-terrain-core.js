/* F4 standalone terrain field prototype (not wired into the game).
 * Pure coordinate-local generation: the same seed + world coordinate produces
 * the same tile at every map size. 22/44/66/132 maps are centered crops of one
 * infinite field, so larger worlds never re-rank or reshuffle smaller ones.
 */
(function (root) {
  'use strict';
  const VERSION = 'f4-preview-0.2.0';
  const F4_SIZES = Object.freeze([22, 44, 66, 132]);
  const TERRITORY_SIZE = 11;
  const S = Object.freeze({
    elev: 11, moisture: 23, detail: 31, forest: 47, mineral: 59, rockDetail: 67,
    riverWarp: 71, riverWidth: 79, bank: 83, treeA: 97, treeB: 101, treeC: 103,
    treeD: 107, species: 109, pineRegion: 113, starter: 127
  });
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  function hash32(seed, x, z, salt) {
    let h = Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(x | 0, 0x85ebca6b) ^ Math.imul(z | 0, 0xc2b2ae35) ^ Math.imul(salt | 0, 0x27d4eb2f);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    h ^= h >>> 15;
    return h >>> 0;
  }
  function unit(seed, x, z, salt) { return hash32(seed, x, z, salt) / 4294967296; }
  function valueNoise(seed, x, z, salt) {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const sx = smooth(fx), sz = smooth(fz);
    const a = unit(seed, ix, iz, salt), b = unit(seed, ix + 1, iz, salt);
    const c = unit(seed, ix, iz + 1, salt), d = unit(seed, ix + 1, iz + 1, salt);
    return lerp(lerp(a, b, sx), lerp(c, d, sx), sz);
  }
  function fbm(seed, x, z, scale, octaves, salt) {
    let n = 0, amp = 1, tot = 0, f = 1;
    for (let o = 0; o < octaves; o++) {
      n += valueNoise(seed, x * f / scale + o * 17.3, z * f / scale + o * 9.7, salt + o * 101) * amp;
      tot += amp; amp *= 0.5; f *= 2.03;
    }
    return n / tot;
  }
  function rawRock(seed, x, z) {
    return 0.72 * fbm(seed, x, z, 22, 3, S.mineral) + 0.28 * fbm(seed, x, z, 5.2, 2, S.rockDetail);
  }
  function seedCalibration(seed) {
    // A seed-level constant sampled on a fixed world-space lattice. It is
    // independent of map dimensions (so nested crops still match) and keeps
    // a seed's whole 66/132 map from being uniformly barren or uniformly rock
    // just because its coarse noise happened to start low/high.
    let rock = 0, n = 0;
    for (let ix = -2; ix <= 2; ix++) for (let iz = -2; iz <= 2; iz++) {
      rock += rawRock(seed, ix * 17 + 5.5, iz * 17 - 3.5); n++;
    }
    return { rock: rock / n };
  }
  function riverSpec(seed) {
    const cal = seedCalibration(seed);
    const angle = unit(seed, 17, 29, S.riverWarp) * Math.PI;
    const nx = -Math.sin(angle), nz = Math.cos(angle); // across-river normal
    const tx = Math.cos(angle), tz = Math.sin(angle);
    const amp = 0.65 + unit(seed, 31, 37, S.riverWarp + 3) * 0.35;
    const warp0 = (fbm(seed, 41.3, 3.7, 24, 3, S.riverWarp) - 0.5) * 2;
    const side = unit(seed, 41, 43, S.riverWarp + 7) < 0.5 ? -1 : 1;
    const wanted = side * (8.7 + unit(seed, 47, 53, S.riverWarp + 11) * 0.7);
    // Keep the centerline at the origin at the chosen offset; only the
    // meander away from the origin comes from noise.
    const offset = wanted - amp * warp0;
    // Local starter guarantee only inside the initial 22x22: a grove away
    // from the river and a small rock outcrop on a tangent. Anchors are
    // seed/coordinate local and do not change with map size.
    const tangentSide = unit(seed, 59, 61, S.starter) < 0.5 ? -1 : 1;
    const groveR = 6.7 + unit(seed, 63, 65, S.starter + 3) * 0.5;
    const rockR = 7.1 + unit(seed, 67, 71, S.starter + 7) * 0.5;
    const grove = { x: -side * nx * groveR + tx * tangentSide * 1.3, z: -side * nz * groveR + tz * tangentSide * 1.3 };
    const rock = { x: tx * tangentSide * rockR - nx * side * 0.8, z: tz * tangentSide * rockR - nz * side * 0.8 };
    return { angle, nx, nz, tx, tz, amp, offset, grove, rock, rockCal: cal.rock };
  }
  function blobBoost(worldX, worldZ, anchor, radius, strength) {
    const dx = worldX - anchor.x, dz = worldZ - anchor.z;
    const q = (dx * dx + dz * dz) / (radius * radius);
    return q >= 1 ? 0 : Math.pow(1 - q, 1.5) * strength;
  }
  function riverAt(seed, x, z, spec) {
    const t = x * spec.tx + z * spec.tz;
    const across = x * spec.nx + z * spec.nz;
    const warp = (fbm(seed, t + 41.3, 3.7, 24, 3, S.riverWarp) - 0.5) * 2;
    const center = spec.offset + spec.amp * warp;
    const dist = Math.abs(across - center);
    const halfWidth = 1.08 + unit(seed, 61, 67, S.riverWidth) * 0.20 +
      (valueNoise(seed, t * 0.17 + 5.1, 2.3, S.riverWidth + 5) - 0.5) * 0.36;
    const bank = (valueNoise(seed, x * 0.42, z * 0.42, S.bank) - 0.5) * 0.50;
    return { dist, halfWidth, edge: dist - (halfWidth + bank), t };
  }

  function tileAt(seed, worldX, worldZ, spec) {
    const gx = Math.floor(worldX), gz = Math.floor(worldZ);
    const plaza = Math.abs(worldX) < 4.5 && Math.abs(worldZ) < 4.5;
    const elevation = fbm(seed, worldX, worldZ, 46, 3, S.elev);
    const wetNoise = fbm(seed, worldX, worldZ, 29, 3, S.moisture);
    const wetDetail = fbm(seed, worldX, worldZ, 8.5, 2, S.detail);
    const river = riverAt(seed, worldX, worldZ, spec);
    const riparian = river.edge <= 0 ? 1 : clamp(1 - river.edge / 5.2, 0, 1);
    const moisture = clamp(0.56 * wetNoise + 0.24 * wetDetail + 0.10 + 0.30 * riparian * riparian, 0, 1);
    const forestBase = fbm(seed, worldX, worldZ, 14.5, 3, S.forest);
    const forestFine = fbm(seed, worldX, worldZ, 4.6, 2, S.forest + 9);
    const groveBoost = blobBoost(worldX, worldZ, spec.grove, 5.0, 0.58);
    const forestScore = 0.60 * forestBase + 0.24 * forestFine + 0.25 * moisture - 0.03 + groveBoost;
    const mineral = fbm(seed, worldX, worldZ, 22, 3, S.mineral);
    const rockFine = fbm(seed, worldX, worldZ, 5.2, 2, S.rockDetail);
    // The guaranteed starter grove wins over stray ore, and natural ore is
    // dampened inside the initial 22x22 so the starter outcrop stays small.
    const r0 = Math.hypot(worldX, worldZ);
    const starterRockDamp = 1 - smoothstep(7, 12, r0);
    const rockScore = (0.72 * mineral + 0.28 * rockFine) - spec.rockCal + 0.5 -
      0.16 * riparian - 0.05 * moisture +
      blobBoost(worldX, worldZ, spec.rock, 2.6, 0.90) -
      starterRockDamp * 0.16 - groveBoost * 1.2;
    const water = !plaza && river.edge <= 0;
    const rock = !plaza && !water && rockScore > 0.63;
    const forest = !plaza && !water && !rock && forestScore > 0.565;
    let type = plaza ? 'grass' : water ? 'water' : rock ? 'rock' : forest ? 'forest' : 'grass';
    const trees = [];
    if (type === 'forest') {
      const density = smoothstep(0.565, 0.72, forestScore);
      let count = 1;
      if (unit(seed, gx, gz, S.treeA) < density) count++;
      if (unit(seed, gx, gz, S.treeB) < density * 0.55) count++;
      const regionalPine = fbm(seed, worldX, worldZ, 38, 2, S.pineRegion);
      const pineProb = clamp(0.18 + (moisture - 0.45) * 0.7 + (regionalPine - 0.5) * 0.55, 0.05, 0.85);
      for (let k = 0; k < count; k++) {
        const a = unit(seed, gx, gz, S.treeC + k * 13), b = unit(seed, gx, gz, S.treeD + k * 13);
        trees.push({
          species: unit(seed, gx, gz, S.species + k * 17) < pineProb ? 'pine' : 'oak',
          dx: (a - 0.5) * 0.62,
          dz: (b - 0.5) * 0.62,
          scale: 0.75 + unit(seed, gx, gz, S.starter + k * 19) * 0.55,
        });
      }
    }
    return {
      type, plaza, worldX, worldZ, gx, gz,
      elevation, moisture, mineral, forestScore, rockScore,
      riverCenterDist: river.dist, riverEdge: river.edge, halfWidth: river.halfWidth,
      trees, treeCount: trees.length,
      oak: trees.filter(t => t.species === 'oak').length,
      pine: trees.filter(t => t.species === 'pine').length,
    };
  }

  function generateMap(seed, width, height = width) {
    // F4 contract: square, even multiple of 11. This keeps cell centres on the
    // same half-integer lattice as the 11x11 territory grid and avoids the
    // half-cell shift that mixing odd/even dimensions would introduce.
    if (!Number.isInteger(width) || width !== height || width < 22 || width % 22 !== 0) {
      throw new RangeError('F4 map size must be an even multiple of 11 (>=22), e.g. 22, 44, 66, 132');
    }
    const s = seed >>> 0, spec = riverSpec(s);
    const cells = [];
    for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) {
      const worldX = x - width / 2 + 0.5, worldZ = z - height / 2 + 0.5;
      const c = tileAt(s, worldX, worldZ, spec);
      cells.push({ x, z, wx: worldX, wz: worldZ, ...c });
    }
    return { seed: s, width, height, cells };
  }

  function summarizeCells(cells) {
    const out = { total: cells.length, water: 0, forest: 0, rock: 0, grass: 0, trees: 0, oak: 0, pine: 0 };
    for (const c of cells) {
      out[c.type] = (out[c.type] || 0) + 1;
      out.trees += c.treeCount; out.oak += c.oak; out.pine += c.pine;
    }
    out.forestPct = out.total ? out.forest / out.total * 100 : 0;
    out.rockPct = out.total ? out.rock / out.total * 100 : 0;
    out.waterPct = out.total ? out.water / out.total * 100 : 0;
    return out;
  }
  function summarizeMap(map) { return summarizeCells(map.cells); }

  function centralCrop(map, size = 22) {
    const h = size / 2, hh = map.height / 2;
    return map.cells.filter(c => c.wx > -h && c.wx <= h && c.wz > -h && c.wz <= h && Math.abs(c.wz) <= hh && Math.abs(c.wx) <= map.width / 2);
  }
  function centralCellsAnySize(map, R = 11) {
    const hw = map.width / 2, hh = map.height / 2;
    return map.cells.filter(c => c.wx > -R && c.wx <= R && c.wz > -R && c.wz <= R &&
      Math.abs(c.wx) <= hw && Math.abs(c.wz) <= hh);
  }
  function cropByWorld(map, x0, x1, z0, z1) {
    return map.cells.filter(c => c.wx > x0 && c.wx <= x1 && c.wz > z0 && c.wz <= z1);
  }
  // Territory identity comes from world space, never from array indices.
  function territoryCoord(worldX, worldZ) {
    return { tx: Math.floor(worldX / TERRITORY_SIZE), tz: Math.floor(worldZ / TERRITORY_SIZE) };
  }
  function territoryKey(worldX, worldZ) {
    const t = territoryCoord(worldX, worldZ);
    return t.tx + ',' + t.tz;
  }
  function territoryBlocks(map) {
    const size = TERRITORY_SIZE;
    if (map.width % size || map.height % size) return null;
    const cols = map.width / size, rows = map.height / size;
    const minTx = -map.width / 2 / size, minTz = -map.height / 2 / size;
    const byKey = new Map();
    for (let tz = minTz; tz < minTz + rows; tz++) for (let tx = minTx; tx < minTx + cols; tx++) {
      byKey.set(tx + ',' + tz, { tx, tz, x0: tx * size, x1: (tx + 1) * size, z0: tz * size, z1: (tz + 1) * size, cells: [] });
    }
    for (const c of map.cells) {
      const b = byKey.get(territoryKey(c.wx, c.wz));
      if (b) b.cells.push(c);
    }
    const blocks = [];
    for (let tz = minTz; tz < minTz + rows; tz++) for (let tx = minTx; tx < minTx + cols; tx++) {
      const b = byKey.get(tx + ',' + tz);
      const s = summarizeCells(b.cells);
      blocks.push({ index: (tz - minTz) * cols + (tx - minTx), tx, tz, cols, rows, x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, ...s });
    }
    return blocks;
  }
  function initialTerritoryBlocks(cols) {
    const c0 = cols / 2 - 1, r0 = cols / 2 - 1;
    return [r0 * cols + c0, r0 * cols + c0 + 1, (r0 + 1) * cols + c0, (r0 + 1) * cols + c0 + 1];
  }
  function initialTerritoryQuadrants(map) {
    const rects = [
      { key: 'TL', tx: -1, tz: -1, label: '左上 (-x,-z)', x0: -11, x1: 0, z0: -11, z1: 0 },
      { key: 'TR', tx: 0, tz: -1, label: '右上 (+x,-z)', x0: 0, x1: 11, z0: -11, z1: 0 },
      { key: 'BL', tx: -1, tz: 0, label: '左下 (-x,+z)', x0: -11, x1: 0, z0: 0, z1: 11 },
      { key: 'BR', tx: 0, tz: 0, label: '右下 (+x,+z)', x0: 0, x1: 11, z0: 0, z1: 11 },
    ];
    return rects.map(r => ({ ...r, counts: summarizeCells(cropByWorld(map, r.x0, r.x1, r.z0, r.z1)) }));
  }
  function riverDistanceFromPlaza(map) {
    let min = Infinity;
    for (const c of map.cells) if (c.plaza) min = Math.min(min, c.riverEdge);
    return min;
  }
  function starterAudit(map) {
    const central = centralCellsAnySize(map);
    const s = summarizeCells(central);
    const built = map.cells.find(c => c.x === map.width / 2 && c.z === map.height / 2); // unused guard
    const plazaClean = central.filter(c => c.plaza).every(c => c.type === 'grass' && c.treeCount === 0);
    return {
      size: 22,
      counts: s,
      plazaClean,
      plazaRiverMinDist: riverDistanceFromPlaza(map),
      pass: s.total === 484 && s.water >= 12 && s.forest >= 35 && s.trees >= 50 &&
        s.rock >= 2 && s.grass >= 80 && plazaClean && riverDistanceFromPlaza(map) > 0.4,
    };
  }
  // Deep comparison of all world-space geography fields, excluding only the
  // local map array indices (x, z), which legitimately differ by map size.
  // Includes elevation, riverCentreDist/riverEdge/halfWidth and tree scale.
  function comparableTile(c) {
    const { x, z, ...rest } = c;
    return rest;
  }
  function nestedKey(c) {
    return JSON.stringify(comparableTile(c));
  }
  function checkNested(seed, sizes = [22, 44, 66, 132]) {
    const maps = Object.fromEntries(sizes.map(n => [n, generateMap(seed, n)]));
    const base = centralCellsAnySize(maps[22]).map(nestedKey).join(';');
    const equal = {};
    for (const n of sizes) {
      const mini = generateMap(seed, n);
      const sized = centralCellsAnySize(mini).map(nestedKey).join(';');
      equal[n] = sized === base;
    }
    return { seed, equal, all: Object.values(equal).every(Boolean) };
  }

  // Live economy constants mirrored from the current game sources so the
  // standalone F4 pre-screen uses the same formulas without importing src/.
  // verify-f4-terrain.mjs checks these against source text to catch drift.
  const GAME_RULES = Object.freeze({
    forage: Object.freeze({ radius: 15, perTreeSeasonYield: 0.5, perCellSeasonYield: 1.0, minHabitatCells: 3 }),
    clearTreeWood: 1,
    treeLumberYield: 1,
    depotCenter: Object.freeze({ x: 1.8, z: 1.8 }),
    depotCell: Object.freeze({ x: 1.5, z: 1.5 }),
    starterPopulation: 5,
    seasonSeconds: 90,
    ration: Object.freeze({ other: 1.6, winter: 3.2, perPersonYear: 8.0, springNeedFor5: 8.0, annualNeedFor5: 40.0 }),
    growthReserve: 10,
    crop: Object.freeze({ barleyYield: 8 }),
    building: Object.freeze({
      gather: Object.freeze({ w: 2, d: 2, wood: 3, firstFrontierFree: true }),
      plot: Object.freeze({ w: 1, d: 1, wood: 1 }),
      farm: Object.freeze({ w: 3, d: 3, wood: 9 }),
      lumber: Object.freeze({ w: 2, d: 2, wood: 4 }),
      woodcutter: Object.freeze({ w: 2, d: 2, wood: 4 }),
      house: Object.freeze({ w: 2, d: 2, wood: 7, beds: 3 }),
      granary: Object.freeze({ w: 2, d: 2, wood: 5 }),
      mill: Object.freeze({ w: 2, d: 2, wood: 5, stone: 4 }),
    }),
  });
  const round3 = v => Math.round(v * 1000) / 1000;
  // Matches src/10-defs-buildings.js footprintCells for integer placement
  // anchors on an even-width grid: world cell centre = floor(anchor - size/2)+0.5+i.
  function footprintWorldCells(anchorX, anchorZ, w, d = w) {
    const out = [];
    for (let ix = 0; ix < w; ix++) for (let iz = 0; iz < d; iz++) {
      out.push({ x: Math.floor(anchorX - w / 2) + 0.5 + ix, z: Math.floor(anchorZ - d / 2) + 0.5 + iz });
    }
    return out;
  }
  function cellKeyOf(x, z) { return Math.floor(x) + ',' + Math.floor(z); }

  // Standalone starting-economy pre-screen for the initial 22x22. It uses the
  // live formulas above on geography only (no villagers, no simulation, no
  // pathfinding cost), so it is a seed triage signal rather than a guarantee.
  function economicAudit(map) {
    const central = centralCellsAnySize(map);
    const byKey = new Map(central.map(c => [cellKeyOf(c.wx, c.wz), c]));
    const occupied = new Map();
    for (const p of footprintWorldCells(0, 0, 3, 3)) occupied.set(cellKeyOf(p.x, p.z), 'hall');
    occupied.set(cellKeyOf(GAME_RULES.depotCell.x, GAME_RULES.depotCell.z), 'depot');

    const trees = [];
    for (const c of central) {
      for (const t of c.trees) {
        trees.push({ wx: c.wx + t.dx, wz: c.wz + t.dz, cellKey: cellKeyOf(c.wx, c.wz), species: t.species });
      }
    }
    function footprintAt(ax, az, w, d = w) {
      const pts = footprintWorldCells(ax, az, w, d), cells = [];
      for (const p of pts) {
        const c = byKey.get(cellKeyOf(p.x, p.z));
        if (!c) return null;
        cells.push(c);
      }
      return cells;
    }
    function countSites(w, predicate) {
      let n = 0;
      for (let az = -11; az <= 11; az++) for (let ax = -11; ax <= 11; ax++) {
        const fp = footprintAt(ax, az, w);
        if (!fp) continue;
        if (fp.some(c => occupied.has(cellKeyOf(c.wx, c.wz)))) continue;
        if (predicate(fp)) n++;
      }
      return n;
    }
    function largestComponent(test) {
      const seen = new Set();
      let largest = 0, total = 0, parts = 0;
      for (const c of central) {
        const key = cellKeyOf(c.wx, c.wz);
        if (seen.has(key) || occupied.has(key) || !test(c)) continue;
        parts++;
        let size = 0;
        const queue = [c]; seen.add(key);
        for (let qi = 0; qi < queue.length; qi++) {
          const cur = queue[qi]; size++;
          const bx = Math.floor(cur.wx), bz = Math.floor(cur.wz);
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nk = (bx + dx) + ',' + (bz + dz);
            if (seen.has(nk) || occupied.has(nk)) continue;
            const nc = byKey.get(nk);
            if (!nc || !test(nc)) continue;
            seen.add(nk); queue.push(nc);
          }
        }
        total += size; if (size > largest) largest = size;
      }
      return { largest, total, parts };
    }

    // Best legal gather camp: 2x2, not water/occupied, >=3 forest cells within
    // the 15-cell radius, seasonal capacity = sum(min(n*0.5, 1.0)) excluding footprint.
    let legalCampSites = 0, best = null;
    const R = GAME_RULES.forage.radius, perTree = GAME_RULES.forage.perTreeSeasonYield, perCellCap = GAME_RULES.forage.perCellSeasonYield;
    for (let az = -11; az <= 11; az++) for (let ax = -11; ax <= 11; ax++) {
      const fp = footprintAt(ax, az, 2);
      if (!fp) continue;
      const fpKeys = new Set(fp.map(c => cellKeyOf(c.wx, c.wz)));
      if (fp.some(c => c.type === 'water' || occupied.has(cellKeyOf(c.wx, c.wz)))) continue;
      const habitat = new Set(), cellTrees = new Map();
      for (const tr of trees) {
        if (Math.hypot(tr.wx - ax, tr.wz - az) > R) continue;
        habitat.add(tr.cellKey);
        if (fpKeys.has(tr.cellKey)) continue;
        cellTrees.set(tr.cellKey, (cellTrees.get(tr.cellKey) || 0) + 1);
      }
      if (habitat.size < GAME_RULES.forage.minHabitatCells) continue;
      let seasonCapacity = 0, matureTrees = 0;
      for (const n of cellTrees.values()) {
        seasonCapacity += Math.min(n * perTree, perCellCap);
        matureTrees += n;
      }
      if (!(seasonCapacity > 0)) continue;
      legalCampSites++;
      const distanceToDepot = Math.hypot(ax - GAME_RULES.depotCenter.x, az - GAME_RULES.depotCenter.z);
      const candidate = {
        x: ax, z: az, seasonCapacity: round3(seasonCapacity), forestCells: cellTrees.size,
        matureTrees, habitatCells: habitat.size, distanceToDepot: round3(distanceToDepot),
      };
      if (!best || candidate.seasonCapacity > best.seasonCapacity ||
        (candidate.seasonCapacity === best.seasonCapacity && candidate.distanceToDepot < best.distanceToDepot)) best = candidate;
    }

    const clearableTrees = trees.filter(tr => !occupied.has(tr.cellKey)).length;
    const clearWood = clearableTrees * GAME_RULES.clearTreeWood;
    const grass = largestComponent(c => c.type === 'grass');
    const land = largestComponent(c => c.type !== 'water');
    const houseTest = fp => fp.every(c => c.type !== 'water');
    const grassTest = fp => fp.every(c => c.type === 'grass');
    const legalHouseSites = countSites(2, houseTest);
    const grassHouseSites = countSites(2, grassTest);
    const clearableFarm3x3Sites = countSites(3, houseTest);
    const grassFarm3x3Sites = countSites(3, grassTest);

    // Reachable surface rocks: 4-neighbour land component containing the cell
    // nearest the central depot, treating trees/rocks as clearable. Water blocks.
    const passable = c => c && c.type !== 'water' && !occupied.has(cellKeyOf(c.wx, c.wz));
    let start = null, bestD = Infinity;
    for (const c of central) {
      if (!passable(c)) continue;
      const d = Math.hypot(c.wx - GAME_RULES.depotCenter.x, c.wz - GAME_RULES.depotCenter.z);
      if (d < bestD) { bestD = d; start = c; }
    }
    let reachableRockCells = 0;
    if (start) {
      const seen = new Set([cellKeyOf(start.wx, start.wz)]), queue = [start];
      for (let qi = 0; qi < queue.length; qi++) {
        const cur = queue[qi];
        if (cur.type === 'rock') reachableRockCells++;
        const bx = Math.floor(cur.wx), bz = Math.floor(cur.wz);
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nk = (bx + dx) + ',' + (bz + dz);
          if (seen.has(nk)) continue;
          const nc = byKey.get(nk);
          if (!passable(nc)) continue;
          seen.add(nk); queue.push(nc);
        }
      }
    }
    const rockCellsTotal = central.filter(c => c.type === 'rock').length;
    const flags = {
      hasLegalForageCamp: legalCampSites > 0 && !!best,
      forageMeetsSpringNeed5: !!best && best.seasonCapacity >= GAME_RULES.ration.springNeedFor5,
      clearingCoversFirstLumberHut: clearWood >= GAME_RULES.building.lumber.wood,
      grass3x3FarmSite: grassFarm3x3Sites > 0,
      reachableSurfaceRock: reachableRockCells > 0,
      legalHouseSite: legalHouseSites > 0,
    };
    const blockers = Object.keys(flags).filter(k => !flags[k]);
    return {
      size: 484,
      ready: blockers.length === 0,
      flags, blockers,
      legalCampSites,
      bestForageCamp: best,
      clearableTrees, clearWood,
      oakTrees: trees.filter(t => t.species === 'oak').length,
      pineTrees: trees.filter(t => t.species === 'pine').length,
      clearingMilestones: {
        wood: clearWood,
        firstLumberHut: GAME_RULES.building.lumber.wood,
        firstWoodcutter: GAME_RULES.building.woodcutter.wood,
        firstHouse: GAME_RULES.building.house.wood,
        canAffordLumberHut: clearWood >= GAME_RULES.building.lumber.wood,
        canAffordHouse: clearWood >= GAME_RULES.building.house.wood,
      },
      largestArableGrassComponent: grass.largest,
      arableGrassCells: grass.total,
      grassComponents: grass.parts,
      grassFarm3x3Sites,
      clearableFarm3x3Sites,
      largestClearableLandComponent: land.largest,
      reachableRockCells,
      unreachableRockCells: rockCellsTotal - reachableRockCells,
      reachableRockStone: reachableRockCells,
      legalHouseSites,
      grassHouseSites,
      reference: {
        starterPopulation: GAME_RULES.starterPopulation,
        seasonSeconds: GAME_RULES.seasonSeconds,
        springNeedFor5: GAME_RULES.ration.springNeedFor5,
        annualNeedFor5: GAME_RULES.ration.annualNeedFor5,
        growthReserve: GAME_RULES.growthReserve,
        barleyYieldPerPlot: GAME_RULES.crop.barleyYield,
      },
      rules: { forage: GAME_RULES.forage, clearTreeWood: GAME_RULES.clearTreeWood, building: GAME_RULES.building },
    };
  }

  const api = {
    VERSION, F4_SIZES, TERRITORY_SIZE, S, GAME_RULES,
    hash32, unit, valueNoise, fbm, riverSpec, riverAt, tileAt,
    generateMap, summarizeMap, summarizeCells, centralCrop, centralCellsAnySize,
    cropByWorld, territoryCoord, territoryKey, territoryBlocks, initialTerritoryBlocks,
    initialTerritoryQuadrants, riverDistanceFromPlaza, starterAudit,
    comparableTile, nestedKey, checkNested, footprintWorldCells, cellKeyOf, economicAudit,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.F4Terrain = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

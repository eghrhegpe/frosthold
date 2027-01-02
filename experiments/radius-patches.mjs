// Research-only transform: enlarge gather/forestry radii without changing other rules.
import assert from 'node:assert/strict';
export const RADIUS_ARMS = Object.freeze({
  base: { gather: 4.5, forestry: 4.8 },
  G6: { gather: 6.0, forestry: 4.8 },
  F7: { gather: 4.5, forestry: 7.0 },
  B6: { gather: 6.0, forestry: 6.5 },
  B7: { gather: 7.0, forestry: 7.5 },
  B8: { gather: 8.0, forestry: 8.5 },
});
export function radiusPatch(source, arm) {
  const cfg = RADIUS_ARMS[arm]; assert.ok(cfg, `unknown radius arm ${arm}`);
  const sub = (anchor, replacement) => {
    assert.equal(source.split(anchor).length, 2, `missing/ambiguous radius anchor: ${anchor.slice(0, 70)}`);
    source = source.replace(anchor, replacement);
  };
  // Replace the current production constants so this historical A/B harness keeps
  // working after the winning forestry radius is promoted (base arm still 4.8).
  const constSub = (name, value) => {
    const re = new RegExp(`const ${name}=[0-9.]+;`);
    assert.equal(source.match(re)?.length ?? (source.match(new RegExp(`const ${name}=[0-9.]+;`, 'g')) || []).length, 1, `missing/ambiguous ${name}`);
    source = source.replace(re, `const ${name}=${value};`);
  };
  constSub('FOREST_FOOD_RADIUS', cfg.gather);
  constSub('FORESTRY_RADIUS', cfg.forestry);
  // Keep placement preview ring/listing consistent for the gather tool only (hunter legacy stays 4.5).
  sub(":['gather','hunter'].includes(mode)?4.5:0;", `:mode==='gather'?${cfg.gather}:mode==='hunter'?4.5:0;`);
  return source;
}

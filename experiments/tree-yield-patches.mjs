// Research-only transform for tree wood yield experiment (A/B/C/D).
// Edits only the actual lumber-worker wood drop and the yield helper/display;
// tree growth, sapling seasons, forestry tokens, reserve and forage quota stay unchanged.
import assert from 'node:assert/strict';

export const YIELD_ARMS = Object.freeze({
  A_current: { mode: 'fixed', value: 1 },
  B_2wood: { mode: 'fixed', value: 2 },
  C_3wood: { mode: 'fixed', value: 3 },
  D_historical: { mode: 'species', oak: 4, pine: 5 },
});

export function treeYieldPatch(source, arm) {
  const cfg = YIELD_ARMS[arm];
  assert.ok(cfg, `unknown yield arm ${arm}`);
  const sub = (anchor, replacement) => {
    assert.equal(source.split(anchor).length, 2, `missing/ambiguous yield anchor: ${anchor.slice(0, 80)}`);
    source = source.replace(anchor, replacement);
  };
  const expr = cfg.mode === 'fixed'
    ? `${cfg.value}`
    : `((p&&p.species)==='pine'?${cfg.pine}:${cfg.oak})`;
  sub('function treeLumberYield(p){return 1}', `function treeLumberYield(p){return ${expr}}`);
  sub(" const mult=p2.nonToolYieldMult(v,b);stumps.add(v.treeId);if(rec)rec.state='stump';\n dropGoods(v,b,'wood',1);return true;",
      " const mult=p2.nonToolYieldMult(v,b);stumps.add(v.treeId);if(rec)rec.state='stump';\n const __woodYield=treeLumberYield(rec||{species:sp&&sp.label==='松树'?'pine':'oak'});\n if(globalThis.__treeYieldLog)globalThis.__treeYieldLog.push({t:gameTime,id:v.treeId,species:rec?.species||null,wood:__woodYield});\n dropGoods(v,b,'wood',__woodYield);return true;");
  return source;
}

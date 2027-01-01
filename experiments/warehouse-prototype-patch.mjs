// Warehouse first-stage in-memory experiment patch.
// The production source tree is untouched; bootGame's sourcePatch/experimentPatch
// injects the runtime and two small source-line rewrites into the VM copy only.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {accessRuntimeSource} from './access-point-patch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME = fs.readFileSync(path.join(HERE, 'warehouse-prototype-runtime.js'), 'utf8');

export function warehouseRuntimePatch({capacity = 60} = {}) {
 return `${accessRuntimeSource()}\nglobalThis.__whConfig=${JSON.stringify({capacity: Number(capacity) || 60})};\n${RUNTIME}\n`;
}

export function warehouseSourcePatch(src) {
 let out = src;
 const rewrites = [
  [
   "v.carry='wood';v.carryAmount=woodPolicy.withdrawForBuilding(job,WOOD_LOAD);",
   "v.carry='wood';v.carryAmount=woodPolicy.withdrawForBuilding(job,WOOD_LOAD,v.woodSourceStore);"
  ],
  [
   "case 'toSupply':ap=stockpileApproach(v);break;",
   "case 'toSupply':ap=(typeof __whSiteSupplyApproach==='function'?__whSiteSupplyApproach(v):stockpileApproach(v));break;"
  ]
 ];
 for (const [from, to] of rewrites) {
  const i = out.indexOf(from);
  if (i < 0) throw new Error('warehouse source anchor missing: ' + from);
  if (out.indexOf(from, i + from.length) >= 0) throw new Error('warehouse source anchor duplicated: ' + from);
  out = out.slice(0, i) + to + out.slice(i + from.length);
 }
 return out;
}

// Validate docs/research-index.json: repo-relative paths/hashes exist, required commits resolve,
// supersedes/supersededBy links are symmetric and acyclic. Not part of the automatic test plan.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';

const root = process.cwd();
const indexPath = path.join(root, 'docs/research-index.json');
const errors = [];
const warn = [];
const fail = (msg) => errors.push(msg);

let index;
try {
  index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
} catch (err) {
  console.error('ERROR cannot parse docs/research-index.json:', err.message);
  process.exit(1);
}
const entries = Array.isArray(index.entries) ? index.entries : [];
if (!entries.length) fail('entries is empty');
const statuses = new Set(Object.keys(index.schema?.status || {}));
const implementations = new Set(Object.keys(index.schema?.implementation || {}));
const ids = new Set();
const repoPath = (rel, label) => {
  if (typeof rel !== 'string' || !rel) {
    fail(`${label}: empty path`);
    return null;
  }
  if (path.isAbsolute(rel) || path.win32.isAbsolute(rel) || rel.includes('\\')) {
    fail(`${label}: must be a repo-relative POSIX path (${rel})`);
    return null;
  }
  const normalized = path.posix.normalize(rel);
  if (normalized !== rel || normalized === '..' || normalized.startsWith('../')) {
    fail(`${label}: path escapes or is not canonical (${rel})`);
    return null;
  }
  const full = path.resolve(root, rel);
  const inside = path.relative(root, full);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) {
    fail(`${label}: path is outside repository (${rel})`);
    return null;
  }
  return full;
};
const existing = (rel, label) => {
  const full = repoPath(rel, label);
  if (full && !fs.existsSync(full)) fail(`${label}: missing ${rel}`);
  return full;
};
const checkHash = (item, label) => {
  const full = existing(item.path, label);
  if (!full || !fs.existsSync(full)) return;
  const buf = fs.readFileSync(full);
  const digest = crypto.createHash('sha256').update(buf).digest('hex');
  if (item.sha256 !== digest) fail(`${label}: sha256 mismatch ${item.path}`);
  if (Number(item.bytes) !== buf.length) fail(`${label}: bytes mismatch ${item.path}`);
};
const checkCommit = (sha, label) => {
  if (sha == null || sha === '') return fail(`${label}: required commit missing`);
  if (!/^[0-9a-f]{40}$/.test(sha)) return fail(`${label}: not a full SHA (${sha})`);
  try {
    execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], {cwd: root, stdio: 'ignore'});
  } catch {
    fail(`${label}: unknown commit ${sha}`);
  }
};

for (const e of entries) {
  if (!e.id || ids.has(e.id)) fail(`duplicate/empty id: ${e.id}`);
  ids.add(e.id);
  if (!statuses.has(e.status)) fail(`${e.id}: unknown status ${e.status}`);
  if (!implementations.has(e.implementation)) fail(`${e.id}: unknown implementation ${e.implementation}`);
  existing(e.report, `${e.id}.report`);
  for (const s of e.scripts || []) existing(s, `${e.id}.script`);
  for (const x of e.inputs || []) checkHash(x, `${e.id}.input`);
  for (const x of e.outputs || []) checkHash(x, `${e.id}.output`);
  for (const key of ['codeCommit', 'resultCommit']) {
    if (!e[key]) fail(`${e.id}.${key}: required commit missing`);
    else checkCommit(e[key], `${e.id}.${key}`);
  }
  if (e.inputCommit != null) checkCommit(e.inputCommit, `${e.id}.inputCommit`);
}
const byId = new Map(entries.map((e) => [e.id, e]));
for (const e of entries) {
  for (const s of e.supersedes || []) {
    if (!byId.has(s)) fail(`${e.id}: unknown supersedes ${s}`);
    else if (!(byId.get(s).supersededBy || []).includes(e.id)) fail(`${e.id}: supersedes ${s} but ${s}.supersededBy lacks ${e.id}`);
  }
  for (const s of e.supersededBy || []) {
    if (!byId.has(s)) fail(`${e.id}: unknown supersededBy ${s}`);
    else if (!(byId.get(s).supersedes || []).includes(e.id)) fail(`${e.id}: supersededBy ${s} but ${s}.supersedes lacks ${e.id}`);
  }
}
// Detect supersedes cycles with DFS color marks (0 unvisited, 1 visiting, 2 done).
const graph = new Map(entries.map((e) => [e.id, (e.supersedes || []).filter((s) => byId.has(s))]));
const color = new Map();
const visit = (id, stack) => {
  const mark = color.get(id) || 0;
  if (mark === 1) {
    fail(`supersedes cycle: ${[...stack, id].join(' -> ')}`);
    return;
  }
  if (mark === 2) return;
  color.set(id, 1);
  for (const next of graph.get(id) || []) visit(next, [...stack, id]);
  color.set(id, 2);
};
for (const id of graph.keys()) if (!color.has(id)) visit(id, []);
if (!fs.existsSync(path.join(root, 'docs/research-current.md'))) fail('docs/research-current.md missing');
if (index.snapshotCommit) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', index.snapshotCommit, 'HEAD'], {cwd: root, stdio: 'ignore'});
  } catch {
    warn.push(`snapshotCommit ${index.snapshotCommit} is not an ancestor of current HEAD (ok if HEAD advanced)`);
  }
}
if (errors.length) {
  console.error('RESEARCH-INDEX CHECK FAILED:', errors.length);
  for (const m of errors) console.error(' -', m);
  process.exit(1);
}
console.log(`RESEARCH-INDEX CHECK OK entries=${entries.length} commits=${entries.filter((e) => e.codeCommit).length} inputs=${entries.reduce((n, e) => n + (e.inputs?.length || 0), 0)} outputs=${entries.reduce((n, e) => n + (e.outputs?.length || 0), 0)} warnings=${warn.length}`);
for (const w of warn) console.warn('WARN', w);

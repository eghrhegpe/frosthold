// Content-addressed cache for T6.4 five-year seed rows, shared across worktrees
// through the same Git-common cache root as the test-plan receipts.
// Simulation keys deliberately exclude golden files: changing the comparison
// baseline reuses the simulated rows instead of re-running five years.
import fs from 'node:fs';
import path from 'node:path';
import {sharedCacheRoot,sha256,atomicWriteJson,readJson,pidAlive,lockInfo,acquireFileLock} from '../tools/shared-cache.mjs';

export const TICKS=36000;
export const DT=0.05;
export const ROW_FIELDS=Object.freeze(['seed','variant','pop','tools','toolTime','best','dry','cold','lost','food','low','grain','wood','missed','won','challenge']);

export function simulationIdentity(identity){
  return {
    htmlSha256:identity.htmlSha256,
    coreSha256:identity.coreSha256,
    campaignSha256:identity.campaignSha256,
    policySha256:identity.policySha256??'',
    workerSha256:identity.workerSha256??'',
    node:process.version,
    platform:process.platform,
    arch:process.arch,
  };
}

export function seedKey(identity,seed){
  return sha256(JSON.stringify({schema:1,kind:'t64-seed',seed,ticks:TICKS,dt:DT,variant:'base',...simulationIdentity(identity)}));
}

export function seedKeys(identity,seeds){
  const map={};
  for(const seed of seeds)map[seed]=seedKey(identity,seed);
  return map;
}

export function seedCacheDir(cwd=process.cwd()){
  return path.join(sharedCacheRoot(cwd),'t64');
}

export function seedEntryPath(key,cwd=process.cwd()){
  return path.join(seedCacheDir(cwd),'seeds',key+'.json');
}

function canonicalRecord(record){
  return {
    seed:record.seed,
    ticks:record.ticks,
    boots:record.boots,
    row:Object.fromEntries(ROW_FIELDS.map(k=>[k,record.row?.[k]])),
    wallMs:record.wallMs,
  };
}

export function recordDigest(record){
  return sha256(JSON.stringify(canonicalRecord(record)));
}

export function validRow(row,seed){
  if(!row||typeof row!=='object'||Array.isArray(row))return false;
  const keys=Object.keys(row);
  if(keys.length!==ROW_FIELDS.length||!ROW_FIELDS.every(k=>Object.hasOwn(row,k)))return false;
  if(row.seed!==seed||row.variant!=='base')return false;
  // Evidence is not the victory predicate: seconds and rolling delivery amounts can be fractional,
  // and an unsuccessful run may never observe its first delivered tool.
  for(const k of ['pop','tools','lost'])if(!Number.isInteger(row[k])||row[k]<0)return false;
  for(const k of ['best','dry','cold','food','low','grain','wood'])if(!Number.isFinite(row[k])||row[k]<0)return false;
  if(row.toolTime!==null&&(!Number.isFinite(row.toolTime)||row.toolTime<0))return false;
  if(!Array.isArray(row.missed)||!row.missed.every(x=>typeof x==='string'))return false;
  return typeof row.won==='boolean'&&typeof row.challenge==='boolean';
}

export function validRecord(r,seed){
  return !!r&&typeof r==='object'&&!Array.isArray(r)&&r.seed===seed&&r.ticks===TICKS&&r.boots===1&&
    Number.isFinite(r.wallMs)&&r.wallMs>=0&&validRow(r.row,seed);
}

export function validEntry(entry,key,seed){
  if(!entry||entry.schema!==1||entry.kind!=='t64-seed'||entry.key!==key||entry.seed!==seed)return false;
  const r=entry.record;
  if(!validRecord(r,seed))return false;
  return typeof entry.recordSha256==='string'&&entry.recordSha256===recordDigest(r);
}

export function readSeedRecord(key,seed,cwd=process.cwd()){
  const entry=readJson(seedEntryPath(key,cwd));
  return validEntry(entry,key,seed)?entry.record:null;
}

export function readSeedRecords(keys,cwd=process.cwd()){
  const records=[];
  for(const seed of Object.keys(keys)){
    const r=readSeedRecord(keys[seed],Number(seed),cwd);
    if(!r)return null;
    records.push({...r,cached:true});
  }
  return records;
}

export function writeSeedRecords(keys,records,cwd=process.cwd(),producer={}){
  for(const record of records){
    const key=keys[record.seed];
    if(!key||!validRecord(record,record.seed)){
      throw new Error('refuse to cache incomplete T6.4 seed '+record.seed);
    }
    const entry={schema:1,kind:'t64-seed',key,seed:record.seed,
      record:{seed:record.seed,ticks:record.ticks,boots:record.boots,row:record.row,wallMs:record.wallMs},
      recordSha256:recordDigest(record),producer,storedAt:new Date().toISOString()};
    const file=seedEntryPath(key,cwd);
    if(!validEntry(readJson(file),key,record.seed))atomicWriteJson(file,entry);
  }
  return true;
}

export function groupLockKey(keys){
  return 't64-group-'+sha256(JSON.stringify(keys));
}

export function groupLockPath(keys,cwd=process.cwd()){
  const groupKey=groupLockKey(keys);
  const locksDir=path.join(sharedCacheRoot(cwd),'locks');
  return {groupKey,path:path.join(locksDir,groupKey+'.lock'),locksDir};
}

// Try once (with a brief reap-contention wait) to own the compute for this
// exact simulation identity. Returns a lock handle with release(), or null
// when another live process owns it.
export function acquireGroupLock(keys,cwd=process.cwd(),meta={}){
  const {groupKey,path:lockPath}=groupLockPath(keys,cwd);
  const lock=acquireFileLock(lockPath,{timeoutMs:50,pollMs:10,meta:{...meta,kind:'t64-group',groupKey}});
  return lock.acquired?{acquired:true,waitMs:lock.waitMs,path:lockPath,release:lock.release,groupKey}:null;
}

export function groupLockState(keys,cwd=process.cwd()){
  const {path:lockPath}=groupLockPath(keys,cwd);
  const holder=lockInfo(lockPath);
  return {path:lockPath,holder:holder&&Number.isInteger(holder.pid)?{...holder,alive:pidAlive(holder.pid)}:null};
}

// Wait (async) for another process holding this group's lock to publish all
// seed rows. Returns {records, waitMs}, or null if the holder vanished/failed.
export async function waitForSeedRecords(keys,cwd=process.cwd(),{timeoutMs=8*60*1000,pollMs=200,onWait=null}={}){
  const started=Date.now();let waited=0,notified=false;
  while(Date.now()-started<timeoutMs){
    const hit=readSeedRecords(keys,cwd);
    if(hit)return {records:hit,waitMs:Date.now()-started};
    const holder=groupLockState(keys,cwd).holder;
    if(!holder||!holder.alive)return null;
    if(!notified&&onWait){notified=true;onWait(holder);}
    await new Promise(r=>setTimeout(r,pollMs));
    waited+=pollMs;
  }
  throw new Error('T6.4 shared cache wait timed out after '+timeoutMs+'ms');
}

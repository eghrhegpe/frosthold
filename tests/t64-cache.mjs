// Content-addressed cache for T6.4 five-year seed rows, shared across worktrees
// through the same Git-common cache root as the test-plan receipts.
// Simulation keys deliberately exclude golden files: changing the comparison
// baseline reuses the simulated rows instead of re-running five years.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {defaultCacheDir, cacheLayout, acquireFlightLock} from '../tools/test-plan.mjs';

export const TICKS=36000;
export const DT=0.05;

export function simulationIdentity(identity){
  return {
    htmlSha256:identity.htmlSha256,
    coreSha256:identity.coreSha256,
    campaignSha256:identity.campaignSha256,
    policySha256:identity.policySha256??'',
    node:process.version,
    platform:process.platform,
    arch:process.arch,
  };
}

export function seedKey(identity,seed){
  return crypto.createHash('sha256').update(JSON.stringify({schema:1,kind:'t64-seed',seed,ticks:TICKS,dt:DT,variant:'base',...simulationIdentity(identity)})).digest('hex');
}

export function seedKeys(identity,seeds){
  const map={};
  for(const seed of seeds)map[seed]=seedKey(identity,seed);
  return map;
}

export function seedCacheDir(cwd=process.cwd()){
  return path.join(defaultCacheDir(cwd),'t64');
}

export function seedEntryPath(key,cwd=process.cwd()){
  return path.join(seedCacheDir(cwd),'seeds',key+'.json');
}

function readJson(file){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}}

function atomicWriteJson(file,value){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+'.'+process.pid+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(value,null,1)+'\n');
  fs.renameSync(tmp,file);
}

function pidAlive(pid){if(!Number.isInteger(pid)||pid<=0)return false;try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}

export function validEntry(entry,key,seed){
  if(!entry||entry.schema!==1||entry.kind!=='t64-seed'||entry.key!==key||entry.seed!==seed)return false;
  const r=entry.record;
  if(!r||r.seed!==seed||r.ticks!==TICKS||r.boots!==1||!r.row||r.row.seed!==seed||r.row.variant!=='base')return false;
  if(!Number.isFinite(r.wallMs)||r.wallMs<0)return false;
  return Number.isFinite(r.row.pop)&&typeof r.row.won==='boolean'&&typeof r.row.challenge==='boolean';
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
  const dir=path.join(seedCacheDir(cwd),'seeds');
  fs.mkdirSync(dir,{recursive:true});
  for(const record of records){
    const key=keys[record.seed];
    if(!key||record.ticks!==TICKS||record.boots!==1||!record.row)throw new Error('refuse to cache incomplete T6.4 seed '+record.seed);
    const entry={schema:1,kind:'t64-seed',key,seed:record.seed,record:{seed:record.seed,ticks:record.ticks,boots:record.boots,row:record.row,wallMs:record.wallMs},producer,storedAt:new Date().toISOString()};
    const file=path.join(dir,key+'.json');
    if(!validEntry(readJson(file),key,record.seed))atomicWriteJson(file,entry);
  }
  return true;
}

export function groupLockKey(keys){
  return 't64-group-'+crypto.createHash('sha256').update(JSON.stringify(keys)).digest('hex');
}

export function groupLockPath(keys,cwd=process.cwd()){
  const layout=cacheLayout(defaultCacheDir(cwd));
  return {groupKey:groupLockKey(keys),path:path.join(layout.locks,groupLockKey(keys)+'.lock'),locksDir:layout.locks};
}

// Try once to own the compute for this exact simulation identity. Returns a
// lock handle with release(), or null when another live process owns it.
export function acquireGroupLock(keys,cwd=process.cwd(),_meta={}){
  const {groupKey,locksDir}=groupLockPath(keys,cwd);
  const lock=acquireFlightLock(locksDir,groupKey,0);
  return lock.acquired?{...lock,groupKey}:null;
}

export function groupLockState(keys,cwd=process.cwd()){
  const {path}=groupLockPath(keys,cwd);
  const holder=readJson(path);
  return {path,holder:holder&&Number.isInteger(holder.pid)?{...holder,alive:pidAlive(holder.pid)}:null};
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

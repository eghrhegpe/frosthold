// No simulated years: actually invoke the registered page click handler and replay two CLI processes.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {bootGame} from '../experiments/game-api.mjs';
const clicks=[];
let storage;
const {api,snapshot}=bootGame(11,{challenge:true,sourcePatch(s,env){
 storage=env.localStorage;
 env.document.getElementById('pageContent').addEventListener=(k,fn)=>{if(k==='click')clicks.push(fn)};
 return s;
}});
const state=a=>a.legalActions({types:['setWorkOption']}).actions.find(x=>x.key==='farmReserve')?.current;
const action=enabled=>({type:'setWorkOption',key:'farmReserve',enabled});
assert.equal(state(api),false);
const initial=api.revision(),snap=JSON.stringify(snapshot.capture());
assert.equal(api.execute(action('true')).ok,false);
assert.equal(JSON.stringify(snapshot.capture()),snap);
for(const f of clicks)f({target:{closest:s=>s==='[data-action]'?{dataset:{action:'reserve'}}:null}});
assert.equal(state(api),true);assert.notEqual(api.revision(),initial);
const cold=bootGame(11,{nativeRaw:storage.getItem('frosthold-three-save')});
assert.equal(state(cold.api),true);
const enabledSnap=JSON.stringify(snapshot.capture());
assert.equal(api.execute(action(true)).ok,true);
assert.equal(JSON.stringify(snapshot.capture()),enabledSnap);
assert.equal(api.execute(action(false)).ok,true);assert.equal(state(api),false);
assert.equal(api.revision(),initial);
const dir=mkdtempSync(path.join(tmpdir(),'frosthold-farm-option-'));
try {
 const file=path.join(dir,'session.json'),run=(...args)=>JSON.parse(execFileSync(process.execPath,['experiments/play-cli.mjs','--file',file,...args],{encoding:'utf8'}));
 run('init','--seed=11');assert.equal(run('work','farmReserve','on').ok,true);
 assert.equal(run('legal').legal.actions.find(x=>x.key==='farmReserve').current,true);
 assert.equal(run('work','farmReserve','off').ok,true);
 assert.deepEqual(JSON.parse(readFileSync(file)).actions,[action(true),action(false)]);
}finally{rmSync(dir,{recursive:true,force:true})}
console.log('fixed farm option: discover, reject, UI click, cold load, no-op, off and CLI replay OK');

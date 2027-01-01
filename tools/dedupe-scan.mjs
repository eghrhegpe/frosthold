#!/usr/bin/env node
// Read-only duplicate-test scanner. The standard is documented in docs/test-dedup-standard.md.
// Heuristic search, not a JS parser. Blocking: duplicate normalized test title (identity conflict).
// Review-only: identical/similar callback bodies (same-file or cross-file); never auto-delete.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const findMatchingParen=(src,open)=>{
 let depth=0,quote=null,line=false,block=false;
 for(let i=open;i<src.length;i++){
  const c=src[i],n=src[i+1];
  if(line){if(c==='\n')line=false;continue;}
  if(block){if(c==='*'&&n==='/'){block=false;i++;}continue;}
  if(quote){
   if(c==='\\'){i++;continue;}
   if(c===quote)quote=null;
   continue;
  }
  if(c==='/'&&n==='/'){line=true;i++;continue;}
  if(c==='/'&&n==='*'){block=true;i++;continue;}
  if(c==='\''||c==='"'||c==='`'){quote=c;continue;}
  if(c==='(')depth++;
  else if(c===')'&&--depth===0)return i;
 }
 return -1;
};
// Whitespace outside strings is ignored; string/template literal bytes are preserved exactly.
// This is a lightweight lexical pass (not a JS parser): regex literals/template expressions are approximate.
const normalizeBody=src=>{
 let out='',i=0,quote=null,pendingSpace=false;
 const isWord=c=>!!c&&/[A-Za-z0-9_$]/.test(c);
 while(i<src.length){
  const c=src[i],n=src[i+1];
  if(quote){
   out+=c;
   if(c==='\\'){out+=n??'';i+=2;continue;}
   if(c===quote)quote=null;
   i++;continue;
  }
  if(c==='/'&&n==='/'){while(i<src.length&&src[i]!=='\n')i++;pendingSpace=true;continue;}
  if(c==='/'&&n==='*'){i+=2;while(i<src.length&&!(src[i]==='*'&&src[i+1]==='/'))i++;i+=2;pendingSpace=true;continue;}
  if(/\s/.test(c)){pendingSpace=true;i++;continue;}
  if(pendingSpace&&out&&isWord(out.at(-1))&&isWord(c))out+=' ';
  pendingSpace=false;
  if(c==='\''||c==='"'||c==='`')quote=c;
  out+=c;i++;
 }
 return out;
};
const hash=s=>crypto.createHash('sha1').update(s).digest('hex').slice(0,16);
const normalizeTitle=s=>s.replace(/\s+/g,' ').trim();
const titleCore=s=>{const n=normalizeTitle(s),m=n.match(/^[A-Z][A-Z0-9]{0,5}\d+(?:[._]\d+)*[a-z]?(?:\s+|$)/);return (m?n.slice(m[0].length):n).toLowerCase();};

export function extractTests(source,file='<inline>'){
 const tests=[];
 const re=/^\s*(check|test)\s*\(\s*(['"])((?:\\.|(?!\2).)*)\2\s*,/gm;
 let m;
 while((m=re.exec(source))){
  const open=source.indexOf('(',m.index);
  const close=findMatchingParen(source,open);
  if(close<0)continue;
  const name=m[3];
  const line=source.slice(0,m.index).split('\n').length;
  const args=source.slice(open+1,close);
  const afterName=args.slice(args.indexOf(m[2]+m[3]+m[2])+m[3].length+2).replace(/^\s*,\s*/,'').trimStart();
  const isBlock=/^(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|^function\b/.test(afterName);
  const body=isBlock?normalizeBody(afterName):'';
  tests.push({file,line,name,core:titleCore(name),isBlock,body,h:isBlock?hash(body):''});
 }
 return tests;
}
export function scanTests(tests){
 const blocking=[],review=[];
 const byName=new Map(),byCore=new Map(),byHash=new Map();
 for(const t of tests){
  const n=normalizeTitle(t.name);
  if(!byName.has(n))byName.set(n,[]);byName.get(n).push(t);
  if(t.core.length>=8){if(!byCore.has(t.core))byCore.set(t.core,[]);byCore.get(t.core).push(t);}
  if(t.isBlock){if(!byHash.has(t.h))byHash.set(t.h,[]);byHash.get(t.h).push(t);}
 }
 for(const [name,loc] of byName)if(loc.length>1)blocking.push({code:'DUP-NAME',name,locations:loc.map(x=>`${x.file}:${x.line}`)});
 for(const [core,loc] of byCore){
  const distinctNames=new Set(loc.map(x=>normalizeTitle(x.name)));
  if(loc.length>1&&distinctNames.size>1)review.push({code:'REVIEW-TITLE-CORE',name:core,locations:loc.map(x=>`${x.file}:${x.line}`)});
 }
 for(const [h,loc] of byHash){
  if(loc.length<2)continue;
  const byFile=new Map();
  for(const x of loc){if(!byFile.has(x.file))byFile.set(x.file,[]);byFile.get(x.file).push(x);}
  const locs=loc.map(x=>`${x.file}:${x.line}`);
  for(const [file,items] of byFile)if(items.length>1)review.push({code:'REVIEW-BODY-SAME-FILE',name:items[0].name,locations:items.map(x=>`${x.file}:${x.line}`)});
  if(byFile.size>1)review.push({code:'REVIEW-BODY-CROSS-FILE',name:loc[0].name,locations:locs});
 }
 // Near-duplicate review only: token 4-gram Jaccard on callback blocks.
 const blocks=tests.filter(t=>t.isBlock&&t.body.length>=120).map(t=>{
  const toks=t.body.split(/[^A-Za-z0-9_$.\u4e00-\u9fff]+/).filter(Boolean);
  const grams=new Set();for(let i=0;i+3<toks.length;i++)grams.add(toks.slice(i,i+4).join(' '));
  return {t,grams};
 });
 for(let i=0;i<blocks.length;i++)for(let j=i+1;j<blocks.length;j++){
  const a=blocks[i],b=blocks[j];if(a.t.file===b.t.file)continue;
  if(a.grams.size<8||b.grams.size<8)continue;
  let inter=0;for(const g of a.grams)if(b.grams.has(g))inter++;
  const sim=inter/(a.grams.size+b.grams.size-inter);
  if(sim>=0.9)review.push({code:'REVIEW-NEAR-CROSS-FILE',name:`${a.t.name} <> ${b.t.name}`,similarity:+sim.toFixed(3),locations:[`${a.t.file}:${a.t.line}`,`${b.t.file}:${b.t.line}`]});
 }
 return {blocking,review};
}
export function scanFiles(root=process.cwd()){
 const dir=path.join(root,'tests');
 const files=fs.readdirSync(dir).filter(f=>f.endsWith('.mjs')).sort().map(f=>path.join('tests',f));
 const tests=[];
 for(const rel of files){const src=fs.readFileSync(path.join(root,rel),'utf8');tests.push(...extractTests(src,rel));}
 return {tests,...scanTests(tests)};
}
export function formatReport(r){
 const lines=[];
 for(const x of r.blocking)lines.push(`BLOCK ${x.code} ${x.name} :: ${x.locations.join(', ')}`);
 for(const x of r.review)lines.push(`REVIEW ${x.code} ${x.name}${x.similarity?` (${x.similarity})`:''} :: ${x.locations.join(', ')}`);
 lines.push(`DEDUPE-SCAN recognized-declarations=${r.tests.length} callbacks=${r.tests.filter(t=>t.isBlock).length} blocking=${r.blocking.length} review=${r.review.length} (heuristic; not full JS coverage)`);
 return lines.join('\n');
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const r=scanFiles(process.cwd());console.log(formatReport(r));
 if(r.blocking.length)process.exitCode=1;
}

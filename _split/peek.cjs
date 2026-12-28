const fs=require('fs');
const lines=fs.readFileSync('_split/script.orig.mjs','utf8').split('\n');
const show=(a,b)=>{for(let i=a;i<=b;i++){const l=lines[i-1]; if(l===undefined)continue; console.log(String(i).padStart(4), String(l.length).padStart(5), l.slice(0,150));}};
for(const [a,b] of [[1,5],[35,41],[56,60],[72,79],[82,84],[101,112],[168,175],[192,196],[279,291],[294,306],[328,334]]){ console.log('----',a,'-',b); show(a,b); }
console.log('total lines', lines.length);

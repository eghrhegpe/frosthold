const fs=require('fs');
const lines=fs.readFileSync('_split/script.orig.mjs','utf8').split('\n');
for(const i of [82,83,84,85,86,87,88,93,103]){ const l=lines[i-1]; console.log(String(i).padStart(4), String(l.length).padStart(5), l.slice(0,230)); }
console.log('--- 312..327 firsts ---');
for(let i=312;i<=327;i++){ const l=lines[i-1]; console.log(String(i).padStart(4), String(l.length).padStart(5), l.slice(0,90)); }

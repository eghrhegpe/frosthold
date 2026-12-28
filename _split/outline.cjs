const fs = require('fs');
const html = fs.readFileSync('frosthold-threejs.html','utf8');
const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
const body = m[1];
fs.writeFileSync('_split/script.orig.mjs', body);
const lines = body.split('\n');
console.log('script chars', body.length, 'lines', lines.length);
const re = /^(?:async\s+)?function\s+(\w+)|^(?:const|let|var)\s+(\w+)\s*=|^\/\/\s*=|^\/\/\s*-{3,}|^\/\*\*?\s*(.*)/;
lines.forEach((l, i) => {
  const t = l.trim();
  if (!t) return;
  const mm = t.match(re);
  const tag = mm ? (mm[1] || mm[2] || (mm[3] !== undefined ? '/* ' + mm[3] : '') ) : '';
  if (mm) console.log(String(i+1).padStart(4), String(l.length).padStart(5), (mm[1] ? 'fn ' : mm[2] ? 'decl ' + mm[2] : 'cmt ') + t.slice(0, 90).replace(/\s+/g,' '));
});

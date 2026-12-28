const fs = require('fs'); const path = require('path');
const root = process.cwd();
const html = fs.readFileSync(path.join(root,'frosthold-threejs.html'),'utf8');
const open = '<script type="module">', close = '</script>';
const a = html.indexOf(open) + open.length;
const b = html.indexOf(close, a);
const body = html.slice(a, b);
if (body !== fs.readFileSync('_split/script.orig.mjs','utf8')) throw new Error('script body changed since outline');
const lines = body.split('\n'); // 334 entries, last is ''
// boundaries: [firstLine, fileName]
const bounds = [
  [1,  '00-scene.js'],
  [36, '10-defs-buildings.js'],
  [58, '20-villagers.js'],
  [77, '25-stockpile.js'],
  [82, '30-bootstrap-input.js'],
  [104,'35-hud.js'],
  [110,'40-pathfinding.js'],
  [173,'45-villager-ai.js'],
  [282,'50-world-step.js'],
  [296,'60-persistence-loop.js'],
  [303,'70-pages.js'],
  [335, null],
];
// byte offsets of line starts
const starts = [0]; for (let i = 0; i < lines.length; i++) starts.push(starts[i] + lines[i].length + 1);
fs.mkdirSync(path.join(root,'src'), { recursive: true });
let total = 0;
for (let k = 0; k < bounds.length - 1; k++) {
  const [from, name] = bounds[k], [to] = bounds[k+1];
  const text = body.slice(starts[from-1], starts[to-1]);
  fs.writeFileSync(path.join(root,'src',name), text);
  total += text.length;
  console.log(name.padEnd(26), 'lines', String(from).padStart(3), '-', String(to-1).padStart(3), 'chars', text.length);
}
if (total !== body.length) throw new Error('coverage mismatch ' + total + ' vs ' + body.length);
// template: html with the module body replaced by a marker
const tpl = html.slice(0, a) + '/*__FROSTHOLD_MODULE__*/' + html.slice(b);
fs.writeFileSync(path.join(root,'src','template.html'), tpl);
console.log('template.html', tpl.length, 'marker at', tpl.indexOf('/*__FROSTHOLD_MODULE__*/'));
fs.copyFileSync(path.join(root,'frosthold-threejs.html'), path.join(root,'_split','frosthold.before.html'));

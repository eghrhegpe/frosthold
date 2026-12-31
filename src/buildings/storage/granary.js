// 粮仓（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('granary', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  /* 粮仓：高脚石墩 + 仓身 + 正面金色麦穗 + 粮袋 + 屋脊通风楼，不靠屋顶认 */
  for(const x of[-.68,.68])for(const z of[-.68,.68])box(.28,.42,.28,mats.stone,x,.21,z);
  box(1.6,1.0,1.6,wood,0,.92,0);
  for(const x of[-.76,.76])for(const z of[-.76,.76])box(.12,1.0,.12,mats.dark,x,.92,z);
  /* 正面仓门 */
  box(.38,.62,.06,mats.dark,0,.7,.83);
  /* 麦穗徽记：茎 + 穗粒 */
  for(const sx of[-.42,.42]){
   box(.06,.58,.05,mats.gold,sx,.76,.84);
   box(.2,.09,.06,mats.gold,sx,.8,.85);
   box(.17,.08,.06,mats.gold,sx,.94,.85);
   box(.17,.08,.06,mats.gold,sx,1.06,.85);
   box(.1,.1,.06,mats.gold,sx,1.2,.85);
  }
  /* 金色箍带 + 大坡顶 + 屋脊通风楼 */
  box(1.74,.12,1.74,mats.gold,0,1.46,0);
  gable(1.6,1.6,1.54,1.08,.15);
  roofPart(box(.54,.54,.54,wood,0,2.65,0));
  for(const y of[2.78,2.88])roofPart(box(.56,.055,.56,mats.dark,0,y,0));
  roofMesh(.65,.32,.65,roof,0,3.08,0);
  /* 侧面真梯子 */
  for(const lz of[-.14,.24])box(.05,1.45,.05,mats.wood,-.84,.74,lz);
  for(let i=0;i<5;i++)box(.04,.05,.42,mats.wood,-.86,.3+i*.24,.05);
  /* 门外粮袋堆 + 撒出的粮 */
  box(.36,.26,.28,mats.sack,.42,.13,.92);box(.3,.22,.24,mats.sack,.42,.38,.92);
  box(.28,.2,.24,mats.flour,-.4,.1,.93);box(.2,.07,.18,mats.pileFood,-.4,.25,.93);
});

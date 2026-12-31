// 通用小屋兜底模型（阶段 4 从 10-defs-buildings.js 的 else 分支迁出）。
// market 没有专用模型，显式注册到它；makeBuilding 不再自动回退到这里（漏注册会直接抛错）。
function genericBuildingModel(g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
 let w=1.75,d=1.7,h=1.55;const baseY=.16;box(w+.12,baseY,d+.12,mats.stone,0,baseY/2,0);box(w,h,d,wood,0,baseY+h/2,0);
  gable(w,d,baseY+h,1.26,.12);
  roofPart(box(.46,.48,.08,mats.dark,0,2.11,.87));
  roofPart(box(.3,.32,.06,mats.gold,0,2.11,.92));
  roofPart(box(.05,.34,.05,mats.dark,0,2.11,.96));
  /* 民居：加高到接近两层的小屋（石基 + 高墙 + 陡顶 + 高烟囱），深色角柱、门侧露梁（半木墙）、亮窗、石门阶与水桶 */
  box(.5,.98,.12,mats.dark,0,baseY+.49,d/2+.015);box(.62,.1,.14,mats.gold,0,baseY+1.03,d/2+.015);
  for(const sx of[-.82,.82])for(const sz of[-.78,.78])box(.12,h,.12,mats.dark,sx,baseY+h/2,sz);
  for(const sx of[-.33,.33])box(.09,1.02,.05,mats.dark,sx,baseY+.51,d/2+.02);
  for(const sx of[-.58,.58]){box(.34,.32,.05,mats.dark,sx,baseY+h*.6,d/2+.02);box(.25,.23,.05,mats.gold,sx,baseY+h*.6,d/2+.045);}
  box(.62,.08,.2,mats.stone,0,.04,d/2+.22);box(.5,.2,.18,mats.stone,0,baseY/2+.2,d/2+.2);
  /* 高出屋脊的石烟囱 + 烟囱帽 */
  box(.28,1.05,.28,mats.stone,-.5,2.5,-.32);const hcap=box(.36,.09,.36,mats.dark,-.5,3.06,-.32);hcap.userData.stage='roof';
}
registerBuildingModel('market', genericBuildingModel);

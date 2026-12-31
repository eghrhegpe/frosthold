// 通用小屋兜底模型（阶段 4 从 10-defs-buildings.js 的 else 分支迁出）。
// market 没有专用模型，显式注册到它；makeBuilding 不再自动回退到这里（漏注册会直接抛错）。
function genericBuildingModel(g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
 let w=1.75,d=1.7,h=1.55;const baseY=.16;g.add(createStonePlinth({width:w+.12,depth:d+.12,height:baseY,material:mats.stone}));box(w,h,d,wood,0,baseY+h/2,0);
  gable(w,d,baseY+h,1.26,.12);
  roofPart(box(.46,.48,.08,mats.dark,0,2.11,.87));
  roofPart(box(.3,.32,.06,mats.gold,0,2.11,.92));
  roofPart(box(.05,.34,.05,mats.dark,0,2.11,.96));
  /* 民居：加高到接近两层的小屋（石基 + 高墙 + 陡顶 + 高烟囱），深色角柱、门侧露梁（半木墙）、亮窗、石门阶与水桶 */
  const gd=createDoor({width:.5,height:.98,depth:.12,slabMaterial:mats.dark,lintelMaterial:mats.gold,lintelWidth:.62,lintelHeight:.1,lintelDepth:.14,lintelY:1.03});
  gd.position.set(0,baseY,d/2+.015);g.add(gd);
  g.add(createCornerPosts({width:.12,depth:.12,height:h,spanX:1.64,spanZ:1.56,baseY,material:mats.dark}));
  for(const sx of[-.33,.33]){const stud=createTimberBrace({width:.09,length:1.02,depth:.05,material:mats.dark});stud.position.set(sx,baseY+.51,d/2+.02);g.add(stud);}
  for(const sx of[-.58,.58]){const win=createWindow({width:.34,height:.32,depth:.05,frameMaterial:mats.dark,glassMaterial:mats.gold,glassWidth:.25,glassHeight:.23,glassDepth:.05,glassZ:.025});win.position.set(sx,baseY+h*.6,d/2+.02);g.add(win);}
  box(.62,.08,.2,mats.stone,0,.04,d/2+.22);box(.5,.2,.18,mats.stone,0,baseY/2+.2,d/2+.2);
  /* 高出屋脊的石烟囱 + 烟囱帽 */
  box(.28,1.05,.28,mats.stone,-.5,2.5,-.32);const hcap=box(.36,.09,.36,mats.dark,-.5,3.06,-.32);hcap.userData.stage='roof';
}
registerBuildingModel('market', genericBuildingModel);

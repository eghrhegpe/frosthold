// 仓库（阶段 4 从 21-storage-market.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('barn', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    g.add(createSoilPad({width:2.7,depth:2.5,thickness:.14,material:mats.soil}));
    const barnPlinth=createStonePlinth({width:2.5,depth:2.3,height:.2,material:mats.stone});barnPlinth.position.set(0,.07,0);g.add(barnPlinth);
    /* 木仓身 + 正面竖向板条 */
    box(2.3,1.15,2.1,wood,0,.85,0);
    for(const rx of[-.85,-.42,0,.42,.85])box(.08,1.15,.05,mats.dark,rx,.85,1.07);
    /* 深色大双门 + 金门缝 + 门楣 */
    box(1.12,.95,.08,mats.dark,0,.68,1.12);
    box(.06,.95,.1,mats.gold,0,.68,1.13);
    box(1.26,.1,.12,mats.gold,0,1.2,1.12);
    /* 高陡大屋顶，与民居/粮仓区别开 */
    gable(2.3,2.1,1.43,1.62,.24);
    roofPart(box(.85,.78,.08,mats.dark,0,1.94,1.08));
    for(const x of[-.18,.18])roofPart(box(.32,.64,.06,wood,x,1.94,1.14));
    roofPart(box(.12,.13,.76,mats.dark,0,2.43,1.09));
    box(1.28,.16,.4,wood,0,.16,1.31);
    /* 门外草垛、粮袋与三桩栅栏 */
    box(.58,.34,.45,mats.pileFood,1.02,.18,1.26);
    box(.5,.28,.4,mats.cropRow,1.02,.54,1.26);
    box(.34,.28,.3,mats.sack,-1.0,.16,1.22);
    box(.3,.24,.28,mats.sack,-.62,.14,1.24);
    for(const x of[-1.38,-.98,-.58])box(.08,.5,.08,mats.wood,x,.25,1.42);
    box(.95,.07,.07,mats.wood,-.98,.5,1.42);
});

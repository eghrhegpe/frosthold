// 狩猎小屋（阶段 4 从 14-p2-hunter.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('hunter', function (g, ctx) {
  if (ctx.variant === hunterUpgrade.variant) return hideFrameHunterModel(g, ctx);
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    const pad=createSoilPad({width:1.7,depth:1.5,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
    /* 小木屋：木墙 + 四坡顶 + 小门 + 门旁兽皮 */
    box(1.1,.85,.95,wood,-.28,.47,-.12);
    roofMesh(1.35,.55,1.15,roof,-.28,.98,-.12);
    const hunterDoor=createDoor({width:.32,height:.58,depth:.08,slabMaterial:mats.dark});hunterDoor.position.set(-.28,.01,.37);g.add(hunterDoor);
    box(.24,.3,.05,mats.sack,.12,.5,.37);
    /* 门楣鹿角：猎人小屋的标志 */
    for(const sg of[-1,1]){
      const stem=box(.05,.32,.05,mats.dark,-.28+sg*.14,.78,.4);stem.rotation.z=sg*.35;
      const tine=box(.05,.22,.05,mats.dark,-.28+sg*.27,.94,.4);tine.rotation.z=-sg*.5;
      const tine2=box(.15,.05,.05,mats.dark,-.28+sg*.23,.8,.4);tine2.rotation.z=sg*.25;
    }
    /* 挂晒架：两根立柱 + 横杆 + 两张兽皮 */
    box(.06,.95,.06,wood,-.08,.5,-.52);
    box(.06,.95,.06,wood,.92,.5,-.52);
    box(1.2,.07,.07,wood,.42,1.05,-.52);
    box(.3,.44,.04,mats.fur,.26,.78,-.52);
    box(.24,.32,.04,mats.sack,.66,.74,-.52);
    /* 地上的兽皮、木箱与猎弓 */
    box(.3,.16,.26,wood,.55,.16,.48);
    box(.4,.05,.3,mats.fur,.38,.42,.48);
    const bow=box(.04,.55,.04,mats.dark,.78,.72,.15);bow.rotation.z=.18;
});

registerBuildingVariant('hunter', hunterUpgrade.variant, { label: hunterUpgrade.label, upgradeOnly: true });

function hideFrameHunterModel(g, { box, roofPart, gable, mats }) {
  const logs=cottagePaint(0x916b50), beams=cottagePaint(0x554138), roof=cottagePaint(0x79554e);
  const shake=cottagePaint(0x926754), hide=cottagePaint(0xc18b5b), fur=cottagePaint(0xa87654);
  const cord=cottagePaint(0xe1c79b), horn=cottagePaint(0xd4b594);
  g.add(createSoilPad({width:1.92,depth:1.89,thickness:.086,material:mats.soil}));

  // 鹿角标出木屋入口；前院只保留一个用于张皮的斜撑木架。
  g.add(createStonePlinth({width:1.13,depth:1.08,height:.15,material:mats.stone,x:-.313,z:-.351}));
  for (let i=0;i<6;i++) box(i%2===0?1.10:1.058,.145,1.024,i%3===0?beams:logs,-.313,.224+i*.144,-.351);
  for (const x of [-.823,.197]) for (const z of [-.823,.132]) box(.078,.87,.079,beams,x,.584,z);
  gable(1.08,1.03,1.017,.53,.071,logs,roof,beams,-.313,-.351);
  const run=.611, drop=.53*run/.54, slope=Math.hypot(run,drop);
  for (const side of [-1,1]) for (const z of [-.78,-.562,-.344,-.126,.092]) {
    roofPart(box(slope*.89,.034,.026,shake,-.313+side*.30,1.407,z)).rotation.z=-side*Math.atan2(drop,run);
  }
  const door=createDoor({width:.342,height:.64,depth:.081,slabMaterial:beams,
    handleMaterial:horn,handleSize:.037,handleDepth:.035,handleX:.102,handleY:.302,handleZ:.05});
  door.position.set(-.419,.155,.169); g.add(door);
  box(.477,.081,.296,mats.stone,-.419,.126,.264);
  const win=createWindow({width:.22,height:.207,depth:.052,frameMaterial:beams,
    glassMaterial:mats.gold,glassWidth:.128,glassHeight:.116,glassDepth:.023,glassZ:.031});
  win.position.set(-.019,.675,.178); g.add(win);
  box(.28,.199,.046,beams,-.405,1.112,.202);
  box(.11,.13,.049,horn,-.405,1.091,.24);
  for (const s of [-1,1]) {
    box(.048,.253,.046,horn,-.405+s*.128,1.22,.255).rotation.z=-s*.59;
    box(.049,.17,.047,horn,-.405+s*.224,1.344,.255).rotation.z=-s*.28;
    box(.038,.143,.036,horn,-.405+s*.175,1.283,.254).rotation.z=s*.36;
  }

  const z=.57;
  for (const x of [.139,.87]) {
    box(.134,.109,.194,mats.stone,x,.143,z);
    box(.074,1.104,.085,beams,x,.70,z);
    box(.059,.792,.065,logs,x,.471,.337).rotation.x=.61;
  }
  for (const y of [.325,1.223]) box(.858,.067,.084,logs,.504,y,z);
  const tether=(a,b)=>{
    const [dx,dy]=[b[0]-a[0],b[1]-a[1]];
    box(.021,Math.hypot(dx,dy),.024,cord,(a[0]+b[0])/2,(a[1]+b[1])/2,z).rotation.z=Math.atan2(-dx,dy);
  };
  // 步进的皮张轮廓与张绳，而不是把方布条挂在杆上。
  for (const [w,h,x,y] of [[.218,.144,.51,1.038],[.47,.178,.506,.924],
    [.351,.226,.514,.73],[.487,.119,.509,.562],[.264,.097,.518,.497]]) box(w,h,.047,hide,x,y,z);
  box(.185,.35,.022,fur,.522,.76,z+.027);
  for (const [a,b] of [[[.18,1.204],[.384,1.006]],[[.824,1.203],[.634,1.008]],
    [[.166,.862],[.272,.907]],[[.835,.862],[.739,.909]],[[.189,.35],[.271,.522]],[[.816,.35],[.75,.523]]]) tether(a,b);

  box(.39,.176,.29,beams,-.493,.174,.67);
  box(.432,.073,.318,logs,-.493,.294,.67);
  box(.315,.069,.228,fur,-.499,.363,.662);
  box(.274,.048,.207,hide,-.47,.408,.679);
  for (const x of [-.812,-.242]) box(.15,.085,.139,mats.stone,x,.127,.849);
}

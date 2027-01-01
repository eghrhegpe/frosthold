// 只拼入独立建筑预览器。原型不进入游戏模型注册表、经济或存档。
function installUpgradePrototypes() {
  for (const [type, key, label, build, accessPoints] of [
    ['mill', 'twinMillstones', '双磨盘水磨（预制）', twinMillstonesModel],
    ['bakery', 'coveredPrep', '备料面包房（预制）', coveredPrepBakeryModel],
    ['market', 'coveredStalls', '有棚市集（预制）', coveredStallsMarketModel],
    ['woodcutter', 'dryingRack', '架空柴棚（预制）', dryingRackWoodcutterModel],
    ['tailor', 'displayBay', '展衣裁缝铺（预制）', displayBayTailorModel],
    ['lumber', 'seedlingYard', '育苗护林小屋（预制）', seedlingYardForesterModel],
    ['fisher', 'netShelter', '理网渔夫小屋（预制）', netShelterFisherModel],
    ['gather', 'sortingShelf', '分拣采集小屋（预制）', sortingShelfGatherModel],
    ['mine', 'bracedShaft', '支护矿场（预制）', bracedShaftMineModel],
    ['stonePit', 'derrickYard', '吊架采石场（预制）', derrickYardQuarryModel],
    ['tradingPost', 'coveredDock', '带顶卸货贸易站（预制）', coveredDockTradingPostModel],
    ['hunter', 'hideFrame', '晾皮狩猎小屋（预制）', hideFrameHunterModel],
    ['lumber', 'timberCollect', '林边集材小屋（预制）', timberCollectForesterModel, [
      {x:.5,z:-1.5,roles:['input'],penalty:0}, {x:.5,z:1.5,roles:['output'],penalty:0},
    ]],
    ['granary', 'millLoading', '带棚装卸粮仓（预制）', millLoadingGranaryModel, [
      {x:-.5,z:1.5,roles:['input','output'],penalty:0},
    ]],
  ]) {
    const base = getBuildingModel(type);
    registerBuildingModel(type, (g, ctx) => {
      if (ctx.variant === key) build(g, ctx, base);
      else base(g, ctx);
    });
    registerBuildingVariant(type, key, { label, prototype: true, ...(accessPoints ? {accessPoints} : {}) });
  }
}

function twinMillstonesModel(g, { box, roofPart, gable, mats }) {
  const timber = cottagePaint(0x64513b), plaster = cottagePaint(0xc9b68c);
  const roof = cottagePaint(0x4e686c);
  const drum = (r, h, mat, x, y, z, role) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.auditPart = role;
    g.add(mesh);
    return mesh;
  };

  // 单水轮仍在侧面；正面把两块水平磨盘摆进同一个加工间。
  g.add(createStonePlinth({ width: 1.35, depth: 1.18, height: .22, x: -.27, z: -.32, material: mats.stone }));
  box(1.29, 1.03, 1.1, plaster, -.27, .735, -.32);
  for (const x of [-.87, .33]) for (const z of [-.84, .21]) box(.1, 1.04, .1, timber, x, .74, z);
  gable(1.29, 1.1, 1.25, .64, .03, plaster, roof, timber, -.27, -.32);
  const win = createWindow({ width: .32, height: .25, depth: .05, frameMaterial: timber,
    glassMaterial: mats.gold, glassWidth: .2, glassHeight: .14, glassDepth: .03, glassZ: .035 });
  win.position.set(-.29, 1.47, .236); g.add(win);
  const door = createDoor({ width: .42, height: .72, depth: .09, slabMaterial: timber,
    handleMaterial: mats.gold, handleSize: .038, handleDepth: .03, handleX: .108, handleY: .33, handleZ: .056 });
  door.position.set(-.28, .22, -.88); door.rotation.y = Math.PI; g.add(door);
  box(.53, .11, .095, mats.stone, -.28, .055, -.934);

  box(1.32, .16, .69, mats.stone, -.26, .08, .58);
  for (const x of [-.84, .31]) box(.09, .96, .09, timber, x, .64, .86);
  box(1.31, .11, .09, timber, -.26, 1.1, .85);
  roofPart(box(1.41, .085, .74, roof, -.26, 1.21, .57)).rotation.x = .24;
  for (const x of [-.55, .01]) {
    drum(.223, .24, timber, x, .28, .58, 'millstand');
    drum(.235, .08, mats.stone, x, .44, .58, 'millstone');
    drum(.2, .08, mats.stone, x, .52, .58, 'millstone');
    drum(.046, .105, mats.dark, x, .608, .58, 'millspindle');
  }

  box(.37, .045, 1.93, mats.water, .72, .025, 0);
  for (const x of [.52, .94]) box(.065, .22, 1.94, mats.wood, x, .11, 0);
  for (const z of [-.85, .85]) box(.49, .095, .09, timber, .73, .29, z);
  drum(.13, .46, timber, .59, .61, -.1, 'waterwheel').rotation.z = Math.PI / 2;
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, y = .61 + .44 * Math.cos(a), z = -.1 + .44 * Math.sin(a);
    box(.26, .08, .32, timber, .73, y, z).rotation.x = a;
    if (i < 4) box(.09, .08, .87, mats.dark, .73, .61, -.1).rotation.x = a;
    for (const x of [.61, .85]) box(.05, .08, .39, mats.wood, x, y, z).rotation.x = a;
  }
}

function coveredPrepBakeryModel(g, ctx, base) {
  base(g, ctx);
  const { roofPart, mats } = ctx;
  const box = (...args) => {
    const mesh = ctx.box(...args);
    mesh.userData.auditPart = 'coveredPrep';
    return mesh;
  };
  const timber = cottagePaint(0x5d3e2c), tile = cottagePaint(0xa84e36);

  // 保留原炉、烟囱和门面，利用炉前原有备料区加木架与挡雨棚。
  for (const x of [.44, 1.37]) box(.085, 1.13, .085, timber, x, .565, 1.355);
  box(1.01, .09, .09, timber, .905, 1.11, 1.355);
  for (const x of [.44, 1.37]) box(.085, .085, .83, timber, x, 1.23, 1.02).rotation.x = .21;
  roofPart(box(1.08, .09, .91, tile, .91, 1.29, 1.015)).rotation.x = .21;
  for (const x of [.47, .91, 1.35]) roofPart(box(.045, .035, .89, timber, x, 1.34, 1.015)).rotation.x = .21;
  box(.73, .06, .27, mats.wood, .91, .66, 1.21);
  for (const x of [.55, 1.27]) box(.065, .65, .08, timber, x, .325, 1.28);
  for (const [x, w, h] of [[.68, .23, .29], [.97, .25, .34], [1.2, .16, .22]]) {
    box(w, h, .22, mats.sack, x, .69 + h / 2, 1.215);
    box(w * .64, .035, .14, mats.flour, x, .7 + h, 1.215);
  }
  for (let i = 0; i < 6; i++) box(.21, .075, .24, i % 2 ? mats.dark : mats.wood,
    .71 + (i % 3) * .22, .09 + Math.floor(i / 3) * .081, 1.17);
}

function coveredStallsMarketModel(g, { box, roofPart, mats }) {
  const timber = cottagePaint(0x664532), teal = cottagePaint(0x36685f), linen = cottagePaint(0xe4cda0);
  const apple = cottagePaint(0xb95a39), herb = cottagePaint(0x687d42);
  // 两档对着路、中间留通道：棚不是另一间封闭小屋。
  g.add(createStonePlinth({ width: 2.77, depth: 2.62, height: .13, z: -.04, material: mats.stone }));
  for (const x of [-1.19, 1.19]) for (const z of [-1.05, 1.05]) {
    box(.25, .18, .25, mats.stone, x, .2, z);
    box(.135, 1.62, .135, timber, x, .99, z);
  }
  for (const x of [-1.19, 1.19]) box(.13, .14, 2.25, timber, x, 1.69, 0);
  for (const z of [-1.05, 1.05]) {
    box(2.56, .13, .14, timber, 0, 1.71, z);
    for (const s of [-1, 1]) box(.09, .57, .1, timber, s * .99, 1.48, z).rotation.z = -s * .77;
  }
  const pitch = .43;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const z = (i - 4) * .292;
      roofPart(box(1.52, .06, .29, i % 2 ? linen : teal, s * .69, 2.04, z)).rotation.z = -s * pitch;
      roofPart(box(.061, .18, .29, i % 2 ? linen : teal, s * 1.377, 1.679, z));
    }
  }
  roofPart(box(.14, .085, 2.67, teal, 0, 2.365, 0));

  for (const s of [-1, 1]) {
    const x = s * .79;
    for (const dx of [-.34, .34]) box(.085, .59, .11, timber, x + dx, .422, .73);
    box(.86, .1, .61, mats.wood, x, .73, .68);
    box(.82, .33, .07, timber, x, .519, .949);
    box(.43, .29, .51, mats.wood, x, .275, -.74);
    for (const z of [.52, .79]) {
      box(.33, .07, .215, timber, x, .815, z);
      for (const dx of [-.095, 0, .095]) box(.074, .071, .092, s < 0 ? apple : herb, x + dx, .877, z);
    }
  }
  for (const x of [-.225, .225]) box(.026, .15, .026, timber, x, 1.632, 1.126);
  box(.56, .24, .075, timber, 0, 1.50, 1.126);
  box(.27, .065, .021, linen, 0, 1.51, 1.17);
}

function dryingRackWoodcutterModel(g, { box, roofPart, mats }) {
  const timber = cottagePaint(0x6e4b33), split = cottagePaint(0xcc9a59), bark = cottagePaint(0x835b3c);
  const shakes = cottagePaint(0x7b503a), batten = cottagePaint(0xa47350);
  g.add(createSoilPad({width: 1.91, depth: 1.86, thickness: .085, material: mats.soil}));

  // 前左留出劈柴工位，右后两格是离地的成品柴架，不做原木囤料堆。
  box(.44,.35,.39,bark,-.50,.26,.47);
  box(.41,.06,.36,split,-.50,.449,.47);
  box(.050,.57,.051,timber,-.47,.69,.47).rotation.z = -.30;
  box(.26,.105,.095,mats.stone,-.386,.937,.47);
  box(.29,.069,.24,split,-.74,.123,.74).rotation.y = -.29;
  box(.14,.11,.29,bark,-.19,.15,.69).rotation.z = .27;

  for (const z of [-.78, .34]) for (const x of [-.21, .83]) {
    box(.21,.14,.21,mats.stone,x,.155,z);
    box(.099,1.14,.099,timber,x,.796,z);
  }
  for (const x of [-.21,.83]) box(.12,.12,1.24,timber,x,1.302,-.22).rotation.x = .20;
  for (const [y,z] of [[1.42,-.78],[1.19,.34]]) box(1.14,.12,.10,timber,.31,y,z);
  for (const x of [-.16,.31,.78]) box(.055,1.0,.07,timber,x,.77,.22);
  for (const x of [-.08,.19,.46,.73]) {
    box(.17,.083,.92,mats.wood,x,.31,-.24);
    box(.16,.09,.89,mats.wood,x,.378,-.24);
  }
  for (const z of [-.68,-.39]) box(1.05,.105,.07,timber,.31,.83,z);

  for (let j=0;j<2;j++) for (let layer=0;layer<3-j;layer++) for (let i=0;i<3;i++) {
    const x = (j ? .416 : -.105) + i*.142, y = .485+layer*.117;
    const z = -.20 + ((layer+i)%2)*.041;
    box(.115,.10,.72,bark,x,y,z);
    box(.099,.074,.033,split,x,y+.005,z+.36);
  }
  for (let i=0;i<7;i++) {
    const x=-.226+i*.174;
    roofPart(box(.177,.085,1.47,i%3===0?batten:shakes,x,1.398,-.23)).rotation.x = .20;
  }
  roofPart(box(1.235,.10,.093,timber,.296,1.262,.491));
}

function displayBayTailorModel(g, { box, roofPart, gable, mats }) {
  const timber = cottagePaint(0x593e35), plaster = cottagePaint(0xe5cfa2), tiles = cottagePaint(0x674a76);
  const plum = cottagePaint(0x914c64), moss = cottagePaint(0x64827a), cream = cottagePaint(0xe7d8ac);
  g.add(createSoilPad({width:1.91,depth:1.8,thickness:.082,material:mats.soil}));

  // 左侧保留带门的小工房，右侧是唯一的裁衣桌和开放展衣架。
  g.add(createStonePlinth({width:.88,depth:1.19,height:.16,material:mats.stone,x:-.46,z:-.19}));
  box(.82,.91,1.10,plaster,-.46,.617,-.19);
  for (const x of [-.87,-.05]) for (const z of [-.73,.35]) box(.075,.94,.075,timber,x,.625,z);
  gable(.82,1.10,1.072,.51,.037,plaster,tiles,timber,-.46,-.19);
  const door=createDoor({width:.32,height:.65,depth:.06,slabMaterial:timber,
    handleMaterial:mats.gold,handleSize:.042,handleDepth:.032,handleX:.09,handleY:.31,handleZ:.045});
  door.position.set(-.49,.16,.374); g.add(door);
  box(.49,.075,.24,mats.stone,-.49,.113,.466);
  const attic=createWindow({width:.24,height:.19,depth:.055,frameMaterial:timber,
    glassMaterial:mats.gold,glassWidth:.15,glassHeight:.105,glassDepth:.025,glassZ:.032});
  attic.position.set(-.46,1.23,.374); g.add(attic);

  for (const x of [.04,.831]) box(.075,1.04,.075,timber,x,.604,.59);
  box(.91,.084,.1,timber,.43,1.12,.592);
  box(.88,.115,.08,timber,.43,1.29,-.43);
  box(.067,1.23,.067,timber,.83,.697,-.43);
  for (let i=0;i<7;i++) {
    const x=.065+i*.1295, mat=i%2===0?plum:cream;
    roofPart(box(.13,.044,1.30,mat,x,1.244,.18)).rotation.x=.15;
    roofPart(box(.129,.115,.049,mat,x,1.116,.817));
  }
  for (const x of [.14,.69]) for (const z of [.24,.67]) box(.064,.41,.064,timber,x,.287,z);
  box(.68,.076,.52,mats.wood,.415,.53,.455);
  for (const [x,mat] of [[.20,cream],[.37,plum],[.57,moss]]) {
    box(.14,.063,.29,mat,x,.60,.508);
    box(.145,.034,.21,mat,x+.012,.645,.538);
  }
  box(.65,.045,.045,timber,.43,1.016,-.205);
  for (const [x,mat] of [[.265,moss],[.61,plum]]) {
    box(.026,.084,.032,timber,x,.978,-.205);
    box(.212,.116,.067,mat,x,.875,-.202);
    box(.141,.263,.069,mat,x,.782,-.202);
    box(.146,.026,.073,cream,x,.723,-.203);
  }
  box(.24,.19,.052,timber,-.15,.984,.497);
  box(.139,.048,.02,cream,-.15,.98,.53);
  box(.027,.17,.028,timber,-.15,1.13,.497);
}

function seedlingYardForesterModel(g, { box, roofPart, gable, mats }) {
  const cedar = cottagePaint(0x604731), boards = cottagePaint(0xa37b50), shake = cottagePaint(0x50654b);
  const bark = cottagePaint(0x755137), endgrain = cottagePaint(0xc0935a);
  const soil = cottagePaint(0x52432f), leaf = cottagePaint(0x476548), tips = cottagePaint(0x779156);
  g.add(createSoilPad({width:1.94,depth:1.9,thickness:.082,material:mats.soil}));

  // 左后还是护林工的架锯和整木，右前两行苗圃与采伐区分开。
  g.add(createStonePlinth({width:1.14,depth:1.02,height:.115,material:mats.stone,x:-.306,z:-.37}));
  box(1.05,.94,.11,boards,-.305,.595,-.79);
  for (const x of [-.832,.215]) for (const z of [-.79,.105]) box(.094,1.01,.094,cedar,x,.617,z);
  for (const x of [-.832,.215]) {
    box(.117,.10,1.04,cedar,x,1.104,-.337);
    box(.06,.42,.077,cedar,x,.944,-.020).rotation.x=-.58;
  }
  gable(1.05,.96,1.13,.44,.063,boards,shake,cedar,-.31,-.365);
  roofPart(box(.26,.119,.062,cedar,-.31,1.298,.143));
  roofPart(box(.14,.035,.016,tips,-.31,1.30,.181));

  for (const x of [-.74,-.19]) {
    for (const s of [-1,1]) box(.07,.398,.07,cedar,x,.31,.31+s*.075).rotation.x=s*.38;
    box(.114,.073,.29,cedar,x,.49,.31);
  }
  box(.84,.19,.19,bark,-.452,.602,.31);
  box(.038,.15,.15,endgrain,-.024,.601,.31);
  box(.027,.47,.11,mats.stone,-.425,.72,.421).rotation.z=.19;
  box(.096,.07,.15,cedar,-.465,.944,.421);
  box(.23,.22,.23,bark,-.77,.196,.744);
  box(.2,.043,.2,endgrain,-.77,.317,.744);

  for (const z of [-.005,.536]) {
    box(.56,.13,.378,boards,.632,.147,z);
    box(.48,.033,.296,soil,.632,.217,z);
    for (const x of [.49,.754]) {
      const h = x>.6 ? .28 : .34;
      box(.043,h,.043,cedar,x,.231+h/2,z);
      box(.12,.074,.12,leaf,x,.27+h*.54,z);
      box(.088,.064,.088,tips,x,.27+h*.72,z);
      box(.051,.052,.051,tips,x,.27+h*.91,z);
    }
  }
  // 苗牌与围栏只标出苗床边界，不新增林地或产量。
  for (const z of [-.35,.82]) box(.064,.43,.064,cedar,.92,.289,z);
  for (const y of [.23,.39]) box(.05,.06,1.18,boards,.92,y,.235);
  box(.071,.61,.071,cedar,.43,.39,.812);
  box(.24,.145,.052,boards,.43,.624,.84);
  box(.11,.032,.026,leaf,.43,.628,.875);
}

function netShelterFisherModel(g, { box, roofPart, gable, mats }) {
  const posts = cottagePaint(0x534339), boards = cottagePaint(0x947454), teal = cottagePaint(0x43666a);
  const gray = cottagePaint(0xadc0be), cord = cottagePaint(0xc6ab7a), tar = cottagePaint(0x394749);
  // 木桩平台不伸出地块；维持一只船，侧棚用来理网和挂鱼，不表示额外渔区。
  for (const x of [-.79,-.26,.26,.79]) for (const z of [-.72,.66]) box(.107,.33,.107,posts,x,.167,z);
  for (const x of [-.77,0,.77]) box(.119,.115,1.65,posts,x,.268,-.02);
  for (let i=0;i<10;i++) box(1.80,.082,.161,i%4===0?mats.wood:boards,0,.341,-.766+i*.169);

  const cx=-.47, cz=-.273, top=1.17;
  box(.81,.79,1.04,boards,cx,.775,cz);
  for (const y of [.51,.70,.90,1.095]) box(.824,.033,1.052,posts,cx,y,cz);
  for (const x of [-.857,-.081]) for (const z of [-.781,.229]) box(.077,.814,.081,posts,x,.778,z);
  gable(.81,1.04,top,.45,.044,boards,teal,posts,cx,cz);
  const door = createDoor({width:.31,height:.56,depth:.061,slabMaterial:posts,
    handleMaterial:mats.gold,handleSize:.042,handleDepth:.025,handleX:.09,handleY:.27,handleZ:.052});
  door.position.set(-.52,.381,.259); g.add(door);
  box(.17,.129,.034,tar,-.44,1.33,.255);
  box(.108,.047,.025,gray,-.44,1.33,.283);

  for (const x of [.085,.823]) for (const z of [-.732,.252]) box(.073,.87,.073,posts,x,.812,z);
  for (const z of [-.732,.252]) box(.826,.075,.083,posts,.454,1.222,z);
  roofPart(box(.899,.083,1.22,teal,.454,1.35,-.238)).rotation.x=.15;
  for (const x of [.077,.346,.612,.839]) roofPart(box(.041,.033,1.20,boards,x,1.401,-.238)).rotation.x=.15;

  // 后杆挂三条带鱼尾的鱼；前桌铺方格渔网，留出取货边。
  box(.71,.048,.049,posts,.45,1.057,-.47);
  for (const [x,y] of [[.21,.911],[.43,.879],[.65,.91]]) {
    box(.024,.115,.027,cord,x,1.006,-.459);
    box(.082,.186,.044,gray,x,y,-.447);
    box(.109,.047,.042,gray,x,y-.103,-.447);
  }
  for (const x of [.17,.73]) for (const z of [-.136,.276]) box(.057,.31,.055,posts,x,.533,z);
  box(.68,.077,.49,boards,.447,.712,.078);
  for (const x of [.28,.38,.48,.58]) box(.018,.022,.33,cord,x,.759,.081);
  for (const z of [-.044,.044,.132,.215]) box(.39,.022,.018,cord,.435,.762,z);
  for (const [x,z] of [[.29,-.057],[.59,.207]]) box(.039,.035,.047,mats.gold,x,.771,z);

  // 船托在前沿；舷板露出中间的暗色船舱。
  box(.56,.077,.344,posts,.412,.46,.641);
  for (const z of [.486,.797]) box(.53,.095,.062,boards,.412,.519,z);
  box(.101,.091,.29,boards,.134,.516,.641);
  box(.101,.091,.29,boards,.69,.516,.641);
  box(.36,.016,.23,tar,.411,.506,.64);
  box(.059,.04,.26,cord,.38,.54,.642);
  box(.25,.17,.235,cord,-.167,.463,.677);
  box(.18,.026,.159,gray,-.17,.556,.674);
}

function sortingShelfGatherModel(g, { box, roofPart, gable, mats }) {
  const timber = cottagePaint(0x624731), clay = cottagePaint(0xb49c6f), straw = cottagePaint(0xc6a255);
  const strawEdge = cottagePaint(0xa98444), weave = cottagePaint(0xc2955f), red = cottagePaint(0xb74847);
  const herb = cottagePaint(0x658656), dried = cottagePaint(0x89945a), forest = cottagePaint(0x506b48);
  g.add(createSoilPad({width:1.92,depth:1.88,thickness:.087,material:mats.soil}));

  // 有背墙的开敞分拣棚，仍留一个小工作面，不画成种植园或仓库。
  const cx=-.09, cz=-.278, eave=1.206;
  box(1.54,.17,1.08,mats.stone,cx,.17,cz);
  box(1.46,.93,.095,clay,cx,.72,-.747);
  box(.094,.93,.96,clay,-.789,.72,-.286);
  for (const x of [-.817,.637]) for (const z of [-.751,.242]) box(.095,1.006,.094,timber,x,.749,z);
  for (const z of [-.751,.242]) box(1.57,.081,.098,timber,cx,1.187,z);
  gable(1.47,1.0,eave,.56,.071,clay,straw,strawEdge,cx,cz);
  // 前檐短束是茅草的体素边缘；不遮住正面货架。
  for (let i=0;i<9;i++) {
    const t=(i-4)*.168;
    roofPart(box(.112,.061,.112,i%3===0?strawEdge:straw,cx+t,eave+.56*(1-Math.abs(t)/.735)+.025,.301));
  }
  for (const x of [-.701,.56]) box(.068,.398,.083,timber,x,1.01,.251).rotation.z=x<0?-.67:.67;

  for (const x of [-.59,-.03,.51]) box(.065,.717,.105,timber,x,.61,-.246);
  for (const y of [.405,.751]) box(1.23,.067,.398,mats.wood,-.047,y,-.207);
  for (const [x,y,stock] of [[-.427,.784,red],[-.037,.784,herb],[.355,.784,dried],[-.261,.438,red],[.161,.438,herb]]) {
    box(.29,.117,.267,weave,x,y+.056,-.177);
    box(.313,.034,.285,strawEdge,x,y+.111,-.177);
    for (const dx of [-.076,.011,.08]) box(.063,.054,.113,stock,x+dx,y+.137,-.165);
  }
  box(.595,.042,.042,timber,.177,1.109,.09);
  for (const [x,mat] of [[-.03,herb],[.135,dried],[.30,herb],[.442,dried]]) {
    box(.023,.072,.027,weave,x,1.071,.091);
    box(.077,.084,.052,mat,x,1.010,.091);
    box(.108,.063,.069,mat,x,.957,.092);
  }
  // 前院留一个采回来的篮子和一丛野果，用于识别用途。
  box(.331,.171,.285,weave,-.55,.17,.522);
  box(.352,.043,.304,strawEdge,-.55,.248,.522);
  for (const x of [-.655,-.547,-.453]) box(.08,.081,.12,red,x,.288,.525);
  box(.35,.229,.31,forest,.611,.187,.676);
  box(.22,.16,.22,herb,.545,.331,.685);
  for (const [x,z] of [[.483,.76],[.647,.708],[.748,.621]]) box(.075,.072,.072,red,x,.34,z);
}

function bracedShaftMineModel(g, { box, roofPart, gable, mats }) {
  const rock = cottagePaint(0x656267), shale = cottagePaint(0x777479), ore = cottagePaint(0x877266);
  const timber = cottagePaint(0x634b39), iron = cottagePaint(0x40494e), roof = cottagePaint(0x815b53);
  g.add(createSoilPad({width:1.92,depth:1.89,thickness:.085,material:mats.soil}));

  // 岩壁留出真实的凹口，坑木和短轨对齐；门口只有一辆装矿石的轨道车。
  box(1.72,.81,.49,rock,-.025,.49,-.674);
  for (const [x,w,h] of [[-.648,.465,.885],[.555,.64,.69]]) {
    box(w,h,.81,shale,x,.085+h/2,-.474);
    box(w*.82,.14,.63,rock,x-.018,.155+h,-.549);
  }
  box(.87,.173,.79,rock,-.165,1.001,-.48);
  box(.63,.75,.045,mats.dark,-.223,.477,-.405);
  for (const [x,y,z,s] of [[.574,.39,-.045,.14],[.726,.49,-.071,.15],[.438,.57,-.066,.12],[-.759,.512,-.044,.156]])
    box(s,.093,.064,ore,x,y,z).rotation.z=x*.55;

  for (const x of [-.614,.179]) {
    box(.125,1.03,.139,timber,x,.612,-.057);
    box(.185,.112,.204,mats.stone,x,.138,-.057);
    box(.081,.36,.093,timber,x+(x<0?.087:-.087),.941,-.013).rotation.z=x<0?-.57:.57;
  }
  box(.951,.13,.175,timber,-.218,1.142,-.057);
  gable(.879,.46,1.185,.36,.075,timber,roof,timber,-.218,-.19);
  box(.042,.21,.04,timber,.135,.955,.089);
  box(.092,.126,.099,iron,.135,.865,.089);
  box(.070,.070,.105,mats.gold,.135,.868,.091);

  for (let i=0;i<7;i++) box(.536,.048,.088,timber,-.223,.114,-.391+i*.207);
  for (const x of [-.368,-.078]) box(.051,.052,1.366,iron,x,.162,.23);
  for (const x of [-.389,-.057]) for (const z of [.367,.674]) {
    box(.068,.125,.121,iron,x,.227,z);
    box(.074,.063,.064,mats.stone,x,.236,z);
  }
  box(.43,.055,.47,timber,-.223,.315,.52);
  for (const x of [-.429,-.017]) box(.055,.194,.475,iron,x,.43,.52);
  for (const z of [.286,.749]) box(.412,.196,.049,iron,-.223,.43,z);
  box(.341,.073,.365,ore,-.223,.492,.52);
  for (const [x,z] of [[-.28,.41],[-.196,.56],[-.29,.65],[-.13,.41]])
    box(.122,.087,.104,ore,x,.556,z).rotation.y=z*2;
  box(.048,.51,.048,timber,.653,.39,.316).rotation.z=-.35;
  box(.248,.061,.073,mats.stone,.738,.622,.316);
}

function derrickYardQuarryModel(g, { box, roofPart, mats }) {
  const face = cottagePaint(0x838986), shade = cottagePaint(0x686f71), block = cottagePaint(0xb0b7ad);
  const timber = cottagePaint(0x795238), brace = cottagePaint(0x573e30), rope = cottagePaint(0xbca070);
  g.add(createSoilPad({width:1.92,depth:1.89,thickness:.085,material:mats.soil}));

  // 与黑暗的矿口区分：裸露的浅色三级岩面，石块集中在前部平整的装卸台。
  box(1.80,.235,1.13,face,-.021,.201,-.328);
  box(1.61,.227,.787,shade,-.113,.423,-.492);
  box(1.41,.239,.49,face,-.18,.645,-.641);
  for (const [x,y,z,w,d] of [[-.57,.325,-.075,.31,.41],[-.07,.323,-.155,.36,.29],[-.6,.545,-.41,.46,.36],[-.20,.772,-.641,.53,.36]])
    box(w,.034,d,block,x,y,z);
  box(1.67,.087,.67,shade,.028,.123,.538);
  for (const [x,y,z,w] of [[-.59,.251,.579,.42],[-.51,.434,.577,.36],[-.048,.255,.677,.35],[.651,.258,.714,.33]]) {
    box(w,.178,.294,block,x,y,z);
    box(w*.77,.016,.030,face,x,y+.09,z+.068);
  }

  // 后脚落在岩台、前脚落在铺地上的双斜撑吊架，横梁上不加第二只吊钩。
  for (const [x,z,base] of [[-.61,.27,.164],[.55,.27,.164],[-.61,-.56,.77],[.55,-.56,.536]]) {
    const top=1.54;
    box(.237,.093,.22,shade,x,base+.043,z);
    box(.103,top-base,.105,timber,x,(top+base)/2,z);
  }
  for (const x of [-.61,.55]) {
    box(.119,.105,.976,brace,x,1.487,-.145);
    box(.069,.71,.087,timber,x,1.232,.084).rotation.x=-.58;
  }
  for (const z of [-.56,.27]) box(1.36,.13,.144,timber,-.03,1.545,z);
  roofPart(box(.15,.112,.974,brace,.335,1.642,-.148));
  roofPart(box(.221,.135,.185,mats.dark,.335,1.663,.365));
  const lift=roofPart(box(.037,.717,.037,rope,.326,1.277,.374));
  lift.userData.auditPart='hoist';
  roofPart(box(.39,.196,.329,block,.326,.768,.374));
  for (const x of [.166,.486]) {
    roofPart(box(.04,.286,.036,rope,(x+.326)/2,.884,.376)).rotation.z=x<.3?-.60:.60;
    roofPart(box(.035,.038,.338,rope,x,.667,.374));
  }
  box(.19,.104,.075,mats.stone,-.722,.303,.775).rotation.y=.54;
  box(.055,.054,.374,timber,-.672,.248,.681).rotation.y=.29;
}

function coveredDockTradingPostModel(g, { box, roofPart, gable, mats }) {
  const beam=cottagePaint(0x5e493c), plank=cottagePaint(0xa3784f), wall=cottagePaint(0xceb591);
  const slate=cottagePaint(0x536e83), navy=cottagePaint(0x435776), brass=cottagePaint(0xd7ab5c);
  const stone=cottagePaint(0x807e74), iron=cottagePaint(0x444743);
  g.add(createSoilPad({width:2.90,depth:2.83,thickness:.09,material:mats.soil}));

  // 左侧商人小屋保留蓝幌；右侧是有装卸台的车棚，没有第二个交易柜台。
  g.add(createStonePlinth({width:1.28,depth:1.29,height:.20,material:stone,x:-.69,z:-.56}));
  box(1.26,1.02,1.25,wall,-.69,.71,-.56);
  for (const x of [-1.29,-.09]) for (const z of [-1.16,.042]) box(.107,1.04,.096,beam,x,.72,z);
  for (const y of [.36,1.14]) box(1.25,.081,.075,beam,-.69,y,.073);
  gable(1.26,1.25,1.216,.53,.074,wall,slate,beam,-.69,-.56);
  const door=createDoor({width:.39,height:.73,depth:.075,slabMaterial:beam,
    handleMaterial:brass,handleSize:.046,handleDepth:.035,handleX:.113,handleY:.35,handleZ:.055});
  door.position.set(-.91,.20,.087); g.add(door);
  box(.51,.11,.36,stone,-.91,.145,.258);
  const window=createWindow({width:.30,height:.28,depth:.058,frameMaterial:beam,
    glassMaterial:mats.gold,glassWidth:.20,glassHeight:.18,glassDepth:.027,glassZ:.04});
  window.position.set(-.408,.764,.091); g.add(window);
  box(.482,.056,.056,beam,-.738,1.193,.306);
  box(.395,.059,.283,beam,-.738,1.191,.201);
  box(.365,.319,.046,navy,-.738,1.008,.318);
  box(.215,.042,.017,brass,-.738,1.03,.347);
  box(.061,.12,.019,brass,-.738,1.03,.347);

  box(1.39,.19,.63,stone,.674,.189,-.902);
  box(1.395,.079,.66,plank,.674,.32,-.902);
  for (const x of [0,1.286]) for (const z of [-1.21,.53]) {
    box(.167,.13,.162,stone,x,.155,z);
    box(.107,1.36,.112,beam,x,.89,z);
    box(.075,.349,.088,beam,x,1.39,z+(z>0?-.084:.084)).rotation.x=z>0?.54:-.54;
  }
  for (const x of [0,1.286]) box(.126,.115,1.87,beam,x,1.514,-.34);
  for (const z of [-1.20,.532]) box(1.399,.106,.13,beam,.645,1.468,z);
  for (let i=0;i<9;i++) {
    const x=.008+i*.163;
    roofPart(box(.168,.078,1.999,i%3===0?navy:slate,x,1.705-x*.141,-.36)).rotation.z=-.14;
  }
  roofPart(box(1.463,.112,.087,beam,.665,1.592,.628)).rotation.z=-.14;

  const crate=(x,y,z,w,h,d)=>{
    box(w,h,d,plank,x,y,z);
    for (const dx of [-.34,.34]) box(w*.13,h+.012,d+.027,beam,x+dx*w,y,z);
    box(w+.014,.045,d+.042,beam,x,y-h*.34,z);
  };
  crate(.25,.505,-.941,.39,.291,.37);
  crate(.72,.528,-.967,.44,.338,.405);
  box(.288,.22,.361,mats.sack,1.12,.47,-.91);

  // 一辆木斗货车沿卸货台停放，前院留出辨认车轮和车辕的空间。
  const x=.66,z=.355;
  box(.536,.066,.74,beam,x,.386,z);
  for (const s of [-1,1]) {
    box(.068,.214,.742,plank,x+s*.263,.506,z);
    box(.053,.061,.448,beam,x+s*.206,.387,.919).rotation.x=-.09;
  }
  for (const s of [-1,1]) box(.46,.202,.061,plank,x,.502,z+s*.345);
  box(.76,.065,.064,iron,x,.31,z+.035);
  const tireGeo=new THREE.CylinderGeometry(.223,.223,.073,10);
  const hubGeo=new THREE.CylinderGeometry(.159,.159,.023,10);
  for (const s of [-1,1]) {
    for (const [geo,mat,dx] of [[tireGeo,iron,.346],[hubGeo,plank,.386]]) {
      const wheel=new THREE.Mesh(geo,mat);
      wheel.position.set(x+s*dx,.313,z+.035);
      wheel.rotation.z=Math.PI/2; wheel.castShadow=wheel.receiveShadow=true; g.add(wheel);
    }
    box(.058,.093,.092,iron,x+s*.399,.313,z+.035);
  }
  crate(x,.553,.165,.385,.259,.288);
  box(.336,.169,.24,mats.sack,x,.505,.473);
  for (const [px,pz] of [[-.25,.69],[-.53,.994],[-1.02,.795],[-.86,1.18],[1.19,1.063]])
    box(.214,.031,.142,stone,px,.101,pz).rotation.y=px*.28;
}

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

function timberCollectForesterModel(g, { box, roofPart, gable, mats }) {
  const beam=cottagePaint(0x554231), cedar=cottagePaint(0x937451), tile=cottagePaint(0x536755);
  const bark=cottagePaint(0x79573e), end=cottagePaint(0xd0a16b), stone=cottagePaint(0x858478);
  g.add(createSoilPad({width:1.93,depth:1.93,thickness:.082,material:mats.soil}));

  // 小屋只占左侧，主视觉是右侧贯通的集材棚。不是苗床，也没有第二个加工工位。
  g.add(createStonePlinth({width:.78,depth:1.28,height:.14,material:stone,x:-.52,z:-.16}));
  box(.74,.92,1.23,cedar,-.52,.602,-.16);
  for (const x of [-.858,-.177]) for (const z of [-.746,.431]) box(.074,.929,.079,beam,x,.604,z);
  for (const y of [.34,.62,.9]) box(.76,.038,1.24,beam,-.52,y,-.16);
  gable(.74,1.23,1.064,.38,.057,cedar,tile,beam,-.52,-.16);
  const door=createDoor({width:.294,height:.604,depth:.06,slabMaterial:beam,
    handleMaterial:mats.gold,handleSize:.036,handleDepth:.028,handleX:.088,handleY:.31,handleZ:.042});
  door.position.set(-.52,.142,.468); g.add(door);
  box(.388,.073,.23,stone,-.52,.113,.547);
  box(.23,.132,.045,beam,-.52,.911,.473);
  box(.121,.026,.021,end,-.52,.918,.505);

  // 两端开放，同一低货台供林侧卸下原木、路侧取走；台面与左侧的架木区分开。
  const platform=(z,role)=>{
    box(.77,.086,.31,stone,.514,.125,z).userData.auditPart=role;
    for (const dx of [-.21,0,.21]) box(.197,.022,.264,cedar,.514+dx,.181,z);
  };
  platform(-.798,'forest-intake');
  platform(.798,'road-pickup');
  for (const x of [-.093,.857]) for (const z of [-.703,.705]) {
    box(.13,.092,.14,stone,x,.133,z);
    box(.085,.975,.085,beam,x,.662,z);
    box(.069,.24,.068,cedar,x,1.022,z+(z>0?-.068:.068)).rotation.x=z>0?-.54:.54;
  }
  for (const x of [-.093,.857]) box(.107,.092,1.50,beam,x,1.142,.001);
  for (const z of [-.704,.706]) box(1.052,.079,.079,beam,.382,1.129,z);
  for (let i=0;i<6;i++) {
    const x=-.074+i*.178;
    roofPart(box(.182,.068,1.69,i%3===0?tile:cedar,x,1.274-x*.197,.003)).rotation.z=-.194;
  }

  // 垫木上的整木只有一个堆位。浅色截面朝路侧，不能误看成劈好的柴垛。
  for (const z of [-.43,.31]) box(.51,.089,.102,beam,.19,.155,z);
  for (const [x,y] of [[.05,.273],[.24,.273],[.137,.428]]) {
    box(.178,.164,.996,bark,x,y,-.055);
    for (const z of [-.558,.448]) box(.142,.127,.019,end,x,y,z);
    box(.064,.055,.022,cedar,x+.016,y-.006,.461);
  }
  for (const z of [-.49,.355]) box(.084,.465,.081,beam,.362,.321,z);
  box(.1,.10,.549,cedar,.798,.357,.09);
  box(.09,.29,.079,beam,.798,.236,.298);
}

function millLoadingGranaryModel(g, { box, roofPart, gable, mats }) {
  const stone=cottagePaint(0x817b70), beam=cottagePaint(0x58453a), board=cottagePaint(0xab8458);
  const roof=cottagePaint(0x636c65), cladding=cottagePaint(0x9a703e), ochre=cottagePaint(0xd4ae62);
  g.add(createSoilPad({width:1.94,depth:1.92,thickness:.082,material:mats.soil}));

  // 保留高脚粮仓、麦穗标记和通风楼；仓体不做成高架升级的加高版本。
  const cx=-.022,cz=-.302;
  const piers=createStonePiers({spanX:1.34,spanZ:1.02,width:.226,depth:.22,height:.31,baseY:.08,material:stone});
  piers.position.set(cx,0,cz); g.add(piers);
  box(1.48,.95,1.13,board,cx,.845,cz);
  box(1.55,.09,1.21,beam,cx,.38,cz);
  for (const x of [-.746,.701]) for (const z of [-.847,.244]) box(.09,1.005,.09,beam,x,.866,z);
  for (const y of [.552,.756,.964]) box(1.492,.029,1.14,cladding,cx,y,cz);
  box(1.55,.094,1.173,ochre,cx,1.293,cz);
  gable(1.47,1.13,1.325,.72,.064,board,roof,beam,cx,cz);
  roofPart(box(.351,.283,.339,board,cx,2.09,cz-.045));
  for (const y of [2.053,2.135]) roofPart(box(.28,.029,.02,beam,cx,y,cz+.13));
  roofPart(box(.45,.075,.437,roof,cx,2.246,cz-.045));

  const door=createDoor({width:.36,height:.682,depth:.069,slabMaterial:beam,
    handleMaterial:mats.gold,handleSize:.042,handleDepth:.03,handleX:.109,handleY:.327,handleZ:.046});
  door.position.set(-.492,.397,.286); g.add(door);
  const signX=.11;
  box(.264,.285,.047,beam,signX,1.60,.283);
  box(.025,.238,.027,ochre,signX,1.603,.317);
  for (const s of [-1,1]) for (let i=0;i<3;i++)
    box(.082,.039,.028,ochre,signX+s*.052,1.536+i*.059,.318).rotation.z=s*.46;

  // 同一前侧装卸面，从低踏板接到仓门；一侧放袋托，另一侧留净通道。
  box(1.53,.118,.526,beam,-.022,.317,.555);
  for (let i=0;i<7;i++) box(.213,.072,.519,i%3===0?cladding:board,-.698+i*.225,.38,.556);
  box(.56,.076,.196,stone,-.494,.123,.862).userData.auditPart='mill-landing';
  box(.503,.13,.292,board,-.494,.225,.736);
  box(.489,.085,.146,board,-.494,.321,.692);
  for (const x of [-.741,.69]) {
    box(.093,.79,.094,beam,x,.777,.738);
    box(.069,.236,.082,board,x,1.077,.63).rotation.x=-.52;
  }
  box(1.549,.08,.084,beam,-.023,1.17,.75);
  for (let i=0;i<8;i++) {
    const x=-.728+i*.20;
    roofPart(box(.202,.054,.684,i%4===0?cladding:roof,x,1.29,.56)).rotation.x=.178;
  }
  roofPart(box(1.59,.079,.056,beam,-.025,1.231,.894));

  box(.462,.071,.366,beam,.383,.465,.552);
  for (const x of [.246,.499]) box(.076,.039,.271,board,x,.502,.55);
  for (const [x,y,z,w,h,d] of [[.286,.607,.526,.225,.194,.251],[.497,.592,.583,.19,.163,.221],
    [.333,.76,.499,.19,.135,.211]]) {
    box(w,h,d,mats.sack,x,y,z);
    box(w*.54,.034,d*.58,board,x,y+h/2+.012,z);
  }
}

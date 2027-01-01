// 只拼入独立建筑预览器。原型不进入游戏模型注册表、经济或存档。
function installUpgradePrototypes() {
  for (const [type, key, label, build] of [
    ['mill', 'twinMillstones', '双磨盘水磨（预制）', twinMillstonesModel],
    ['bakery', 'coveredPrep', '备料面包房（预制）', coveredPrepBakeryModel],
    ['market', 'coveredStalls', '有棚市集（预制）', coveredStallsMarketModel],
    ['blacksmith', 'sortingRack', '分料架铁匠铺（预制）', sortingRackSmithyModel],
    ['woodcutter', 'dryingRack', '架空柴棚（预制）', dryingRackWoodcutterModel],
    ['tailor', 'displayBay', '展衣裁缝铺（预制）', displayBayTailorModel],
    ['lumber', 'seedlingYard', '育苗护林小屋（预制）', seedlingYardForesterModel],
    ['fisher', 'netShelter', '理网渔夫小屋（预制）', netShelterFisherModel],
    ['gather', 'sortingShelf', '分拣采集小屋（预制）', sortingShelfGatherModel],
    ['mine', 'bracedShaft', '支护矿场（预制）', bracedShaftMineModel],
    ['stonePit', 'derrickYard', '吊架采石场（预制）', derrickYardQuarryModel],
  ]) {
    const base = getBuildingModel(type);
    registerBuildingModel(type, (g, ctx) => {
      if (ctx.variant === key) build(g, ctx, base);
      else base(g, ctx);
    });
    registerBuildingVariant(type, key, { label, prototype: true });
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

function sortingRackSmithyModel(g, { box, roofPart, mats }) {
  const timber = cottagePaint(0x604333), charcoal = cottagePaint(0x3e444a);
  const brick = cottagePaint(0x8b8274), ore = cottagePaint(0x697384), tiles = cottagePaint(0x435e68);
  g.add(createSoilPad({width: 1.94, depth: 1.88, thickness: .09, material: mats.soil}));

  // 左炉右料架，前方仍只有一张铁砧，保留铁匠铺的识别特征。
  box(.96, .13, 1.26, mats.stone, -.44, .145, -.13);
  box(.85, .61, .79, brick, -.45, .52, -.29);
  box(.73, .12, .85, mats.stone, -.45, .24, -.26);
  box(.83, .115, .84, mats.stone, -.45, .85, -.28);
  box(.49, .28, .055, mats.dark, -.44, .50, .12);
  box(.30, .09, .073, mats.fire, -.44, .42, .147);
  for (const x of [-.72, -.16]) box(.09, .28, .10, mats.stone, x, .50, .14);
  box(.58, .09, .12, mats.stone, -.44, .66, .14);
  box(.47, .29, .47, brick, -.57, 1, -.44);
  box(.35, .72, .35, brick, -.57, 1.49, -.44);
  roofPart(box(.46, .095, .46, mats.stone, -.57, 1.87, -.44));
  roofPart(box(.28, .037, .28, charcoal, -.57, 1.927, -.44));

  box(.36, .29, .36, timber, -.17, .29, .56);
  box(.32, .12, .25, charcoal, -.17, .49, .56);
  box(.48, .104, .19, charcoal, -.16, .59, .56);
  box(.21, .047, .072, mats.gold, -.16, .66, .56);
  box(.31, .16, .34, mats.dark, .02, .3, -.58); // 风箱
  for (const y of [.218, .393]) box(.34, .046, .39, timber, .02, y, -.58);

  for (const x of [.13, .86]) for (const z of [-.78, .69]) box(.083, 1.28, .083, timber, x, .73, z);
  for (const z of [-.78, .69]) box(.82, .091, .1, timber, .495, 1.35, z);
  roofPart(box(.89, .095, 1.74, tiles, .495, 1.487, -.044)).rotation.x = .14;
  for (const x of [.115, .44, .775]) roofPart(box(.039, .027, 1.70, mats.stone, x, 1.544, -.044)).rotation.x = .14;

  // 上格矿料、下格木柄：不同颜色和剪影，不暗示新增炉或工人。
  for (const x of [.273, .755]) box(.075, .96, .4, timber, x, .572, .25);
  for (const y of [.20, .64]) {
    box(.55, .065, .43, mats.wood, .514, y, .25);
    box(.49, .10, .057, timber, .514, y+.065, .446);
  }
  for (const [x,y,z,s] of [[.39,.76,.23,.18],[.57,.754,.28,.16],[.67,.74,.12,.13],[.49,.872,.18,.13]])
    box(s,.84*s,s,ore,x,y,z).rotation.y = x*2;
  for (const [x,y] of [[.4,.29],[.51,.29],[.62,.29],[.47,.37],[.59,.37]])
    box(.078,.07,.34,mats.wood,x,y,.26);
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

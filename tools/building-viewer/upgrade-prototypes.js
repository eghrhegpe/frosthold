// 只拼入独立建筑预览器。原型不进入游戏模型注册表、经济或存档。
function installUpgradePrototypes() {
  for (const [type, key, label, build, accessPoints] of [
    ['lumber', 'seedlingYard', '育苗护林小屋（预制）', seedlingYardForesterModel],
    ['gather', 'sortingShelf', '分拣采集小屋（预制）', sortingShelfGatherModel],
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

// 民居模型（阶段 3 从 10-defs-buildings.js 的 house/stoneHouse 分支迁出）。
//
// 同一个注册模型 'house' 同时服务：
//   * 木屋：variant 非 'stone'，按地块棋盘格从 4 套 cottageStyles 中确定性选色；
//   * 石基住宅：variant==='stone'（或直接以 type==='stoneHouse' 调用），固定用第 4 套配色，
//     基础更高（.34 vs .15），烟囱为石材。
//
// 几何/变换与旧内联分支逐行等价：所有 box/gable 调用的参数、顺序、旋转、userData.stage
// 标记保持不变；屋身生成后先做「Recess the cottage」整体内收（只作用于屋身子节点，
// 不含随后加入的庭院），庭院再按地块棋盘格决定是否水平翻转。
//
// 组合方式：createHouseBuilder 返回一个 ctx 风格的零件集合，build() 按旧代码顺序调用：
//   foundation → walls → roof(gable) → facade(角柱/窗/斜撑) → door → step
//   → dormer(山墙上部) → chimney → recess → garden
// 每个方法只负责一段连续的旧语句，便于后续阶段把通用门窗/墙体进一步抽成 parts。

function createHouseBuilder(g, ctx) {
  const { box, roofPart, gable, wood, mats, x, z, variant, type } = ctx;

  const stone = variant === 'stone' || type === 'stoneHouse';
  const style = stone ? 3 : ((Math.floor(x / 2) - Math.floor(z / 2)) % 3 + 3) % 3;
  const [wallColor, tileColor, doorColor, eaves, rise, side] = cottageStyles[style];
  const plaster = cottagePaint(wallColor);
  const timber = cottagePaint(0x65402d);
  const door = cottagePaint(doorColor);
  const base = stone ? .34 : .15;
  const w = 1.72, d = 1.68;

  // 石台基（石基住宅更高）+ 墙身。
  function foundation() {
    g.add(createStonePlinth({ width: 1.84, depth: 1.8, height: base, material: mats.stone }));
  }
  function walls() {
    box(w, eaves - base, d, plaster, 0, (eaves + base) / 2, 0);
  }
  function roof() {
    gable(w, d, eaves, rise, .14, plaster, cottagePaint(tileColor), timber);
  }

  // 正立面：角柱、前墙竖梁、窗（框/玻璃/窗台）与斜撑。
  function facade() {
    g.add(createCornerPosts({ width: .105, depth: .105, height: eaves - base, spanX: 1.668, spanZ: 1.634, baseY: base, material: timber }));
    for (const s of [-1, 1]) {
      const stud = createTimberBrace({ width: .085, length: eaves - base, depth: .07, material: timber });
      stud.position.set(s * .315, (eaves + base) / 2, .86); g.add(stud);
      const win = createWindow({ width: .34, height: .43, depth: .08, frameMaterial: timber,
        glassMaterial: mats.gold, glassWidth: .255, glassHeight: .33, glassDepth: .04, glassZ: .055,
        sillMaterial: wood, sillWidth: .4, sillHeight: .056, sillDepth: .15, sillY: -.227, sillZ: .04 });
      win.position.set(s * .574, .83, .865); g.add(win);
      const brace = createTimberBrace({ width: .068, length: .91, depth: .105, material: timber });
      brace.position.set(s * .872, .83, 0);
      if (style !== 2) brace.rotation.x = s * .68;
      g.add(brace);
    }
  }

  // 正门：门框、门板、门把手。
  function doorPart() {
    const d = createDoor({ width: .54, height: 1, depth: .1, slabMaterial: timber,
      panelMaterial: door, panelWidth: .438, panelHeight: .914, panelDepth: .06, panelY: .465, panelZ: .073,
      handleMaterial: mats.gold, handleSize: .052, handleDepth: .045, handleX: .145, handleY: .435, handleZ: .117 });
    d.position.set(0, .15, .865); g.add(d);
  }
  // 门前石阶。
  function step() {
    box(.61, .16, .25, mats.stone, 0, .08, 1.02);
  }

  // 山墙上部：style 1/3 是两根斜撑，其余是小窗/通气口。
  function dormer() {
    if (style === 1 || style === 3) {
      for (const s of [-1, 1]) {
        const strut = roofPart(box(.075, .52, .06, timber, s * .28, eaves + .223, .87));
        strut.rotation.z = s * .8;
      }
    } else {
      roofPart(box(.32, .262, .075, timber, 0, eaves + .214, .868));
      roofPart(box(.226, .177, .04, door, 0, eaves + .214, .925));
    }
  }

  // 烟囱（石基用石材，木屋用砖红色）+ 烟囱帽。
  function chimney() {
    const top = eaves + rise + .215;
    roofPart(box(.235, top - eaves, .29, stone ? mats.stone : cottagePaint(0xa75b40), side * .47, (top + eaves) / 2, -.37));
    roofPart(box(.32, .084, .39, timber, side * .47, top, -.37));
  }

  // Recess the cottage, not the footprint or the construction scaffold.
  // 必须在庭院加入之前执行：只内收屋身子节点，庭院保持原坐标。
  function recess() {
    for (const part of g.children) {
      part.position.z = part.position.z * .68 - .295;
      part.scale.z *= .68;
      part.position.x *= .94;
      part.scale.x *= .94;
    }
  }

  // 共享顶点色庭院；按棋盘格翻转，使门与朝向在相邻地块间交替。
  function garden() {
    const yard = cottageYard();
    if ((Math.floor(x / 2) + Math.floor(z / 2)) % 2) yard.scale.x = -1;
    g.add(yard);
    return yard;
  }

  function build() {
    foundation();
    walls();
    roof();
    facade();
    doorPart();
    step();
    dormer();
    chimney();
    recess();
    garden();
  }

  return { build, foundation, walls, roof, facade, door: doorPart, step, dormer, chimney, recess, garden };
}

registerBuildingModel('house', function houseBuildingModel(g, ctx) {
  if (ctx.variant === apartmentUpgrade.variant) {
    buildApartmentModel(g, ctx, 'compact', [{x:-.75,z:2}, {x:.75,z:2}]);
    // 压缩预制楼体，保留三层外观和原住宅占地。
    const footprintScale = 2 / 3;
    for (const mesh of g.children) {
      mesh.position.x *= footprintScale;
      mesh.position.z *= footprintScale;
      mesh.position.y *= .95;
      mesh.scale.x *= footprintScale;
      mesh.scale.z *= footprintScale;
      mesh.scale.y *= .95;
    }
    return;
  }
  createHouseBuilder(g, ctx).build();
});
// 变体契约：木屋（无 variant）与石基住宅（variant='stone'）共用同一个 house 模型；
// 预览器/工具通过 getBuildingVariants('house') 自动列出，不再各自硬编码选项。
registerBuildingVariant('house', 'stone', {
  label: '石基住宅', def: 'stoneHouse', upgradeOnly: true, legacyConstruction: true,
});

registerBuildingVariant('house', apartmentUpgrade.variant, {
  label: apartmentUpgrade.label, definition: apartmentHouseDef, upgradeOnly: true,
});

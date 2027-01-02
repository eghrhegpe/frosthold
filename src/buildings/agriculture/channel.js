// 水渠（农业供水原型）：1×1 可旋转对称的输水格，浅水面 + 低石边 + 角落石块；节点接续由四邻规则判定。
registerBuildingModel('channel', (g, ctx) => {
  const { box, mats } = ctx;
  box(.94, .07, .94, mats.soil, 0, .035, 0);
  box(.82, .045, .82, mats.water, 0, .085, 0);
  // 四角低石墩与两侧短护岸，任何旋转都保持四邻接续的读感。
  for (const x of [-.43, .43]) for (const z of [-.43, .43]) box(.12, .13, .12, mats.stone, x, .075, z);
  box(.08, .09, .5, mats.stone, -.43, .06, 0);
  box(.08, .09, .5, mats.stone, .43, .06, 0);
  box(.2, .05, .12, mats.wood, -.1, .105, .3);
  box(.2, .05, .12, mats.wood, .1, .105, -.3);
});

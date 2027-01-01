// 铁匠铺补料三方对照的 harness 示例 job：从 P30-industry 快照分叉，不重放历史。
// 运行（在仓库根目录，先 node build.mjs && node experiments/harness/scenarios.mjs --build）：
//   node experiments/harness/runner.mjs --job=experiments/smithy/refill-harness-demo.mjs \
//     --scenario=P30-industry --duration=120 --seeds=37 --jobs=3 --out=experiments/fixtures/harness/smithy-demo.json
const PROBE = `
p2.__harnessProbe={blacksmithLots:0,oreAmount:0,woodAmount:0};
{
 const __offer=offerBuildingInputLot;
 offerBuildingInputLot=function(v,b,key){
  const lot=__offer.apply(this,arguments);
  if(lot&&b?.type==='blacksmith'){
   p2.__harnessProbe.blacksmithLots++;
   if(key==='ore')p2.__harnessProbe.oreAmount+=Number(lot.amount)||0;
   if(key==='wood')p2.__harnessProbe.woodAmount+=Number(lot.amount)||0;
  }
  return lot;
 };
}
`;

export const defaults = {scenario: 'P30-industry', duration: 120, seeds: [37]};
export const cache = {category: 'industry-baseline'};
export const boot = {historicalFrontierFixture: true, tutorial: false, experimentPatch: PROBE};

export function variants() {
  return [
    {name: 'base'},
    {
      name: 'logistics',
      boot: {
        sourcePatch: src => {
          const anchor = "if(type==='blacksmith'&&variant===blacksmithUpgrade.variant&&blacksmithUpgrade.refill[key])return blacksmithUpgrade.refill[key];";
          if (!src.includes(anchor)) throw new Error('logistics sourcePatch anchor missing');
          return src.replace(anchor, "if(type==='blacksmith'&&blacksmithUpgrade.refill[key])return blacksmithUpgrade.refill[key];");
        },
      },
    },
    {
      name: 'upgrade',
      setup(world) {
        const b = world.sim.buildings.find(x => x.type === 'blacksmith' && x.progress >= 1);
        if (!b) throw new Error('P30 快照缺少已完工铁匠铺');
        const r = world.api.execute({type: 'upgradeBlacksmith', buildingId: b.id});
        if (!r.ok) throw new Error('upgrade variant 升级失败：' + JSON.stringify(r));
      },
    },
  ];
}

export function collect(world, ctx) {
  const m = world.metrics();
  const probe = world.sim.p2.__harnessProbe;
  return {
    ...m,
    variant: ctx.variant,
    probe: {...probe},
    blacksmith: world.sim.buildings.filter(b => b.type === 'blacksmith' && b.progress >= 1)
      .map(b => ({id: b.id, variant: b.variant ?? null, inputs: {...(b.inputs || {})}})),
  };
}

// Predeclared receipt identities. Counts are derived before running, never from reported passes.
// Exact historical PASS labels remain valid; the execution order within one partition may vary.
export const ECONOMY_RECEIPT_CASES=Object.freeze({
 short:Object.freeze([
  "EC1.0 裁缝夹具可放置",
  "EC1.1 裁缝 2 皮革 → 1 成衣批次：皮革 -2、成衣 +1，消耗账本 +2",
  "EC1.2 工具磨损：阈值前一件累计到阈值消耗 1 件并归零；无工具时不累计磨损",
  "EC2.0 民居夹具可放置",
  "EC2.1 住宅木柴补料：批次在途与交付前后木柴总量不变，入柴垛不超容量",
  "EC2.2 拆除面包房：面粉 3、木柴 4 缓存全部退回，免费夹具不产生木材回收",
  "EC4 negative 超产柴 +1 被独立配方拒绝",
  "EC4 negative 失败偷扣 .5 木被拒绝",
  "EC4 negative 矿场额外产1矿被独立配方拒绝",
  "EC4 negative 石坑额外产1石被拒绝",
  "EC4 negative 不扣地层但仍产1石被拒绝",
  "EC4 negative 狩猎额外产0.5肉被独立配方拒绝",
  "EC4 actual 同岩重复下单/铺路取消共享清障且木材仅退一次",
  "EC4 actual 地表石唯一来源恰好等于可见实体数，非库存虚增",
  "EC4 actual 石批存读和实际运输一次入库，来源持久化",
  "EC4 actual 已清地表岩再下单不复生不重复交付",
  "EC4 negative 地表岩一次实际清除却多产1石，独立来源拒绝",
  "EC4 actual GameAPI 合法采石场下单本身不造石",
  "EC4 actual 真实采石源扣量=库存+在途，至少一次真实交付",
  "EC4 actual 采石场已耗地层与石库存读档不回满",
  "EC4 actual 零石新局不可支付石基改造且不扣库存",
  "EC4 actual 石基改造下单扣8石、拆除改造中的民居不退石",
  "EC5A.0 真实矿场与铁匠夹具可放置",
  "EC5A.1 真实补料中央→在途→本地，矿石实物与计划库存均保持2，不重复开矿",
  "EC5A.2 暂停目的地的在途货保留实物，不计有效承诺",
  "EC5A.3 暂停/编制零/职业上限零：本地矿保留实物，不抵有效承诺",
  "EC5A.8 当前手动停产的缓存仍是实物而非预计消耗",
  "EC5A.4 实际工序矿-2木-1，成品待运+1，缺口归零",
  "EC5A.5 工具实际入库30、交付+1，批次恰一次",
  "EC5A.6 动态仓容回落后读档不丢已有工具",
  "EC5A.7 超仓容旧库存不能继续入库，也不丢待运工具",
  "EC5B.1 无覆盖岗：需求0，容量为配置下限，既有库存不会被自动目标扣减",
  "EC5B.2 5名义岗：满效需5、补货6、容量为配置下限、空库存矿目标12",
  "EC5B.3 5库存已满覆盖但仍有1件缓冲需求",
  "EC5B.4 在途工具只计补货，不冒充覆盖",
  "EC5B.5 32名义岗：容量32与目标32，不虚增额外储备",
  "EC5B.6 真实工业夹具可放置",
  "EC5B.7 自动矿和铁匠都计入需工具岗位：目标3、矿继续补缺口、铁匠可工作",
  "EC5B.8 手动铁匠目标可高于自动且受仓容，上游目标同步",
  "EC5B.9 手动停产0禁止本楼派工、续作和补料；自动上游缓冲仍按覆盖缺口",
  "EC5B.10 手动工具目标不会绕过物理仓容",
  "EC5B.11 手动矿目标覆盖自动，三入口同开",
  "EC5B.12 矿达到手动目标，三入口同停",
  ...['woodcutter','blacksmith','tailor','bakery','mine','stonePit','hunter'].map(type=>'EC4 recipe '+type+' 独立输入产出与来源'),
  ...['woodcutter','blacksmith','tailor','bakery'].map(type=>'EC4 reject '+type+' 缺料不扣不产'),
  ...[10,12].flatMap(n=>['inventory transfer invariant','explicit overrides'].map(kind=>'EC6 handmill '+kind+' '+n)),
  ...['barley','beans'].flatMap(crop=>[0,1,2].flatMap(tools=>[[false,false],[true,false],[true,true]].map(([covered,frost])=>
   'EC7 harvest '+crop+' tools='+tools+' covered='+covered+' frost='+frost))),
 ]),
 long:Object.freeze([
  "EC3.1 五年模拟夹具建成 10 类建筑（含粮仓/水磨/面包房）",
  "EC3.2 五年逐 tick 九类物资守恒：显式石源、独立固定配方与其余白名单事件",
  "EC3.7 五年真实固定配方独立oracle（其他岗位仍仅运输对账）",
  "EC3.3 覆盖磨坊/面包房/裁缝/采矿/铁匠/劈柴与农田收割、清障、完工、取暖、工具磨损（狩猎另由专门契约覆盖）",
  "EC3.4 工具磨损事件严格符合 40 周期阈值（无多扣/漏扣）",
  "EC3.5 每年末存读档前后九类物资总量不变",
  "EC3.6 批次引用、施工在途/携带、仓储分区与 foodTypes 投影全程一致",
 ]),
});
const allCases=Object.values(ECONOMY_RECEIPT_CASES).flat();
if(new Set(allCases).size!==allCases.length)throw Error('Duplicate economy receipt identity in contract');
export const economyPartitions=argv=>argv.includes('--quick')?(argv.includes('--long-only')?[]:['short']):argv.includes('--long-only')?['long']:['short','long'];
export const economyLabel=parts=>parts.length===2?'ECONOMY-CONSERVATION':parts[0]==='short'?'ECONOMY-CONSERVATION-QUICK':'ECONOMY-CONSERVATION-LONG';
export function economyCasesComplete(partition,actual){
 const expected=ECONOMY_RECEIPT_CASES[partition],seen=new Set(actual);
 return !!expected&&actual.length===expected.length&&seen.size===expected.length&&expected.every(id=>seen.has(id));
}
export function economyReceiptOK(argv,output){
 const expected=economyPartitions(argv);
 if(!expected.length||argv.includes('--plan'))return false;
 const total=expected.reduce((n,p)=>n+ECONOMY_RECEIPT_CASES[p].length,0);
 const final=`${economyLabel(expected)}: ${total}/${total} passed`;
 const lines=output.trimEnd().split(/\r?\n/);
 if(lines.pop()!==final)return false;
 let i=0,cases=[],summary=false;
 try{
  for(const line of lines){
   if(line.startsWith('PASS ')){
    if(i>=expected.length||summary)return false;
    cases.push(line.slice(5));
   }else if(line.startsWith('ECONOMY-CONSERVATION-SUMMARY ')){
    if(expected[i]!=='long'||summary)return false;
    const stats=JSON.parse(line.slice('ECONOMY-CONSERVATION-SUMMARY '.length));
    if(stats.actualTicks!==36000||stats.yearLoads!==5)return false;
    summary=true;
   }else if(line.startsWith('ECONOMY-CONSERVATION-PARTITION ')){
    const row=JSON.parse(line.slice('ECONOMY-CONSERVATION-PARTITION '.length));
    const part=expected[i];
    if(row.partition!==part||!economyCasesComplete(part,cases)||row.passed!==ECONOMY_RECEIPT_CASES[part].length||
       row.failed!==0||!Number.isInteger(row.boots)||row.boots<=0||(part==='long'?(row.boots!==1||!summary):summary))return false;
    i++;cases=[];summary=false;
   }else if(line.startsWith('ECONOMY-CONSERVATION'))return false;
  }
  return i===expected.length&&cases.length===0&&!summary;
 }catch{return false;}
}

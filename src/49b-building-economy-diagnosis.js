// Read-only interpretation of current building facts for inspector and targeted explain.
const economyLimitLabels={demand:'需求',material:'原料',logistics:'物流',workstation:'工位',natural:'自然资源',space:'空间'};
const economyLimitReasons={
 stockReached:'demand',targetReached:'demand',noFlourDemand:'demand',flourBufferFull:'demand',
 missingInput:'material',inputReserved:'material',fuelReserved:'material',noMillableGrain:'material',
 inputDelivery:'logistics',waitingInput:'logistics',outputFull:'logistics',outputStorageFull:'logistics',
 noStaffLimit:'workstation',roleCap:'workstation',waitingWorkers:'workstation',
 seasonQuota:'natural',noWater:'natural',noHuntablePrey:'natural',forestNoWork:'natural',noMineRock:'natural',stoneExhausted:'natural',seasonIdle:'natural',
};
function buildingEconomyDiagnosis(b,production,exterior){
 const reason=production?.reason,upgrade=buildingUpgrade(b);
 let category=null,state='unknown',code=reason?.code||null,detail=reason?.text||null;
 if(b.active===false){state='paused';code='paused';detail='建筑已暂停';}
 else if(exterior?.villageReachable===0){category='space';state='limited';code='accessBlocked';detail='外围未连通议事厅主区域，先恢复通道';}
 else if(b.progress<1){state='construction';code='construction';detail='建筑尚未完工';}
 else if(['fallow','forestOff'].includes(code)){state='disabled';}
 else if(Object.hasOwn(economyLimitReasons,code)){category=economyLimitReasons[code];state='limited';}
 else if(production?.working>0||production?.traveling>0){state='active';detail=production.activity;}
 else if(production){detail??='当前未识别到明确限制';}
 let advice=null;
 if(upgrade&&b.upgradeProgress==null){
  const improves=b.type==='watch'?'defense':upgrade.cycleMultiplier?'workstation':upgrade.refill?'logistics':
   upgrade.saplingSeasonReduction||upgrade.leatherPerBonus?'natural':'space';
  const condition=b.type==='watch'?'有未覆盖的威胁路径或当前防御能力不足时才有收益':
   upgrade.cycleMultiplier?'原料和需求充足、且实际加工时间是瓶颈时才值得提速':
   upgrade.refill?'已经有原料、却频繁为小批补料奔波时才可能省运输':
   upgrade.saplingSeasonReduction?'新增树苗成熟速度限制轮伐时才可能增产':
   upgrade.leatherPerBonus?'皮革有下游需求、且有足够猎获时才有收益':
   b.type==='market'?'新增覆盖内有未被其他市集服务的生产居民时才有收益':
   b.type==='granary'?'本地仓容不足，且另建仓库受土地或布局限制时考虑':
   '床位紧张、另建住房受土地限制，且供得起新增居民时考虑';
  const hint=state==='paused'?'先启用建筑；'+condition:
   category==='space'?'先恢复通道；'+condition:
   category==='demand'?'当前需求已满足，不会因升级增加需求；'+condition:
   category==='material'?'先解决原料不足；'+condition:
   category==='workstation'?'先检查岗位上限和派工；'+condition:condition;
  advice={action:upgrade.action,improves,effect:buildingUpgradeEffect(upgrade),hint};
 }
 return {basis:'currentSnapshot',state,category,categoryLabel:economyLimitLabels[category]??null,reasonCode:code,detail,upgrade:advice};
}
function buildingEconomyDiagnosisText(d){
 return d.categoryLabel?`经营限制：${d.categoryLabel}（${d.detail||'待诊断'}）`:null;
}

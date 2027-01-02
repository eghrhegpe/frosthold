// Only deposited wood is spendable. Transit has already left stock.
const woodPolicy=p2.woodPolicy={
 playerReserve(){
  return Number.isFinite(resources.woodReserve)?Math.max(0,resources.woodReserve):0;
 },
 available({emergency=false}={}){
  const total=industrialStockTotal('wood');
  return Math.max(0,total-reservedWood()-(emergency?0:this.playerReserve()));
 },
 canSpend(amount,options){
  return Number.isFinite(amount)&&amount>=0&&amount<=this.available(options);
 },
 spend(amount,options){
  if(!this.canSpend(amount,options))return false;
  // 中央堆场优先，剩余部分再从已完工工业堆场支用；预留与玩家保留已在 available 中扣除。
  const paid=industrialSpendCentralFirst('wood',amount);
  if(paid+1e-9<amount)return false;
  markDispatchDirty('woodPolicy.spend');
  return true;
 },
 shortage(cost){
  return this.canSpend(cost)?'':industrialStockTotal('wood')<cost?'缺木材':'木材已预留';
 },
 deliverable(b){
  if(!b||b.removed||b.progress>=1||!remainingWood(b)||!buildings.includes(b))return 0;
  return Math.min(remainingWood(b),Math.max(0,industrialStockTotal('wood')-reservedWood(b)-this.playerReserve()));
 },
 withdrawForBuilding(b,amount,sourceStore){
  if(!Number.isFinite(amount)||amount<=0)return 0;
  const site=b;
  const avail=Math.max(0,industrialStockTotal('wood')-reservedWood(site)-this.playerReserve());
  if(!(avail>0))return 0;
  const want=Math.min(amount,remainingWood(site),avail);
  if(!(want>0))return 0;
  let take=0;
  if(sourceStore!==undefined&&sourceStore!==null){
   // 指定了仓库来源就必须在该仓实体取货；若途中被拆/已空，返回 0 让搬运者取消重派，避免瞬移取中央库存。
   if(sourceStore.type!=='warehouse'||!industrialWarehouses().includes(sourceStore))return 0;
   take=industrialWarehouseTake(sourceStore,'wood',want);
  }else{
   const central=Math.max(0,Number(resources.wood)||0);
   take=Math.min(want,central);
   if(take>0)resources.wood=central-take;
  }
  if(!(take>0))return 0;
  site.materialsInTransit=(site.materialsInTransit||0)+take;
  markDispatchDirty('woodPolicy.reserve');
  return take;
 },
 cancelDelivery(v,site=['toSupply','toSite'].includes(v.state)?v.job:null){
  if(!site||v.carry!=='wood')return;
  const amt=Math.max(0,Number(v.carryAmount)||0);
  const source=v.woodSourceStore;
  if(amt>0){
   if(source&&industrialWarehouses().includes(source)){
    // 取消时尽量退回原工业堆场；原仓已满（其他批次已入库/预留）的部分退回中央堆场，绝不丢失。
    const room=Math.max(0,industrialWarehouseCapacity()-industrialWarehouseStoredTotal(source)-industrialWarehouseReservedTotal(source,null));
    const back=Math.min(amt,room);
    if(back>0)industrialWarehouseAdd(source,'wood',back);
    if(amt-back>1e-9)resources.wood=(Number(resources.wood)||0)+(amt-back);
   }else{
    resources.wood=(Number(resources.wood)||0)+amt;
   }
  }
  site.materialsInTransit=Math.max(0,(site.materialsInTransit||0)-amt);
  delete v.woodSourceStore;
  markDispatchDirty('woodPolicy.deliver');
  v.carry=null;v.carryAmount=0;v.cargo.visible=false;
 }
};

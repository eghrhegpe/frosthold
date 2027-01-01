// Only deposited wood is spendable. Transit has already left stock.
const woodPolicy=p2.woodPolicy={
 playerReserve(){
  return Number.isFinite(resources.woodReserve)?Math.max(0,resources.woodReserve):0;
 },
 available({emergency=false}={}){
  return Math.max(0,resources.wood-reservedWood()-(emergency?0:this.playerReserve()));
 },
 canSpend(amount,options){
  return Number.isFinite(amount)&&amount>=0&&amount<=this.available(options);
 },
 spend(amount,options){
  if(!this.canSpend(amount,options))return false;
  resources.wood-=amount;
  markDispatchDirty('woodPolicy.spend');
  return true;
 },
 shortage(cost){
  return this.canSpend(cost)?'':resources.wood<cost?'缺木材':'木材已预留';
 },
 deliverable(b){
  if(!b||b.removed||b.progress>=1||!remainingWood(b)||!buildings.includes(b))return 0;
  return Math.min(remainingWood(b),Math.max(0,resources.wood-reservedWood(b)-this.playerReserve()));
 },
 withdrawForBuilding(b,amount){
  if(!Number.isFinite(amount)||amount<=0)return 0;
  const take=Math.min(amount,this.deliverable(b));
  if(!take)return 0;
  resources.wood-=take;
  b.materialsInTransit=(b.materialsInTransit||0)+take;
  markDispatchDirty('woodPolicy.reserve');
  return take;
 },
 cancelDelivery(v,site=['toSupply','toSite'].includes(v.state)?v.job:null){
  if(!site||v.carry!=='wood')return;
  resources.wood+=v.carryAmount;
  site.materialsInTransit=Math.max(0,(site.materialsInTransit||0)-v.carryAmount);
  markDispatchDirty('woodPolicy.deliver');
  v.carry=null;v.carryAmount=0;v.cargo.visible=false;
 }
};

// 民居庭院小道具（阶段 3 从 10-defs-buildings.js 原样搬出）。
//
// 所有围栏/菜畦/晾衣绳/木箱/菜丛/布衣合并成「一个顶点色 BufferGeometry + 一个材质」，
// 每栋民居共享同一份几何与材质（cottageYardGeo/cottageYardMat 只在首次调用时构建）。
// 庭院不随屋身做 Recess 缩放（屋身是 .68 进深/横向 .94 的内收，庭院保持原坐标），
// 朝向由调用方按地块棋盘格决定是否水平翻转（scale.x=-1）。
// 调用方负责把返回的 Mesh 加入建筑 Group；它自带 userData.stage='roof'。

let cottageYardGeo,cottageYardMat;
function cottageYard(){
 if(!cottageYardGeo){
  const unit=new THREE.BoxGeometry().toNonIndexed(),vertices=[],colors=[];
  const timber=0x99643e,linen=0xf1e3c3;
  function part(w,h,d,hex,x,y,z,tilt=0){
   const shape=unit.clone().scale(w,h,d).rotateZ(tilt).translate(x,y,z);
   vertices.push(...shape.attributes.position.array);
   const color=new THREE.Color(hex);
   for(let i=0;i<shape.attributes.position.count;i++)colors.push(color.r,color.g,color.b);
  }
  // Keep the entrance clear between the two low fence sections.
  for(const side of [-1,1]){
   for(const x of [.36,.91])part(.06,.29,.06,timber,side*x,.145,.94);
   for(const y of [.11,.22])part(.56,.045,.038,0xc28b54,side*.635,y,.94);
  }
  for(let i=0;i<3;i++)part(.42-i*.02,.065,.135,0xbcb19b,i%2?.027:-.017,.036,.58+i*.157);
  part(.54,.09,.45,0x75482d,-.625,.056,.648);
  for(const x of [-.78,-.62,-.46])for(const z of [.54,.737]){
   for(const side of [-1,1])part(.078,.138,.115,side<0?0x557e39:0x91b44f,x+side*.029,.151,z,-side*.48);
  }
  for(const x of [.34,.92])part(.043,.79,.043,timber,x,.395,.615);
  part(.6,.018,.018,0x68462c,.63,.728,.615);
  part(.204,.28,.038,linen,.49,.6,.615,-.04);
  part(.178,.202,.035,0x548ba0,.74,.64,.615,.05);
  part(.18,.038,.04,linen,.745,.573,.615,.05);
  cottageYardGeo=new THREE.BufferGeometry();
  cottageYardGeo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  cottageYardGeo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  cottageYardGeo.computeVertexNormals();
  cottageYardMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1});
 }
 const yard=new THREE.Mesh(cottageYardGeo,cottageYardMat);
 yard.receiveShadow=true;yard.userData.stage='roof';return yard;
}

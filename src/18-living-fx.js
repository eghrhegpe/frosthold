// 世界内「活着的聚落」反馈：工作中的烟囱冒烟 + 水车轮转动。
// 纯视觉层：只用真实时间（渲染循环 dt），不读不写 rnd()/gameTime/存档；
// 粒子是单个全局 THREE.Points 池，不挂在任何建筑 group 下（施工长高缩放不会压扁粒子）。
const LIVING_FX_MAX=64;
// 烟囱口本地坐标（与 10-defs-buildings.js / 12-p2-tools.js 的烟囱体块对齐）。
// 劈柴场没有火源/烟囱几何，本轮不做烟；水磨的反馈是水车轮，不是烟。
const LIVING_SMOKE_ANCHORS={
 blacksmith:[-.62,2.12,-.24],
 hall:[-.48,2.68,-.35]
};
let livingFxState=null;
function livingFxEnsure(){
 if(livingFxState)return livingFxState;
 const positions=new Float32Array(LIVING_FX_MAX*3);
 const sizes=new Float32Array(LIVING_FX_MAX);
 const alphas=new Float32Array(LIVING_FX_MAX);
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage));
 geo.setAttribute('aSize',new THREE.BufferAttribute(sizes,1).setUsage(THREE.DynamicDrawUsage));
 geo.setAttribute('aAlpha',new THREE.BufferAttribute(alphas,1).setUsage(THREE.DynamicDrawUsage));
 const mat=new THREE.ShaderMaterial({
  transparent:true,depthWrite:false,depthTest:true,
  uniforms:{uPixelRatio:{value:renderer.getPixelRatio()}},
  vertexShader:`attribute float aSize;attribute float aAlpha;varying float vAlpha;uniform float uPixelRatio;
   void main(){vAlpha=aAlpha;vec4 mv=modelViewMatrix*vec4(position,1.0);
   gl_PointSize=aSize*uPixelRatio*(240.0/max(1.0,-mv.z));gl_Position=projectionMatrix*mv;}`,
  fragmentShader:`varying float vAlpha;
   void main(){vec2 c=gl_PointCoord-.5;float d=length(c);if(d>.5)discard;
   float a=smoothstep(.5,.12,d)*vAlpha;gl_FragColor=vec4(.82,.82,.80,a);}`
 });
 const points=new THREE.Points(geo,mat);
 points.frustumCulled=false;points.castShadow=false;points.renderOrder=2;
 scene.add(points);
 const parts=[];
 for(let i=0;i<LIVING_FX_MAX;i++)parts.push({alive:false});
 livingFxState={geo,positions,sizes,alphas,parts,cursor:0};
 return livingFxState;
}
function livingFxIsWorking(b){
 return b.progress>=1&&b.active!==false&&Array.isArray(b.workers)&&
  b.workers.some(v=>v.state==='working');
}
function livingFxEmit(fx,b,anchor){
 let idx=-1;
 for(let k=0;k<LIVING_FX_MAX;k++){
  const i=(fx.cursor+k)%LIVING_FX_MAX;
  if(!fx.parts[i].alive){idx=i;break;}
 }
 if(idx<0)return;
 fx.cursor=(idx+1)%LIVING_FX_MAX;
 const p=fx.parts[idx];
 const c=Math.cos(b.mesh.rotation.y),s=Math.sin(b.mesh.rotation.y);
 p.alive=true;p.age=0;p.life=2.0+Math.random()*1.2;
 p.x=b.mesh.position.x+anchor[0]*c+anchor[2]*s;
 p.y=b.mesh.position.y+anchor[1];
 p.z=b.mesh.position.z-anchor[0]*s+anchor[2]*c;
 p.vx=(Math.random()-.5)*.08;p.vz=(Math.random()-.5)*.08;p.vy=.22+Math.random()*.1;
 p.size=.16+Math.random()*.08;
}
function updateLivingFx(now,dt){
 if(typeof renderer==='undefined'||!renderer||typeof scene==='undefined'||!scene)return;
 const fx=livingFxEnsure();
 if(!dt||dt<=0)dt=.016;
 for(const b of buildings){
  const anchor=LIVING_SMOKE_ANCHORS[b.type];
  if(anchor){
   if(livingFxIsWorking(b)){
    b._smokeAcc=(b._smokeAcc||0)+dt;
    if(b._smokeAcc>=.34){b._smokeAcc=0;livingFxEmit(fx,b,anchor);}
   }else b._smokeAcc=0;
  }
  if(b.type==='mill'&&livingFxIsWorking(b)){
   if(!b._wheelMeshes){
    b._wheelMeshes=[];
    b.mesh.traverse(o=>{if(o.userData&&o.userData.wheel)b._wheelMeshes.push(o);});
   }
   for(const spoke of b._wheelMeshes)spoke.rotation.x+=dt*1.7;
  }
 }
 const pos=fx.positions,sz=fx.sizes,al=fx.alphas;
 for(let i=0;i<LIVING_FX_MAX;i++){
  const p=fx.parts[i];
  if(!p.alive){al[i]=0;sz[i]=0;pos[i*3+1]=-100;continue;}
  p.age+=dt;
  if(p.age>=p.life){p.alive=false;al[i]=0;sz[i]=0;pos[i*3+1]=-100;continue;}
  p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;
  p.vx+=.012*dt;
  const t=p.age/p.life;
  pos[i*3]=p.x;pos[i*3+1]=p.y;pos[i*3+2]=p.z;
  sz[i]=p.size*(1+t*1.8);
  al[i]=t<.18?(t/.18)*.30:.30*(1-(t-.18)/.82);
 }
 fx.geo.attributes.position.needsUpdate=true;
 fx.geo.attributes.aSize.needsUpdate=true;
 fx.geo.attributes.aAlpha.needsUpdate=true;
}

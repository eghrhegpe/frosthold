
// --- Focused management UI: overview / construction / land / residents ---
let activePage=lesson?'lesson':'overview';
let mobileToolDetails=false,managedBuilding=null,territoryPreviewKey=null,territoryLandScrollTop=0;
function isMobileTerritoryDetail(){
 return typeof mobileHUD!=='undefined'&&mobileHUD.matches&&activePage==='land'&&TERRAIN_VERSION===TERRAIN_VERSION_F4&&!!territoryPreviewKey&&!mobileToolDetails;
}
function refreshTerritoryPreviewMap(){
 if(!(typeof territoryOverlay!=='undefined'))return;
 territoryOverlayRevision++;
 if(typeof refreshTerritoryOverlay==='function')refreshTerritoryOverlay();
}
function setTerritoryPreview(tx,tz){
 if(typeof mobileHUD!=='undefined'&&mobileHUD.matches&&activePage==='land'&&!isMobileTerritoryDetail()){
  const c=$('pageContent');
  if(c)territoryLandScrollTop=c.scrollTop;
 }
 const next=tx+','+tz;
 if(territoryPreviewKey===next)return;
 territoryPreviewKey=next;
 refreshTerritoryPreviewMap();
}
function clearTerritoryPreview(){
 if(territoryPreviewKey==null)return;
 territoryPreviewKey=null;
 refreshTerritoryPreviewMap();
}
function restoreTerritoryLandScroll(){
 if(typeof mobileHUD!=='undefined'&&mobileHUD.matches&&activePage==='land'){
  const c=$('pageContent');
  if(c)c.scrollTop=territoryLandScrollTop;
 }
}
// Single page transition entry: any page change clears a non-land territory preview,
// then renders and refreshes overlay visibility so navigation cannot strand preview state.
function transitionPage(page){
 activePage=page;
 if(page!=='land')clearTerritoryPreview();
 renderPage();
 if(typeof refreshTerritoryOverlay==='function')refreshTerritoryOverlay();
}
function managedCard(){
 if(!managedBuilding||activePage!=='build')return null;
 const head=managedBuilding.region?.[0]||managedBuilding,idx=buildings.indexOf(head),content=$('pageContent');
 return content.querySelector('[data-production-row="'+idx+'"]')?.closest('.listCard')
  || content.querySelector('[data-inspect="'+idx+'"]')?.closest('.listCard');
}
function openProductionDetail(b){
 if(!b)return;
 inspect(b);
 setInspectReturn('build');
 if(typeof viewAt==='function')viewAt(b.x,b.z);
 message('已打开：'+buildingDefs[b.type].label+' 生产管理');
}
// R5 UI 降噪：长诊断默认折叠。只保留内存态，不写 resources/localStorage/存档；
// 1Hz 自动重渲染后按 data-fold 恢复展开状态。
const overviewFoldState=Object.create(null);
function overviewFoldHtml(key,summary,body){
 const open=overviewFoldState[key]?' open':'';
 return `<details class="overview-fold" data-fold="${key}"${open}><summary class="overview-fold-head">${summary}</summary><div class="overview-fold-body">${body}</div></details>`;
}
const quickPage=()=>['overview','build','people','economy','land'].includes(activePage);
const isToolPicker=()=>quickPage()&&!mobileToolDetails;
const pageNames={lesson:'五年挑战',economy:'经济与农业',overview:'聚落总览',build:'建筑与生产',land:'土地开发',people:'居民与劳动力'};
const VILLAGER_SURNAMES=['石','林','周','陈','赵','吴','郑','王','李','张','刘','杨','黄','何','高','罗'];
const VILLAGER_GIVEN=['山','木','禾','岩','雪','松','河','田','峰','岚','樵','穗','霜','远','安','宁'];
function villagerName(i){return VILLAGER_SURNAMES[i%VILLAGER_SURNAMES.length]+VILLAGER_GIVEN[Math.floor(i/VILLAGER_SURNAMES.length)%VILLAGER_GIVEN.length]+(i>=VILLAGER_SURNAMES.length*VILLAGER_GIVEN.length?i+1:'')}
const VILLAGER_STATE_LABELS={idle:'空闲',toRock:'前往清障',workingRock:'清理树石',clearingSite:'清理工地',toPickup:'拾取物资',toSupply:'前往堆场取料',toSite:'向工地运料',toBuild:'前往施工',building:'施工中',toWork:'前往岗位',working:'工作中',toRoad:'前往铺路',workingRoad:'铺路施工',return:'运输返程'};
function pageButton(label,action,secondary=false){return `<button ${secondary?'':'class="primary"'} data-action="${action}">${label}</button>`}
function worldEsc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
let worldNewWidth=WORLD_DEFAULT_WIDTH,worldNewHeight=WORLD_DEFAULT_HEIGHT,worldNewTerrain='default';
const WORLD_SIZE_OPTIONS=[18,20,22,24,26,28,30,32,34,36];
function worldTerrainLabel(tv){
 const v=validTerrainVersion(tv)??TERRAIN_VERSION_LEGACY;
 return v===TERRAIN_VERSION_F4?'F4 世界坐标':v===TERRAIN_VERSION_F3?'F3 径向森林':'F1 经典';
}
function worldInitialTerritoryArea(tv,width,height){
 return validTerrainVersion(tv)===TERRAIN_VERSION_F4?22*22:Number(width)*Number(height);
}
function worldNewSizeOptionsHtml(selected){
 const sizes=worldNewTerrain==='f4'?F4_GAME_SIZES:WORLD_SIZE_OPTIONS;
 const val=sizes.includes(Number(selected))?Number(selected):sizes[0];
 return sizes.map(n=>`<option value="${n}"${n===val?' selected':''}>${n}</option>`).join('');
}
function worldsOverviewHtml(){
 const data=typeof listWorlds==='function'?listWorlds():{worlds:[],activeId:null};
 const activeId=data.activeId||WORLD.id;
 const rows=(data.worlds||[]).map(w=>{
  const current=w.id===activeId||w.id===WORLD.id;
  const width=w.width||WORLD_DEFAULT_WIDTH,height=w.height||WORLD_DEFAULT_HEIGHT,tv=validTerrainVersion(w.terrainVersion)??TERRAIN_VERSION_LEGACY;
  const meta=`${worldTerrainLabel(tv)} · ${width}×${height}（共 ${width*height} 格） · 初始经营区 ${worldInitialTerritoryArea(tv,width,height)} 格 · 种子 ${w.seed} · 第 ${w.year||1} 年 · 人口 ${w.population||0} · 建筑 ${w.buildings||0}${w.challenge?' · 五年挑战':''}${w.hasSave?'':' · 尚未保存'}`;
  const actions=current?'<span class="tag">当前</span>':`<button data-action="world:switch:${encodeURIComponent(w.id)}">切换</button><button data-action="world:delete:${encodeURIComponent(w.id)}">删除</button>`;
  return `<div class="listCard" data-world-id="${worldEsc(w.id)}" data-world-terrain="${tv}"><div><b>${worldEsc(w.name||'未命名世界')}${current?' · 当前世界':''}</b><small>${meta}</small></div><div class="rowActions">${actions}</div></div>`;
 }).join('');
 const f4=worldNewTerrain==='f4';
 const tv=f4?TERRAIN_VERSION_F4:defaultTerrainVersion(worldNewWidth,worldNewHeight);
 const total=worldNewWidth*worldNewHeight, initial=worldInitialTerritoryArea(tv,worldNewWidth,worldNewHeight);
 const sizeNote=f4?'F4 领土为 11×11 世界坐标块，22×22 共 4 块领土、44×44 共 16 块领土，新世界初始拥有中央 4 块（22×22 经营区）。':'默认地形沿用 F1/F3：22~34 为 F1，36 为 F3；宽高决定整张地图的初始经营范围。';
 return `<div class="pageSection" data-world-manager>世界管理 · ${(data.worlds||[]).length} 个世界</div>${rows||'<small>还没有世界。</small>'}<div class="pageActions" data-world-new-form><label>地形 <select data-world-new-terrain aria-label="新世界地形版本"><option value="default"${f4?'':' selected'}>默认 F1/F3（18~36）</option><option value="f4"${f4?' selected':''}>F4 世界坐标（22/44）</option></select></label>${f4?'<label>边长 <select data-world-new-width aria-label="新世界边长">'+worldNewSizeOptionsHtml(worldNewWidth)+'</select></label><input type="hidden" data-world-new-height value="'+worldNewHeight+'">':'<label>宽 <select data-world-new-width aria-label="新世界宽度">'+worldNewSizeOptionsHtml(worldNewWidth)+'</select></label><label>高 <select data-world-new-height aria-label="新世界高度">'+worldNewSizeOptionsHtml(worldNewHeight)+'</select></label>'}<button data-action="world:new">新建世界</button></div><p class="worldNewHint" data-world-new-summary>将新建：${worldTerrainLabel(tv)} · ${worldNewWidth}×${worldNewHeight} · 总面积 ${total} 格 · 初始经营面积 ${initial} 格。${sizeNote}</p><p class="worldNewHint">新世界使用新的随机种子；旧世界始终保留自己的地形版本与尺寸。新世界默认自由经营，需要时可在「聚落」给世界附加五年挑战。</p><div class="listCard" data-world-reset><div><b>重置当前世界</b><small>清除当前存档，按原种子、原地形版本和尺寸重开；保留世界名称，不影响其他世界。</small></div><button data-action="world:reset" title="清除当前存档并按原种子重开">重置</button></div>`;
}
function territoryPreviewHtml(){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return '';
 if(!territoryPreviewKey)return '<div class="listCard" data-territory-preview-hint><div><b>先预览，再解锁</b><small>点击下方相邻领土的「预览」，或直接点击地图上的外围领土，查看森林、岩石与铁矿、水域与河岸、可开垦土地，再决定是否解锁。当前解锁不消耗木材/石料，也没有人口门槛。</small></div></div>';
 const [tx,tz]=territoryPreviewKey.split(',').map(Number);
 const s=gameApiSurveyTerritory(tx,tz);
 if(!s.ok)return `<div class="listCard" data-territory-preview><div><b>领土预览不可用</b><small>${worldEsc(s.error||'无法读取该领土')}</small></div></div>`;
 const g=s.geography,m=s.minerals,a=s.arable,st=s.territory;
 const status=st.owned?'已拥有':st.unlockable?'相邻 · 可解锁':'未相邻 · 暂不可解锁';
 return `<div class="listCard" data-territory-preview="${st.key}"><div><b>领土预览 (${st.tx}, ${st.tz}) · ${status}</b><small>${st.owned?'已纳入当前经营区':st.unlockable?'解锁后即可在此建设、铺路、采集与采矿':'需要先解锁一块与它四邻相邻的已拥有领土；现在只能查看资源分布'}</small></div></div>${st.unlockable?`<div class="pageActions"><button data-action="territory:unlock:${st.tx}:${st.tz}">解锁此领土（无消耗）</button><button data-action="territory:preview-close">收起预览</button></div>`:'<div class="pageActions"><button data-action="territory:preview-close">收起预览</button></div>'}<div class="listCard" data-territory-preview-field="forest"><div><b>森林</b><small>${g.forestCells} 森林格 · ${g.matureTrees} 棵成树 · 可清木材 ${g.clearWood}（候选资源，不是同时作业量）</small></div></div><div class="listCard" data-territory-preview-field="minerals"><div><b>岩石与矿藏</b><small>地表露岩 ${g.visibleRockCells} 格（地表石料 ${g.surfaceStone}） · 地下石料 ${m.stone.remaining}（${m.stone.depositCells} 格矿床） · 铁矿石 ${m.ore.remaining}（${m.ore.depositCells} 格矿床）</small></div></div><div class="listCard" data-territory-preview-field="water"><div><b>水域与河岸</b><small>${g.water} 格水域 · ${g.shore} 格河岸（与水域四邻的陆地格，可考虑渔业与水边布局）</small></div></div><div class="listCard" data-territory-preview-field="arable"><div><b>可开垦土地</b><small>${g.grassAndDry} 格草地/干地（草地 ${g.grassCells} + 干地 ${g.dryCells}） · 3×3 农田候选 ${a.farmAnchors} 处 · 单格耕地候选 ${a.plotAnchors} 处；候选锚点可能重叠，不是可同时建设容量</small></div></div>`;
}
function territoryStatNumber(v){
 const n=Number(v)||0;
 return Number.isInteger(n)?String(n):String(Math.round(n*10)/10);
}
// Mobile-only land manager: compact stats and adjacent list; the resource
// preview opens as a dedicated detail state instead of being inserted here.
function mobileTerritoryManagerHtml(){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return '';
 const t=territorySnapshot();
 const adjacent=t.unlockable.map(([tx,tz])=>`<button data-action="territory:preview:${tx}:${tz}"><span>(${tx}, ${tz})</span><small>预览资源 ›</small></button>`).join('');
 const list=t.unlockable.length?`<div class="territoryAdjacentList" data-territory-unlock-list>${adjacent}</div>`:'<p class="pageSub">当前地图已没有可解锁的相邻领土。</p>';
 return `<div class="territoryMobileManager" data-territory-manager-mobile>
  <div class="pageSection" data-territory-panel>领土管理 · 已拥有 ${t.ownedCount}/${t.totalTerritories} 块</div>
  <div class="statGrid"><div class="statCard"><b>${t.ownedCells}</b><small>可经营面积（格） · 总面积 ${t.totalCells} 格</small></div><div class="statCard"><b>${t.ownedCount}/${t.totalTerritories}</b><small>领土数量（每块 11×11 世界坐标块）</small></div></div>
  <p class="pageSub territoryManagerNote">相邻领土可先预览资源，再决定是否解锁；当前无消耗、无人口门槛。</p>
  ${list}
 </div>`;
}
// Mobile-only drill-down preview detail. Mirrors desktop data semantics and
// reuses gameApiSurveyTerritory / territory:unlock actions; only the layout differs.
function mobileTerritoryDetailHtml(){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4||!territoryPreviewKey)return '';
 const [tx,tz]=territoryPreviewKey.split(',').map(Number);
 const s=gameApiSurveyTerritory(tx,tz);
 if(!s.ok)return `<div class="territoryDetailPage" data-territory-detail="error"><div class="territoryDetailTop"><button data-action="territory:preview-close">‹ 返回土地管理</button></div><div class="listCard" data-territory-preview><div><b>领土预览不可用</b><small>${worldEsc(s.error||'无法读取该领土')}</small></div></div></div>`;
 const g=s.geography,m=s.minerals,a=s.arable,st=s.territory;
 const status=st.owned?'已拥有':st.unlockable?'相邻 · 可解锁':'未相邻 · 暂不可解锁';
 const unlockHint=st.owned?'已纳入当前经营区':st.unlockable?'解锁后可在此建设、铺路、采集和采矿':'需要先解锁一块与它四邻相邻的已拥有领土；现在只能查看资源分布';
 const footer=st.unlockable?`<button class="primary" data-action="territory:unlock:${st.tx}:${st.tz}">确认解锁（无消耗）</button>`:`<div class="territoryDetailNote">${st.owned?'该领土已纳入当前经营区':'未相邻 · 暂不可解锁'}</div>`;
 return `<div class="territoryDetailPage" data-territory-detail="${st.key}">
  <div class="territoryDetailTop"><button data-action="territory:preview-close">‹ 返回土地管理</button></div>
  <div class="territoryDetailHead" data-territory-detail-head><b>(${st.tx}, ${st.tz}) · 领土预览</b><small>${status} · ${st.owned?'已拥有领土':'外围领土'} · ${s.cells} 格</small><small>${unlockHint}</small></div>
  <div class="territorySummaryGrid" data-territory-summary>
   <div class="territorySummaryCard" data-territory-summary-field="forest"><small>森林</small><b>${g.matureTrees}</b><span>成树 · ${g.forestCells} 森林格</span></div>
   <div class="territorySummaryCard" data-territory-summary-field="minerals"><small>矿藏</small><b>${territoryStatNumber(m.stone.remaining)}</b><span>地下石料 · 铁矿 ${territoryStatNumber(m.ore.remaining)}</span></div>
   <div class="territorySummaryCard" data-territory-summary-field="arable"><small>农业</small><b>${a.farmAnchors}</b><span>3×3 农田候选 · 耕地 ${a.plotAnchors}</span></div>
   <div class="territorySummaryCard" data-territory-summary-field="water"><small>水域</small><b>${g.water}</b><span>水域格 · ${g.shore} 河岸格</span></div>
  </div>
  <div class="territoryDetailFolds" data-territory-detail-folds>
   <details data-territory-detail-fold="forest"><summary>森林与木材</summary><p>${g.forestCells} 森林格 · ${g.forestTrees} 棵树（成树 ${g.matureTrees}） · 可清木材 ${territoryStatNumber(g.clearWood)}（候选资源，不是同时作业量）</p></details>
   <details data-territory-detail-fold="minerals"><summary>岩石与矿藏</summary><p>地表露岩 ${g.visibleRockCells} 格（地表石料 ${territoryStatNumber(g.surfaceStone)}）<br>地下石料 ${territoryStatNumber(m.stone.remaining)}（${m.stone.depositCells} 格矿床） · 铁矿石 ${territoryStatNumber(m.ore.remaining)}（${m.ore.depositCells} 格矿床）</p></details>
   <details data-territory-detail-fold="water"><summary>水域与河岸</summary><p>${g.water} 格水域 · ${g.shore} 格河岸（与水域四邻的陆地格，可考虑渔业与水边布局）</p></details>
   <details data-territory-detail-fold="arable"><summary>可开垦土地</summary><p>${g.grassAndDry} 格草地/干地（草地 ${g.grassCells} + 干地 ${g.dryCells}） · 3×3 农田候选 ${a.farmAnchors} 处 · 单格耕地候选 ${a.plotAnchors} 处；候选锚点可能重叠，不是可同时建设容量</p></details>
  </div>
  <div class="territoryDetailFooter" data-territory-detail-actions>${footer}</div>
 </div>`;
}
function territoryUnlockPanelHtml(){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return '';
 const t=territorySnapshot();
 return `<div class="pageSection" data-territory-panel>领土管理 · 已拥有 ${t.ownedCount}/${t.totalTerritories} 块</div><div class="statGrid"><div class="statCard"><b>${t.ownedCells}</b><small>可经营面积（格） · 总面积 ${t.totalCells} 格</small></div><div class="statCard"><b>${t.ownedCount}/${t.totalTerritories}</b><small>领土数量（每块 11×11 世界坐标块）</small></div></div><div class="listCard"><div><b>解锁前先看资源</b><small>只能解锁与已拥有领土四邻相邻的领土；当前无木材/石料消耗，也无人口门槛。已拥有领土为绿色边界，相邻可解锁领土为金色边界。点击下方「预览」或地图上的外围领土查看资源分布，再确认解锁。</small></div></div>${territoryPreviewHtml()}${t.unlockable.length?`<div class="pageActions" data-territory-unlock-list>${t.unlockable.map(([tx,tz])=>`<button data-action="territory:preview:${tx}:${tz}">预览 (${tx}, ${tz})</button>`).join('')}</div>`:'<p class="pageSub">当前地图已没有可解锁的相邻领土。</p>'}`;
}
function goalState(){
 const pop=villagers.length,cap=popCap();
 const seasonSec=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
 const winterNeed=typeof fuelCoverTarget==='function'?fuelCoverTarget():0;
 const winterLeft=typeof housingHeatNeed==='function'?housingHeatNeed(Math.max(0,seasonSec-seasonTime)):0;
 const firewood=typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0),grain=totalGrain(),mills=workingMills().length,food=resources.food||0;
 const hasWoodcutter=buildings.some(b=>b.type==='woodcutter'&&b.progress>=1);
 const hasMill=buildings.some(b=>b.type==='mill'&&b.progress>=1);
 const hasBakery=buildings.some(b=>b.type==='bakery'&&b.progress>=1);
 const hasBlacksmith=buildings.some(b=>b.type==='blacksmith'&&b.progress>=1);
 const posts=p2.tools?p2.tools.posts():0,tools=resources.tools||0;
 const actual=p2.tools.actual(),actualText=actual>0?`当前用工具的已派工居民 ${actual} 人，执行覆盖 ${Math.round(p2.tools.coverage()*100)}%，工具倍率 ${p2.tools.mult().toFixed(2)}`:'当前无用工具的已派工作业';
 const pendingLots=groundLots.filter(l=>!l.worker&&l.amount>1e-6);
 const idleWorkers=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
 const blockers=[];
 // 1) 备冬柴：只在秋（保守按整冬储备）和冬（按本冬剩余）提示，春夏不打扰
 const firewoodNeed=seasonIndex===3?Math.max(.5,winterLeft):seasonIndex===2?winterNeed:0;
 if(firewoodNeed>0&&firewood<firewoodNeed)blockers.push({id:'firewood',title:'柴火不足',
  detail:`木柴 ${Math.floor(firewood)}，${seasonIndex===3?'本冬剩余':'过冬'}约需 ${Math.ceil(firewoodNeed)}（当前住宅整冬约 ${winterNeed.toFixed(1)}）`,
  attr:hasWoodcutter?'data-action="page:build"':'data-mode="woodcutter"',cta:hasWoodcutter?'管理劈柴场':`建劈柴场（${buildCostText('woodcutter')}）`});
 // 2) 原粮富余：三层食物链的可选引导。原粮可直接吃；只有水磨/手磨 + 启用面包房配齐才净增口粮。
 if(grain>=Math.max(24,readyFoodReserve())&&(!hasMill||!hasBakery))blockers.push({id:'grain',title:'原粮富余 · 可选面包链',
  detail:`${grain.toFixed(1)} 原粮已可直接食用；水磨/手磨把富余原粮磨成面粉（非即食），面包房 2 面粉 + 1 木柴 → 3 面包，才会净增口粮`,
  attr:!hasMill?'data-mode="mill"':'data-mode="bakery"',cta:!hasMill?`建水磨（${buildCostText('mill')}）`:`建面包房（${buildCostText('bakery')}）`});
 // 3) 住房满：口粮够、健康达标，但没床位
 if(hallBuilding()?.progress<1&&pop>=cap)blockers.push({id:'housing',title:'议事厅施工中',detail:`已入住 ${totalOccupied()}/${cap}，${housingSummary().unhoused} 人尚未安置；完工新增 ${HALL_BEDS} 床。`,attr:'data-action="page:build"',cta:'查看建筑施工'});
 else if(pop>=cap&&food>=20&&p2.wellbeing.allowsGrowth())blockers.push({id:'housing',title:'住房已满',
  detail:`人口 ${pop}/${cap}，已入住 ${totalOccupied()}/${cap}（民居 ${houseOccupants()}/${houseBeds()}，议事厅 ${hallOccupants()}/${hallBeds()}）；口粮够、健康达标，但没有空床位，新居民不会来`,
  attr:'data-mode="house"',cta:`建民居（${buildCostText('house')}）`});
 // 4) 工具低于需工具岗位数
 if(posts>0&&tools<posts)blockers.push({id:'tools',title:'工具不足',
  detail:`备货：铁制工具 ${Math.floor(tools)} 把 < 计划岗位 ${posts} 个；${actualText}`,
  attr:hasBlacksmith?'data-action="page:build"':'data-mode="blacksmith"',cta:hasBlacksmith?'管理铁匠铺':`建铁匠铺（${buildCostText('blacksmith')}）`});
 // 5) 有货没人搬
 if(pendingLots.length&&idleWorkers){
  const n=pendingLots.filter(l=>hasRoom({...l})).length;
  blockers.push({id:'haul',title:n?'物资待运':'可用仓容不足',
   detail:`待取 ${pendingLots.length} 批 · 仓容不足 ${pendingLots.length-n} 批 · 空闲 ${idleWorkers} 人`,
   attr:n?'data-action="page:people"':'data-action="page:build"',cta:n?'查看分工':'查看建筑'});
 }
 const hit=id=>blockers.some(b=>b.id===id);
 const steps=[
  {id:'firewood',label:'备冬柴',status:hit('firewood')?'active':(pop>0&&firewood>=winterNeed?'done':'waiting'),detail:`${Math.floor(firewood)}/${Math.ceil(winterNeed)}`},
  {id:'grain',label:'面包链 · 可选',status:hit('grain')?'active':(hasMill&&hasBakery?'done':'waiting'),detail:(hasMill&&hasBakery)?`水磨 ${mills} · 面粉 ${totalFlour().toFixed(1)}`:`原粮 ${grain.toFixed(1)}`},
  {id:'housing',label:'空余住房',status:hit('housing')?'active':(pop<cap?'done':'waiting'),detail:`${pop}/${cap}`},
  {id:'tools',label:'工具够用',status:hit('tools')?'active':(posts===0||tools>=posts?'done':'waiting'),detail:`备货 ${Math.floor(tools)}/${posts}`},
 ];
 return {phase:['春季开局','夏季扩张','秋季备冬','冬季求生'][seasonIndex]||'',steps,blockers};
}
function goalGuideHtml(){
 const g=goalState(),mark={done:'✓',active:'●',waiting:'○'};
 const chips=g.steps.map(s=>`<span style="white-space:nowrap">${mark[s.status]||'○'} ${s.label} ${s.detail}</span>`).join(' · ');
 return `<div class="pageSection">当前目标 · 第${year}年 · ${g.phase} · ${chips}</div>`;
}
function goalBlockersHtml(){
 const g=goalState();
 return g.blockers.map(b=>`<div class="listCard"><div><b>${b.title}</b><small>${b.detail}</small></div><button ${b.attr}>${b.cta}</button></div>`).join('');
}
function markNav(page){
 document.querySelectorAll('#navPages button').forEach(b=>{
  const active=page!=='map'&&b.dataset.page===page;
  b.classList.toggle('active',active);
  b.setAttribute('aria-pressed',String(active));
 });
}
function renderPage(){
 const panel=$('pagePanel'),content=$('pageContent'),more=$('toolMore');
 const tools=mobileToolPages[activePage];
 const help=$('pageHelp'),topic=$('pageTopic');
 const showHelp=activePage==='people';
 topic.hidden=!showHelp;
 if(!showHelp||help.dataset.topic!==activePage){
  help.hidePopover?.();
  help.dataset.topic=activePage;
  help.textContent='全图上限由同职业建筑共享。高优先级岗位先招工，同级就近分配。';
 }
 markNav(activePage);
 content.dataset.page=activePage;
 const mobileDetail=typeof isMobileTerritoryDetail==='function'&&isMobileTerritoryDetail();
 more.hidden=!tools||mobileDetail;
 if(tools)more.textContent=mobileToolDetails?'‹ 返回'+tools.title:tools.details+' ›';
 const title=mobileDetail?'领土预览':tools?(mobileToolDetails?tools.details:tools.title):pageNames[activePage];
 $('pageTitle').innerHTML=hudIcon(activePage==='lesson'?'watch':activePage)+title;
 if(isToolPicker()){
  panel.classList.add('open');
  quickPanel(content,activePage);
  return;
 }
 const cap=popCap();
 if(lesson&&activePage==='lesson'){renderLesson(content)}else if(activePage==='economy'){content.innerHTML=economyPage()}else if(activePage==='overview'){
  const completed=buildings.filter(b=>b.progress>=1).length,constructing=buildings.filter(b=>b.progress<1).length;
  const lowFood=resources.food<20?`<div class="overview-alert overview-alert-food">⚠ 存粮告急：当前存粮 ${Math.floor(resources.food)}（低于 20），居民将停止增长，请暂停扩建或增建农田。</div>`:'';
  const lowFirewood=seasonIndex===3&&(typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0))<=1e-8?`<div class="overview-alert overview-alert-firewood">⚠ 木柴耗尽：冬季居民取暖受影响，请建造劈柴场或保留木材。</div>`:'';
  const lowHealth=growthBlockReason().code==='health'?`<div class="overview-alert overview-alert-health">⚠ 健康不足：当前 ${Math.round(resources.health??85)}（自然增长需健康 ≥50），请先改善饮食与营养。</div>`:'';
  const spatial=typeof worldSpatialDiagnostics==='object'&&worldSpatialDiagnostics?worldSpatialDiagnostics:{count:0,items:[]};
  const spatialAlert=spatial.count?`<div class="overview-alert overview-alert-space" data-overview-row="spatial-conflicts">⚠ 旧存档检测到 ${spatial.count} 处空间冲突（例如${worldEsc(spatial.items?.[0]?.message||'建筑与道路占用重叠')}），已原样保留，请在建筑/土地管理里检查。</div>`:'';
  const wellbeing=p2.wellbeing.targets(),mood=p2.wellbeing.mood();
  content.innerHTML=`<div class="pageActions">${lesson?lessonButton('tab:plan','五年挑战'):lessonButton('enter','附加五年挑战任务')}${pageButton('经济趋势 · 原粮/面粉/面包','page:economy')}</div>${lowFood}${lowHealth}${lowFirewood}${spatialAlert}<div class="statGrid"><div class="statCard"><b>${villagers.length}/${cap}</b><small>人口 / 住房容量 · 已入住 ${totalOccupied()}/${cap}${resources.homeHousesInferred?' · 旧档推断归属':''}</small></div><div class="statCard"><b>${completed}</b><small>已完工建筑</small></div><div class="statCard"><b>${constructing}</b><small>施工中</small></div><div class="statCard"><b>${Math.floor(resources.food)}</b><small>当前食物库存 · 上限 ${foodCap()} · ${foodCoverageText()}</small></div><div class="statCard"><b>${Math.round(resources.health??85)}</b><small>健康 · 营养 ${wellbeing.nutritionPct}%${wellbeing.starving?' · 断粮':''}</small></div><div class="statCard"><b>${Math.round(mood.value)}</b><small>幸福 · ${mood.low?'摸鱼中':'正常'}（工作间隔 ${mood.interval} 秒）</small></div></div>${goalGuideHtml()}${goalBlockersHtml()}<div class="pageSection">开局版本：${strictFrontierEnabled()?'零库存开局 · 首座营地一次性免木':'历史开局 · 保留已有物资和建筑'}；实体材料：每棵成树/每块可见岩石 1 单位</div><div class="pageSection" data-overview-row="stock">全村库存 · 已入库 ${Math.floor(industrialStockTotal('wood'))} 木材（可支用 ${productionNumber(woodPolicy.available())}；施工预留 ${productionNumber(reservedWood())}；玩家保留 ${productionNumber(woodPolicy.playerReserve())}） / ${Math.floor(resources.food)} 即食口粮（原粮 ${totalGrain().toFixed(1)} · 面包 ${Math.max(0,Number(resources.foodTypes?.bread)||0).toFixed(1)}） / ${totalFlour().toFixed(1)} 面粉（非即食） / ${Math.floor(industrialStockTotal('stone'))} 石料 / ${Math.floor(resources.firewood??0)} 木柴</div>${p2.overviewExtraHtml()}<div class="pageSection">当季：${['春','夏','秋','冬'][seasonIndex]}</div><div class="listCard"><div><b>实际交付累计</b><small>木材 ${Math.round(deliveries.wood*10)/10} · 即食食物（原粮另列） ${Math.round(deliveries.food*10)/10} · 原粮 ${Math.round((deliveries.rawGrain||0)*10)/10} · 面粉 ${Math.round((deliveries.flour||0)*10)/10} · 石料 ${deliveries.stone||0} · 木柴 ${Math.round((deliveries.firewood||0)*10)/10}；村民必须携带物资送达堆场或粮仓才会增加库存。</small></div><span class="tag">运输中可见</span></div><div class="pageSection">生产与建设</div>${buildings.map((b,i)=>!groupHead(b)?'':`<div class="listCard"><div><b>${buildingDefs[b.type].label}</b><small>${b.progress<1?`运料 ${Math.floor(b.materialsDelivered||0)}/${b.materialsRequired||0} · 施工 ${Math.floor(b.progress*100)}%`:b.region?`连片 ${b.region.length} 格 · 每格收获基准 ${cropDefinitions.barley.yield} 粮`:b.type==='farm'?`每畦收获基准 ${cropDefinitions.barley.yield} 粮`:b.type==='house'?`${resolveBuilding(b.type,houseVariant(b)).definition.desc} · 入住 ${b.occupants||0}/${houseCapacity(b)}${(b.occupants||0)>=houseCapacity(b)?'（已满）':''}`:buildingDefs[b.type].desc}</small></div><button data-inspect="${i}">查看</button></div>`).join('')}<div class="pageSection">快捷操作</div><div class="pageActions">${pageButton('建筑管理','page:build')}${pageButton('整理土地','page:land',true)}</div>${worldsOverviewHtml()}<div class="pageSection">显示设置</div><div class="listCard"><div><b>作物显示</b><small>隐藏麦株后，生长与收获照常进行。</small></div><button data-action="work:crops" aria-pressed="${workOptions.crops}">${workOptions.crops?'已开启':'已关闭'}</button></div><div class="listCard"><div><b>露天堆场点阵</b><small>按库存显示木材、食物、石料。隐藏后仍可交货。</small></div><button data-action="work:grid" aria-pressed="${workOptions.grid}">${workOptions.grid?'已开启':'已关闭'}</button></div>`; }else if(activePage==='build'){
  const productive=buildings.filter(b=>groupHead(b)&&p2.isProductive(b.type));
  const productionModels=productive.map(b=>productionObjectModel(b)).filter(Boolean);
  const typeCounts={};for(const b of productive)typeCounts[b.type]=(typeCounts[b.type]||0)+1;
  const attention=productionModels.filter(m=>m.tone==='warn'||m.tone==='paused').length;
  const running=productionModels.filter(m=>m.tone==='ok').length;
  const productionRows=productionModels.map(m=>{
   const label=m.label+(typeCounts[m.b.type]>1?' #'+(m.index+1):'');
   const alertTone=m.tone==='warn'||m.tone==='paused';
   const cells=m.chain.map((c,i)=>`<div class="productionCell${i===3&&alertTone?' is-alert':''}"><small>${siteOverviewEsc(c.label)}</small><b>${siteOverviewEsc(c.value)}</b>${c.sub?`<em>${siteOverviewEsc(c.sub)}</em>`:''}</div>`).join('');
   return `<div class="listCard productionRow" data-production-row="${m.index}" data-production-tone="${m.tone}">
    <div class="productionCard">
     <div class="productionHead"><b>${siteOverviewEsc(label)}</b><span class="tag productionState" data-tone="${m.tone}">${siteOverviewEsc(m.state)}</span></div>
     <div class="productionChain">${cells}</div>
     <div class="productionFoot"><button type="button" data-production-detail="${m.index}">管理详情 ›</button></div>
    </div></div>`}).join('');
  content.innerHTML=`<div class="pageSection">生产设施概览 · ${productive.length} 座</div>${productionRows||'<small>尚无生产建筑，先建造农田、护林小屋、劈柴场或采集小屋。</small>'}
  <p class="pageSub">运行 ${running} 座 · 需处理 ${attention} 座。摘要只显示生产目标、当前库存、在途任务与生产诊断；点「管理详情」进入单建筑管理，调整岗位、优先级、运行与停产线。</p><div class="pageSection">作业</div>
  <div class="listCard"><div><b>固定伐木岗（实验）</b><small>空闲时支援，完成差事后优先回岗。</small></div><button data-action="work:posts" aria-pressed="${!!workOptions.posts}">${workOptions.posts?'已开启':'已关闭'}</button></div>
  <div class="listCard"><div><b>自动搬运</b><small>空闲居民捡取地面物资，等待 6 秒后优先于普通生产。关闭后由生产者自运，清障物资仍会回收。待取 ${groundLots.filter(l=>!l.worker?.carry).length} 批 · 运输中 ${groundLots.filter(l=>l.worker?.carry).length} 批</small></div><button data-action="work:haul" aria-pressed="${workOptions.haul}">${workOptions.haul?'已开启':'生产者自运'}</button></div>
  <div class="listCard"><div><b>多点作业</b><small>农民沿田边换位，建筑工分阶段换位。走动耗时，关闭后完成当前移动。</small></div><button data-action="work:move" aria-pressed="${workOptions.move}">${workOptions.move?'已开启':'已关闭'}</button></div>
  <div class="listCard"><div><b>木材保留 · ${woodPolicy.playerReserve()}</b><small>库存 ${industrialStockTotal('wood')}（中央 ${resources.wood} + 工业堆场 ${industrialWarehouseTotal('wood')}） · 施工预留 ${reservedWood()} · 自由可用 ${woodPolicy.available()}<br>保留的木材不用于生产、交易或新建设。</small></div>
  <button data-action="wood:less" aria-label="减少木材保留" ${woodPolicy.playerReserve()?'':'disabled'}>−</button>
  <button data-action="wood:more" aria-label="增加木材保留" ${woodPolicy.available()>=1?'':'disabled'}>＋</button></div><div class="pageSection">建造操作</div><div class="listCard"><div><b>旋转建筑</b><small>每次旋转 90°，改变占地朝向</small></div><button data-action="rotate">旋转 ↻</button></div>`;
 }else if(activePage==='land'){
  const forests=standingTrees().size,rocks=grid.filter(t=>t.type==='rock').length,roads=grid.filter(t=>t.road).length,roadSites=roadJobs.length,rockBusy=excavations.length;
  const territoryBlock=territoryUnlockPanelHtml();
  content.innerHTML=`<p class="pageSub">可在护林小屋开启「种植树木」；碎石不会再生。建筑占地内的障碍由施工队自动清理，掉落物运回后入库（每棵成树 +${CLEAR_TREE_WOOD} 木材、每块岩石 +1 石料）；也可以用「采石」派人开凿岛上的岩石露头，逐项完成后运输石料。</p><div class="statGrid"><div class="statCard"><b>${forests}</b><small>森林地块</small></div><div class="statCard"><b>${rocks}</b><small>待清理碎石地块</small></div><div class="statCard"><b>${rockBusy}</b><small>清障任务</small></div><div class="statCard"><b>${roadSites}</b><small>在建道路</small></div></div>${territoryBlock}<div class="pageSection">土地工具</div><div class="listCard"><div><b>地下矿产</b><small>金色标记为石料，蓝色标记为铁矿。放置采石场或矿场时可查看范围内的剩余可开采储量。${TERRAIN_VERSION===TERRAIN_VERSION_F4?'仅可开采已拥有领土内的矿藏。':''}</small></div><button data-action="mineral-map">${mineralMapOn?'关闭矿产图层':'显示矿产图层'}</button></div><div class="listCard"><div><b>建筑自动清障</b><small>建筑占地内的树木和小石块清理后在工地边缘待运；清理后地块永久变为可建造地面。石块不会再生。地下矿藏可从附近开采，地表清理或建造不影响储量。</small></div><span class="tag">自动</span></div><div class="listCard"><div><b>框选清障</b><small>每棵成树 ${CLEAR_TREE_WOOD} 木材，幼树无产出。关闭护林小屋补种可保持空地。</small></div><button data-mode="fell">伐木</button><button data-mode="clearLand">清理树石</button></div><div class="listCard"><div><b>开凿岩石</b><small>框选岩石露头，空闲居民前往清障（每块工具齐备 6 秒，徒手 10 秒），运输每块 1 石料${first30?'，可补水磨、面包房、矿场或铁匠铺的缺口':'（石料可用于建造哨塔）'}</small></div><button data-mode="quarry">采石</button></div><div class="listCard"><div><b>铺设道路</b><small>木路 ${roadPriceText()}（木路/桥梁移速 +${Math.round((ROAD_SPEED_MULT-1)*100)}%）；石路 ${stoneRoadPriceText()}（移速 +${Math.round((STONE_ROAD_SPEED_MULT-1)*100)}%，只铺新陆地格；已有木路可直接升级为石路，升级按每格已付木材一半向下取整退旧木，实付 1 木退 0 木）。规划后由空闲居民到场施工</small></div><button data-mode="road">木路</button><button data-mode="stoneRoad">石路</button><button data-traffic-heat="1">${trafficHeatOn?'关闭交通热力':'交通热力'}</button></div><div class="listCard"><div><b>统一拆除</b><small>框选树木、岩石、道路与建筑：树石派工清障，建筑按规则回收木材，在建道路全额退、已建成道路/桥按已付木材/石料回收一半（向下取整）；不可拆的建筑自动跳过</small></div><button data-mode="demolish">开始</button></div>${roadJobs.length?`<div class="pageSection">进行中的道路施工</div>${roadJobs.map(j=>{const t=grid[j.z*GRID_W+j.x],pct=Math.floor((j.progress||0)*100),status=j.worker?(j.worker.state==='workingRoad'?'铺路施工中':'居民前往中'):'等待空闲居民';const pay=j.stone?roadPriceStone(false)+' 石料':roadJobPaidWood(t)+' 木材';return `<div class="listCard"><div><b>${j.upgrade?'升级石路':j.stone?'石路':j.bridge?'桥梁':'道路'} (${j.x}, ${j.z}) · ${pct}%</b><small>${j.upgrade?'升级石路':j.stone?'石路':j.bridge?'木桥':'道路'} ${pay} · ${status} · 取消退还 ${pay}</small><div class="meter"><i style="width:${pct}%"></i></div></div><button data-cancel-road="${j.x},${j.z}">取消</button></div>`}).join('')}`:''}${excavations.length?`<div class="pageSection">进行中的清障</div>${excavations.map(q=>`<div class="listCard"><div><b>${q.t.roadSite?'道路 · ':''}${q.trees?'伐木 · 剩 '+q.trees.length+' 棵':'岩石露头'} · ${Math.floor(q.progress*100)}%</b><small>施工 ${Math.floor(q.workTime)} 秒 · ${q.trees?'每棵成树 '+CLEAR_TREE_WOOD+' 木材':'剩余 '+q.stone+' 石料'}</small><div class="meter"><i style="width:${q.progress*100}%"></i></div></div><span class="tag">${q.worker?(q.worker.state==='workingRock'?'清理中':'居民前往中'):'等待劳动力'}</span></div>`).join('')}`:''}<div class="pageSection">建筑自动处理</div><div class="listCard"><div><b>树木清理</b><small>建筑占地内自动砍伐，木材入库</small></div><span class="tag">自动</span></div><div class="listCard"><div><b>地形整平</b><small>当前仅允许坡度较小的地块建造</small></div><span class="tag">有限</span></div>`;
 }else{
  const staffed=buildings.filter(b=>groupHead(b)&&b.progress>=1&&p2.isProductive(b.type));const assigned=villagers.filter(v=>primaryPost(v)).length;const builders=builderCount();const buckets=laborBuckets();const laborers=buckets.idle;const settling=buckets.settling;const traveling=buckets.traveling;const index=indexSiteClearing();
  let clearingSites=0,waitingMaterials=0;
  for(const b of buildings){
   if(b.progress>=1)continue;
   const work=getSiteWorkState(b,index);
   if(work.clearing.pending)clearingSites++;
   else if(!work.materials.ready)waitingMaterials++;
  }
  const working=buckets.working;const demand=productionLaborFacts(staffed),planned=demand.planned;
  content.innerHTML=`<div class="statGrid"><div class="statCard"><b>${villagers.length}</b><small>居民总数</small></div><div class="statCard"><b>${assigned}/${planned}</b><small>生产岗位 / 需求</small></div><div class="statCard"><b>${builders}</b><small>施工中</small></div><div class="statCard"><b>${laborers}</b><small>劳动力池 / 空闲</small></div></div><p class="pageSub">每处工地 1 人 · 自动运料 · 正在搬运 ${activeHaulers()} 人 · 待取 ${groundLots.filter(l=>!l.worker).length} 批</p><div class="pageSection">劳动力实时去向 · 合计 ${working+traveling+laborers+settling}/${villagers.length} 人 · 工地待清障 ${clearingSites} 座、待材料 ${waitingMaterials} 座</div><div class="listCard"><div><b>正在工作 / 施工</b><small>在岗位、工地或清障现场执行任务</small></div><b>${working}</b></div><div class="listCard"><div><b>正在移动</b><small>前往岗位、工地或运输返程</small></div><b>${traveling}</b></div><div class="listCard"><div><b>未分配劳动力</b><small>已可上岗但暂时没有任务</small></div><b>${laborers}</b></div><div class="listCard"><div><b>暂不能上岗</b><small>未成年或安置中</small></div><b>${settling}</b></div><div class="pageSection">生产岗位分配</div>${staffed.map((b)=>{const idx=buildings.indexOf(b),limit=b.staffLimit??maxJobs(b),crew=primaryCrew(b);return `<div class="listCard" style="align-items:center"><div style="flex:1;min-width:0"><b>${buildingDefs[b.type].label} #${idx+1}</b><small>在岗 ${crew.length}${crewDetail(b,crew)} · 当前需求 ${demand.byBuilding.get(b.id)?.limit??0} · ${isField(b)&&resources.autoFarm?`固定农职 ${farmCrew(b).length}/${limit} 人`:`设置 ${limit}/${maxJobs(b)} 人`}${isField(b)?b.manual?' · 手动':' · 自动':''}</small><div class="meter"><i style="width:${Math.min(100,crew.length/Math.max(1,isField(b)?demand.byBuilding.get(b.id)?.limit??0:maxJobs(b))*100)}%"></i></div></div><div style="display:flex;gap:4px;align-items:center">${isField(b)?`<button data-action="staffauto:${idx}" ${b.manual?'':'disabled'}>自动</button>`:''}<button data-action="staff:${idx}:-1" ${limit<=0?'disabled':''}>−</button><button data-action="staff:${idx}:1" ${limit>=maxJobs(b)?'disabled':''}>＋</button></div></div>`}).join('')||'<small>还没有已完工的农田、护林小屋、劈柴场或采集小屋。</small>'}<div class="pageSection">居民当前状态</div>${villagers.map((v,i)=>`<div class="listCard" data-villager="${i}" style="cursor:pointer"><div><b>${villagerName(i)} · 居民${i+1}</b><small>${villagerLine(v)}${v.state.startsWith('to')&&v.path?.length?' · 路径 '+(v.pathIndex+1)+'/'+v.path.length:''}${v.lastBlockReason?' · '+v.lastBlockReason:''}</small></div><span class="tag">${v.carry?'携带物资':'—'}</span></div>`).join('')}<div class="pageSection">劳动力规则</div><p class="pageSub">劳动力总账：生产岗位由各建筑目标人数决定；施工和搬运不再设人数配额，每处工地 1 人、可多处并行；没有任务的居民留在劳动力池。固定农职农闲搬运时仍算田区在岗。采集后物资先放在地上，由空闲居民或生产者搬运。食物就近送到粮仓或中央堆场，其他物资送往中央堆场，送达才入库。</p><div class="listCard"><div><b>自动分配</b><small>优先级高的建筑优先招工；同优先级优先选择距离较近的岗位。</small></div><span class="tag">自动</span></div><div class="listCard"><div><b>空闲居民</b><small>空闲居民会自动接下采石、工地清障、木料配送与生产岗位；没有任务时在堆场附近休息。</small></div><span class="tag">${laborers} 人</span></div>`;
 }
  if(activePage==='land'){
   const section=[...content.querySelectorAll('.pageSection')].find(el=>el.textContent.trim()==='土地工具');
   if(section){let node=section.nextElementSibling;section.remove();while(node&&!node.classList.contains('pageSection')){const next=node.nextElementSibling;if(node.querySelector('[data-mode]'))node.remove();node=next}}
   const shortcut=document.createElement('div');shortcut.className='pageActions';shortcut.innerHTML='<button data-open-build-group="land">打开土地工具</button><button data-traffic-heat="1">'+(trafficHeatOn?'关闭交通热力':'交通热力')+'</button>';
   const stats=content.querySelector('.statGrid');if(stats)stats.after(shortcut);else content.prepend(shortcut);
  }
  if(activePage==='build'&&managedBuilding)managedCard()?.setAttribute('aria-current','true');
 panel.classList.add('open');
}
function toggleWorkOption(key){
 if(key==='grid'){workOptions.grid=!workOptions.grid;shadowDirty=true;syncStockpile();save();return true}
 const r=uiGameAction({type:'setWorkOption',key,enabled:!gameApiWorkOption(key)});
 if(!r.ok)return false;
 save();return true;
}
function scrollPageTo(el){
 if(!el)return;
 const panel=$('pagePanel'),content=$('pageContent');
 const contentScrolls=['auto','scroll'].includes(getComputedStyle(content).overflowY)&&content.scrollHeight>content.clientHeight+1;
 const scroller=contentScrolls?content:panel;
 const head=panel.querySelector('.pageHead');
 const margin=(contentScrolls?0:(head?.offsetHeight||0))+8;
 const top=el.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop-margin;
 scroller.scrollTop=Math.max(0,top);
}
const pagePanel=$('pagePanel');
function closePage(){
 quickKey='';managedBuilding=null;
 clearTerritoryPreview();
 pagePanel.classList.remove('open');
 if(typeof refreshTerritoryOverlay==='function')refreshTerritoryOverlay();
 markNav('map');
}
mobileHUD.addEventListener('change',()=>{
 if(!pagePanel.classList.contains('open'))return;
 const content=$('pageContent'),hadMobileDetail=!!content.querySelector('[data-mobile-territory-detail]');
 quickKey='';
 renderPage();
 // Breakpoint changes rebuild a different layout (mobile manager/detail vs desktop inline),
 // so start the new layout at the top; entering desktop from mobile detail focuses the preview card.
 content.scrollTop=0;
 if(hadMobileDetail&&territoryPreviewKey){
  const previewCard=content.querySelector('[data-territory-preview]');
  if(previewCard)scrollPageTo(previewCard);
 }
});
// 地图是默认背景：面板打开时收起面板，否则退出放置/检查并回到地图交互。
function returnToMap(){
 if(!pagePanel.classList.contains('open'))setMode('select');
 closePage();
}
$('mobileSpeed').onclick=()=>{$('speed').click();$('mobileSpeed').textContent=$('speed').textContent;};
function openManagementPage(page,item){
 closeInspect();
 if(mode!=='select')setMode('select');
 if(page==='economy'&&item)economyKey=item;
 quickKey='';managedBuilding=null;mobileToolDetails=false;
 transitionPage(page);
 resetPageScroll();
}
function openQuickItem(key){
 if(activePage==='economy'){economyKey=key;renderPage();return;}
 quickKey=quickKey===key?'':key;
 renderPage();
 const detail=$('quickInfo');
 if(detail&&!detail.hidden)detail.scrollIntoView({block:'nearest'});
}
document.querySelectorAll('#navPages [data-page]').forEach(b=>b.addEventListener('click',()=>{
 if(pagePanel.classList.contains('open')&&activePage===b.dataset.page){closePage();return;}
 openManagementPage(b.dataset.page);
}));
document.querySelectorAll('[data-hud-page]').forEach(b=>b.addEventListener('click',()=>{
 openManagementPage(b.dataset.hudPage,b.dataset.hudItem);
}));
function resetPageScroll(){pagePanel.scrollTop=0;$('pageContent').scrollTop=0;}
$('pageClose').addEventListener('click',returnToMap);
$('inspectManage').onclick=()=>{
 if(!selected)return;
 managedBuilding=selected;
 closeInspect();
 mobileToolDetails=true;transitionPage('build');
 const card=managedCard();
 if(card){
  card.scrollIntoView({block:'center'});
  card.tabIndex=-1;
  card.focus({preventScroll:true});
 }
};
$('inspectBack').onclick=()=>{
 const b=selected,back=inspectReturnPage;
 setInspectReturn(null);
 closeInspect();
 if(back==='build'){
  managedBuilding=b;mobileToolDetails=true;transitionPage('build');
  const card=managedCard();
  if(card){
   card.scrollIntoView({block:'center'});
   card.tabIndex=-1;
   card.focus({preventScroll:true});
  }
 }else if(back)openManagementPage(back);
};
$('pageContent').addEventListener('click',e=>{
  const openGroup=e.target.closest('[data-open-build-group]');
  if(openGroup){mobileToolDetails=false;buildGroup=buildGroups.find(g=>g[0]===openGroup.dataset.openBuildGroup)||buildGroups[0];rememberBuild();transitionPage('build');resetPageScroll();return;}
  const tab=e.target.closest('[data-category]');
 if(tab){
  buildGroup=buildGroups.find(g=>g[0]===tab.dataset.category);
   rememberBuild();
  renderPage();resetPageScroll();return;
 }
  const card=e.target.closest('[data-build-card]');
  if(card){
   const key=card.dataset.buildCard;
   if(startBuildEntry(key))rememberBuild(key);
   else renderPage();
   return;
  }
  const quick=e.target.closest('[data-quick]');
  if(quick){
   if(quick.dataset.kind==='switch'){if(toggleWorkOption(quick.dataset.quick))renderPage();return}
   openQuickItem(quick.dataset.quick);return;
  }
 const more=e.target.closest('[data-mobile-details]');
 if(more){mobileToolDetails=more.dataset.mobileDetails==='true';renderPage();resetPageScroll();}
});
$('toolMore').onclick=()=>{
 managedBuilding=null;
 mobileToolDetails=!mobileToolDetails;
 renderPage();resetPageScroll();
};
$('pageContent').addEventListener('change',e=>{
 const t=e.target.closest&&e.target.closest('[data-world-new-terrain]'),w=e.target.closest&&e.target.closest('[data-world-new-width]'),h=e.target.closest&&e.target.closest('[data-world-new-height]');
 if(t){
  worldNewTerrain=t.value==='f4'?'f4':'default';
  if(worldNewTerrain==='f4'){
   const pick=F4_GAME_SIZES.includes(worldNewWidth)?worldNewWidth:22;worldNewWidth=worldNewHeight=pick;
  }else{
   if(!WORLD_SIZE_OPTIONS.includes(worldNewWidth))worldNewWidth=WORLD_DEFAULT_WIDTH;
   if(!WORLD_SIZE_OPTIONS.includes(worldNewHeight))worldNewHeight=WORLD_DEFAULT_HEIGHT;
  }
  renderPage();return;
 }
 if(w){
  if(worldNewTerrain==='f4'){const n=F4_GAME_SIZES.includes(Number(w.value))?Number(w.value):22;worldNewWidth=worldNewHeight=n;}
  else worldNewWidth=clamp(Number(w.value)||WORLD_DEFAULT_WIDTH,WORLD_MIN_SIZE,WORLD_MAX_SIZE);
 }
 if(h){
  if(worldNewTerrain==='f4'){const n=F4_GAME_SIZES.includes(Number(h.value))?Number(h.value):22;worldNewWidth=worldNewHeight=n;}
  else worldNewHeight=clamp(Number(h.value)||WORLD_DEFAULT_HEIGHT,WORLD_MIN_SIZE,WORLD_MAX_SIZE);
 }
 if(w||h)renderPage();
});
$('pageContent').addEventListener('toggle',e=>{
 const fold=e.target.closest&&e.target.closest('details.overview-fold');
 if(fold&&fold.dataset.fold)overviewFoldState[fold.dataset.fold]=fold.open;
},true);
$('pageContent').addEventListener('click',e=>{const detail=e.target.closest('[data-production-detail]'),row=e.target.closest('[data-production-row]');if(detail||row&&!e.target.closest('button,a')){const idx=Number(detail?detail.dataset.productionDetail:row.dataset.productionRow);openProductionDetail(buildings[idx]);return}const heat=e.target.closest('[data-traffic-heat]'),m=e.target.closest('[data-mode]'),a=e.target.closest('[data-action]'),v=e.target.closest('[data-inspect]'),w=e.target.closest('[data-villager]'),cr=e.target.closest('[data-cancel-road]');if(heat){trafficHeatOn=!trafficHeatOn;refreshTrafficHeat();message(trafficHeatText());renderPage();return}if(m){setMode(m.dataset.mode);closePage();return}if(cr){const [x,z]=cr.dataset.cancelRoad.split(',').map(Number);if(cancelRoadJobAt(x,z))renderPage();return}if(v){const b=buildings[Number(v.dataset.inspect)];if(b){if(mobileHUD.matches||v.hasAttribute('data-forestry')){closePage();setMode('select')}inspect(b);viewAt(b.x,b.z);message('已定位：'+buildingDefs[b.type].label)}return}if(w){const vv=villagers[Number(w.dataset.villager)];if(vv){if(mobileHUD.matches){closePage();setMode('select')}closeInspect();$('inspectManage').hidden=true;$('rotateInspect').disabled=true;$('inspectTitle').textContent=villagerName(Number(w.dataset.villager))+' · 居民'+(Number(w.dataset.villager)+1);$('residentText').textContent=villagerLine(vv);$('demolish').disabled=true;$('inspect').style.display='block';viewAt(vv.x,vv.z);message('已定位居民：'+villagerName(Number(w.dataset.villager)))}return}if(a){const act=a.dataset.action;
 if(act==='mineral-map'){mineralMapOn=!mineralMapOn;setMode('select');closePage();if(mineralMapOn)message('地下矿产 · 金色石料 · 蓝色铁矿');return}
 if(act.startsWith('territory:preview:')){
  const [, ,tx,tz]=act.split(':');
  mobileToolDetails=false;
  setTerritoryPreview(Number(tx),Number(tz));
  renderPage();
  return;
 }
 if(act==='territory:preview-close'){
  clearTerritoryPreview();
  renderPage();
  restoreTerritoryLandScroll();
  return;
 }
 if(act.startsWith('territory:unlock:')){
  const [, ,tx,tz]=act.split(':');
  const r=uiGameAction({type:'unlockTerritory',tx:Number(tx),tz:Number(tz)});
  if(r.ok){clearTerritoryPreview();save();message(`已解锁领土 (${tx}, ${tz}) · 可经营面积 ${r.result.ownedCells}/${r.result.totalCells} 格`);renderPage();restoreTerritoryLandScroll();}
  else message(r.error||'无法解锁该领土');
  return;
 }
 if(act==='world:manage'){mobileToolDetails=true;renderPage();scrollPageTo($('pageContent').querySelector('[data-world-manager]'));return}
 if(act==='world:new'){
  const terrain=worldNewTerrain==='f4'?TERRAIN_VERSION_F4:null;
  const tv=terrain??defaultTerrainVersion(worldNewWidth,worldNewHeight);
  const label=worldTerrainLabel(tv),total=worldNewWidth*worldNewHeight,initial=worldInitialTerritoryArea(tv,worldNewWidth,worldNewHeight);
  if(confirm(`保存并归档当前世界，再生成新种子开始一张 ${label} ${worldNewWidth}×${worldNewHeight}（总面积 ${total} 格，初始经营面积 ${initial} 格）的全新世界？`))
   newWorld(undefined,worldNewWidth,worldNewHeight,terrain);
  return;
 }
 if(act==='world:reset'){requestResetCurrentWorld();return}
 if(act.startsWith('world:switch:')){const id=decodeURIComponent(act.slice('world:switch:'.length));if(!switchWorld(id))message('无法切换世界：目标世界不存在或存档不可用。');return}
 if(act.startsWith('world:delete:')){const id=decodeURIComponent(act.slice('world:delete:'.length));if(confirm('确定删除这个世界的存档？此操作不可恢复。')){if(deleteWorld(id)){message('世界已删除。');renderPage()}else message('当前世界不能删除，请先切换到其他世界。')}return}
 if(act.startsWith('cap:')){const [,key,step]=act.split(':');const limit=step==='reset'?'reset':Math.max(0,(roleCaps[key]??gameApiRoleDefaultCap(key))+Number(step));const r=uiGameAction({type:'setRoleCap',role:key,limit});if(r.ok){save();renderPage()}return}
 if(act==='wood:more'||act==='wood:less'){
  const delta=act==='wood:more'?1:-1;
  if(delta<0||woodPolicy.canSpend(1))resources.woodReserve=Math.max(0,woodPolicy.playerReserve()+delta);
  save();renderPage();return;
 }
 if(act.startsWith('work:')){if(toggleWorkOption(act.slice(5)))renderPage();return}if(act==='reserve'){toggleReserve();return}if(act==='rotate'){$('rotate').click();renderPage();return}if(act.startsWith('staffauto:')){const b=buildings[Number(act.split(':')[1])];if(b){const r=uiGameAction({type:'setFieldAuto',buildingId:b.id});if(r.ok){message(`${buildingDefs[b.type].label}已恢复按面积设置农职人数。`);save();renderPage()}}return}if(act.startsWith('staff:')){const [,raw,delta]=act.split(':');const b=buildings[Number(raw)];if(b){const r=uiGameAction({type:'setStaff',buildingId:b.id,delta:Number(delta)});if(r.ok){message(`${buildingDefs[b.type].label}目标岗位调整为 ${r.result.staffLimit} 人；已收获的物资仍会送达。`);save();renderPage()}}return}if(act.startsWith('toggle:')||act.startsWith('priority:')){
 const [action,index]=act.split(':');
 manageProduction(buildings[Number(index)],action);
 renderPage();return
}if(act.startsWith('page:')){mobileToolDetails=false;transitionPage(act.split(':')[1]);resetPageScroll()}}});
// The 1 Hz refresh replaces the entire list. Keep its controls stable during
// touches and inertial scrolling. Explicit actions still update immediately.
let panelBusyUntil=0;
for(const event of ['pointerdown','pointerup','scroll','focusin']){
 pagePanel.addEventListener(event,()=>{
  if(mobileHUD.matches)panelBusyUntil=performance.now()+1200;
 },{capture:true,passive:true});
}
setInterval(()=>{
 if(persistenceLoadBlocked||!pagePanel.classList.contains('open')||performance.now()<panelBusyUntil)return;
 if(!pagePanel.querySelector('button:active')&&!(activePage==='lesson'&&lessonPaused))renderPage();
},1000);
if(persistenceBootOK){$('loading').classList.add('hide');setMode('select');if(!lesson&&mobileHUD.matches)closePage();else renderPage();startLessonUI();window.__frostReady=true;window.__frostReport?.('ok');}

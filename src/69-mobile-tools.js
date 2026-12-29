// Compact tool pickers. Building names, costs and descriptions come from the shared catalog.
const mobileToolIcons = {
 house:'🏠', plot:'🌾', farm:'🌾', granary:'📦', mill:'⚙️', lumber:'🪓', woodcutter:'🔥',
 gather:'🧺', watch:'🛡️', mine:'⛏️', blacksmith:'⚒️', hunter:'🏹',
 tailor:'🧥', barn:'🏚️', market:'🏪', tradingPost:'⚖️', school:'🏫', dorm:'🛏️', road:'🛤️', quarry:'🪨', clearing:'🌲',
};

const mobileToolPages = {
 build: {items:()=>p2.familyBuildRows?p2.familyBuildRows():p2.pages.newBuild, details:'生产管理', action:'选址'},
 land: {items:()=>[
  ['road','铺设道路','每格 2 木材','点起点和终点，自动绕障。已有道路免费沿用，通行提速 35%。'],
  ['quarry','开凿岩石','产出 5 石料','选择岩石露头，由空闲居民前往开凿。'],
  ['clearing','自动清障','','工地上的树木和碎石由建筑工自动清理，不用手动操作。'],
 ], details:'开发详情', action:'去地图选择'},
};

function mobileToolPicker(page){
 const {items,details}=mobileToolPages[page];
 const buttons=items().map(([id,label])=>`
  <button data-mobile-tool="${id}" aria-label="${label}" aria-pressed="false">
   <span aria-hidden="true">${mobileToolIcons[id]||'▦'}</span><small>${label.replace('单格','')}</small>
  </button>`).join('');
 return `<div class="toolPicker">
  <div class="toolIcons">${buttons}</div>
  <div id="mobileToolInfo" class="toolInfo" aria-live="polite">点图标查看用途和成本</div>
  <button class="toolMore" data-mobile-details="true">${details} ›</button>
 </div>`;
}

function showMobileTool(page,button){
 const id=button.dataset.mobileTool, config=mobileToolPages[page];
 const item=config?.items().find(([key])=>key===id);
 if(!item)return;
 const [,name,cost,description]=item;
 $('pageContent').querySelectorAll('[data-mobile-tool]').forEach(el=>{
  el.setAttribute('aria-pressed',String(el===button));
 });
 $('mobileToolInfo').innerHTML=`<div class="toolCopy">
  <strong>${name}</strong>${cost?`<small>${cost}</small>`:''}<p>${description}</p>
 </div>${id==='clearing'?'':`<button class="primary" data-mode="${id}">${config.action}</button>`}`;
 $('mobileToolInfo').scrollIntoView({block:'nearest'});
}

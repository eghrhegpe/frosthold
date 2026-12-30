// All icons share a 24-unit grid. Only known keys are interpolated into SVG.
const hudPaths={
 map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15',
 build:'M10 10 3 17a2 2 0 0 0 3 3l7-7M6 7l5-5 4 1 7 7-4 4-7-7z',
 economy:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
 people:'M5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M2 20a6.5 6 0 0 1 13 0M16 5a3 3 0 0 1 0 6m1 3a6 6 0 0 1 5 6',
 land:'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
 food:'M3 21 16 8q-1-6 5-6 1 7-5 6m-4 4q-5-2-3-8 5 2 3 8 2 5 8 3-2-5-8-3m-5 5q-5-2-3-8 5 2 3 8 2 5 8 3-2-5-8-3',
 wood:'M2 16a4 4 0 1 0 8 0 4 4 0 1 0-8 0m2-3L16 4a4 4 0 0 1 5 6L9 19M13 10l5-4M6 16h.1',
 stone:'m2 16 4-9 9-4 6 6 1 8-9 4-9-2zM6 7l5 5 10-3m-10 3 2 9',
 firewood:'M12 2c1 5-6 7-6 12a7 7 0 1 0 14-1l-3-4-1 4q1-7-4-11zM11 20q-2-3 2-6 4 4 1 7',
 sun:'M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
 compass:'M20 8a9 9 0 1 0 0 8M20 3v5h-5m-7 8 3-6 5-2-2 5z',
 target:'M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0M12 2v5m0 10v5M2 12h5m10 0h5m-10 0h.1',
 close:'M6 6l12 12M6 18 18 6',
 rotate:'M20 9a8 8 0 1 0 0 6m0-11v5h-5',
 house:'M2 11l10-8 10 8M5 9v12h14V9M10 21v-7h4v7M16 6V4h2v4',
 granary:'m4 8 8-5 8 5v2H4zM6 10v10h12V10M6 14h12m-6 0v6M4 21h16',
 mill:'M4 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0M4 11h16m-8-8v16M6 5l12 12M6 17 18 5M2 21h20',
 plot:'m2 10 10-6 10 6-10 6zM2 14l10 6 10-6M6 12l10-6m-6 9 10-6',
 lumber:'M4 20 17 3l3 2L7 22zm10-13-4-3-7 6q3 5 7 3m7-5 3 2 2-3-3-2',
 woodcutter:'M3 18l18 3m0-3L3 21M11 2c1 4-4 5-4 9a5 5 0 1 0 10 0l-2-4-1 3z',
 gather:'M3 10h18l-2 10H5zM6 10l4-7m8 7-4-7M9 14v3m6-3v3',
 watch:'M3 8l9-6 9 6zM6 8v5h12V8M8 13l-2 8m10-8 2 8M8 14l9 7m-10 0 9-7',
 stonePit:'M2 5h20v14H2zM2 9h5v4h5v3h10M17 5v5h5',
 mine:'m3 19 12-12 2 2L5 21zM4 4q6 0 11 6t5 10q2-9-5-14Q9 2 4 4z',
 blacksmith:'M3 19h18m-14 0 2-6h7l2 6M3 7h12V4h6v6l-5 3H9zM9 7V4H4v3',
 hunter:'M5 4q15-1 15 15L5 4zM3 21 20 4m-5 0h5v5M4 17l3 3',
 tailor:'M8 3a4 4 0 0 0 8 0l6 4-3 5-2-1v10H7V11l-2 1-3-5z',
 barn:'m2 10 4-5 6-2 6 2 4 5M4 9v12h16V9m-12 12v-9h8v9m-8-9 8 9m0-9-8 9',
 market:'M5 4h14l3 6q-2 5-7 1-3 4-6 0-5 4-7-1zM5 13v8h14v-8m-9 8v-6h4v6M10 4l-1 7m5-7 1 7',
 tradingPost:'M12 3v18m-6 0h12M3 6h18M6 6l-4 9q4 4 8 0zm12 0-4 9q4 4 8 0z',
 school:'m2 9 10-5 10 5-10 5zM6 12v5l6 3 6-3v-5m4-3v7',
 dorm:'M3 4v16m18 0v-7H3m12 0V8H9v5M3 17h18',
 road:'M3 21 8 3h8l5 18M12 5v2m0 4v3m0 4v3',
 quarry:'M3 20l3-9 6-3 5 5 3 7zm3-9 7 4 4-2m-4 2-1 5M15 7l3-4 4 7',
 clearing:'M12 2l7 9h-3l5 7H3l5-7H5zM12 18v4'
};
function hudIcon(key){
 return `<svg class="uiIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="${hudPaths[key]||hudPaths.land}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',hudIcon(el.dataset.icon)));

const mobileToolPages = {
 build: {title:'建造',items:()=>buildSeqVisibleRows(p2.familyBuildRows?p2.familyBuildRows():p2.pages.newBuild), details:'生产管理', action:'选址'},
 land: {items:()=>[
  ['road','铺设道路','每格 2 木材','点起点和终点，自动绕障。已有道路免费沿用，通行提速 35%。'],
  ['quarry','开凿岩石','产出 5 石料','每格 5 石，清障同量。工具齐备 12 秒，徒手 24 秒。'],
  ['clearing','自动清障','','工地上的树木和碎石由建筑工自动清理，不用手动操作。'],
 ], title:'规划', details:'开发详情', action:'选地'},
};

function mobileToolPicker(page){
 const {items}=mobileToolPages[page];
 const buttons=items().map(([id,label])=>`
  <button data-mobile-tool="${id}" aria-label="${label}" aria-pressed="false">
   ${hudIcon(id)}<small>${label.replace('单格','')}</small>
  </button>`).join('');
 const banner=page==='build'?buildSeqBannerHtml():'';
 const hint=page==='build'&&buildSeqStageHint();
 return `<div class="toolPicker">${banner}
  <div class="toolIcons">${buttons}</div>
  <div id="mobileToolInfo" class="toolInfo" aria-live="polite">
   <span>${hint||`轻点${page==='build'?'建筑':'工具'}查看用途和成本`}</span>
  </div>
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
  <strong>${name}</strong>${cost?`<small>${cost}</small>`:''}
  <p>${description}</p>
 </div>${id==='clearing'?'':`<button class="primary" data-mode="${id}">${config.action}</button>`}`;
 $('mobileToolInfo').scrollIntoView({block:'nearest'});
}

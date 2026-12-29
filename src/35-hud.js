function popCap(){return 5+buildings.filter(b=>b.type==='house'&&b.progress===1).length*3}
function foodCap(){return 150+120*buildings.filter(b=>b.type==='farm'&&b.progress===1).length}
function refreshHUD(){syncStockpile();
 if(selected?.type==='farm'&&selected.progress>=1){
  const status=[0,1].map(i=>barley.stages[cropStage(selected.sown?.[i])]);
  $('inspectText').textContent=buildingDefs.farm.desc+' · '+status.join(' / ');
 }
 $('food').textContent=Math.floor(resources.food);$('wood').textContent=Math.floor(resources.wood);$('stone').textContent=Math.floor(resources.stone);$('firewood').textContent=Math.floor(resources.firewood??0);$('pop').textContent=`${villagers.length}/${popCap()}`;const foodEl=$('food');if(foodEl){if(resources.food<20)foodEl.dataset.low='1';else delete foodEl.dataset.low}const bodyEl=document.body;if(bodyEl){if(seasonIndex===3&&(resources.firewood??0)<=0)bodyEl.dataset.firewoodLow='1';else delete bodyEl.dataset.firewoodLow}}
function refreshSeasonHud(){$('season').textContent=['春','夏','秋','冬'][seasonIndex]+' · 第'+year+'年';$('clock').textContent=`${Math.floor(seasonTime/15)%6+6}:00`}
// Persistent raid banner: unlike the 3-second status line it stays visible until the wolves are gone.
function refreshAlert(){const el=$('raidAlert');if(!el)return;if(raid){const d=Math.hypot(raid.x,raid.z);el.textContent=`⚠ 狼群自西侧逼近 · 距议事厅 ${d.toFixed(1)} 格`+(raid.hp<raid.maxHp?` · 已受创 ${Math.max(0,Math.round((1-raid.hp/raid.maxHp)*100))}%`:'');el.classList.add('show')}else el.classList.remove('show')}

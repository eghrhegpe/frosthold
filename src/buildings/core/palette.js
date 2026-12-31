// 民居配色与共享材质缓存（阶段 3 从 10-defs-buildings.js 原样搬出）。
//
// cottageStyles 每一行是一套民居配色/体型参数：
//   [墙色, 瓦色, 门色, 檐高 eaves, 屋脊抬升 rise, 烟囱侧 side]
// 索引由地块坐标确定性派生（见 residential/house.js），所以同一块地每次重建颜色一致，
// 且不写入存档（存档只存 type/x/z/rot/variant 等）。
// cottagePaint 按颜色复用 MeshStandardMaterial，避免每栋房每块板各建一份材质。
// 注意：这些是民居专用配色；其它建筑仍直接使用全局 mats.*。

const cottageStyles=[
 [0xf2dfb6,0xb95134,0x3f7468,1.43,.68,-1],
 [0xf0cf94,0xc98b42,0x815032,1.36,.78,1],
 [0xe7dfc5,0x728054,0x436875,1.49,.58,1],
 [0xe3d7bd,0x536e7a,0x904e34,1.48,.72,-1]
];
const cottagePaints=new Map();
function cottagePaint(color){
 if(!cottagePaints.has(color))cottagePaints.set(color,new THREE.MeshStandardMaterial({color,roughness:.95}));
 return cottagePaints.get(color);
}

// The wall's *inside* face marks the edge of the floor. Do not scale actors or weapon ranges.
export const ARENA_SIZE=84*4;
export const WALL_INNER=ARENA_SIZE/2;
export const WALL_HEIGHT=12;
export const PAD=Object.freeze({x:0,z:18,radius:4.4,height:.08});
export const SPAWN=Object.freeze({x:PAD.x,y:1,z:PAD.z});
export const MOTION=Object.freeze({walk:6.2,sprint:9.6,jump:7,gravity:19,body:1.7,step:1.05});
export const SECTORS=[
  {key:'A',name:'北港',color:0x42e5ff,dx:0,dz:-1,gate:62,height:4,summit:4},
  {key:'B',name:'东仓',color:0xff9754,dx:1,dz:0,gate:68,height:5,summit:5},
  {key:'C',name:'南站',color:0xba9aff,dx:0,dz:1,gate:64,height:4,summit:5},
  {key:'D',name:'西塔',color:0x69f5b6,dx:-1,dz:0,gate:70,height:5,summit:4},
];
// Local coordinates: u = right across a district, r = outward from the centre.
export function orient({dx,dz},u,r) {return {x:dx*r-dz*u,z:dz*r+dx*u};}
export const BEACONS=SECTORS.map(s=>({...s,...orient(s,0,132),y:s.summit}));
export const MONSTER_SPAWNS=SECTORS.flatMap(s=>[-26,0,26].map((u,i)=>{
  const p=orient(s,u,151);return {id:`${s.key}-spawn-${i}`,x:p.x,z:p.z,y:1,sector:s.key};
}));

// Traversal geometry. `base` leaves the space below a deck open; stairs are solid from floor.
export function terrainBox(id,x,z,w,top,d,base=0,kind='deck',sector='') {
  return {id,x,z,w,top,d,base,kind,sector,collision:true,
    x0:x-w/2,x1:x+w/2,y0:base,y1:top,z0:z-d/2,z1:z+d/2};
}
export const TERRAIN=[];
for (const s of SECTORS) {
  const route=[
    [0,s.gate,1,12,9,'step'],
    [0,s.gate+9,2,12,9,'step'],
    [0,s.gate+18,3,14,9,'step'],
    [0,s.gate+26,4,18,16,'deck'],
  ];
  route.forEach(([u,r,h,w,d,kind],i)=>{
    const p=orient(s,u,r);TERRAIN.push(terrainBox(`${s.key}-rise-${i}`,p.x,p.z,w,h,d,0,kind,s.key));
  });
  for (const [u,r,h] of [[-20,s.gate+13,1],[20,s.gate+13,1],[-27,s.gate+29,2],[27,s.gate+29,2]]) {
    const p=orient(s,u,r);TERRAIN.push(terrainBox(`${s.key}-side-${TERRAIN.length}`,p.x,p.z,5,h,4,0,'jump-box',s.key));
  }
  const bridge=orient(s,0,s.gate+53);
  TERRAIN.push(terrainBox(`${s.key}-bridge`,bridge.x,bridge.z,8,4,40,3.2,'bridge',s.key));
  const lookout=orient(s,0,132);
  TERRAIN.push(terrainBox(`${s.key}-lookout`,lookout.x,lookout.z,18,s.summit,14,s.summit-.85,'lookout',s.key));
  const perch=orient(s,-16,118);
  TERRAIN.push(terrainBox(`${s.key}-perch`,perch.x,perch.z,9,3.5,8,2.7,'perch',s.key));
}
// Four low central jump boxes make the enlarged middle useful without blocking the original lane.
for (const [id,x,z,w,d] of [['mid-east',18,38,6,6],['mid-west',-18,38,6,6],['mid-north',18,-38,6,6],['mid-south',-18,-38,6,6]])
  TERRAIN.push(terrainBox(id,x,z,w,1,d,0,'jump-box','center'));

// Each solid is [centre X, centre Y, centre Z, width, height, depth].
export const COVER = [
  [-14, 1.8, 5, 8, 3.6, 3], [11, 1.3, -5, 7, 2.6, 4],
  [-4, 1, -18, 4, 2, 4], [21, 1.2, -24, 5, 2.4, 3],
  [-25, 1.2, -23, 5, 2.4, 3], [17, 1.6, 22, 6, 3.2, 3],
  // The broad blade just catches both shoulders of the entrance. Keep the centre lane open.
  [-5.55, 1.7, 5.4, 4.7, 3.4, 1.8], [5.55, 1.7, 3.2, 4.7, 3.4, 1.8],
  [0, 1.95, -32.5, 7.8, 3.9, 2.2],
];
// Append only: the original nine wall IDs are part of the two-player protocol.
for (const s of SECTORS) {
  for (const [u,r] of [[-31,s.gate-10],[24,105],[105,138]]) {
    const {x,z}=orient(s,u,r);
    COVER.push([x,1.5,z,s.dx?2:6,3,s.dx?6:2]);
  }
}

export const TARGETS=[[0,1,-12],[22,1,-20],[-26,1,-8],[26,1,8]];
for (const s of SECTORS) {
  for (const [u,r,h] of [[14,s.gate,s.height],[-41,73,0],[28,109,0],[13,123,0],[117,140,0]]) {
    const {x,z}=orient(s,u,r);TARGETS.push([x,1+h,z]);
  }
}

export const MAX_PLAYER_Y=1+Math.max(...SECTORS.map(s=>s.summit))+MOTION.jump**2/(2*MOTION.gravity)+.01;
export function validPosition(p) {
  return !!p && [p.x,p.y,p.z].every(Number.isFinite) && Math.abs(p.x)<=WALL_INNER &&
    Math.abs(p.z)<=WALL_INNER && p.y>=1 && p.y<=MAX_PLAYER_Y;
}

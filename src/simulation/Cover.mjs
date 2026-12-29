import { COVER } from '../config/arena.mjs';
import { BARRIER as B, LASER } from '../config/abilities.mjs';
import { boxDistance } from './Abilities.mjs';

const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
export const SOLIDS=COVER.map(([x,y,z,w,h,d],index)=>({
  id:`cover-${index}`,index,x0:x-w/2,x1:x+w/2,y0:y-h/2,y1:y+h/2,top:y+h/2,
  z0:z-d/2,z1:z+d/2,hp:B.hp,
}));
export function createCover() {
  const r=LASER.width*.17;
  return SOLIDS.map(b=>({...b,stage:0,remaining:0,generation:0,own:[0,0,0,0],heard:[0,0,0,0],point:null,
    coreBounds:{x0:b.x0-r,x1:b.x1+r,y0:b.y0,y1:b.y1+r,z0:b.z0-r,z1:b.z1+r}}));
}
export const surface=(b,p)=>({x:clamp(p.x,b.x0,b.x1),y:clamp(p.y,b.y0,b.y1),z:clamp(p.z,b.z0,b.z1)});
export function strike(b,amount,point,direction,events,source,local=true) {
  if (!b.hp || !(amount>0)) return;
  if (local) b.own[source==='slash'?0:source==='laser'?1:source==='burn'?3:2]++;
  b.hp=Math.max(0,b.hp-amount);
  b.point=surface(b,point);
  const prev=b.stage;
  b.stage=Math.floor((B.hp-b.hp)/B.step);
  if (!b.hp) b.remaining=B.restore;
  events.push({type:'cover-hit',source,index:b.index,point:b.point,direction,stage:b.stage,
    hp:b.hp,fracture:b.stage!==prev,broken:!b.hp});
}

export function rebuild(b,events) {
  Object.assign(b,{hp:B.hp,stage:0,remaining:0,point:null,generation:b.generation+1});
  b.own.fill(0);b.heard.fill(0);
  events.push({type:'cover-restore',index:b.index});
}

export function inside(p,b,r=B.clearance) {
  return p.x>b.x0-r && p.x<b.x1+r && p.z>b.z0-r && p.z<b.z1+r && p.y-1<b.top;
}

export function advanceCover(boxes,dt,player,others,bots,events) {
  for (const b of boxes) {
    if (b.hp) continue;
    b.remaining=Math.max(0,b.remaining-dt);
    if (b.remaining>1e-7) continue;
    b.remaining=0;
    // A human gets right of way; purely local training bots must never stall the room clock.
    if (inside(player.position,b) || [...others.values()].some(o=>o.alive!==false && inside(o.position,b))) continue;
    for (const bot of bots) if (bot.alive && inside(bot.position,b)) eject(bot.position,b);
    rebuild(b,events);
  }
}

function eject(p,b) {
  const r=B.clearance+.001;
  const faces=[['x',b.x0-r],['x',b.x1+r],['z',b.z0-r],['z',b.z1+r]];
  const [axis,x]=faces.sort(([a,v],[c,w])=>Math.abs(p[a]-v)-Math.abs(p[c]-w))[0];
  p[axis]=x;
}

// Sweep each axis separately: no tunnelling at sprint speed, and tangent motion slides along a face.
export function moveSolid(p,dx,dz,boxes) {
  for (const b of boxes) if (b.hp && inside(p,b)) eject(p,b);
  for (const axis of ['x','z']) {
    const other=axis==='x'?'z':'x',r=B.clearance;
    let next=clamp(p[axis]+(axis==='x'?dx:dz),-34,34);
    for (const b of boxes) {
      if (!b.hp || p.y-1>=b.top || p[other]<=b[other+'0']-r || p[other]>=b[other+'1']+r) continue;
      const low=b[axis+'0']-r,high=b[axis+'1']+r;
      if (p[axis]<=low) next=Math.min(next,low);
      else if (p[axis]>=high) next=Math.max(next,high);
    }
    p[axis]=next;
  }
}

export function blocked(p,q,boxes,except=null) {
  const d={x:q.x-p.x,y:q.y-p.y,z:q.z-p.z};
  return boxes.some(b=>b!==except && b.hp && boxDistance(p,d,b,1)<1-1e-6);
}

export function splash(p,radius,amount,boxes,events,burn=false) {
  const hits=[];
  for (const b of boxes) {
    if (!b.hp) continue;
    const point=surface(b,p),x=point.x-p.x,y=point.y-p.y,z=point.z-p.z;
    const dist=Math.hypot(x,y,z);
    if (dist>radius || blocked(p,point,boxes,b)) continue;
    const m=dist||1;
    hits.push([b,point,{x:x/m,y:dist?y/m:-1,z:z/m}]);
  }
  // Decide visibility before changing a single block, even when a blast destroys several.
  for (const [b,point,dir] of hits) strike(b,amount,point,dir,events,burn?'burn':'fireball');
}

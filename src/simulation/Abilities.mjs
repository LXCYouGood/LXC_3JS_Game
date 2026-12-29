import { EYE_HEIGHT } from '../config/assets.mjs';
import { WALL_INNER, WALL_HEIGHT } from '../config/arena.mjs';
import { LASER, SLASH } from '../config/abilities.mjs';

const EPS=1e-7;
export const at=(p,d,t)=>({x:p.x+t*d.x,y:p.y+t*d.y,z:p.z+t*d.z});
export function forward({yaw,pitch}) {
  const c=Math.cos(pitch);
  return {x:-Math.sin(yaw)*c,y:Math.sin(pitch),z:-Math.cos(yaw)*c};
}

export function turn(pose,look,seconds,channeling) {
  const {dx=0,dy=0}=look ?? {};
  let scale=.00225;
  if (channeling) {
    // Limit the vector, not each axis. Discard excess motion; never queue a turn after release.
    const max=LASER.turnRate*Math.min(.1,seconds);
    scale=Math.min(scale*LASER.sensitivity,max/(Math.hypot(dx,dy)||1));
  }
  pose.yaw-=dx*scale;
  pose.pitch=Math.max(-1.37,Math.min(1.37,pose.pitch-dy*scale));
}

// Slab intersection against live volumes only. Distance 0 is a valid contact.
export function boxDistance(p,d,b,limit) {
  let lo=0,hi=limit;
  for (const axis of ['x','y','z']) {
    const min=b[axis+'0'], max=b[axis+'1'];
    if (Math.abs(d[axis])<EPS) {
      if (p[axis]<min || p[axis]>max) return Infinity;
    } else {
      const a=(min-p[axis])/d[axis], c=(max-p[axis])/d[axis];
      lo=Math.max(lo,Math.min(a,c));hi=Math.min(hi,Math.max(a,c));
      if (hi<lo) return Infinity;
    }
  }
  return lo;
}

export function trace(p,d,range,boxes,beam=false) {
  let distance=range,block=null;
  for (const axis of ['x','z']) {
    if (Math.abs(d[axis])<EPS) continue;
    const t=(Math.sign(d[axis])*WALL_INNER-p[axis])/d[axis];
    if (t>=0 && p.y+t*d.y<=WALL_HEIGHT) distance=Math.min(distance,t);
  }
  if (d.y<0) distance=Math.min(distance,-p.y/d.y);
  for (const b of boxes) {
    if (b.collision===false || (b.hp!==undefined && !b.hp)) continue;
    // The hot core can skim a low parapet. The outer glow alone should not stop the beam.
    let dist=boxDistance(p,d,beam ? (b.coreBounds ?? b) : b,distance);
    if (beam && dist===0) {
      // The shoulder clearance can be smaller than the beam radius. A wall behind the
      // emitter must not capture a shot leaving its expanded, but not physical, hull.
      if ((p.x<b.x0 && d.x<=0) || (p.x>b.x1 && d.x>=0) ||
          (p.z<b.z0 && d.z<=0) || (p.z>b.z1 && d.z>=0) || (p.y>b.y1 && d.y>0)) continue;
      const face=boxDistance(p,d,b,distance);
      dist=Number.isFinite(face) ? face : Math.min(.35,distance);
    }
    if (dist<distance) { block=b;distance=dist; }
  }
  return {block,distance,point:at(p,d,distance)};
}

export function attack(kind,pose,sequence,owner='self',age=0,stats=null) {
  const launch={position:{...pose.position},yaw:pose.yaw,pitch:pose.pitch};
  const a={kind,sequence,owner,launch,age,stats,origin:{...pose.position,y:pose.position.y+EYE_HEIGHT},
    direction:forward(pose),hit:new Set()};
  if (kind==='slash') {
    const S=stats||SLASH;
    a.origin.y-=.54;
    a.right={x:Math.cos(pose.yaw),y:0,z:-Math.sin(pose.yaw)};
    // Separate strips stop at cover, so clipping a corner doesn't erase the entire blade.
    a.lanes=Array.from({length:SLASH.lanes},(_,i)=>({
      from:at(a.origin,a.right,S.width*(i/(SLASH.lanes-1)-.5)),stop:S.range,
    }));
  } else a.tick=Math.floor((age+EPS)/LASER.tick);
  return a;
}

function coordinates(a,p) {
  const d=a.direction, x=p.x-a.origin.x,y=p.y+.85-a.origin.y,z=p.z-a.origin.z;
  return {along:x*d.x+y*d.y+z*d.z,x,y,z};
}

export function advanceSlash(a,dt,boxes,targets,onHit,onBlock) {
  const S=a.stats||SLASH,prev=a.age*S.speed;
  a.age+=dt;
  const front=Math.min(S.range,a.age*S.speed);
  const impacts=new Map();
  for (const lane of a.lanes) {
    if (lane.stop<S.range) continue;
    const hit=trace(lane.from,a.direction,S.range,boxes);
    if (hit.distance>front+EPS || hit.distance+EPS<prev) continue;
    lane.stop=hit.distance;
    if (!hit.block || a.hit.has(hit.block.id)) continue;
    const samples=impacts.get(hit.block) ?? [];
    samples.push(hit.point);impacts.set(hit.block,samples);
  }
  for (const t of targets) {
    if (!t.alive || a.hit.has(t.id)) continue;
    const {x,y,z,along}=coordinates(a,t.position);
    if (along<=0 || along+EPS<prev || along>front+EPS) continue;
    const side=x*a.right.x+z*a.right.z;
    if (Math.abs(side)>S.width/2 || x*x+y*y+z*z-along*along-side*side>1.25**2) continue;
    const lane=a.lanes[Math.round((side/S.width+.5)*(SLASH.lanes-1))];
    if (along>lane.stop+EPS) continue;
    a.hit.add(t.id);
    onHit(t,S.damage,at(lane.from,a.direction,along),1);
  }
  for (const [block,points] of impacts) {
    a.hit.add(block.id);
    onBlock(block,SLASH.damage,points[points.length>>1]);
  }
  return front+EPS<S.range;
}

export function advanceLaser(a,dt,pose,boxes,targets,onHit,onBlock) {
  const L=a.stats||LASER;
  a.direction=forward(pose);
  a.age=Math.min(L.duration,a.age+dt);
  a.end=trace(a.origin,a.direction,L.range,boxes,true);
  const until=Math.floor((a.age+EPS)/L.tick);
  while (a.tick<until) {
    ++a.tick;
    for (const t of targets) {
      if (!t.alive || a.hit.has(t.id)) continue;
      const {x,y,z,along}=coordinates(a,t.position);
      if (along<=0 || along>a.end.distance || x*x+y*y+z*z-along*along>(L.width/2)**2) continue;
      onHit(t,L.damage,at(a.origin,a.direction,along),a.tick);
      if (!t.alive) a.hit.add(t.id);
    }
    // Finish the obstructed tick before opening a shot through the breach.
    if (a.end.block) {
      onBlock(a.end.block,L.coverDamage,a.end.point);
      if (!a.end.block.hp) a.end=trace(a.origin,a.direction,L.range,boxes,true);
    }
  }
  return a.age+EPS<L.duration;
}

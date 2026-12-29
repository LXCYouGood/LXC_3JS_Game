import { FIREBALL as F } from '../config/fireball.mjs';
import { WALL_INNER, validPosition } from '../config/arena.mjs';
import { SOLIDS } from './Cover.mjs';
import { TERRAIN } from '../config/arena.mjs';

const EPS = 1e-7;
const perimeter = {x0:-WALL_INNER, x1:WALL_INNER, z0:-WALL_INNER, z1:WALL_INNER};
const WORLD_BLOCKS=[...SOLIDS,...TERRAIN];
const live=b=>b.collision!==false && (b.hp===undefined || b.hp>0);

// Interval on an XZ ray inside the footprint. The ray parameter can be time or distance.
function interval(start, dx, dz, box, pad=0) {
  let enter=0, exit=Infinity;
  for (const [origin, delta, min, max] of [
    [start.x, dx, box.x0-pad, box.x1+pad], [start.z, dz, box.z0-pad, box.z1+pad],
  ]) {
    if (Math.abs(delta)<EPS) {
      if (origin<min || origin>max) return null;
    } else {
      const a=(min-origin)/delta, b=(max-origin)/delta;
      enter=Math.max(enter,Math.min(a,b)); exit=Math.min(exit,Math.max(a,b));
      if (enter>exit) return null;
    }
  }
  return {enter,exit};
}

const height = (y,vy,t) => y + (vy-.5*F.gravity*t)*t;
function descent(y, vy, floor) {
  const disc=vy*vy+2*F.gravity*(y-floor);
  return disc<0 ? Infinity : (vy+Math.sqrt(disc))/F.gravity;
}

// Solve once, including the time between frames. Never integrate a fast ball through a thin wall.
export function trajectory({position:p, yaw, pitch},blocks=SOLIDS) {
  const sin=Math.sin(yaw), cos=Math.cos(yaw);
  const angle=Math.max(-1.22, Math.min(.64,pitch));
  const speed=F.speed*Math.cos(angle*.58);
  const from={x:p.x-sin*F.launchForward-cos*F.launchLeft, y:p.y+F.launchHeight,
    z:p.z-cos*F.launchForward+sin*F.launchLeft};
  const v={x:-sin*speed+cos*F.launchLeft, y:F.lift+F.pitchLift*Math.sin(angle),
    z:-cos*speed-sin*F.launchLeft};
  // A close obstacle can lie between the eye and the hand.
  for (const b of blocks) {
    if (!live(b) || from.y>b.top+F.radius) continue;
    const near=interval(p,from.x-p.x,from.z-p.z,b,F.radius);
    if (!near || near.enter>1) continue;
    if (near.enter>0) {
      from.x=p.x+(from.x-p.x)*near.enter;
      from.z=p.z+(from.z-p.z)*near.enter;
    } else {
      // A player can already be touching the padded volume. Don't manufacture a
      // zero-time roof hit, nor block an outward throw from the same position.
      if (near.exit<1) continue;
      const faces=[['x',b.x0-F.radius],['x',b.x1+F.radius],['z',b.z0-F.radius],['z',b.z1+F.radius]];
      const [axis,edge]=faces.sort(([a,x],[b,z])=>Math.abs(p[a]-x)-Math.abs(p[b]-z))[0];
      from[axis]=edge;
    }
    v.x=v.z=0; v.y=0;
    break;
  }
  let flight=descent(from.y,v.y,0), roof=-1;
  let stop=Math.min(flight,interval(from,v.x,v.z,perimeter,-F.radius)?.exit ?? 0);
  for (let i=0;i<blocks.length;i++) {
    if (!live(blocks[i])) continue;
    const b=blocks[i], span=interval(from,v.x,v.z,b,F.radius);
    if (!span || span.enter>=stop) continue;
    // Solve the actual top footprint before the expanded side wall. A grazing
    // downward arc can enter the padded lip while its centre still clears the roof.
    const top=interval(from,v.x,v.z,b), t=descent(from.y,v.y,b.top);
    if (top && t>=top.enter && t<=top.exit && t<stop && height(from.y,v.y,top.enter)>=b.top-EPS) {
      stop=t; roof=i;
    } else if (height(from.y,v.y,span.enter)<=b.top+F.radius) {
      stop=span.enter; roof=-1;
    }
  }
  const stopY=Math.max(0,height(from.y,v.y,stop)), dropV=Math.min(0,v.y-F.gravity*stop);
  if (roof>=0) flight=stop;
  else if (stop<flight) flight=stop+descent(stopY,dropV,0);
  const impact={x:from.x+v.x*stop, y:roof<0 ? 0 : blocks[roof].top, z:from.z+v.z*stop};
  const path={from,v,stop,stopY,dropV,flight,roof,impact};
  Object.defineProperty(path,'blocks',{value:blocks});
  return path;
}

export function ballPosition(path, elapsed, out={}) {
  const t=Math.max(0,Math.min(elapsed,path.flight));
  const run=Math.min(t,path.stop);
  out.x=path.from.x+path.v.x*run;
  out.z=path.from.z+path.v.z*run;
  out.y=t>=path.flight ? path.impact.y : t<=path.stop ? height(path.from.y,path.v.y,t)
    : height(path.stopY,path.dropV,t-path.stop);
  return out;
}

// Both the ground mesh and the damage test use this line-of-sight limit.
export function flameReach(path, dx, dz, radius=F.burnRadius) {
  const blocks=path.blocks ?? SOLIDS;
  const p=path.impact;
  if (path.roof>=0) return Math.min(radius,interval(p,dx,dz,blocks[path.roof])?.exit ?? 0);
  let reach=Math.min(radius,interval(p,dx,dz,perimeter)?.exit ?? 0);
  for (const box of blocks) {
    if (!live(box)) continue;
    const hit=interval(p,dx,dz,box);
    if (hit && hit.enter<reach) reach=hit.enter;
  }
  return reach;
}

export function inFire(path, target, blast=false, radiusBonus=0) {
    const {impact}=path, dx=target.x-impact.x, dz=target.z-impact.z;
  const distance=Math.hypot(dx,dz), radius=(blast ? F.blastRadius : F.burnRadius)+radiusBonus;
  const above=target.y-1-impact.y; // entity origins are one unit above the boots
  if (distance>radius || above<-.1 || above>(blast ? 2 : .85)) return false;
  return distance<EPS || distance<=flameReach(path,dx/distance,dz/distance,radius)+EPS;
}

export function makeCast(pose, sequence, owner='self', age=0,blocks=WORLD_BLOCKS) {
  const launch={position:{...pose.position},yaw:pose.yaw,pitch:pose.pitch};
  const path=trajectory(launch,blocks);
  return {owner,sequence,launch,path,age,position:ballPosition(path,age),
    tick:age<path.flight ? -1 : Math.floor((age-path.flight)/F.tick)};
}

// Only accept the inputs to the trajectory. Never accept a peer-supplied area,
// amount of damage, animation position or clock duration.
export function readCast(owner,packet,blocks=WORLD_BLOCKS) {
  if (!owner || owner==='self' || !packet) return null;
  const {sequence,launch,age}=packet, p=launch?.position;
  if (!Number.isSafeInteger(sequence) || sequence<1 || !validPosition(p) ||
      ![launch.yaw,launch.pitch,age].every(Number.isFinite) ||
      Math.abs(launch.pitch)>1.37 || age<0 || age>F.duration+3) return null;
  const cast=makeCast(launch,sequence,owner,age,blocks);
  return age<cast.path.flight+F.duration ? cast : null;
}

// Only re-solve a still-flying arc. A ball already deflected by a wall must not rewind.
export function updateFootprint(cast) {
  const path=cast.path;
  if (cast.age<path.stop) {
    const next=trajectory(cast.launch,path.blocks);
    if (next.stop>=cast.age) cast.path=next;
  } else if (path.roof>=0 && !path.blocks[path.roof].hp) {
    path.roof=-1;path.impact.y=0;cast.position.y=0;
  }
  cast.revision=(cast.revision||0)+1;
}

// Tick zero is the explosion. Ticks 1..5 include the final whole second exactly once.
export function advanceCast(cast, dt, onPulse) {
  cast.age+=dt;
  ballPosition(cast.path,cast.age,cast.position);
  const burn=cast.age-cast.path.flight;
  const last=Math.floor((Math.min(burn,F.duration)+EPS)/F.tick);
  while (cast.tick<last) {
    const tick=++cast.tick;
    onPulse(cast, tick===0 ? F.blastDamage : F.burnDamage, tick);
  }
  return burn+EPS<F.duration;
}

import { MOTION, TERRAIN } from '../config/arena.mjs';

const footprint=(x,z,b,pad=0)=>x>=b.x0-pad && x<=b.x1+pad && z>=b.z0-pad && z<=b.z1+pad;

export function terrainHeightAt(x,z,foot=-Infinity,terrain=TERRAIN) {
  let top=0;
  for (const b of terrain) {
    if (!footprint(x,z,b) || foot+0.12<b.y0) continue;
    if (b.top>top) top=b.top;
  }
  return top;
}

export function moveSolid(p,dx,dz,cover,terrain=TERRAIN) {
  for (const axis of ['x','z']) {
    const other=axis==='x'?'z':'x',r=.43;
    let next=p[axis]+(axis==='x'?dx:dz);
    for (const b of cover) {
      if (!b.hp || p.y-1>=b.top || p[other]<=b[other+'0']-r || p[other]>=b[other+'1']+r) continue;
      const low=b[axis+'0']-r,high=b[axis+'1']+r;
      if (p[axis]<=low) next=Math.min(next,low);
      else if (p[axis]>=high) next=Math.max(next,high);
    }
    for (const b of terrain) {
      if (!footprint(axis==='x'?next:p.x,axis==='x'?p.z:next,b,r)) continue;
      const foot=p.y-1;
      if (foot>=b.top-.05 || p.y+MOTION.body<=b.y0+.03) continue;
      if (p.onGround!==false && b.top-foot<=MOTION.step) continue;
      if (p[axis]<=b[axis+'0']-r) next=Math.min(next,b[axis+'0']-r);
      else if (p[axis]>=b[axis+'1']+r) next=Math.max(next,b[axis+'1']+r);
    }
    p[axis]=next;
  }
}

export function updateVertical(p,dt,terrain=TERRAIN) {
  const pos=p.position;
  if (p.onGround) pos.y=1+terrainHeightAt(pos.x,pos.z,pos.y-1,terrain);
  p.verticalVelocity-=MOTION.gravity*dt;
  pos.y+=p.verticalVelocity*dt;
  const support=terrainHeightAt(pos.x,pos.z,pos.y-1,terrain);
  if (p.verticalVelocity<=0 && pos.y-1<=support+.035) {
    pos.y=1+support;p.verticalVelocity=0;p.onGround=true;
  } else if (pos.y<=1) {
    pos.y=1;p.verticalVelocity=0;p.onGround=true;
  } else p.onGround=false;
}

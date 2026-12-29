import * as T from '../../vendor/three.module.js';
import { BARRIER } from '../config/abilities.mjs';

const V=T.Vector3, TAU=Math.PI*2;
const rand=seed=>()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)>>>8)/16777216;
const axes=[new V(1,0,0),new V(0,1,0),new V(0,0,1)];
const faceNormals=[axes[2],axes[2].clone().negate(),axes[0],axes[0].clone().negate(),axes[1],axes[1].clone().negate()];
const tangents=faceNormals.map(n=>Math.abs(n.y)>.9 ? axes[0] : new V().crossVectors(axes[1],n));
const bitangents=tangents.map((u,i)=>new V().crossVectors(faceNormals[i],u));
const span=(axis,size)=>Math.abs(axis.dot(size));

function box(size) {
  return faceNormals.map((n,side)=>{
    const u=tangents[side],v=bitangents[side];
    const vertices=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>
      n.clone().multiplyScalar(span(n,size)/2).addScaledVector(u,x*span(u,size)/2).addScaledVector(v,y*span(v,size)/2));
    return {n,vertices,side};
  });
}

// A real 3D Voronoi cell. Intersect the wall with the nearer half of every seed pair.
// The cap of each cut is the exposed aggregate, not a scaled copy of the painted face.
function clip(faces,n,k) {
  const output=[],ring=[];
  for (const face of faces) {
    const vs=face.vertices,vertices=[];
    let a=vs.at(-1),da=n.dot(a)-k;
    for (const b of vs) {
      const db=n.dot(b)-k;
      if ((da<=0)!==(db<=0)) {
        const p=a.clone().lerp(b,da/(da-db));vertices.push(p);
        if (!ring.some(q=>q.distanceToSquared(p)<1e-12)) ring.push(p);
      }
      if (db<=0) vertices.push(b);
      a=b;da=db;
    }
    if (vertices.length>=3) output.push({...face,vertices});
  }
  if (ring.length>=3) {
    const c=ring.reduce((s,v)=>s.add(v),new V()).multiplyScalar(1/ring.length);
    const u=ring[0].clone().sub(c).normalize(),v=new V().crossVectors(n,u);
    const a=u.dot(c),b=v.dot(c),angle=p=>Math.atan2(p.dot(v)-b,p.dot(u)-a);
    ring.sort((p,q)=>angle(p)-angle(q));output.push({vertices:ring,n,side:-1});
  }
  return output;
}

function partition(size,rng) {
  const start=box(size),seeds=[],cells=[];
  const nx=Math.ceil(size.x/.92),ny=Math.ceil(size.y/.82),nz=Math.max(2,Math.ceil(size.z/1.05));
  for(let x=0;x<nx;x++) for(let y=0;y<ny;y++) for(let z=0;z<nz;z++) {
    const jitter=()=>.06+.88*rng();
    seeds.push(new V((x+jitter())/nx-.5,(y+jitter())/ny-.5,(z+jitter())/nz-.5).multiply(size));
  }
  // Dense clusters give the cut a mix of large slabs and finer wedges.
  for(let i=0;i<32;i++) seeds.push(new V(rng()-.5,rng()-.5,rng()-.5).multiply(size));
  for (const seed of seeds) {
    let faces=start,r2=Infinity;
    const candidates=seeds.map(p=>({p,d:p.distanceToSquared(seed)})).sort((a,b)=>a.d-b.d);
    for (let i=1;i<candidates.length;i++) {
      const {p,d}=candidates[i];
      if (d>4*r2) break;
      const n=p.clone().sub(seed).normalize();
      faces=clip(faces,n,(n.dot(seed)+n.dot(p))/2);
      if (i%6===0) {
        r2=0;
        for (const face of faces) for (const point of face.vertices) r2=Math.max(r2,point.distanceToSquared(seed));
      }
    }
    cells.push({seed,faces});
  }
  return cells;
}

const W=448,H=224;
function panel(index) {
  if (typeof document==='undefined') return null;
  const canvas=document.createElement('canvas');canvas.width=2*W;canvas.height=3*H;
  const ctx=canvas.getContext('2d'),rng=rand(39021+index);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  function paint(metal) {
    const grainRng=rand(29041+index);
    const image=ctx.createImageData(W,H);
    for(let i=0;i<image.data.length;i+=4) {
      const x=(i>>2)%W,y=Math.floor(i/4/W),shade=92+33*grainRng()-29*y/H+4*Math.sin(x/10)+2*Math.cos(y/2)-(grainRng()<.04?30:0);
      image.data.set([shade-7,shade+9,shade+18,255],i);
    }
    for(let i=0;i<6;i++) {
      ctx.save();const x=i%2*W,y=(i>>1)*H;ctx.translate(x,y);ctx.putImageData(image,x,y);
      if (metal) {
        ctx.globalAlpha=.63;
        ctx.drawImage(metal,0,0,W/2,H);ctx.drawImage(metal,W/2,0,W/2,H);ctx.globalAlpha=1;
      }
      ctx.fillStyle='#26333d';ctx.fillRect(0,0,W,12);ctx.fillRect(0,H-26,W,26);
      ctx.fillStyle='#a3b9be';ctx.fillRect(0,11,W,2);ctx.fillRect(0,H-26,W,2);
      ctx.fillStyle='#273942';ctx.fillRect(0,13,14,H-39);ctx.fillRect(W-14,13,14,H-39);
      ctx.fillStyle='#24343d';ctx.fillRect(0,32,W,24);
      for (let j=0;j<15;j++) {
        ctx.fillStyle='#f5b655';ctx.beginPath();const x0=j*31;
        ctx.moveTo(x0,35);ctx.lineTo(x0+13,35);ctx.lineTo(x0+2,52);ctx.lineTo(x0-11,52);ctx.fill();
      }
      ctx.fillStyle='#132935';ctx.fillRect(73,32,301,24);
      ctx.fillStyle='#fbd585';ctx.fillRect(85,42,130,4);
      ctx.fillStyle='#d3e1dc';ctx.font='bold 12px monospace';ctx.fillText('FRACTURE   //   0'+(index+1),232,48);
      ctx.font='bold 65px monospace';ctx.fillStyle='#afc3c4';ctx.fillText('0'+(index+1),32,146);
      ctx.fillStyle='#344b58';ctx.fillRect(118,75,2,100);ctx.fillRect(W-79,56,2,142);
      for (const a of [7,126,359,W-7]) for (const b of [22,68,184,211]) {
        ctx.fillStyle='#14242b';ctx.beginPath();ctx.arc(a,b,3.5,0,TAU);ctx.fill();
        ctx.fillStyle='#7e9299';ctx.fillRect(a-1,b-2,3,2);
      }
      for (let j=0;j<560;j++) {
        ctx.fillStyle=grainRng()<.5?'#eadbc345':'#10191d55';ctx.fillRect(grainRng()*W,grainRng()*H,1+6*grainRng(),.5+1.4*grainRng());
      }
      ctx.restore();
    }
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,6,6);map.needsUpdate=true;
  }
  function mark(face,x,y,damage) {
    const ox=face%2*W,oy=(face>>1)*H;
    ctx.save();ctx.beginPath();ctx.rect(ox,oy,W,H);ctx.clip();ctx.translate(ox+x*W,oy+(1-y)*H);
    const r=18+damage*28;
    const burn=ctx.createRadialGradient(0,0,0,0,0,r);
    burn.addColorStop(0,'#090d11');burn.addColorStop(.36,'#20202aea');burn.addColorStop(1,'#25180900');
    ctx.fillStyle=burn;ctx.fillRect(-r,-r,2*r,2*r);
    const branch=(angle,length,width,child=false)=>{
      ctx.beginPath();ctx.moveTo(0,0);
      let px=0,py=0;
      for (let j=0;j<7;j++) {
        const a=angle+(rng()-.5)*1.4;
        px+=Math.cos(a)*length/7;py+=Math.sin(a)*length/7;ctx.lineTo(px,py);
      }
      ctx.lineWidth=width+1.6;ctx.strokeStyle='#bfc2b07a';ctx.stroke();
      ctx.lineWidth=width;ctx.strokeStyle='#070e13';ctx.stroke();
      if (!child) {
        ctx.save();ctx.translate(px,py);branch(angle+.48,length*.61,width*.51,true);
        branch(angle-.78,length*.35,width*.55,true);ctx.restore();
      }
    };
    for (let i=0;i<8;i++) branch((i+rng()*.75)*TAU/8,r*(.8+1.6*rng()),1+2.3*damage);
    ctx.restore();map.needsUpdate=true;
  }
  paint();return {map,paint,mark};
}

const scratch=new V(),q=new T.Quaternion();
export class Fracture {
  constructor(root,[x,y,z,w,h,d],index) {
    this.center=new V(x,y,z);this.size=new V(w,h,d);this.index=index;
    const rng=this.random=rand(734+index*137);
    const pos=[],norm=[],uv=[],color=[];
    this.parts=[];this.panel=panel(index);
    for (const {seed,faces} of partition(this.size,rng)) {
      const first=pos.length/3;
      let r=0;
      for (const {n,vertices,side} of faces) {
        const light=.88+.12*rng(),grain=.14+.24*rng();
        const push=p=>{
          pos.push(p.x,p.y,p.z);norm.push(n.x,n.y,n.z);r=Math.max(r,seed.distanceTo(p));
          if (side<0) { uv.push(2/(2*W),1-2/(3*H));color.push(grain*.93,grain,grain*1.04); }
          else {
            const u=tangents[side],v=bitangents[side];
            const s=.5+.992*p.dot(u)/span(u,this.size),t=.5+.984*p.dot(v)/span(v,this.size);
            uv.push((side%2+s)/2,1-((side>>1)+1-t)/3);color.push(light,light,light);
          }
        };
        for (let i=2;i<vertices.length;i++) {push(vertices[0]);push(vertices[i-1]);push(vertices[i]);}
      }
      this.parts.push({first,end:pos.length/3,seed,r:r*.46,at:seed.clone(),vel:new V(),spin:new V(),
        rot:new T.Quaternion(),scale:1,free:false,skin:faces.some(f=>f.side>=0)});
    }
    this.original=new Float32Array(pos);this.normals=new Float32Array(norm);
    const g=new T.BufferGeometry();
    for (const [key,arr,width] of [['position',pos,3],['normal',norm,3],['uv',uv,2],['color',color,3]])
      g.setAttribute(key,new T.Float32BufferAttribute(arr,width));
    this.mesh=new T.Mesh(g,new T.MeshStandardMaterial({map:this.panel?.map ?? null,vertexColors:true,roughness:.82,metalness:.13}));
    this.mesh.position.copy(this.center);this.mesh.castShadow=this.mesh.receiveShadow=true;
    this.mesh.frustumCulled=false;root.add(this.mesh);
    const ghost=new T.EdgesGeometry(new T.BoxGeometry(w,h,d));
    this.ghost=new T.LineSegments(ghost,new T.LineBasicMaterial({color:0x74f6ff,transparent:true,depthWrite:false}));
    this.ghost.position.copy(this.center);this.ghost.visible=false;root.add(this.ghost);
    this.hp=BARRIER.hp;this.dirty=false;
  }
  setMetal(image) {
    this.metal=image;
    if (this.hp===BARRIER.hp) this.panel?.paint(image);
  }
  reset() {
    this.panel?.paint(this.metal);this.hp=BARRIER.hp;this.mesh.visible=true;this.dirty=true;this.lastHit=null;
    for (const p of this.parts) {
      p.free=false;p.at.copy(p.seed);p.rot.identity();p.scale=1;
    }
  }
  split(event) {
    const {hp,point,direction,fracture,broken}=event;
    if (hp>=this.hp) return;
    const rng=this.random,hit=new V().copy(point).sub(this.center),damage=1-hp/BARRIER.hp;
    const dir=new V().copy(direction);
    let face=0,best=-Infinity;
    for (let i=0;i<5;i++) {
      const n=faceNormals[i],dist=n.dot(hit)-span(n,this.size)/2-.02*dir.dot(n);
      if (dist>best) {best=dist;face=i;}
    }
    const u=tangents[face],v=bitangents[face];
    if (!broken && (this.hp===BARRIER.hp || fracture || !this.lastHit || hit.distanceTo(this.lastHit)>.42)) {
      this.panel?.mark(face,.5+u.dot(hit)/span(u,this.size),.5+v.dot(hit)/span(v,this.size),damage);
      this.lastHit=hit;
    }
    this.hp=hp;this.dirty=true;
    const parts=this.parts.filter(p=>!p.free).sort((a,b)=>a.seed.distanceToSquared(hit)-b.seed.distanceToSquared(hit));
    let shed=fracture ? 1+event.stage*2 : 0;
    for (const p of parts) {
      const distance=p.seed.distanceTo(hit);
      if (!broken && !(p.skin && shed>0 && distance<1.7)) {
        p.scale=1-(.005+.048*damage*damage)*(.47+1.35*Math.exp(-distance*.48));
        p.at.copy(p.seed).multiplyScalar(1+damage*.011);continue;
      }
      --shed;p.free=true;p.age=0;p.life=(broken?3.1:1.6)+rng()*1.4;
      const strength=(3+rng()*5)/(1+distance*.42);
      p.vel.copy(p.seed).sub(hit).normalize().multiplyScalar(strength);
      p.vel.addScaledVector(dir,broken?1+3*rng():-3.2);
      p.vel.x+=rng()*4-2;p.vel.z+=rng()*5-2;p.vel.y=1.3+rng()*strength;
      p.spin.set(rng()-.5,rng()-.5,rng()-.5).normalize();p.speed=3+10*rng();p.start=p.scale;
    }
  }
  tick(dt,state) {
    if (state.hp>this.hp) this.reset();
    if (state.hp<this.hp) this.split({hp:state.hp,stage:state.stage,point:state.point ?? this.center,
      direction:{x:0,y:0,z:-1},broken:!state.hp,fracture:true});
    this.ghost.visible=!this.hp && state.remaining<1.4;
    if (this.ghost.visible) this.ghost.material.opacity=.36+.38*(1-state.remaining/1.4)+.2*Math.sin(state.remaining*16);
    if (!this.dirty) return;
    this.dirty=false;
    const {position,normal}=this.mesh.geometry.attributes;
    for (const p of this.parts) {
      if (p.free && p.scale>0) {
        p.age+=dt;p.vel.y-=19*dt;p.at.addScaledVector(p.vel,dt);
        if (p.at.y<p.r-this.center.y && p.vel.y<0) {
          p.at.y=p.r-this.center.y;p.vel.y*=-.31;p.vel.x*=.67;p.vel.z*=.67;p.speed*=.64;
          if (p.vel.y<.55) {p.vel.set(0,0,0);p.speed=0;}
        }
        p.rot.multiply(q.setFromAxisAngle(p.spin,p.speed*dt));
        p.scale=p.start*(1-T.MathUtils.smoothstep(p.age,p.life-.65,p.life));
        this.dirty=true;
      }
      for (let i=p.first;i<p.end;i++) {
        scratch.fromArray(this.original,i*3).sub(p.seed).multiplyScalar(p.scale).applyQuaternion(p.rot).add(p.at);
        position.setXYZ(i,scratch.x,scratch.y,scratch.z);
        scratch.fromArray(this.normals,i*3).applyQuaternion(p.rot);normal.setXYZ(i,scratch.x,scratch.y,scratch.z);
      }
    }
    position.needsUpdate=normal.needsUpdate=true;
    this.mesh.visible=Boolean(this.hp || this.dirty);
  }
}

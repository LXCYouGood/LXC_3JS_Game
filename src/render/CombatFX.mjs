import * as T from '../../vendor/three.module.js';
import { LASER, SLASH } from '../config/abilities.mjs';
import { COVER } from '../config/arena.mjs';
import { Fracture } from './Fracture.mjs';

const V=T.Vector3, TAU=Math.PI*2, Y=new V(0,1,0), Z=new V(0,0,1);
const smooth=T.MathUtils.smoothstep, r=Math.random;
const v=new V(),side=new V(),tip=new V(),start=new V(),dir=new V(),rot=new T.Quaternion(),obj=new T.Object3D();
const coldDust=new T.Color(0x465463),color=new T.Color();
const additive={transparent:true,blending:T.AdditiveBlending,depthWrite:false,toneMapped:false};

function radial(smoke=false) {
  const n=96,data=new Uint8Array(n*n*4);
  for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
    const d=Math.hypot((2*x+1)/n-1,(2*y+1)/n-1),k=(y*n+x)*4;
    const cloud=Math.sin(x*.39+Math.cos(y*.2)*3)*Math.cos(y*.35)+Math.sin(x*.17+y*.14)*.8;
    const alpha=smoke ? (1-smooth(d+.09*cloud,.12,1))*(.68+.1*cloud+.13*r()) : Math.pow(Math.max(0,1-d),3);
    data.set([255,255,255,Math.round(255*alpha)],k);
  }
  const map=new T.DataTexture(data,n,n);map.needsUpdate=true;map.magFilter=map.minFilter=T.LinearFilter;
  return map;
}

// The three bounded instance streams cost at most three draws, regardless of how many walls burst.
class Debris {
  constructor(root) {
    const stream=(kind,n,g,m)=>{
      const mesh=new T.InstancedMesh(g,m,n);mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.frustumCulled=false;mesh.visible=false;root.add(mesh);
      return {kind,mesh,n,next:0,slots:Array.from({length:n},()=>({p:new V(),v:new V(),q:new T.Quaternion(),age:10,life:0}))};
    };
    this.stone=stream('stone',640,new T.DodecahedronGeometry(1),new T.MeshStandardMaterial({roughness:1}));
    this.spark=stream('spark',320,new T.OctahedronGeometry(1),new T.MeshBasicMaterial({...additive}));
    this.dust=stream('dust',112,new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:radial(true),
      transparent:true,opacity:.25,depthWrite:false,side:T.DoubleSide}));
    this.streams=[this.stone,this.spark,this.dust];
  }
  burst(e) {
    const {point,direction:d,broken,fracture}=e;
    const [cx,cy,cz,w,h,depth]=COVER[e.index];
    for (const s of this.streams) {
      const mist=s===this.dust,stone=s===this.stone;
      const count=broken ? (mist?32:stone?224:100) : fracture ? (mist?7:stone?37:24) : (mist?2:stone?7:10);
      for (let j=0;j<count;j++) {
        const a=s.slots[s.next++%s.n];a.age=0;
        a.p.copy(point);
        if (broken && j%4) a.p.set(cx+(r()-.5)*w,cy+(r()-.5)*h,cz+(r()-.5)*depth);
        else a.p.addScaledVector(d,-.08);
        const a0=r()*TAU,speed=(broken?3.8:1.5)+(mist?1.6:stone?5:10)*r();
        a.v.set(Math.sin(a0)*speed,.4+r()*speed,Math.cos(a0)*speed);
        a.v.addScaledVector(d,broken?2.4:-2);
        a.size=mist ? (.55+r()*.85)*(broken?2.15:1) : stone ? (.023+r()**2*(broken?.16:.09)) : .01+r()*.016;
        if (mist) {a.v.multiplyScalar(.31);a.v.y=.65+r()*1.4;}
        a.life=mist ? (broken?1.45:.45)+r()*.67 : stone ? (broken?2.2:.48)+r()*1.2 : .14+r()*.39;
        a.q.random();a.spin=r()*6;a.tint=mist ? 0x9e948a : stone ? [0x828789,0x53626d,0x303942,0xaca69e,0x716d68][j%5]
          : [0xffb559,0xff923d,0xffdf9c,e.source==='laser'?0x9bdfff:0xffcca1][j%4];
      }
    }
  }
  tick(dt,camera) {
    for (const s of this.streams) {
      let count=0;
      for (const a of s.slots) {
        if (a.age>=a.life) continue;
        a.age+=dt;const u=Math.min(1,a.age/a.life),fade=1-smooth(u,.55,1);
        if (s!==this.dust) a.v.y-=19*dt;
        a.p.addScaledVector(a.v,dt);
        if (a.p.y<a.size*.55 && s!==this.dust) {
          a.p.y=a.size*.55;a.v.y=Math.abs(a.v.y)*.37;a.v.x*=.68;a.v.z*=.68;a.spin*=.58;
        }
        obj.position.copy(a.p);color.setHex(a.tint);
        if (s===this.stone) {
          a.q.multiply(rot.setFromAxisAngle(Y,a.spin*dt*3));obj.quaternion.copy(a.q);
          obj.scale.set(1,.45,.7).multiplyScalar(a.size*fade);
        } else if (s===this.spark) {
          obj.quaternion.setFromUnitVectors(Y,v.copy(a.v).normalize());
          obj.scale.set(a.size,a.v.length()*.014,a.size).multiplyScalar(1-u);
        } else {
          obj.quaternion.copy(camera.quaternion);obj.rotateZ(a.spin+u*.55);
          obj.scale.setScalar(a.size*(.45+1.5*u)*(1-smooth(u,.65,1)));
          color.lerp(coldDust,u);
        }
        obj.updateMatrix();s.mesh.setMatrixAt(count,obj.matrix);s.mesh.setColorAt(count++,color);
      }
      s.mesh.count=count;s.mesh.visible=count>0;
      if (count) s.mesh.instanceMatrix.needsUpdate=s.mesh.instanceColor.needsUpdate=true;
    }
  }
}

const vertex=`
  attribute float strength;
  varying vec2 st; varying float power;
  void main(){ st=uv;power=strength;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }
`;
const fragment=`
  varying vec2 st; varying float power;uniform float time;uniform vec3 tint;
  void main(){
    float x=st.x,y=st.y*2.-1.;
    #ifdef BLADE
      float f=sin(3.141593*x);
      float d=abs(y+.025*sin(36.*x-time*22.));
      float edge=1.-smoothstep(.013,.08,d);
      float line=1.-smoothstep(.006,.033,abs(y+.36*f+.05*sin(17.*x+time*16.)));
      float mist=exp(-4.*d)*(.9+.1*sin(21.*x+time*45.));
      vec3 c=vec3(.91,1.,1.)*edge+tint*(mist*1.65+line*.83);
      gl_FragColor=vec4(c,power*smoothstep(0.,.18,f));
    #else
      float wave=sin(x*38.-time*23.);
      float k=pow(max(.001,1.-abs(y)),2.3);
      float w=abs(y-.035*wave);
      float core=1.-smoothstep(.08,.245,w);
      float helix=1.-smoothstep(.008,.065,abs(y-.54*wave));
      float spiral=1.-smoothstep(.01,.047,abs(y+.7*sin(26.*x-time*17.)));
      float pulse=.79+.16*sin(96.*x-time*58.)+.05*sin(time*35.);
      vec3 c=vec3(.95,.98,1.)*core*.96+tint*(k*1.6+helix*.82+spiral*.56)*pulse;
      gl_FragColor=vec4(c,power*(1.-smoothstep(.76,1.,abs(y))));
    #endif
  }
`;
class Strip {
  constructor(root,n,blade,enemy) {
    const g=new T.PlaneGeometry(1,1,n-1,1);
    this.n=n;this.pos=g.attributes.position;
    this.strength=new T.BufferAttribute(new Float32Array(2*n),1);g.setAttribute('strength',this.strength);
    this.time={value:0};
    const tint=enemy ? new V(1,.12,.19) : blade ? new V(.03,.9,1) : new V(.47,.24,1);
    this.mesh=new T.Mesh(g,new T.ShaderMaterial({...additive,side:T.DoubleSide,forceSinglePass:true,
      vertexShader:vertex,fragmentShader:fragment,uniforms:{tint:{value:tint},time:this.time},defines:blade?{BLADE:1}:{}}));
    this.mesh.frustumCulled=false;this.mesh.renderOrder=7;root.add(this.mesh);
  }
  set(i,p,axis,w,a) {
    this.pos.setXYZ(i,p.x+axis.x*w,p.y+axis.y*w,p.z+axis.z*w);
    this.pos.setXYZ(i+this.n,p.x-axis.x*w,p.y-axis.y*w,p.z-axis.z*w);
    this.strength.setX(i,a);this.strength.setX(i+this.n,a);
  }
  flush(age) {this.time.value=age;this.strength.needsUpdate=this.pos.needsUpdate=true;}
}

class Energy {
  constructor(world,enemy,glow) {
    this.enemy=enemy;this.blade=new Strip(world,SLASH.lanes,true,enemy);
    this.laser=new Strip(world,65,false,enemy);
    this.blade.mesh.visible=this.laser.mesh.visible=false;
    const tint=enemy?0xff4464:0x9972ff;
    this.group=new T.Group();world.add(this.group);this.group.visible=false;
    this.impact=new T.Sprite(new T.SpriteMaterial({...additive,map:glow,color:tint}));
    this.source=this.impact.clone();this.group.add(this.source,this.impact);
    this.rings=new T.InstancedMesh(new T.TorusGeometry(1,.014,5,48),new T.MeshBasicMaterial({...additive,color:tint}),6);
    this.rings.frustumCulled=false;this.group.add(this.rings);
    this.light=new T.PointLight(tint,0,10,2);world.add(this.light);
  }
  showSlash(a) {
    this.blade.mesh.visible=Boolean(a);if (!a) return;
    const dist=a.age*SLASH.speed,fade=1-smooth(dist,SLASH.range*.85,SLASH.range);
    const axis=side.crossVectors(a.right,a.direction).normalize();
    for (let i=0;i<a.lanes.length;i++) {
      const lane=a.lanes[i],t=2*i/(a.lanes.length-1)-1;
      const reach=Math.min(dist,lane.stop);
      v.copy(lane.from).addScaledVector(a.direction,Math.max(.01,reach-1.45*t*t));
      v.addScaledVector(axis,(.72*t+.36*t*t)*Math.min(1,dist/4));
      this.blade.set(i,v,axis,.12+1.06*(1-t*t),fade*(1-smooth(dist-lane.stop,0,1.5)));
    }
    this.blade.flush(a.age);
  }
  showLaser(a,camera,muzzle) {
    this.group.visible=this.laser.mesh.visible=Boolean(a?.end);
    this.light.intensity=0;if (!a?.end) return;
    const t=a.age,fade=.28+.72*smooth(t,0,.09)*(1-smooth(t,LASER.duration-.18,LASER.duration));
    if (this.enemy) {start.copy(a.origin);start.y-=.51;start.addScaledVector(a.direction,.55);}
    else start.copy(camera.position).lerp(muzzle,Math.min(1,Math.max(.12,a.end.distance*.68)));
    tip.copy(a.end.point);
    const length=start.distanceTo(tip);
    dir.subVectors(tip,start).normalize();
    side.crossVectors(dir,v.subVectors(camera.position,start));
    if (side.lengthSq()<1e-7) side.set(1,0,0).applyQuaternion(camera.quaternion);
    side.normalize();
    const width=s=>this.enemy ? .3+1.45*smooth(s,0,3) : Math.min(1.9,.13*Math.min(1,a.end.distance*.68)+.13*s);
    for (let i=0;i<65;i++) {
      const f=i/64,u=f*f;
      v.lerpVectors(start,tip,u);
      this.laser.set(i,v,side,width(length*u)*fade,fade);
    }
    this.laser.flush(t);
    this.source.position.copy(start);this.source.scale.setScalar((this.enemy?2.6:.67)*fade);
    this.impact.position.copy(tip).addScaledVector(dir,-.09);
    this.impact.scale.setScalar(Math.min(6,Math.max(.55,a.end.distance*.6))*fade*(1+.09*Math.sin(t*39)));
    this.light.position.copy(tip).addScaledVector(dir,-.95);this.light.intensity=fade*(47+7*Math.sin(37*t));
    obj.quaternion.setFromUnitVectors(Z,dir);
    for (let i=0;i<6;i++) {
      const u=((i+t*4)%6)/6;
      const s=u*Math.min(length,15);
      obj.position.copy(start).addScaledVector(dir,s);
      obj.scale.setScalar(width(s)*(.45+.23*Math.sin(u*3.14))*fade*(1-smooth(u,.72,1)));
      obj.updateMatrix();this.rings.setMatrixAt(i,obj.matrix);
    }
    this.rings.instanceMatrix.needsUpdate=true;
  }
}

export class CombatFX {
  constructor(world) {
    this.walls=COVER.map((box,i)=>new Fracture(world,box,i));
    this.debris=new Debris(world);
    const glow=radial();this.local=new Energy(world,false,glow);this.remote=new Energy(world,true,glow);
  }
  handle(e) {
    if (e.type==='cover-hit') {this.walls[e.index].split(e);this.debris.burst(e);}
    if (e.type==='cover-restore') this.walls[e.index].reset();
  }
  sync(sim,camera,muzzle,dt) {
    for (const wall of this.walls) wall.tick(dt,sim.cover[wall.index]);
    this.debris.tick(dt,camera);
    this.local.showSlash(sim.slash);this.local.showLaser(sim.laser,camera,muzzle);
    const id=sim.remotePlayers.keys().next().value;
    this.remote.showSlash(sim.slashes.get(id));this.remote.showLaser(sim.lasers.get(id),camera,null);
  }
}

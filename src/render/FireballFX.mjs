import * as T from '../../vendor/three.module.js';
import { FIREBALL as F } from '../config/fireball.mjs';
import { PAD } from '../config/arena.mjs';
import { ballPosition, flameReach } from '../simulation/Fireball.mjs';

const TAU = 2*Math.PI;
const { smoothstep } = T.MathUtils;

// Shared, seamless noise for the moving tongues and the bed of embers. No image downloads.
function noiseTexture() {
  const size=128, data=new Uint8Array(size*size);
  let seed=7283;
  for(let i=0;i<data.length;i++) {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    data[i]=seed>>>24;
  }
  const map=new T.DataTexture(data,size,size,T.RedFormat);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  return map;
}

const common = `
  uniform float time, fade, blast;
  uniform sampler2D grain;
  uniform vec3 rim;
  float noise(vec2 p){return texture2D(grain,p/128.).r;}
  float fbm(vec2 p){return noise(p)*.53+noise(p*2.16+5.3)*.31+noise(p*4.65)*.16;}
  vec3 heat(float t){
    vec3 c=mix(vec3(.55,.028,.004),vec3(1.,.29,.012),smoothstep(.05,.55,t));
    c=mix(c,vec3(1.,.82,.18),smoothstep(.49,.89,t));
    return mix(c,vec3(1.,.99,.79),smoothstep(.84,1.1,t));
  }
`;
const surfaceVertex = `
  varying vec2 v;
  void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
`;
const floorFragment = common+`
  varying vec2 v;
  uniform float ratio;
  void main(){
    float r=length(v), t=max(time,0.);
    float n=fbm(v*12.-vec2(t*1.2,t*.7));
    float veins=1.-smoothstep(.018,.09,abs(n-.54));
    float spread=mix(.18,1.,smoothstep(0.,.22,t));
    float edge=ratio*spread;
    float d=r+.068*(n-.5);
    float bed=1.-smoothstep(edge-.12,edge+.014,d);
    float ring=1.-smoothstep(.007,.029,abs(d-edge+.019));
    float wave=(1.-smoothstep(.007,.085,abs(r-sqrt(min(1.,t*2.8))))) * (1.-smoothstep(.13,.39,t));
    vec3 col=heat(.12+.65*veins+.28*n+blast*.46)*bed + rim*ring+vec3(1.,.89,.45)*wave;
    gl_FragColor=vec4(col,fade*min(1.,bed*(.58+.37*n)+ring+wave));
  }
`;

// Camera-facing quads in a single draw per layer, with independent phase and scale.
const sheetsVertex = `
  attribute vec4 anchor;
  attribute vec4 style;
  varying vec2 v;
  varying vec3 extra;
  void main(){
    vec4 mv=modelViewMatrix*vec4(anchor.xyz,1.);
    mv.xy+=position.xy*vec2(anchor.w,style.x);
    gl_Position=projectionMatrix*mv;
    v=uv;extra=style.yzw;
  }
`;
const flameFragment=common+`
  varying vec2 v;
  varying vec3 extra;
  void main(){
    float seed=extra.x,h=v.y;
    vec2 p=vec2(v.x*3.4+seed,h*4.2-time*(4.+fract(seed)*3.));
    float n=fbm(p);
    float drift=(noise(p*.37)-.5)*.66+sin(seed+time*5.+h*7.)*.11;
    float x=abs(v.x*2.-1.+h*drift);
    float h0=(1.-h)*.96-x*.92+1.05*(n-.46);
    float base=.075+.1*noise(vec2(v.x*2.+seed,seed+time*.7));
    float a=smoothstep(-.065,.20,h0)*smoothstep(.0,base,h)*(1.-smoothstep(.76,1.,h));
    a*=1.-smoothstep(.67,1.,abs(v.x*2.-1.));
    gl_FragColor=vec4(heat(h0+.05),a*fade*extra.y);
  }
`;
const glowFragment=common+`
  varying vec2 v;
  varying vec3 extra;
  void main(){
    vec2 q=v*2.-1.;
    float r=length(q);
    float tail=extra.z;
    float n=fbm(4.*q+vec2(extra.x-time*4.,time*6.));
    float body=1.-smoothstep(.24,.5,r+(n-.5)*.38);
    float halo=pow(max(0.,1.-r),2.);
    vec3 c=heat(1.-r*1.76+.66*n)*body*tail + vec3(1.,.21,.026)*halo;
    gl_FragColor=vec4(c,extra.y*fade);
  }
`;
const sparkFragment=`
  varying vec2 v;
  varying vec3 extra;
  void main(){
    float a=1.-smoothstep(.28,1.,length(v*2.-1.));
    gl_FragColor=vec4(1.,.33+.56*extra.z,.10+.21*extra.z,a*extra.y);
  }
`;

function shader(uniforms,vertexShader,fragmentShader,additive=false) {
  return new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,transparent:true,depthWrite:false,
    blending:additive ? T.AdditiveBlending : T.NormalBlending, toneMapped:false, side:T.FrontSide});
}

class Sheets {
  constructor(root,n,uniforms,fragment,order,additive) {
    const plane=new T.PlaneGeometry(1,1), geometry=new T.InstancedBufferGeometry();
    geometry.index=plane.index;geometry.setAttribute('position',plane.attributes.position);
    geometry.setAttribute('uv',plane.attributes.uv);
    this.anchor=new T.InstancedBufferAttribute(new Float32Array(n*4),4).setUsage(T.DynamicDrawUsage);
    this.style=new T.InstancedBufferAttribute(new Float32Array(n*4),4).setUsage(T.DynamicDrawUsage);
    geometry.setAttribute('anchor',this.anchor); geometry.setAttribute('style',this.style);
    this.mesh=new T.Mesh(geometry,shader(uniforms,sheetsVertex,fragment,additive));
    this.mesh.frustumCulled=false;this.mesh.renderOrder=order;
    root.add(this.mesh);
  }
  set(i,x,y,z,w,h,seed,opacity,brightness=1) {
    this.anchor.setXYZW(i,x,y,z,w);
    this.style.setXYZW(i,h,seed,opacity,brightness);
  }
  flush(count) {
    this.mesh.visible=count>0;this.mesh.geometry.instanceCount=count;
    this.anchor.needsUpdate=this.style.needsUpdate=true;
  }
}

// Keep one reusable set of effects per player. Lights stay in the graph at zero
// intensity between throws, so casting never changes the world's shader light count.
class FireEffect {
  constructor(parent,texture,enemy) {
    this.root=new T.Group();this.root.visible=false;parent.add(this.root);
    this.light=new T.PointLight(0xff630f,0,12,2);parent.add(this.light);
    this.uniforms={grain:{value:texture},time:{value:0},fade:{value:1},blast:{value:0},
      ratio:{value:F.burnRadius/F.blastRadius},rim:{value:enemy ? new T.Vector3(1,.025,.06) : new T.Vector3(1,.55,.07)}};
    this.ground=new T.Mesh(new T.CircleGeometry(1,128).rotateX(-Math.PI/2),
      shader(this.uniforms,surfaceVertex,floorFragment));
    this.ground.renderOrder=2;this.ground.frustumCulled=false;this.root.add(this.ground);
    this.flames=new Sheets(this.root,100,this.uniforms,flameFragment,4,false);
    this.glow=new Sheets(this.root,24,this.uniforms,glowFragment,5,true);
    this.sparks=new Sheets(this.root,90,this.uniforms,sparkFragment,6,true);
    this.particles=Array.from({length:90},(_,i)=>{
      const a=i*2.39996323;
      return {dx:Math.cos(a),dz:Math.sin(a),seed:(i*.618034)%1,phase:(i*.3371)%1};
    });
    this.sample={};
  }
  setup(cast) {
    this.cast=cast;this.revision=cast.revision;
    const p=cast.path.impact;
    this.level=p.y+.026;
    if (p.y===0 && Math.hypot(p.x-PAD.x,p.z-PAD.z)<PAD.radius+F.burnRadius) this.level+=PAD.height;
    this.ground.position.set(p.x,this.level,p.z);
    const {position,uv}=this.ground.geometry.attributes;
    for (let i=1;i<position.count;i++) {
      const a=(i-1)*TAU/(position.count-2), x=Math.cos(a), z=-Math.sin(a);
      const d=flameReach(cast.path,x,z,F.blastRadius);
      position.setXYZ(i,x*d,0,z*d);
      uv.setXY(i,.5+x*d/(2*F.blastRadius),.5-z*d/(2*F.blastRadius));
    }
    position.needsUpdate=uv.needsUpdate=true;
    for (let i=0;i<this.particles.length;i++) {
      const s=this.particles[i], limit=flameReach(cast.path,s.dx,s.dz);
      const r=F.burnRadius*Math.sqrt((i+.26)/this.particles.length);
      s.visible=r<limit;
      s.x=p.x+r*s.dx; s.z=p.z+r*s.dz; s.r=r; s.limit=limit;
    }
  }
  show(cast) {
    if (!cast) {
      this.root.visible=false;this.light.intensity=0;this.cast=null;
      return;
    }
    if (this.cast!==cast || this.revision!==cast.revision) this.setup(cast);
    this.root.visible=true;
    const t=cast.age-cast.path.flight;
    this.ground.visible=t>=0;
    this.uniforms.time.value=t;
    if (t<0) this.fly(cast);
    else this.burn(cast,t);
  }
  fly({age,path,position:p}) {
    this.uniforms.fade.value=1;
    this.light.position.copy(p);this.light.intensity=9;
    this.flames.flush(0);
    const scale=.34+.66*smoothstep(age,0,.135);
    let n=0;
    for(let i=19;i>=0;i--) {
      const f=i/20, u=age-f*.133;
      if (u<0) continue;
      const q=ballPosition(path,u,this.sample);
      const w=(1.52-f*1.27)*scale;
      this.glow.set(n++,q.x,q.y+Math.sin(age*37+i)*f*.067,q.z,w,w,i*9.17,
        (i===0?.95:.16)*(1-f),1-f);
    }
    this.glow.set(n++,p.x,p.y,p.z,3.3*scale,3.3*scale,0,.73,0);
    this.glow.flush(n);
    n=0;
    for (const s of this.particles) {
      const a=(age*3.8+s.phase)%1;
      if (age<a*.16 || n>=42) continue;
      const q=ballPosition(path,age-a*.16,this.sample);
      this.sparks.set(n++,q.x+s.dx*.62*a,q.y+s.dz*.52*a,q.z+s.dz*.5*a,.048,.058,s.seed,1-a,s.phase);
    }
    this.sparks.flush(n);
  }
  burn({path:{impact:p}},t) {
    const blast=1-smoothstep(t,.02,.48), fade=1-smoothstep(t,F.duration-.42,F.duration);
    this.uniforms.fade.value=fade;this.uniforms.blast.value=blast;
    this.light.position.set(p.x,this.level+1.25,p.z);
    this.light.intensity=fade*(44+blast*113+Math.sin(17*t)*3+Math.sin(28*t)*2);
    let i=0, k=0;
    for (const s of this.particles) {
      if (!s.visible) continue;
      const local=t-s.r*.042;
      if (local<0) continue;
      const edge=smoothstep(s.r/F.burnRadius,.68,1);
      const a=s.phase*TAU, h=(.94+s.seed*1.49+.32*Math.sin(t*7+a)+blast*2.3)*(.28+.72*smoothstep(local,0,.12))*(1-.5*edge);
      const w=(1.12+s.phase*.95)*(1-.35*edge);
      this.flames.set(i++,s.x,this.level+h*.49,s.z,w,h,97*s.seed,.91-.41*edge);
      const fly=(local*(.5+.52*s.seed)+s.phase)%1;
      const dy=t<.6 ? Math.max(0,t*(9+14*s.phase)-17*t*t) : .23+fly*(1.9+2*s.seed);
      const r=t<.6 ? Math.min(s.limit, t*(4+s.seed*9)) : s.r;
      this.sparks.set(k++,p.x+s.dx*r+Math.sin(a+fly*6)*.14,this.level+dy,p.z+s.dz*r,
        .033+s.phase*.04, .075+blast*.22,s.seed,fade*(1-fly*.82),s.phase);
    }
    this.flames.flush(i);this.sparks.flush(k);
    this.glow.set(0,p.x,this.level+.54,p.z,9.8,4.6,0,.38+.62*blast,0);
    this.glow.set(1,p.x,this.level+1.02,p.z,6.6,5.1,t,.62*blast,1);
    this.glow.flush(2);
  }
}

export class FireballFX {
  constructor(world) {
    const noise=noiseTexture();
    this.own=new FireEffect(world,noise,false);
    this.ownPool=[this.own,new FireEffect(world,noise,false),new FireEffect(world,noise,false),new FireEffect(world,noise,false)];
    this.enemy=new FireEffect(world,noise,true);
  }
  sync(casts) {
    const locals=[...casts.values()].filter(c=>c.owner==='self').sort((a,b)=>a.sequence-b.sequence);
    for(let i=0;i<this.ownPool.length;i++)this.ownPool[i].show(locals[i]||null);
    let remote;
    for (const cast of casts.values()) if (cast.owner!=='self') remote=cast;
    this.enemy.show(remote);
  }
}

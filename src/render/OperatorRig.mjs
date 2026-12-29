import * as T from '../../vendor/three.module.js';

const V = T.Vector3, Q = T.Quaternion, TAU = Math.PI * 2;
const { clamp, damp, smoothstep } = T.MathUtils;
const SIDES = [-1, 1];
const HIP = .515, SPINE = .62, ANKLE = .098;
const sideIndex = s => s < 0 ? 3 : 9;

// One immutable set of weights for the Tripo T-pose. Bake the *raw* +X front into
// +Z (actor space); neither the bind pose nor the loader's display matrix is animated.
export function prepareOperator(template) {
  const mesh = template.getObjectByProperty('isMesh', true);
  const geometry = mesh.geometry.clone().rotateY(-Math.PI/2);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const unit = 2.75 / (box.max.y-box.min.y);
  geometry.translate(0, -box.min.y, 0);
  const pos = geometry.attributes.position;
  const joints = new Uint16Array(pos.count*4), weights = new Float32Array(pos.count*4);
  for (let i=0; i<pos.count; ++i) {
    const x = Math.abs(pos.getX(i)), y = pos.getY(i), j = sideIndex(pos.getX(i));
    let b = 0, c = 1, t = smoothstep(y, .555, .65), mix = 1, anchor = 0;
    if (y < .56) {
      // Fade to pelvis at the inseam to avoid tearing either half of a triangle.
      mix = (1-smoothstep(y,.442,.561)) * smoothstep(x,.001,.027);
      if (y < .2) { b=j+1; c=j+2; t=1-smoothstep(y,.075,.126); }
      else { b=j; c=j+1; t=1-smoothstep(y,.268,.352); }
    } else if (x > .084 && y > .701 && y < .87) {
      mix = smoothstep(x,.084,.151) * smoothstep(y,.701,.752);
      anchor = 1;
      if (x > .257) { b=j+4; c=j+5; t=smoothstep(x,.29,.318); }
      else { b=j+3; c=j+4; t=smoothstep(x,.187,.239); }
    } else if (y > .805) {
      b=1; c=2; t=smoothstep(y,.821,.868);
    }
    joints.set([b,c,anchor,0],i*4);
    weights.set([(1-t)*mix,t*mix,1-mix,0],i*4);
  }
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(joints,4));
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
  const material = mesh.material.clone();
  // Preserve the authored red visor and cloth when the actor is in the backlit lane.
  material.emissiveMap = material.map;
  material.emissive.set(0xffe1cc);
  material.emissiveIntensity = .38;
  return {geometry, material, unit};
}

function bone(parent, name, x, y, z) {
  const b = new T.Bone(); b.name = name; b.position.set(x,y,z); parent.add(b); return b;
}

// Two-bone solve in the parent frame. The pole keeps the knees forward and the
// elbows down. Reuse scratch vectors; all operators have independent poses.
const along = new V(), bend = new V(), first = new V(), second = new V();
const inv = new Q(), end = new Q(), toe = new Q(), target = new V(), pole = new V();
function chain(a,b,c) {
  return {a,b,c,l1:b.position.length(),l2:c.position.length(),
    rest1:b.position.clone().normalize(), rest2:c.position.clone().normalize()};
}
function reach({a,b,c,l1,l2,rest1,rest2}, goal, hint, orientation) {
  along.subVectors(goal, a.position);
  const d = clamp(along.length(), Math.abs(l1-l2)+.0001, l1+l2-.0001);
  along.normalize();
  const f = (l1*l1-l2*l2+d*d) / (2*d);
  bend.copy(hint).addScaledVector(along,-hint.dot(along)).normalize();
  first.copy(along).multiplyScalar(f).addScaledVector(bend,Math.sqrt(Math.max(0,l1*l1-f*f)));
  second.copy(along).multiplyScalar(d).sub(first);
  a.quaternion.setFromUnitVectors(rest1, first.normalize());
  inv.copy(a.quaternion).invert();
  b.quaternion.setFromUnitVectors(rest2, second.normalize().applyQuaternion(inv));
  c.quaternion.multiplyQuaternions(a.quaternion, b.quaternion).invert().multiply(orientation);
}

const X = new V(1,0,0), Y = new V(0,1,0), rest = new V(), grasp = new V();
export class OperatorRig {
  constructor(asset, weapon, phase = 0) {
    this.root = new T.Group();
    this.root.userData.productionAsset = true;
    this.unit = asset.unit;
    this.phase = phase;
    this.blend = this.speed = this.time = this.reaction = this.recoil = 0;
    this.vx = this.vz = 0;
    this.legs = []; this.arms = [];
    const skin = new T.SkinnedMesh(asset.geometry,asset.material);
    skin.castShadow = skin.receiveShadow = true;
    skin.boundingSphere = new T.Sphere(new V(0,.5,0),.79);
    const hip = this.hip = bone(skin,'pelvis',0,HIP,0);
    const spine = this.spine = bone(hip,'chest',0,SPINE-HIP,0);
    this.head = bone(spine,'neck',0,.224,-.007);
    const palette = [hip,spine,this.head];
    for (const s of SIDES) {
      const name = s < 0 ? 'R' : 'L';
      const thigh = bone(hip,name+'.thigh',s*.063,0,.004);
      const knee = bone(thigh,name+'.shin',s*.012,.311-HIP,.004);
      const foot = bone(knee,name+'.boot',s*.012,ANKLE-.311,-.02);
      const shoulder = bone(spine,name+'.upperArm',s*.108,.17,-.023);
      const elbow = bone(shoulder,name+'.forearm',s*.106,-.008,-.005);
      const wrist = bone(elbow,name+'.glove',s*.091,-.002,.021);
      palette.push(thigh,knee,foot,shoulder,elbow,wrist);
      this.legs.push(chain(thigh,knee,foot));
      this.arms.push(chain(shoulder,elbow,wrist));
    }
    this.skin = skin;
    skin.bind(new T.Skeleton(palette));
    this.root.add(skin);
    this.root.scale.setScalar(asset.unit);
    this.carrier = new T.Group();
    this.carrier.name = 'carry';
    spine.add(this.carrier);
    this.carry(weapon);
    this.pose(0,0,0,0);
  }
  carry(weapon) {
    if (!weapon || this.weaponSource === weapon) return;
    this.weaponSource = weapon;
    this.carrier.clear();
    const copy = weapon.root.clone(true);
    copy.visible = true;
    copy.getObjectByName('muzzle')?.clear();
    const insert = copy.getObjectByName('magazine');
    insert.position.copy(weapon.socket); insert.rotation.set(0,0,0); insert.visible = true;
    copy.traverse(child => { if (child.isMesh) child.castShadow = true; });
    this.carrier.add(copy);
    this.pistol = weapon.root.name === 'Wraith';
  }
  pose(dt, dx, dz, facing) {
    const step = Math.hypot(dx,dz);
    // A respawn / snap is not a giant running stride.
    const jump = step > 1.9;
    const rate = dt > 0 && !jump ? 1/dt : 0;
    const cosine=Math.cos(facing), sine=Math.sin(facing);
    this.time += dt;
    this.vx = damp(this.vx,(dx*cosine-dz*sine)*rate,14,dt);
    this.vz = damp(this.vz,(dz*cosine+dx*sine)*rate,14,dt);
    this.speed = Math.hypot(this.vx,this.vz);
    this.blend = damp(this.blend, smoothstep(this.speed,.025,.36), 16,dt);
    const run = smoothstep(this.speed,1.3,6.2);
    const span = .082 + .105*run;
    if (!jump) this.phase = (this.phase + Math.min(step / (4*span*this.unit), 2.35*dt)) % 1;
    const gait = Math.sin(TAU*this.phase)*this.blend, bounce = gait*gait;
    const idle = Math.sin(this.time*2.2)*(1-this.blend);
    this.reaction *= Math.exp(-dt*9);
    this.recoil *= Math.exp(-dt*14);
    this.hip.position.set(.014*gait, HIP-.029-.017*run+.015*bounce+.002*idle,0);
    this.hip.rotation.y = .115*gait + .10*this.vx/(this.speed+.4);
    this.spine.rotation.set(.075+.10*run-.13*this.reaction+.009*idle,-this.hip.rotation.y-.065*gait,-.038*gait,'YXZ');
    this.head.rotation.set(-this.spine.rotation.x*.75,.06*gait,.024*gait);
    const w = this.carrier;
    w.scale.setScalar(this.pistol ? .57 : .38);
    w.position.set(-.009,.098+.005*gait,.141-.017*this.recoil);
    w.rotation.set(-.117+.13*this.recoil,Math.PI+.465,.055,'YXZ');
    const forward = this.vz/Math.max(.09,this.speed), across = this.vx/Math.max(.09,this.speed);
    for (let i=0;i<2;++i) {
      const s = SIDES[i];
      const p = (this.phase + i*.5)%1;
      const swing = p < .5 ? 0 : Math.sin(TAU*(p-.5));
      const stride = (p < .5 ? 1-4*p : -Math.cos(TAU*(p-.5)))*this.blend;
      const lift = swing*swing*this.blend;
      // The stance foot moves backwards at walking speed, the swing foot lifts clear.
      const fx = s*.095 + across*stride*Math.min(.067,span);
      const fz = -.012 + s*.025 + forward*stride*span;
      inv.copy(this.hip.quaternion).invert();
      target.set(fx,ANKLE+lift*(.064+.045*run),fz).sub(this.hip.position).applyQuaternion(inv);
      end.setFromAxisAngle(Y,.13*s).premultiply(inv);
      end.multiply(toe.setFromAxisAngle(X,.18*lift));
      reach(this.legs[i],target,pole.set(.22*s,0,1),end);
      // Both hands maintain the same low-ready grip while shoulders absorb motion.
      // Wrist is one palm behind the grip, expressed in the carrier's frame.
      if (this.pistol) target.set(-s*.035,-.09,s<0?.038:0);
      else if (s < 0) target.set(.012,-.168,.16);
      else target.set(-.029,-.109,-.16);
      target.multiplyScalar(w.scale.x).applyQuaternion(w.quaternion).add(w.position);
      grasp.set(-s*.59,s<0 ? .15 : .44,.86).normalize();
      end.setFromUnitVectors(rest.set(s,0,0),grasp);
      target.addScaledVector(grasp,-.051);
      reach(this.arms[i],target,pole.set(s*.85,-1,-.65),end);
    }
  }
  resetMotion() {
    this.vx = this.vz = this.speed = this.blend = this.reaction = this.recoil = 0;
  }
  dispose() {
    this.skin.skeleton.dispose();
    this.root.removeFromParent();
  }
}

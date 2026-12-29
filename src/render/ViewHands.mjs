import * as T from '../../vendor/three.module.js';

const V = T.Vector3;
const {smoothstep} = T.MathUtils;
const axis = new V(), direction = new V(), forward = new V(0,0,1);
const rotation = new T.Quaternion(), grip = new T.Vector3(), angles = new T.Euler();

// Cut a textured arm instance from the same suit. In the exported T pose fingers
// point along signed Z. Rebase at the cuff, bend the fingers and weight the wrist.
function extractArm(geo, side, material) {
  const index = geo.index.array, {position:p,normal,uv} = geo.attributes;
  const indices = [], mapping = new Map(), vertices = [], normals = [], texcoords = [], weights = [], joints = [];
  const keep = i => p.getZ(i)*side > .154 && p.getY(i) > .23;
  const v = new V();
  function vertex(i) {
    if (mapping.has(i)) return mapping.get(i);
    const id = mapping.size;
    mapping.set(i,id);
    const z = p.getZ(i)*side, dist = (z-.303)*1.91;
    const x = -side*(p.getX(i)+.03*(1-smoothstep(z,.18,.31)))*1.9;
    const y = (p.getY(i)-.29)*1.9;
    // The trigger hand wraps around the front of the sloped grip and returns
    // along the visible face. Keep the knuckle thickness instead of clipping it.
    const straight = side>0 ? .038 : .066, radius = side>0 ? .038 : .05;
    const distance = Math.max(0,dist-straight)*(side>0 ? 1.27 : 1);
    const curl = Math.min(Math.PI,distance/radius);
    const returning = Math.max(0,distance-Math.PI*radius);
    const cs = Math.cos(curl), sn = Math.sin(curl);
    const extension = Math.max(0,-dist-.085);
    const slope = side>0 ? .38*x*smoothstep(dist,0,.045) : 0;
    const arc = side>0 ? .060 : radius;
    vertices.push(x, (y+radius)*cs-radius, -Math.min(straight,dist)-(y+arc)*sn+returning+slope+2.4*extension);
    v.fromBufferAttribute(normal,i); v.x *= -side; v.z *= -side;
    normals.push(v.x,v.y*cs+v.z*sn,v.z*cs-v.y*sn);
    texcoords.push(uv.getX(i),uv.getY(i));
    const hand = smoothstep(dist,-.062,.022);
    joints.push(0,1,0,0); weights.push(1-hand,hand,0,0);
    return id;
  }
  for (let i=0; i<index.length; i+=3) {
    const a=index[i], b=index[i+1], c=index[i+2];
    if (keep(a) && keep(b) && keep(c)) indices.push(vertex(a),vertex(b),vertex(c));
  }
  if (indices.length < 120) throw new Error('Missing operator glove geometry');
  const piece = new T.BufferGeometry();
  piece.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  piece.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  piece.setAttribute('uv',new T.Float32BufferAttribute(texcoords,2));
  piece.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
  piece.setAttribute('skinIndex',new T.Uint16BufferAttribute(joints,4));
  piece.setIndex(indices);
  const skin = new T.SkinnedMesh(piece,material);
  const sleeve = new T.Bone(), hand = new T.Bone();
  skin.name = side<0 ? 'support-arm' : 'trigger-arm';
  skin.add(sleeve,hand);
  skin.bind(new T.Skeleton([sleeve,hand]));
  skin.frustumCulled = false;
  return {skin, sleeve, hand, side};
}

function place(arm, pivot, position, pitch, yaw, roll, fit) {
  const {skin, sleeve, hand, side} = arm;
  skin.position.copy(position).applyQuaternion(pivot.quaternion).add(pivot.position);
  hand.quaternion.setFromEuler(angles.set(pitch,yaw,roll,'YXZ')).premultiply(pivot.quaternion);
  // Elbow stays below the frame even while the magazine well comes up.
  direction.set(side*(side<0?.21:.56)*fit,-.76,-.12).sub(skin.position).normalize();
  axis.copy(forward).applyQuaternion(hand.quaternion);
  sleeve.quaternion.copy(hand.quaternion).premultiply(rotation.setFromUnitVectors(axis,direction));
}

export class ViewHands {
  constructor(template) {
    const source=template.getObjectByProperty('isMesh',true);
    const material=source.material.clone();
    material.emissiveMap=material.map;
    material.emissive.set(0x5a828c);
    material.emissiveIntensity=.19;
    this.left=extractArm(source.geometry,-1,material);
    this.right=extractArm(source.geometry,1,material);
  }
  attach(scene) { scene.add(this.left.skin,this.right.skin); }
  update(pivot, gun, sidearm, transfer, fit) {
    const t = transfer;
    this.right.skin.scale.setScalar(sidearm ? .83 : 1);
    if(sidearm) grip.set(.034,-.091,.095);
    else grip.set(.036,-.15,.226);
    place(this.right,pivot,grip,.005,.015,-1.55,fit);
    // Follow the actual magazine, not a second animation clock.
    const m = gun.magazine.position;
    if(sidearm) grip.set(-.034,-.08,.088);
    else grip.set(-.047,-.066,-.183);
    grip.x += (m.x-(sidearm ? .029 : .042)-grip.x)*t - .033*Math.sin(t*Math.PI);
    grip.y += (m.y+(sidearm ? .022 : -.092)-grip.y)*t - .057*Math.sin(t*Math.PI);
    grip.z += (m.z+(sidearm ? .068 : .049)-grip.z)*t;
    place(this.left,pivot,grip,.11-.13*t,-.07-.09*t,1.12+.43*t,fit);
  }
}

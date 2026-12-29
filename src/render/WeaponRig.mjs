import * as T from '../../vendor/three.module.js';
import { reloadProgress } from '../config/assets.mjs';
import { ViewHands } from './ViewHands.mjs';

const V = T.Vector3;
const Y = new V(0, 1, 0);
const PI = Math.PI;
const ramp = (p, from, to) => T.MathUtils.smoothstep(p, from, to);
const pulse = (p, start, peak, finish) => ramp(p,start,peak) - ramp(p,peak,finish);

// Model space for every gun: origin on the bore over the receiver, muzzle -Z, up +Y.
// The exported showcase matrix is deliberately not part of the first-person grip.
function assembly(name, tip, socket) {
  const root = new T.Group(), muzzle = new T.Object3D(), magazine = new T.Group();
  root.name = name;
  muzzle.name = 'muzzle';
  muzzle.position.copy(tip);
  magazine.name = 'magazine';
  magazine.position.copy(socket);
  root.add(muzzle, magazine);
  return { root, muzzle, magazine, socket };
}

function part(parent, geometry, material, x, y, z) {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

// A bevelled outline in the side plane. Used for the inside of the mag well and sidearm.
function shell(parent, material, width, outline, bevel = .0025) {
  const shape = new T.Shape(outline.map(([z, y]) => new T.Vector2(-z, y)));
  const geo = new T.ExtrudeGeometry(shape, {
    depth: width, bevelEnabled: true, bevelSegments: 2, bevelThickness: bevel, bevelSize: bevel,
  });
  geo.translate(0, 0, -width / 2).rotateY(PI / 2);
  return part(parent, geo, material, 0, 0, 0);
}

// Split the original textured triangles, not a second magazine over the original one.
// Keep normals, tangent w, UVs and all the original vertex buffers shared.
function subset(source, indices) {
  const g = new T.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) g.setAttribute(name, attribute);
  g.setIndex(indices);
  return g;
}

export function vanguard(template) {
  const source = template.getObjectByProperty('isMesh', true);
  if (!source) throw new Error('Vanguard: missing mesh');
  const geo = source.geometry, p = geo.attributes.position;
  geo.computeBoundingBox();
  const tip = geo.boundingBox.max.z;
  let x = 0, y = 0, count = 0;
  for (let i = 0; i < p.count; i++) {
    if (p.getZ(i) < tip - .013) continue;
    x += p.getX(i); y += p.getY(i); count++;
  }
  x /= count; y /= count;
  const body = [], mag = [], index = geo.index?.array;
  const triangles = index?.length ?? p.count;
  for (let i = 0; i < triangles; i += 3) {
    const a = index?.[i] ?? i, b = index?.[i+1] ?? i+1, c = index?.[i+2] ?? i+2;
    const cy = (p.getY(a) + p.getY(b) + p.getY(c)) / 3;
    const cz = (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3;
    const isMag = cz > -.045 && cz < .175 && cy < -.055 + .115 * cz;
    (isMag ? mag : body).push(a, b, c);
  }
  if (!body.length || !mag.length || !Number.isFinite(y)) throw new Error('Vanguard: check socket profile');
  const gun = assembly('Vanguard', new V(0, 0, -tip), new V(x, -.049-y, -.048));
  const q = new T.Quaternion().setFromAxisAngle(Y, PI);
  const finish = source.material.clone();
  finish.emissiveMap = finish.map;
  finish.emissive.set(0xd8f1ff);
  finish.emissiveIntensity = .245;
  const fixed = part(gun.root, subset(geo, body), finish, x, -y, 0);
  const insert = part(gun.magazine, subset(geo, mag), finish, 0, .049, .048);
  fixed.name = 'receiver'; insert.name = 'magazine-shell';
  fixed.quaternion.copy(q); insert.quaternion.copy(q);
  const inside = new T.MeshStandardMaterial({color:0x15212b, roughness:.51, metalness:.45});
  const well = shell(gun.root, inside, .054, [[-.105,.013],[.023,-.003],[.021,-.014],[-.105,.001]], .001);
  well.position.copy(gun.socket); well.position.z = 0;
  shell(gun.magazine, inside, .045, [[-.053,.043],[.045,.03],[.052,-.014],[-.054,-.005]],.001);
  const rim = new T.MeshStandardMaterial({color:0x596576,roughness:.32,metalness:.66});
  for (const sign of [-1,1]) {
    const lip = part(gun.magazine,new T.BoxGeometry(.005,.012,.095),rim,sign*.022,.039,-.004);
    lip.rotation.x=.125;
  }
  const top = part(gun.magazine,new T.BoxGeometry(.028,.005,.076),inside,0,.039,-.005);
  top.rotation.x=.125;
  gun.root.userData.productionAsset = true;
  return gun;
}

// The project has no Wraith GLB. Give slot 2 its own compact silhouette and insert.
export function sidearm(map = null) {
  const gun = assembly('Wraith', new V(0,0,-.182), new V(0,-.15,.041));
  const metal = new T.MeshStandardMaterial({color:0x657583, metalness:.62, roughness:.34});
  const rubber = new T.MeshStandardMaterial({color:0x1a252e, roughness:.78});
  const slide = new T.MeshStandardMaterial({map, color:map ? 0xbbcbd8 : 0x384957, roughness:.37, metalness:.45});
  const pip = new T.MeshBasicMaterial({color:0x64ffef, toneMapped:false});
  shell(gun.root, slide, .045, [[-.156,.02],[-.148,.029],[.079,.029],[.086,.017],[.086,-.013],[-.15,-.016]]);
  shell(gun.root, rubber, .04, [[-.141,-.016],[.081,-.014],[.064,-.043],[.083,-.151],[.018,-.151],[-.003,-.039],[-.128,-.039]]);
  shell(gun.root, metal, .023, [[-.076,-.038],[-.061,-.065],[.008,-.065],[.01,-.072],[-.066,-.072],[-.085,-.038]],.001);
  shell(gun.root, rubber, .009, [[-.029,-.038],[-.021,-.038],[-.025,-.052],[-.032,-.061],[-.037,-.061],[-.03,-.05]],.001);
  shell(gun.root, metal, .042, [[-.13,-.017],[-.038,-.016],[-.052,-.028],[-.128,-.033]],.001);
  shell(gun.magazine, metal, .035, [[-.028,.106],[.018,.106],[.039,-.003],[-.013,-.003]]);
  part(gun.magazine, new T.BoxGeometry(.048,.012,.075),rubber,0,-.006,.01);
  for(const sign of [-1,1]) {
    const pad=shell(gun.root,slide,.003,[[.012,-.052],[.053,-.05],[.074,-.137],[.031,-.135]],.001);
    pad.position.x=.022*sign;
    for(let i=0;i<6;i++) part(gun.root,new T.BoxGeometry(.003,.003,.034),rubber,sign*.025,-.073-i*.01,.038+i*.002).rotation.x=-.22;
    part(gun.magazine,new T.BoxGeometry(.002,.067,.003),pip,.018*sign,.045,.004).rotation.x=-.2;
  }
  part(gun.root, new T.CylinderGeometry(.016,.016,.034,24), metal,0,0,-.165).rotation.x=PI/2;
  part(gun.root, new T.CylinderGeometry(.010,.010,.002,20), rubber,0,0,-.182).rotation.x=PI/2;
  for (const sign of [-1,1]) {
    for(let i=0;i<7;i++) part(gun.root,new T.BoxGeometry(.002,.029,.004),rubber,sign*.025,.006,.021+i*.008).rotation.x=.23;
    part(gun.root,new T.BoxGeometry(.012,.012,.02),rubber,sign*.014,.036,.063);
    part(gun.root,new T.BoxGeometry(.005,.004,.002),pip,sign*.014,.036,.074);
  }
  part(gun.root,new T.BoxGeometry(.006,.011,.011),pip,0,.035,-.123);
  return gun;
}

export function backupRifle(map = null) {
  const gun = assembly('Vanguard-backup', new V(0,0,-.49), new V(0,-.111,-.038));
  const steel = new T.MeshStandardMaterial({color:0x435761, metalness:.5, roughness:.47, map});
  const grip = new T.MeshStandardMaterial({color:0x172631, roughness:.62});
  shell(gun.root,steel,.071,[[-.394,.041],[.175,.041],[.22,.015],[.21,-.049],[.093,-.09],[.072,-.11],[-.104,-.11],[-.125,-.057],[-.39,-.049]]);
  shell(gun.root,grip,.063,[[.12,-.07],[.2,-.055],[.265,-.187],[.187,-.2]]);
  shell(gun.magazine,grip,.052,[[-.056,.018],[.055,.018],[.018,-.17],[-.084,-.16]]);
  part(gun.root,new T.CylinderGeometry(.023,.023,.122,16),grip,0,0,-.429).rotation.x=PI/2;
  part(gun.root,new T.BoxGeometry(.063,.065,.109),grip,0,.074,0);
  return gun;
}

export function knife() {
  const gun=assembly('Knife',new V(0,.02,-.62),new V(0,0,0));
  const steel=new T.MeshStandardMaterial({color:0xb8d1d8,metalness:.82,roughness:.22});
  const dark=new T.MeshStandardMaterial({color:0x19252d,metalness:.2,roughness:.72});
  const blade=part(gun.root,new T.BoxGeometry(.055,.16,.62),steel,0,.02,-.28);blade.rotation.x=-.09;
  part(gun.root,new T.BoxGeometry(.12,.12,.3),dark,0,-.06,.12).rotation.x=.07;
  for(let i=0;i<3;i++)part(gun.root,new T.BoxGeometry(.13,.014,.025),steel,0,-.11+i*.045,.13);
  return gun;
}

// Render last, with the same projection and no world depth. Keeps the barrel visible near walls.
export class ViewWeapon {
  constructor(map) {
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(78, 1, .018, 4);
    this.pivot = new T.Group();
    this.scene.add(this.pivot, new T.HemisphereLight(0xe9f6ff, 0x718baa, 1.45));
    const key = new T.DirectionalLight(0xffecd4, 2.45);
    key.position.set(-2, 3, 2);
    const edge = new T.DirectionalLight(0x65ddff, 3.1);
    edge.position.set(1.4, 2, -3);
    this.scene.add(key, edge);
    this.guns = { vanguard: backupRifle(map), wraith: sidearm(map), knife:knife() };
    this.pivot.add(this.guns.vanguard.root, this.guns.wraith.root, this.guns.knife.root);
    this.flash = new T.PointLight(0xffb359, 0, .8, 1.5);
    this.flame = new T.Mesh(new T.OctahedronGeometry(.037), new T.MeshBasicMaterial({
      color:0xffdc92, transparent:true, blending:T.AdditiveBlending, depthWrite:false, toneMapped:false,
    }));
    this.flame.position.z = -.048;
    this.flame.scale.z = 2.2;
    this.kick = this.flashTime = this.walk = this.clock = this.stride = this.meleeTime = 0;
    this.castTime = 0;
    this.select('vanguard');
    this.flame.visible = false;
  }
  installRifle(template) {
    const next = vanguard(template);
    const previous = this.guns.vanguard;
    this.pivot.remove(previous.root);
    this.guns.vanguard = next;
    this.pivot.add(next.root);
    this.select(this.slot);
  }
  installHands(template) {
    this.hands = new ViewHands(template);
    this.hands.attach(this.scene);
  }
  select(slot) {
    this.slot = slot;
    this.gun = this.guns[slot];
    for (const model of Object.values(this.guns)) model.root.visible = model === this.gun;
    this.gun.muzzle.add(this.flash, this.flame);
    this.flashTime = this.kick = 0;
    this.flash.intensity = 0;
    this.flame.visible = false;
  }
  cast() { this.castTime=.32; }
  melee(heavy=false) { this.meleeTime=heavy?.42:.25;this.kick=heavy?1.25:.65; }
  fire() {
    this.kick = 1;
    this.flashTime = .048;
    this.flash.intensity = .55;
    this.flame.rotation.z += 1.37;
    this.flame.visible = true;
    this.flame.material.opacity = 1;
  }
  update(local, dt, aspect) {
    if (aspect !== this.camera.aspect) {
      this.camera.aspect = aspect; this.camera.updateProjectionMatrix();
    }
    if (local.weaponId && this.slot !== local.weaponId) this.select(local.weaponId);
    const side = this.slot === 'wraith',knifeMode=this.slot==='knife';
    const fit = T.MathUtils.clamp(aspect / 1.36, .42, 1);
    this.clock += dt;
    this.castTime=Math.max(0,this.castTime-dt);
    this.kick *= Math.exp(-dt * 17);
    this.meleeTime=Math.max(0,this.meleeTime-dt);
    this.flashTime = Math.max(0, this.flashTime - dt);
    this.flame.visible = this.flashTime > 0;
    this.flame.material.opacity = this.flashTime / .048;
    this.flash.intensity = .55 * this.flame.material.opacity;
    const speed = local.onGround === false ? 0 : local.moveSpeed || 0;
    this.walk = T.MathUtils.damp(this.walk, Math.min(1.3, speed/6.2), 14, dt);
    this.stride += speed * dt * 1.81;
    const bob = Math.sin(2*this.stride)*this.walk*.006 + Math.sin(this.clock*1.8)*.0016;
    const swing = Math.cos(this.stride)*this.walk*.009;
    const p = reloadProgress(local.reload);
    const present = ramp(p,.015,.235)-ramp(p,.753,1);
    const transfer = ramp(p,.052,.202)-ramp(p,.768,.953);
    const pull = ramp(p,.202,.368)-ramp(p,.573,.744);
    const away = ramp(p,.351,.463)-ramp(p,.502,.606);
    const seat = pulse(p,.7,.75,.809);
    const settle = pulse(p,.887,.955,1);
    const dip = pulse(p,0,.055,.16);
    const {magazine,socket} = this.gun;
    magazine.position.copy(socket);
    // Clear the socket first, then sweep left. The hand returns from below frame.
    const sweep = p < .48 ? 1 : .48;
    magazine.position.x -= (.028*pull + .102*away)*sweep;
    magazine.position.y -= pull*.164 + away*(side ? .43 : .65) - seat*.009;
    magazine.position.z -= pull*(side ? .026 : .054) + away*.051;
    magazine.rotation.set(-pull*.065,pull*.083,pull*(p < .48 ? -.14 : .09));
    magazine.visible = p<.459 || p>.502;
    this.pivot.position.set(((side ? .137 : .246)+present*(side ? .038 : .077))*fit + swing,
      (side ? -.158 : -.235) + bob + present*(side ? .122 : .16) - .019*dip + .015*seat - .009*settle,
      (side ? -.356 : -.519) + this.kick * .039 - present*(side ? .222 : .158));
    this.pivot.rotation.set((side ? .113 : .183) + this.kick*(side ? .095 : .042) + .03*present + .038*seat - .026*settle,
      ((side ? .20 : .189) + present*(side ? .47 : .343))*fit,
      -.038 - swing*1.7 - present*(side ? .225 : .493) + .052*seat, 'YXZ');
    if (this.castTime>0 && !local.reload) {
      const cast=pulse(.32-this.castTime,0,.068,.32);
      this.pivot.position.y-=.065*cast;
      this.pivot.rotation.z-=.16*cast;
      this.pivot.rotation.x-=.10*cast;
    }
    this.hands?.update(this.pivot, this.gun, side, transfer, fit);
    if(knifeMode && this.meleeTime>0){const swing=1-this.meleeTime/(this.meleeTime>0.3?.42:.25);this.pivot.rotation.z-=Math.sin(Math.min(1,swing)*Math.PI)*(.75+(this.meleeTime>.3?.35:0));this.pivot.rotation.y-=Math.sin(Math.min(1,swing)*Math.PI)*.35;}
  }
  muzzlePosition(camera) {
    return camera.localToWorld(this.gun.muzzle.getWorldPosition(new V()));
  }
  draw(renderer) {
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }
}

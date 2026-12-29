import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../vendor/three.module.js';
import { ASSET_MANIFEST, EYE_HEIGHT, RELOAD_SECONDS } from '../src/config/assets.mjs';
import { GameSimulation } from '../src/simulation/GameSimulation.mjs';
import { OperatorRig, prepareOperator } from '../src/render/OperatorRig.mjs';
import { ViewWeapon } from '../src/render/WeaponRig.mjs';
import { Controls } from '../src/input/Controls.mjs';

// Read only the geometry of the two single-primitive GLBs; no browser, GPU or image codec required.
function fixture({source}) {
  const bytes = readFileSync(new URL('../'+source,import.meta.url));
  const n = bytes.readUInt32LE(12), json = JSON.parse(bytes.toString('utf8',20,20+n));
  const prim=json.meshes[0].primitives[0];
  function attribute(index) {
    const a=json.accessors[index], view=json.bufferViews[a.bufferView];
    const size = {SCALAR:1,VEC2:2,VEC3:3}[a.type];
    const Type = {5126:Float32Array,5125:Uint32Array,5123:Uint16Array}[a.componentType];
    assert.ok(!view.byteStride || view.byteStride===size*Type.BYTES_PER_ELEMENT);
    const start=bytes.byteOffset+28+n+(view.byteOffset||0)+(a.byteOffset||0);
    return new T.BufferAttribute(new Type(bytes.buffer,start,size*a.count),size);
  }
  const g = new T.BufferGeometry().setIndex(attribute(prim.indices));
  for(const [id,name] of Object.entries({POSITION:'position',NORMAL:'normal',TEXCOORD_0:'uv'})) {
    g.setAttribute(name,attribute(prim.attributes[id]));
  }
  const m = new T.Mesh(g,new T.MeshStandardMaterial());
  m.applyMatrix4(new T.Matrix4().fromArray(json.nodes[0].matrix));
  return new T.Group().add(m);
}

const V = T.Vector3, rifle=fixture(ASSET_MANIFEST.weapons.vanguard), suit=fixture(ASSET_MANIFEST.characters.operator);
const world = () => { const s=new GameSimulation({});s.start('pose-test');return s; };
const input = (extra={}) => ({look:{dx:0,dy:0}, ...extra});
const near = (x,y,t=1e-6) => assert.ok(Math.abs(x-y)<t,`${x} vs ${y}`);

test('movement, aim and ray origin agree with the real YXZ camera through 360 degrees',()=>{
  const c=new T.PerspectiveCamera();
  for(let i=0;i<16;i++) for (const [moveForward,moveRight] of [[1,0],[-1,0],[0,1],[0,-1],[1,1]]) {
    const s=world();s.local.yaw=i*Math.PI/8;s.local.pitch=.28;
    c.rotation.set(s.local.pitch,s.local.yaw,0,'YXZ');
    const facing=c.getWorldDirection(new V());
    const right=new V(1,0,0).applyQuaternion(c.quaternion);
    const expected=facing.clone().setY(0).normalize().multiplyScalar(moveForward).addScaledVector(right,moveRight).normalize();
    const events=s.update(.05,input({moveForward,moveRight,fire:true}));
    const {shot}=events.find(e=>e.type==='shot');
    near(new V(s.local.position.x,0,s.local.position.z-18).distanceTo(expected.multiplyScalar(.31)),0);
    near(facing.distanceTo(shot.direction),0); near(shot.origin.y,s.local.position.y+EYE_HEIGHT);
  }
});

test('rifle faces forward and bore anchor, barrel mesh and view projection agree',()=>{
  const w=new ViewWeapon(); w.installRifle(rifle);
  const body=w.gun.root.getObjectByName('receiver');
  assert.equal(body.geometry.index.count+w.gun.magazine.children[0].geometry.index.count,rifle.children[0].geometry.index.count);
  const camera=new T.PerspectiveCamera(78,1,.05,140);
  camera.position.set(5,2.45,-3);camera.rotation.set(.25,1.32,0,'YXZ');
  for (const aspect of [493/709,4/3,16/9,21/9]) {
    camera.aspect=aspect;camera.updateProjectionMatrix();
    w.update({weaponId:'vanguard',reload:0},1/60,aspect);
    const tip=w.gun.muzzle.getWorldPosition(new V()), butt=body.localToWorld(new V(0,.08,-.47));
    assert.ok(tip.z<butt.z-.85);
    near(tip.distanceTo(body.localToWorld(new V(.002,.082,.49))),0,.009);
    const ndc=w.muzzlePosition(camera).project(camera);
    assert.ok(ndc.x>.02 && ndc.x<.25 && ndc.y<-.07 && ndc.y>-.35);
  }
});

for(const slot of ['vanguard','wraith']) test(`${slot}: draw, detach, reseat, settle, and account once`,()=>{
  const w=new ViewWeapon();w.installRifle(rifle);w.installHands(suit);
  const s=world();s.local.weaponId=slot;
  const mag=s.inventory[slot], max=mag.ammo, original=mag.reserve;
  assert.ok(!s.update(.02,input({reload:true})).length);
  s.update(.02,input({fire:true})); assert.equal(mag.ammo,max-1);
  const all=[];let maxTravel=0;
  for(let k=0;k<118;k++) {
    const events=s.update(.01,input({reload:k===0,fire:k>0,weapon1:k===9,weapon2:k===21}));
    all.push(...events.map(e=>e.type));w.update(s.local,.01,16/9);
    const delta=w.gun.magazine.position.distanceTo(w.gun.socket);
    maxTravel=Math.max(maxTravel,delta);
    if(k===36 || k===60 || k===70) {
      assert.ok(delta>.12 && w.gun.magazine.visible);
      const hand=w.hands.left.skin.position;
      const insert=w.gun.magazine.getWorldPosition(new V());
      assert.ok(hand.distanceTo(insert)<.15);
      const center=w.gun.magazine.localToWorld(new V(0,slot==='vanguard'?-.07:.05,0)).project(w.camera);
      if(k===60) assert.ok(center.y < -1,'empty insert should clear the bottom edge');
      else assert.ok(Math.abs(center.x)<.8 && center.y>-.85 && center.y<0,'insert should be visible');
    }
    if(k<117)assert.equal(mag.ammo,max-1);
    assert.equal(s.local.weaponId,slot);
  }
  assert.deepEqual(all,['reload-start','reload-finish']);assert.ok(maxTravel>.45);
  assert.equal(mag.ammo,max);assert.equal(mag.reserve,original-1);
  near(w.gun.magazine.position.distanceTo(w.gun.socket),0);
  assert.ok(w.gun.magazine.visible && !w.flame.visible);
  assert.ok(s.update(.01,input({fire:true})).some(e=>e.type==='shot'));
});

test('aim point stays clear of view model, including hands during reload',()=>{
  const w = new ViewWeapon(), ray = new T.Raycaster();
  w.installRifle(rifle);w.installHands(suit);
  for (const aspect of [493/709,4/3,16/9,21/9]) for(const weaponId of ['vanguard','wraith']) {
    for (let step=0;step<=60;step++) {
      w.update({weaponId,reload:RELOAD_SECONDS*(1-step/60)},.02,aspect);
      w.scene.updateMatrixWorld(true);
      ray.setFromCamera({x:0,y:0},w.camera);
      const hits=ray.intersectObjects([w.gun.root,w.hands.left.skin,w.hands.right.skin],true);
      assert.ok(!hits.some(hit=>hit.object.visible),`${weaponId}, aspect ${aspect}, sample ${step}`);
    }
  }
});

test('empty magazine auto-reloads only with reserve; respawn cancels the animation',()=>{
  const s=world(), m=s.inventory.vanguard;m.ammo=1;m.reserve=3;
  const fire=()=>s.update(.02,input({fire:true}));
  assert.ok(fire().some(e=>e.type==='reload-start'));near(s.local.reload,RELOAD_SECONDS);
  s.update(RELOAD_SECONDS+.01,input());assert.deepEqual(m,{ammo:3,reserve:0});
  m.ammo=0;assert.equal(fire().length,0);near(s.local.reload,0);
  m.reserve=1;fire();s.respawn([]);near(s.local.reload,0);assert.equal(m.reserve,1);
});

test('real skinned boot vertices alternate, plant at rest, independent skeletons, frame-rate invariant',()=>{
  const asset=prepareOperator(suit), w=new ViewWeapon();w.installRifle(rifle);
  const a=new OperatorRig(asset,w.gun), b=new OperatorRig(asset,w.gun);
  assert.notEqual(a.skin.skeleton,b.skin.skeleton); assert.equal(a.skin.geometry,b.skin.geometry);
  const {position:p, skinWeight:weights}=asset.geometry.attributes, v=new V();
  for(let i=0;i<p.count;i++) near(weights.getX(i)+weights.getY(i)+weights.getZ(i)+weights.getW(i),1);
  function feet(phase) {
    a.phase=phase;a.pose(0,0,0,0);a.root.updateMatrixWorld(true);a.skin.skeleton.update();
    const lo=[Infinity,Infinity];
    for(let i=0;i<p.count;i++) {
      a.skin.getVertexPosition(i,v);assert.ok(Number.isFinite(v.length()) && Math.abs(v.x)*a.unit<.79);
      const slot=+(p.getX(i)>0);if(p.getY(i)<.15)lo[slot]=Math.min(lo[slot],v.y*a.unit);
    }
    return lo;
  }
  for(let i=0;i<60;i++)a.pose(1/60,.01,0,0);
  for(let i=0;i<144;i++)b.pose(1/144,.6/144,0,0);
  near(a.phase,b.phase);
  const l=feet(.25),r=feet(.75);
  near(l[0],0,.02);near(r[1],0,.02);assert.ok(l[1]>.1 && r[0]>.1);
  for(let i=0;i<60;i++)a.pose(1/60,0,0,0);
  for (const y of feet(.25))near(y,0,.02);
});

test('a short R tap survives one frame and releasing a held mouse does not refire',()=>{
  const windowStub=new EventTarget(), documentStub=new EventTarget(), canvas=new EventTarget();
  globalThis.window=windowStub;globalThis.document=documentStub;
  const controls=new Controls(canvas);
  try {
    controls._onKeyDown({code:'KeyR'});controls._onKeyUp({code:'KeyR'});
    assert.ok(controls.sample().reload);assert.ok(!controls.sample().reload);
    const button={target:canvas,button:0};
    controls._onPointerDown(button);controls._onMouseDown(button);
    assert.ok(controls.sample().fire && controls.sample().fire);
    controls._onPointerUp(button);controls._onMouseUp(button);controls._onCanvasClick(button);
    assert.ok(!controls.sample().fire);
  } finally { controls.dispose();delete globalThis.document;delete globalThis.window; }
});

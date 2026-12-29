import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three.module.js';
import { Controls } from '../src/input/Controls.mjs';
import { Hud } from '../src/ui/Hud.mjs';
import { GameSimulation } from '../src/simulation/GameSimulation.mjs';
import { FIREBALL as F } from '../src/config/fireball.mjs';
import { WALL_INNER } from '../src/config/arena.mjs';
import { ballPosition, inFire, trajectory, makeCast, advanceCast, readCast } from '../src/simulation/Fireball.mjs';
import { FireballFX } from '../src/render/FireballFX.mjs';

const pose=(yaw=0,pitch=0,x=0,z=18)=>({position:{x,y:1,z},yaw,pitch});
const input=(cast=false)=>({look:{dx:0,dy:0},cast});
function game(id='A') {
  const s=new GameSimulation({});s.start(id);s.playerId=id;s.bots=[];
  return s;
}
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-6,`${actual} != ${expected}`);

test('actual Three camera forward, airborne apex, high/low aim and no steering after release',()=>{
  for(const yaw of [0,Math.PI/2,Math.PI,-Math.PI/2]) {
    const from=pose(yaw,0,0,0), path=trajectory(from);
    const direction=new T.Vector3(0,0,-1).applyAxisAngle(new T.Vector3(0,1,0),yaw);
    near(path.impact.x,30*direction.x);near(path.impact.z,30*direction.z);
    near(path.flight,1);near(path.impact.y,0);
    assert.ok(ballPosition(path,.4).y>path.from.y);
    assert.ok(ballPosition(path,.7).y<ballPosition(path,.4).y);
  }
  assert.ok(trajectory(pose(0,.5)).flight>1 && trajectory(pose(0,-.8)).flight<.5);
  const s=game();s.update(0,input(true));s.local.yaw=Math.PI;s.local.position.x=20;
  const {path}=s.casts.get('self');near(path.impact.z,-12);near(path.impact.x,0);
});

test('wall contact drops vertically; fire cannot cross cover or leak through its roof',()=>{
  const path=trajectory(pose(0,0,-14,7));
  assert.ok(path.stop<path.flight && path.impact.z>6.5);
  near(ballPosition(path,path.flight*.8).z,path.impact.z);
  assert.ok(!inFire(path,{x:-14,y:1,z:3},true));
  assert.ok(inFire(path,{x:-14,y:1,z:7.3}));
  const high=trajectory(pose(0,0,-14,26));
  assert.equal(high.roof,0);near(high.impact.y,3.6);
  assert.equal(trajectory(pose(0,0,-14,27)).roof,-1);
  assert.equal(trajectory(pose(0,0,-14,18)).roof,-1);
  near(trajectory(pose(0,0,-14,18)).impact.z,-12);
  assert.ok(!inFire(high,{x:-14,y:1,z:high.impact.z}));
  const wall=trajectory(pose(0,0,0,-WALL_INNER+6));
  near(wall.impact.z,-WALL_INNER+F.radius);
  const grazing=trajectory(pose(Math.PI,-1.37,-6,-18));
  assert.ok(grazing.flight>0 && grazing.impact.x< -6 && grazing.impact.y===0);
  assert.ok(trajectory(pose(Math.PI/2,0,-6,-18)).impact.x< -30);
});

test('one blast then 5 ticks, 5 seconds after landing, independent of FPS and frame hitches',()=>{
  for(const fps of [20,60,144]) {
    const cast=makeCast(pose(),1), pulses=[];
    for(let i=1;i<=6*fps;i++) {
      const active=advanceCast(cast,1/fps,(_,damage)=>pulses.push([i/fps,damage]));
      assert.equal(active,i<6*fps);
    }
    assert.deepEqual(pulses,[[1,50],[2,10],[3,10],[4,10],[5,10],[6,10]]);
  }
  const cast=makeCast(pose(),1), ticks=[];
  assert.equal(advanceCast(cast,8,(_,damage,tick)=>ticks.push(tick)),false);
  assert.deepEqual(ticks,[0,1,2,3,4,5]);
});

test('blast fringe, exit and re-entry, vertical clearance, no self damage and one bot elimination',()=>{
  const s=game();s.bots=[0,4.5,6].map((x,i)=>({id:`target-${i+1}`,health:100,alive:true,position:{x,y:1,z:-12}}));
  const events=[], update=(t,q=false)=>s.updateFireballs(t,q,events);
  update(0,true);s.local.position.z=-12;update(1);
  assert.deepEqual(s.bots.map(b=>b.health),[50,50,100]);
  const mover=s.bots[2];mover.position.x=2;update(1);assert.equal(mover.health,90);
  mover.position.x=5;update(1);assert.equal(mover.health,90);
  mover.position.x=1;mover.position.y=2.2;update(1);assert.equal(mover.health,90);
  mover.position.y=1;update(2);assert.equal(mover.health,70);
  assert.equal(s.local.health,100);assert.equal(s.local.kills,1);
  assert.equal(events.filter(e=>e.type==='kill').length,1);assert.equal(s.casts.size,0);
});

test('15s from throw; holding, respawn, reload and weapon switches cannot bypass it',()=>{
  const s=game(), use=(dt,q)=>s.update(0,input(q),dt);
  assert.equal(use(0,true)[0].type,'fireball-cast');near(s.fireballCooldown,15);
  s.switchWeapon('wraith',[]);s.respawn([]);use(1,false);near(s.fireballCooldown,14);
  use(13.95,true);near(s.fireballCooldown,.05);use(.05,true);near(s.fireballCooldown,0);
  assert.equal(s.castSequence,1);use(0,false);use(0,true);assert.equal(s.castSequence,2);
  assert.equal(s.inventory.vanguard.ammo,30);assert.equal(s.inventory.wraith.ammo,12);
  s.inventory.wraith.ammo=11;s.beginReload([]);use(15,false);use(0,true);
  assert.equal(s.castSequence,3);assert.ok(s.local.reload>0);
});

test('input edges: Q + pointer are coalesced, no auto-repeat, no UI shot, blur clears the queue',()=>{
  globalThis.document=new EventTarget();globalThis.window=new EventTarget();
  const controls=new Controls(new EventTarget());
  try {
    const q={code:'KeyQ'};
    controls._onKeyDown({...q,target:{matches:()=>true}});assert.equal(controls.sample().cast,false);
    controls._onKeyDown(q);controls.queueFireball();assert.equal(controls.sample().cast,true);
    controls._onKeyDown({...q,repeat:true});assert.equal(controls.sample().cast,false);
    controls._onKeyUp(q);controls._onKeyDown(q);controls._onKeyUp(q);assert.equal(controls.sample().cast,true);
    controls.pointerLocked=true;
    controls._onMouseDown({target:{closest:()=>true},button:0});controls.queueFireball();
    const sample=controls.sample();assert.ok(sample.cast && !sample.fire);
    controls.queueFireball();controls.reset();assert.equal(controls.sample().cast,false);
  } finally { controls.dispose();delete globalThis.window;delete globalThis.document; }
});

test('HUD locks immediately, rounds up while cooling and comes back exactly once',()=>{
  const hud=Object.create(Hud.prototype);
  hud.castCount={};hud.castButton={style:{setProperty(){}},classList:{toggle(){}},setAttribute(){}};
  const s=game();s.update(0,input(true));
  for(const [dt,text] of [[0,'15'],[.8,'15'],[.2,'14'],[13.25,'1'],[.75,'']]) {
    s.update(0,input(),dt);hud.updateFireball(s);
    assert.equal(hud.castCount.textContent,text);assert.equal(hud.castButton.disabled,Boolean(text));
  }
});

test('late join only processes future ticks; stale and invalid input ignored, disconnect removes fire',()=>{
  const s=game('B'),a=game();s.local.position.z=-12;
  a.update(0,input(true));a.update(0,input(),3.1);
  const packet=a.getSnapshot();s.updateRemote('A',packet);
  s.update(0,input(),.1);assert.equal(s.local.health,100);
  s.update(0,input(),.8);assert.equal(s.local.health,90);
  s.updateRemote('A',packet);near(s.casts.get('A').age,4);
  const fake={...packet.fireball,sequence:2,age:0,damage:900};
  s.updateRemote('A',{...packet,fireball:fake});assert.equal(s.casts.get('A').sequence,1);
  assert.equal(readCast('A',{...fake,age:Infinity}),null);
  assert.equal(readCast('A',{...fake,launch:pose(0,0,100,200)}),null);
  s.removeRemote('A');assert.equal(s.casts.size,0);
  s.update(0,input(),2);assert.equal(s.local.health,90);
});

test('reusable render layers: flight, burst, two independent fires, extinguished after 5s',()=>{
  const root=new T.Group(),fx=new FireballFX(root), s=game();
  const children=root.children.length;
  for (let round=0;round<3;round++) {
    s.update(0,input(true));fx.sync(s.casts);
    assert.ok(fx.own.root.visible && !fx.own.ground.visible);
    s.casts.set('B',makeCast(pose(.3),round+1,'B'));
    s.update(0,input(),1.5);fx.sync(s.casts);
    assert.ok(fx.own.ground.visible && fx.enemy.root.visible);
    assert.ok(fx.own.flames.mesh.geometry.instanceCount>0);
    s.update(0,input(),4.5);fx.sync(s.casts);
    assert.ok(!fx.own.root.visible && !fx.enemy.root.visible);assert.equal(fx.own.light.intensity,0);
    assert.equal(root.children.length,children);s.update(0,input(),F.cooldown-6);
  }
});

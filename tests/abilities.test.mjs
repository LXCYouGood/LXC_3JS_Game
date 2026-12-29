import test from 'node:test';
import assert from 'node:assert/strict';
import { GameSimulation } from '../src/simulation/GameSimulation.mjs';
import { Controls } from '../src/input/Controls.mjs';
import { LASER, BARRIER } from '../src/config/abilities.mjs';
import { trajectory, flameReach } from '../src/simulation/Fireball.mjs';
import { moveSolid } from '../src/simulation/Cover.mjs';

function setup() {
  const s=new GameSimulation({});s.start('tester');s.bots=[];
  s.step=(t,input={})=>s.update(0,input,t);
  return s;
}
const bot=(n,x,z,hp=100)=>({id:`target-${n}`,health:hp,alive:true,position:{x,y:1,z},phase:0,lastAttack:999});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} vs ${b}`);

test('spawn E chips both flanks once, centre runs free, third strike pulverizes and debris does not block',()=>{
  const s=setup(),left=s.cover[6],right=s.cover[7];
  s.bots=[bot(1,0,-12),bot(2,-3.8,-8)];
  const p={x:-5,y:1,z:13};moveSolid(p,0,-12,s.cover);near(p.z,left.z1+BARRIER.clearance);
  for (let i=1;i<=3;i++) {
    s.step(0,{slash:true});const events=s.step(.75);
    for (const b of [left,right]) {
      const chips=events.filter(e=>e.type==='cover-hit' && e.index===b.index);
      assert.equal(chips.length,1);assert.equal(chips[0].broken,i===3);assert.equal(b.hp,120-40*i);
    }
    assert.equal(s.bots[0].health,Math.max(0,100-40*i));assert.equal(s.bots[1].health,100);
    if (i<3) s.step(7.25);
  }
  moveSolid(p,0,-6,s.cover);assert.ok(p.z<left.z0);
  s.step(10);assert.equal(left.hp,120);assert.equal(left.generation,1);
});

test('laser opens on the following tick; guns, bots, walking and restore use the same barrier',()=>{
  const s=setup(),b=s.cover[6];s.local.position.x=-5.55;
  const victim=bot(1,-5.55,0);victim.lastAttack=0;s.bots=[victim];
  const shot=s.update(.01,{fire:true}).find(e=>e.type==='shot').shot;
  assert.equal(shot.hit.entityId,b.id);assert.equal(victim.health,100);assert.equal(s.local.health,100);
  assert.equal(b.hp,120);s.step(0,{laser:true});s.step(3.99);assert.equal(b.hp,6);
  const events=s.step(.01);assert.ok(events.some(e=>e.broken));near(b.remaining,10);
  assert.equal(victim.health,100);s.step(.2);assert.equal(victim.health,96);
  s.step(3.8);near(b.remaining,6);assert.equal(s.laser,undefined);
  s.step(5.99);assert.equal(b.hp,0);s.local.position.z=5;s.step(.01);
  assert.equal(b.hp,0);assert.equal(b.remaining,0);s.local.position.z=10;
  assert.ok(s.step(.01).some(e=>e.type==='cover-restore'));assert.equal(b.hp,120);
});

test('real time across hitches: 4 seconds to breach + 10 seconds to restore',()=>{
  for (const fps of [1,30,144]) {
    const s=setup();s.step(0,{laser:true});const b=s.cover[8];
    for(let i=0;i<14*fps-1;i++) s.step(1/fps);
    assert.equal(b.hp,0);near(b.remaining,1/fps);s.step(1/fps);assert.equal(b.hp,120);
  }
  const s=setup();s.step(0,{laser:true});s.step(60);assert.equal(s.cover[8].generation,1);
});

test('near-contact beam leaves the expanded wall when facing away and hits its face pointing inward',()=>{
  for (const yaw of [0,Math.PI]) {
    const s=setup(),b=s.cover[6];s.local.position.x=-5.55;s.local.position.z=b.z1+BARRIER.clearance;
    s.local.yaw=yaw;s.step(0,{laser:true});s.step(.2);
    if (yaw) {assert.notEqual(s.laser.end.block,b);assert.equal(b.hp,120);}
    else {near(s.laser.end.distance,BARRIER.clearance);assert.equal(b.hp,114);}
  }
});

test('Q at point blank cracks, burns and then drops its occlusion when a second skill breaks the wall',()=>{
  const s=setup(),b=s.cover[0];s.local.position={x:-14,y:1,z:7};
  s.step(0,{cast:true});const {path}=s.casts.get('self');s.step(path.flight+.001);
  assert.equal(b.hp,70);assert.ok(flameReach(path,0,-1)<.3);
  s.step(3);assert.equal(b.hp,40);s.step(0,{slash:true});s.step(.05);
  assert.equal(b.hp,0);near(flameReach(path,0,-1),4);
  near(trajectory(s.local,s.cover).impact.z,-23);s.step(10);assert.equal(b.hp,120);
  assert.ok(trajectory(s.local,s.cover).impact.z>6.5);
});

test('E sweeps the intervening distance, pierces once per enemy and keeps the initial heading',()=>{
  const s=setup();s.cover=[];
  s.bots=[bot(1,-3.9,9),bot(2,3.9,-12),bot(3,4.1,-4),bot(4,0,19)];
  s.step(0,{slash:true});s.local.yaw=1.2;s.local.position.x=-9;
  s.step(.15);assert.deepEqual(s.bots.map(b=>b.health),[60,100,100,100]);
  s.step(.7);assert.deepEqual(s.bots.map(b=>b.health),[60,60,100,100]);
  assert.equal(s.slash,undefined);s.step(6,{slash:true});s.step(2,{slash:true});
  assert.equal(s.slashSequence,1);s.step(0);s.step(0,{slash:true});assert.equal(s.slashSequence,2);
});

test('F is an eight-second lock including the first frame, then normal input and cooldown',()=>{
  for (const fps of [20,60,144]) {
    const s=setup(),p={...s.local.position},dt=1/fps;
    const all={moveForward:1,moveRight:1,sprint:true,jump:true,laser:true,slash:true,cast:true,
      weapon2:true,reload:true,fire:true,look:{dx:1e6,dy:-1e6}};
    s.inventory.vanguard.ammo=21;s.beginReload([]);
    s.update(dt,all);const beam=s.laser;assert.ok(beam);assert.equal(s.local.reload,0);
    assert.ok(Math.abs(s.local.yaw)>1,'laser keeps normal mouse turn speed');assert.ok(Math.abs(s.local.pitch)<=1.37);
    for(let i=1;i<=8*fps;i++) {
      s.update(dt,all);
      assert.ok(Math.hypot(s.local.position.x-p.x,s.local.position.z-p.z)>0 || s.local.position.y!==p.y,'laser channel remains mobile');
      assert.equal(Boolean(s.laser),i<8*fps);
    }
    assert.ok(Math.abs(s.local.yaw)>100,'channel retains full mouse sensitivity');assert.ok(Math.abs(s.local.pitch)<=1.37);
    assert.equal(s.local.weaponId,'vanguard');assert.equal(s.inventory.vanguard.ammo,21);
    assert.equal(s.castSequence+s.slashSequence,0);assert.equal(beam.tick,40);
    near(s.laserCooldown,LASER.cooldown);
    const yaw=s.local.yaw;s.update(dt,{forward:true,look:{dx:20,dy:0}});
    near(yaw-s.local.yaw,.045);assert.notDeepEqual(s.local.position,p);
    s.step(15,{laser:true});assert.ok(!s.laser);s.step(1);s.step(0,{laser:true});assert.ok(s.laser);
  }
});

test('F catches up after a hitch, tests height, has no rear hits and cannot farm a respawn',()=>{
  const s=setup();s.cover=[];s.bots=[bot(1,0,4,200),bot(2,0,-4),bot(3,0,20),bot(4,1.6,2)];
  s.step(0,{laser:true});const events=s.step(8.5);
  assert.deepEqual(s.bots.map(b=>b.health),[40,0,100,100]);near(s.laserCooldown,15.5);
  assert.equal(events.filter(e=>e.type==='hit').length,65);assert.equal(s.local.kills,1);
  const t=setup();t.local.pitch=1;t.bots=[bot(1,0,1)];t.step(0,{laser:true});t.step(2);
  assert.equal(t.bots[0].health,100);t.respawn([]);assert.ok(!t.laser);near(t.laserCooldown,16);
  t.step(16);t.local.onGround=false;t.local.position.y=2;t.local.verticalVelocity=6;
    t.update(.05,{laser:true,jump:true});t.update(.05,{forward:true});assert.notEqual(t.local.position.y,2);
});

test('tap, shortcut suppression, button and blur for both new skills',()=>{
  globalThis.document=new EventTarget();globalThis.window=new EventTarget();
  const c=new Controls(new EventTarget());
  try {
    for(const [key,skill] of [['E','slash'],['F','laser']]) {
      const code='Key'+key;
      c._onKeyDown({code,ctrlKey:true});assert.equal(c.sample()[skill],false);
      c._onKeyDown({code});c._onKeyUp({code});assert.equal(c.sample()[skill],true);
      c._onKeyDown({code,repeat:true});assert.equal(c.sample()[skill],false);
      c.queueSkill(key);const input=c.sample();assert.ok(input[skill]&&!input.fire);
      c.queueSkill(key);c.reset();assert.equal(c.sample()[skill],false);
    }
  } finally {c.dispose();delete globalThis.window;delete globalThis.document;}
});

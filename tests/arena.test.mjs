import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_SIZE, WALL_INNER, MOTION, SPAWN, TARGETS, TERRAIN, validPosition } from '../src/config/arena.mjs';
import { GameSimulation } from '../src/simulation/GameSimulation.mjs';
import { moveSolid, updateVertical, terrainHeightAt } from '../src/simulation/Terrain.mjs';

const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`);

test('expanded arena is exactly 16x area and has four populated outer routes',()=>{
  assert.equal(ARENA_SIZE,336);assert.equal(ARENA_SIZE*ARENA_SIZE,84*84*16);
  assert.equal(WALL_INNER,168);assert.deepEqual(SPAWN,{x:0,y:1,z:18});
  for(const key of ['A','B','C','D']) {
    const route=TERRAIN.filter(t=>t.sector===key);
    assert.ok(route.some(t=>t.kind==='lookout'));assert.ok(route.some(t=>t.kind==='bridge'));
    assert.ok(route.some(t=>t.kind==='step'));assert.ok(route.every(t=>Math.max(Math.abs(t.x1),Math.abs(t.z1))<WALL_INNER));
  }
  assert.ok(TARGETS.some(([x,y,z])=>Math.hypot(x,z)>100));
});

test('jump chain lands on level 1 → 2 → 3 → 4 and the elevated bridge is walkable below',()=>{
  const s=new GameSimulation({});s.start('route');s.bots=[];
  const first=TERRAIN.find(t=>t.id==='A-rise-0'),second=TERRAIN.find(t=>t.id==='A-rise-1'),bridge=TERRAIN.find(t=>t.id==='A-bridge');
  s.local.position={x:first.x,y:1+first.top,z:first.z};s.local.onGround=true;
  // Walk onto the first deck, then tap jump once for each one-metre gap.
  for(let i=0;i<20;i++) s.update(1/60,{moveForward:1,look:{dx:0,dy:0}},1/60);
  assert.equal(s.local.onGround,true);near(s.local.position.y,2,.08);
  for(const top of [second.top,3,4]) {
    let landed=false;
    for(let i=0;i<90;i++) {
      const events=s.update(1/60,{moveForward:1,jump:i===0,look:{dx:0,dy:0}},1/60);
      if(s.local.onGround && Math.abs(s.local.position.y-1-top)<.08){landed=true;break;}
      // No damage or skill event is allowed to gate traversal.
      assert.ok(!events.some(e=>e.type==='respawn'));
    }
    assert.ok(landed,`did not land on ${top}`);
  }
  s.local.position={x:bridge.x,y:1,z:bridge.z-bridge.d/2-2};s.local.onGround=true;
  const before=s.local.position.z;moveSolid(s.local.position,0,8,s.cover,s.terrain);
  assert.ok(s.local.position.z>before+7.9,'bridge underside should leave ground route open');
  near(terrainHeightAt(s.local.position.x,s.local.position.z,s.local.position.y-1,s.terrain),0);
});

test('falling body snaps to a deck top and remote positions use the expanded vertical envelope',()=>{
  const deck=TERRAIN.find(t=>t.id==='B-lookout');
  const p={position:{x:deck.x,y:1+deck.top+1.2,z:deck.z},verticalVelocity:-3,onGround:false};
  for(let i=0;i<20;i++) updateVertical(p,.05,[deck]);
  assert.equal(p.onGround,true);near(p.position.y,1+deck.top);
  const s=new GameSimulation({});s.start('outer');s.bots=[];
  const outer=TARGETS.find(([x,,z])=>Math.hypot(x,z)>100);s.local.position={x:outer[0],y:outer[1],z:outer[2]};
  assert.ok(validPosition(s.local.position));
  assert.ok(Math.abs(s.local.position.x)>34 || Math.abs(s.local.position.z)>34);
  assert.equal(s.updateRemote('far',{position:{x:150,y:1,z:0},yaw:0,pitch:0,alive:true,combat:null}).length,0);
  assert.ok(s.remotePlayers.has('far'));
  assert.ok(MOTION.jump**2/(2*MOTION.gravity)>1.2);
});

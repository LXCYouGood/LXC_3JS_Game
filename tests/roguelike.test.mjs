import test from 'node:test';
import assert from 'node:assert/strict';
import { Controls } from '../src/input/Controls.mjs';
import { GameSimulation } from '../src/simulation/GameSimulation.mjs';
import { ROGUE, upgradeCost } from '../src/config/roguelike.mjs';
import { terrainHeightAt } from '../src/simulation/Terrain.mjs';
import * as T from '../vendor/three.module.js';
import { FireballFX } from '../src/render/FireballFX.mjs';

function game(){const s=new GameSimulation({});s.start('rogue');s.bots=[];return s;}

test('Shift+K and Tab are edge-triggered input actions',()=>{
  globalThis.document=new EventTarget();globalThis.window=new EventTarget();const c=new Controls(new EventTarget());
  try{
    c._onKeyDown({code:'ShiftLeft',shiftKey:true});c._onKeyDown({code:'KeyK',shiftKey:true});assert.equal(c.sample().toggleNoCooldown,true);assert.equal(c.sample().toggleNoCooldown,false);
    c._onKeyDown({code:'KeyK',shiftKey:true,repeat:true});assert.equal(c.sample().toggleNoCooldown,false);
    c._onKeyDown({code:'Tab'});assert.equal(c.sample().togglePause,true);assert.equal(c.sample().togglePause,false);
  }finally{c.dispose();delete globalThis.document;delete globalThis.window;}
});

test('no-cooldown toggle permits repeated Q and toggling back restores the timer',()=>{
  const s=game();s.update(0,{toggleNoCooldown:true});assert.equal(s.noCooldown,true);
  s.update(0,{cast:true});s.update(0,{});s.update(0,{cast:true});assert.equal(s.castSequence,2);assert.equal(s.fireballCooldown,0);
  s.update(0,{toggleNoCooldown:true});assert.equal(s.noCooldown,false);s.update(0,{});s.update(0,{cast:true});assert.ok(s.fireballCooldown>0);
});

test('Tab pauses simulation, upgrades spend coins only while paused, failed purchases are free',()=>{
  const s=game();s.local.coins=100;s.update(0,{togglePause:true});assert.equal(s.paused,true);const before=s.local.coins;
  const ok=s.buyUpgrade('Q','damage');assert.equal(ok[0].type,'upgrade');assert.equal(s.skillUpgrades.Q.damage,1);assert.equal(s.local.coins,before-upgradeCost('Q','damage',0));
  const after=s.local.coins;s.local.coins=0;assert.equal(s.buyUpgrade('F','range')[0].type,'upgrade-failed');assert.equal(s.local.coins,0);
  s.update(1,{moveForward:1});assert.equal(s.local.position.z,18);s.update(0,{togglePause:true});assert.equal(s.paused,false);
});

test('infinite spawner creates different monster roles, rewards gold/xp, and keeps bodies on terrain',()=>{
  const s=game();s.spawnEnabled=true;let spawned=[];
  for(let i=0;i<900;i++){const events=s.update(.1,{});spawned.push(...events.filter(e=>e.type==='monster-spawn'));}
  assert.ok(spawned.length>=10);assert.ok(spawned.some(e=>e.monsterType==='crawler'));
  s.wave=6;s.monsterSequence=4;s.spawnMonster([]);assert.equal(s.bots.at(-1).monsterType,'acid');s.monsterSequence=10;s.spawnMonster([]);assert.equal(s.bots.at(-1).monsterType,'brute');
  const monster=s.bots.find(b=>b.spawned),coins=s.local.coins;s.damageBot(monster,999,{...monster.position},[],'gun');assert.equal(s.local.coins,coins+monster.gold);assert.ok(s.local.xp>=monster.xp || s.local.level>1);
  for(let i=0;i<120;i++)s.update(.1,{});
  for(const b of s.bots)if(b.alive){const floor=terrainHeightAt(b.position.x,b.position.z,b.position.y-1,s.terrain);assert.ok(b.position.y>=1+floor-.05);assert.ok(b.position.y<8);}
  assert.ok(ROGUE.maxLevel===100);
});

test('no-cooldown fireballs coexist and knife LMB/RMB produce light/heavy melee events',()=>{
  const s=game(),root=new T.Group(),fx=new FireballFX(root);s.noCooldown=true;
  s.update(0,{cast:true});s.update(0,{});s.update(0,{cast:true});fx.sync(s.casts);
  assert.equal(s.casts.size,2);assert.ok(fx.ownPool[0].root.visible&&fx.ownPool[1].root.visible);
  s.local.weaponId='knife';s.bots=[{id:'dummy',position:{x:0,y:1,z:15.5},health:100,alive:true,home:{x:0,y:1,z:15.5},phase:0,lastAttack:99}];
  const light=s.update(.01,{firePressed:true});assert.ok(light.some(e=>e.type==='melee-swing'&&!e.heavy));assert.ok(s.bots[0].health<100);
  s.meleeCooldown=0;const heavy=s.update(.01,{heavy:true});assert.ok(heavy.some(e=>e.type==='melee-swing'&&e.heavy));
});

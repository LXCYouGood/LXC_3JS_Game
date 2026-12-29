import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three.module.js';
import { CombatFX } from '../src/render/CombatFX.mjs';
import { COVER } from '../src/config/arena.mjs';
import { GameSimulation } from '../src/simulation/GameSimulation.mjs';

const root=new T.Group(),fx=new CombatFX(root),camera=new T.PerspectiveCamera();
test('Voronoi fragments have outward winding and fill each wall, with no missing volume',()=>{
  const a=new T.Vector3(),b=a.clone(),c=a.clone(),n=a.clone();
  for(const wall of fx.walls) {
    let vol=0;const {position:p,normal:m}=wall.mesh.geometry.attributes;
    for(let i=0;i<p.count;i+=3) {
      a.fromBufferAttribute(p,i);b.fromBufferAttribute(p,i+1);c.fromBufferAttribute(p,i+2);
      vol+=a.dot(n.crossVectors(b,c))/6;
      assert.ok(n.crossVectors(b.sub(a),c.sub(a)).dot(b.fromBufferAttribute(m,i))>=-1e-6);
    }
    const [,,,w,h,d]=COVER[wall.index];assert.ok(Math.abs(vol-w*h*d)<.0001);
    assert.ok(wall.parts.length>=80);
  }
});

test('reusable FX: two-stage damage, complete blast, bounce, clearance and exact restoration',()=>{
  const sim=new GameSimulation({});sim.start('FX');sim.bots=[];
  const count=root.children.length;
  const step=(dt,input={})=>{
    const events=sim.update(0,input,dt);for(const e of events)fx.handle(e);
    fx.sync(sim,camera,new T.Vector3(.15,2.26,17),Math.min(.05,dt));
  };
  const wall=fx.walls[6],attr=wall.mesh.geometry.attributes.position;
  for (let i=0;i<2;i++) {
    for (let j=0;j<3;j++) {
      step(0,{slash:true});step(.22);assert.ok(fx.local.blade.mesh.visible);
      assert.ok(wall.parts.some(p=>p.free));assert.notDeepEqual(attr.array,wall.original);
      if (j<2) {assert.ok(wall.parts.some(p=>!p.free));step(7.78);}
    }
    assert.ok(wall.parts.every(p=>p.free));assert.ok(fx.debris.stone.mesh.count>=224);
    for (let f=0;f<190;f++) step(.05);
    assert.ok(wall.ghost.visible && !wall.mesh.visible);assert.ok(!fx.debris.stone.mesh.visible);
    step(.6);assert.ok(!wall.ghost.visible && wall.mesh.visible);
    assert.deepEqual(attr.array,wall.original);assert.equal(root.children.length,count);
  }
  step(0,{laser:true});step(.5);
  assert.ok(fx.local.laser.mesh.visible && fx.local.light.intensity>0);
  assert.ok(fx.local.laser.pos.array.every(Number.isFinite));
  step(7.5);assert.ok(!fx.local.laser.mesh.visible && !fx.local.light.intensity);
});

// Run with Node 22+. Isolate the existing standalone server and its PID file from the live game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GameSimulation } from '../src/simulation/GameSimulation.mjs';

async function isolatedServer(t) {
  const temp=fileURLToPath(new URL('../temp/',import.meta.url));
  await mkdir(temp,{recursive:true});
  const root=await mkdtemp(join(temp,'fireball-'));
  let worker;
  t.after(async()=>{
    if (worker) await worker.terminate();
    await rm(root,{recursive:true,force:true});
  });
  const dir=join(root,'server'); await mkdir(dir);
  const entry=join(dir,'server.mjs');
  await copyFile(new URL('../server/server.mjs',import.meta.url),entry);
  const probe=createServer(); probe.listen(0,'127.0.0.1'); await once(probe,'listening');
  const {port}=probe.address(); await new Promise(resolve=>probe.close(resolve));
  worker=new Worker(pathToFileURL(entry),{env:{...process.env,HOST:'127.0.0.1',PORT:String(port)},stdout:true});
  await new Promise((resolve,reject)=>{
    worker.once('error',reject);
    worker.stdout.on('data',data=>{ if(String(data).includes(`:${port}`)) resolve(); });
  });
  return `ws://127.0.0.1:${port}/`;
}

async function joinGame(t,url,name) {
  const ws=new WebSocket(url);
  t.after(()=>ws.close());
  const sim=new GameSimulation({});sim.start(name);sim.bots=[];
  const received=[];
  const send=packet=>ws.send(JSON.stringify(packet));
  const take=async type=>{
    while(!received.some(m=>m.type===type)) await once(ws,'message');
    return received.splice(received.findIndex(m=>m.type===type),1)[0];
  };
  ws.addEventListener('message',event=>received.push(JSON.parse(event.data)));
  await once(ws,'open');send({type:'join',name});
  const welcome=await take('welcome');sim.playerId=welcome.id;
  const emit=()=>send({type:'state',state:sim.getSnapshot()});
  const accept=async()=>{const {id,state}=await take('state');return sim.updateRemote(id,state);};
  return {sim,room:welcome.roomId,received,emit,accept,take};
}

test('real WebSocket: one throw, victim receipts, no duplicate damage or cross-room traffic', {timeout:9000},async t=>{
  const url=await isolatedServer(t);
  const a=await joinGame(t,url,'A'), b=await joinGame(t,url,'B'), other=await joinGame(t,url,'C');
  assert.equal(a.room,b.room);assert.notEqual(a.room,other.room);
  await a.take('match');await b.take('match');
  const none={look:{dx:0,dy:0}};
  b.sim.local.position.z=-12;
  a.sim.update(0,{...none,cast:true});
  a.emit();await b.accept();
  const incoming=b.sim.casts.get(a.sim.playerId);
  assert.deepEqual(incoming.path,a.sim.casts.get('self').path);
  for (let tick=0; tick<=5; tick++) {
    a.emit();await b.accept();assert.equal(b.sim.casts.get(a.sim.playerId),incoming);
    const events=b.sim.update(0,none,1);
    assert.deepEqual(events.filter(e=>e.type==='damage').map(e=>e.damage),[tick?10:50]);
    a.sim.update(0,none,1);
    b.emit();const confirmations=await a.accept();
    assert.equal(confirmations[0].type,'fireball-confirm');
    b.emit();assert.deepEqual(await a.accept(),[]);
  }
  assert.equal(b.sim.local.deaths,1);assert.equal(a.sim.local.kills,1);
  assert.equal(a.sim.local.health,100);assert.equal(a.sim.casts.size+b.sim.casts.size,0);
  assert.ok(!other.received.some(m=>m.type==='state'));
});

test('real WebSocket: E and F receipts, no repeated kill, no leak to a third client', {timeout:9000},async t=>{
  const url=await isolatedServer(t);
  const a=await joinGame(t,url,'A'),b=await joinGame(t,url,'B'),c=await joinGame(t,url,'C');
  b.sim.local.position.z=-12;
  a.sim.update(0,{slash:true});a.emit();await b.accept();a.emit();await b.accept();
  assert.equal(b.sim.slashes.size,1);
  b.sim.update(0,{},.52);a.sim.update(0,{},.52);assert.equal(b.sim.local.health,60);
  b.emit();assert.equal((await a.accept())[0].source,'slash');
  b.emit();assert.deepEqual(await a.accept(),[]);
  a.sim.update(0,{laser:true});a.emit();await b.accept();
  for (let i=1;i<=16;i++) {
    a.sim.update(0,{},.2);a.emit();await b.accept();b.sim.update(0,{},0);
    a.emit();assert.deepEqual(await b.accept(),[]);
    b.emit();await a.accept();b.emit();assert.deepEqual(await a.accept(),[]);
    if (i<15)assert.equal(b.sim.local.health,60-i*4);
  }
  assert.equal(b.sim.local.deaths,1);assert.equal(a.sim.local.kills,1);
  a.sim.respawn([]);a.emit();await b.accept();assert.equal(b.sim.lasers.size,0);
  assert.ok(!c.received.some(m=>m.type==='state'));
});

test('real WebSocket: simultaneous strikes, late join, catch-up timer and stale packets', {timeout:9000},async t=>{
  const url=await isolatedServer(t),a=await joinGame(t,url,'A'),b=await joinGame(t,url,'B');
  const left=s=>s.cover[6];
  for (const {sim} of [a,b]) {sim.update(0,{slash:true});sim.update(0,{},.3);}
  a.emit();b.emit();await a.accept();await b.accept();
  for (const {sim} of [a,b]) assert.equal(left(sim).hp,40);
  a.emit();await b.accept();assert.equal(left(b.sim).hp,40);
  a.sim.local.position.x=-5.55;a.sim.update(0,{laser:true});a.emit();await b.accept();
  a.sim.update(0,{},1.4);a.emit();const events=await b.accept();
  assert.equal(events.filter(e=>e.broken).length,1);assert.equal(left(b.sim).hp,0);
  const old=a.sim.getSnapshot();a.sim.update(0,{},4);b.sim.update(0,{},4);
  b.emit();await a.accept();a.emit();await b.accept();
  assert.ok(Math.abs(left(b.sim).remaining-6)<1e-6);
  const joiner=new GameSimulation({});joiner.start('late');joiner.bots=[];
  b.sim.removeRemote(a.sim.playerId);joiner.updateRemote(b.sim.playerId,b.sim.getSnapshot());
  assert.equal(left(joiner).hp,0);assert.ok(Math.abs(left(joiner).remaining-6)<1e-6);
  joiner.update(0,{},6);assert.equal(left(joiner).hp,120);
  joiner.updateRemote(a.sim.playerId,old);assert.equal(left(joiner).hp,120);
  assert.equal(left(joiner).generation,1);
});

test('late F skips elapsed ticks, rejects invalid casts, and removes the beam on disconnect',()=>{
  const a=new GameSimulation({}),b=new GameSimulation({});a.start('A');b.start('B');a.bots=[];b.bots=[];
  a.playerId='A';b.playerId='B';b.local.position.z=0;
  a.update(0,{laser:true});a.update(0,{},3.1);
  const packet=a.getSnapshot();const invalid=structuredClone(packet);invalid.combat.laser.age=Infinity;
  invalid.combat.cover=[[2,0,0,99999,0,0,null,{x:0,y:1,z:0}]];
  b.updateRemote('A',invalid);assert.equal(b.lasers.size,0);assert.equal(b.cover[2].hp,120);
  b.updateRemote('A',packet);assert.equal(b.local.health,100);b.update(0,{},.1);assert.equal(b.local.health,96);
  b.updateRemote('A',packet);assert.equal(b.local.health,96);
  b.removeRemote('A');b.update(0,{},5);assert.equal(b.local.health,96);assert.equal(b.lasers.size,0);
});

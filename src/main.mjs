import * as THREE from 'three';
import { Controls } from './input/Controls.mjs';
import { MatchClient } from './net/MatchClient.mjs';
import { SceneView } from './render/SceneView.mjs';
import { GameSimulation } from './simulation/GameSimulation.mjs';
import { Hud } from './ui/Hud.mjs';
import { ARENA_SIZE } from './config/arena.mjs';

const canvas = document.querySelector('#game-canvas');
const camera = new THREE.PerspectiveCamera(78, innerWidth / innerHeight, .05, ARENA_SIZE*1.35);
const view = new SceneView({ canvas, camera });
const controls = new Controls(canvas);
const hud = new Hud();
let sim = null; let client = null; let last = performance.now(); let network = { status: 'offline', ping: 0 };

function makeSimulation(name) {
  sim = new GameSimulation({ onEvent: () => {} }); sim.start(name); sim.spawnEnabled=true;sim.infiniteAmmo=true; return sim;
}

hud.onStart(({ name, server }) => {
  try {
    controls.reset(); makeSimulation(name); hud.enter(name); hud.setNetwork('CONNECTING', 'waiting');
    if(!view.monsterTemplate)hud.toast('怪物模型后台加载中，完成后自动替换',2.5);
    client = new MatchClient({ url: server, name, onEvent: handleNetwork }); client.connect(); controls.lock(); hud.toast('训练场已载入 · 鼠标锁定视角', 2.5);
  } catch (error) {
    const message = error?.stack || error?.message || String(error);
    console.error('[GUNFIGHT] start failed', error);
    hud.el.bootStatus.textContent = `启动失败：${message.slice(0, 100)}`;
    hud.el.bootStatus.style.color = '#ff5570';
    hud.boot.style.display = 'grid';
  }
});
hud.onSelectWeapon((id) => { if (sim) { const events = []; sim.switchWeapon(id, events); events.forEach(handleGameEvent); } });
hud.onCast(key => { if (sim) {controls.queueSkill(key);if (key==='F') controls.lock();} });
hud.onPause(()=>{if(sim)sim.togglePause().forEach(handleGameEvent);});
hud.onUpgrade((skill,stat)=>{if(sim)sim.buyUpgrade(skill,stat).forEach(handleGameEvent);});

function handleNetwork(event) {
  if (event.type === 'connecting') { network.status = 'connecting'; hud.setNetwork('CONNECTING', 'waiting'); return; }
  if (event.type === 'connected') { network.status = 'connected'; hud.setNetwork('SERVER LINK', 'online'); return; }
  if (event.type === 'offline') {
    if (sim) for (const id of sim.remotePlayers.keys()) sim.removeRemote(id);
    network.status = 'offline'; hud.setNetwork('OFFLINE TRAINING', 'offline'); hud.toast('联机服务不可用，已切换本地训练模式', 3); return;
  }
  if (event.type === 'welcome') { client.id = event.id; sim.playerId=event.id; client.roomId = event.roomId; hud.setNetwork(event.waiting ? 'WAITING FOR LINK' : 'SERVER LINK', event.waiting ? 'waiting' : 'online'); return; }
  if (event.type === 'match') {
    if (sim) for (const player of event.players || []) if (player.id!==client.id) sim.updateRemote(player.id,player).forEach(handleGameEvent);
    hud.setNetwork('MATCHED // NODE-A', 'online'); hud.toast('已匹配到同一战斗节点', 2.5); return;
  }
  if (event.type === 'state' && sim && event.id !== client.id) { sim.updateRemote(event.id, event.state).forEach(handleGameEvent); return; }
  if (event.type === 'player-left' && sim) { sim.removeRemote(event.id); hud.toast('队伍成员已离开节点', 2); return; }
  if (event.type === 'fire' && sim && event.id !== client.id) { view.handleEvent({ type: 'shot', id:event.id, shot: event.shot }); }
  if (event.type === 'hit' && sim && event.id !== client.id) { view.handleEvent({ type: 'hit', point: event.hit?.point || { x: 0, y: 1, z: 0 } }); }
}

function handleGameEvent(event) {
  view.handleEvent(event.type === 'shot' ? { ...event, local: true } : event);
  if (!sim) return;
  if (['fireball-cast','laser-cast','slash-cast','laser-end'].includes(event.type)) client?.send({type:'state',state:sim.getSnapshot()});
  if (['hit','fireball-confirm','skill-confirm','melee-swing'].includes(event.type)) hud.showHit();
  if (event.type === 'kill') {
    const victim=event.monsterType==='acid'?'ACID SPITTER':event.monsterType==='brute'?'SPECIAL BRUTE':event.remote?'OPERATOR':'TRAINING TARGET';
    hud.addFeed(sim.local.name,victim);hud.toast(event.coins?`击杀 ${victim}　+${event.coins} ◈` : ({fireball:'火球击杀',slash:'斩击击杀',laser:'激光击杀'})[event.source] ?? 'TARGET DOWN',1.4);
  }
  if (event.type === 'level-up')hud.toast(`LEVEL ${event.level} // 进化完成`,1.4);
  if (event.type === 'upgrade')hud.toast(`${event.skill} ${event.stat} 升级到 ${event.level}`,1);
  if (event.type === 'upgrade-failed')hud.toast(`金币不足，需要 ${event.cost} ◈`,.8);
  if (event.type === 'cheat-toggle')hud.toast(event.enabled?'技能冷却已关闭　Shift + K 再按一次恢复':'技能冷却已恢复',1.4);
  if (event.type === 'pause-toggle')hud.toast(event.paused?'RUN PAUSED // TAB':'RUN RESUMED',.8);
  if (event.type === 'damage') hud.toast(`${event.source==='fireball'?'火焰灼伤':event.source==='acid'?'酸液命中':'受到伤害'} -${Math.ceil(event.damage)}`, .8);
  if (event.type === 'respawn') hud.addFeed('SYSTEM', `${sim.local.name} 重新部署`);
  if (event.type === 'remote-hit') client?.sendHit({ point: event.point, target: event.entityId, damage: event.damage });
  if (event.type === 'shot') client?.sendFire({ ...event.shot, muzzle:view.getMuzzleWorldPosition() });
}

function frame(now) {
  const elapsed = Math.max(0, (now-last)/1000);
  const dt = Math.min(.05, elapsed); last = now;
  if (sim) {
    const events = sim.update(dt, controls.sample(), elapsed);
    view.updateCamera(sim.local, dt);
    view.syncBots(sim.bots, dt);
    view.syncRemote(sim.remotePlayers, dt);
    view.syncAcid(sim.acidShots,dt);
    view.fireballs.sync(sim.casts);
    events.forEach(handleGameEvent);
    view.combat.sync(sim,camera,sim.laser ? view.getMuzzleWorldPosition() : null,dt);
    client?.sendState(sim.getSnapshot(), now);
    hud.update(sim, network, dt);
  } else { view.updateCamera({ position: { x: 0, y: 1, z: 18 }, yaw: 0, pitch: 0 }, dt); }
  view.render(dt); requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.addEventListener('blur', () => controls.reset());
window.addEventListener('beforeunload', () => client?.close());

import { WEAPONS, EYE_HEIGHT, RELOAD_SECONDS } from '../config/assets.mjs';
import { FIREBALL } from '../config/fireball.mjs';
import { advanceCast, makeCast, inFire, readCast, updateFootprint } from './Fireball.mjs';
import { LASER, SLASH } from '../config/abilities.mjs';
import { advanceLaser, advanceSlash, attack, forward, trace, turn } from './Abilities.mjs';
import { advanceCover, blocked, createCover, moveSolid, splash, strike } from './Cover.mjs';
import { CombatState } from '../net/CombatState.mjs';
import { SPAWN, TARGETS, MOTION, validPosition } from '../config/arena.mjs';
import { TERRAIN } from '../config/arena.mjs';
import { updateVertical } from './Terrain.mjs';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const length2D = (x, z) => Math.hypot(x, z);

export class GameSimulation {
  constructor({ onEvent }) {
    this.onEvent = onEvent;
    this.time = 0; this.matchTime = 600; this.started = false;
    this.local = { name: 'RAVEN-07', position: {...SPAWN}, yaw: 0, pitch: 0, health: 100, armor: 60, kills: 0, deaths: 0, alive: true, weaponId: 'vanguard', reload: 0, verticalVelocity: 0, onGround: true, fireCooldown: 0, damageFlash: 0 };
    this.inventory = { vanguard: { ammo: 30, reserve: 90 }, wraith: { ammo: 12, reserve: 48 } };
    this.casts = new Map();
    this.slashes=new Map(); this.lasers=new Map(); this.cover=createCover();
    this.terrain=TERRAIN;
    this.combatNet=new CombatState();
    this.slashCooldown=0; this.laserCooldown=0;
    this.slashSequence=0; this.laserSequence=0;
    this.fireballCooldown = 0;
    this.castSequence = 0;
    this.lastCastKey = false;
    this.playerId = null;
    this.skillTime = 0;
    this.castHistory = new Map();
    this.burnReport = null;
    this.reportUntil = 0;
    this.confirmedTick = -1;
    this.confirmedKill = false;
    this.remotePlayers = new Map(); this.lastJump = false; this.lastReload = false; this.lastWeapon = null;
    this.bots = TARGETS.map(([x,y,z],index)=>({id:`target-${index+1}`,home:{x,y,z},position:{x,y,z},
      health:100,alive:true,phase:index*1.7,respawn:0,lastAttack:(index%4)*.5}));
    this.fullMap=false;this.beacons=new Set();
  }
  start(name) { this.local.name = name || this.local.name; this.started = true; }
  get weapon() { return WEAPONS[this.local.weaponId]; }
  get occluders() { return [...this.cover,...this.terrain]; }
  get laser() { return this.lasers.get('self'); }
  get slash() { return this.slashes.get('self'); }
  getSnapshot() {
    const {name,position,yaw,pitch,health,weaponId,kills,alive}=this.local;
    const own=this.casts.get('self');
    return {name,position:{...position},yaw,pitch,health,weaponId,kills,alive,
      combat:this.combatNet.pack(this),
      fireball:own ? {sequence:own.sequence,launch:own.launch,age:own.age} : null,
      burnReport:this.skillTime<this.reportUntil ? this.burnReport : null};
  }
  setRemotePlayers(players) {
    for (const player of players || []) { if (player.id && validPosition(player.position)) this.remotePlayers.set(player.id, { ...player, position: { ...player.position } }); }
  }
  updateRemote(id,state) {
    if (!id || id===this.playerId || id==='self' || !validPosition(state?.position)) return [];
    this.remotePlayers.set(id,{...state,id,position:{...state.position}});
    const events=this.combatNet.read(this,id,state);
    const history=this.castHistory.get(id), packet=state.fireball;
    if (packet && (!history || (packet.sequence>history.sequence && this.skillTime>=history.next))) {
      const cast=readCast(id,packet,this.occluders);
      if (cast) {
        this.casts.set(id,cast);
        this.castHistory.set(id,{sequence:cast.sequence,next:this.skillTime+FIREBALL.cooldown-cast.age});
      }
    }
    // Victim confirms the hit via its next regular snapshot. Repeated snapshots
    // cannot award the same hit or elimination more than once.
    const report=state.burnReport;
    if (!report || !this.playerId || report.owner!==this.playerId || !this.castSequence ||
        report.sequence!==this.castSequence || this.fireballCooldown<=0 || this.confirmedKill ||
        !Number.isInteger(report.tick) || report.tick<=this.confirmedTick ||
        report.tick>FIREBALL.duration/FIREBALL.tick) return events;
    this.confirmedTick=report.tick;
    events.push({type:'fireball-confirm'});
    if (report.killed===true) {
      this.confirmedKill=true;this.local.kills++;
      events.push({type:'kill',entityId:id,source:'fireball',remote:true});
    }
    return events;
  }
  removeRemote(id) {
    this.combatNet.forget(id,this);
    this.remotePlayers.delete(id);this.castHistory.delete(id);this.casts.delete(id);
    if (this.burnReport?.owner===id) this.burnReport=null;
  }
  // Three.js camera looks down local -Z. After a Y rotation, its world forward X is -sin(yaw).
  forwardVector() { return forward(this.local); }
  update(dt, input, elapsed=dt) {
    if (!this.started) return [];
    const events = []; this.time += dt; this.matchTime = Math.max(0, this.matchTime - dt);
    if (input.toggleMap) this.fullMap=!this.fullMap;
    const startLaser=input.laser && !this.lastLaser && !this.laser && this.local.alive && this.laserCooldown<=elapsed+1e-7;
    const locked=Boolean(this.laser || startLaser);
    const startSlash=input.slash && !this.lastSlash && !locked;
    this.lastLaser=Boolean(input.laser);this.lastSlash=Boolean(input.slash);
    turn(this.local,input.look,elapsed,locked);
    if (locked) {
      this.local.moveSpeed=0;this.local.verticalVelocity=0;
      this.lastJump=Boolean(input.jump);
    } else {
      if (input.weapon1 && this.lastWeapon !== 'Digit1') this.switchWeapon('vanguard', events);
      if (input.weapon2 && this.lastWeapon !== 'Digit2') this.switchWeapon('wraith', events);
      if (input.reload && !this.lastReload) this.beginReload(events);
      this.updateMovement(dt, input);
    }
    this.lastWeapon = input.weapon1 ? 'Digit1' : input.weapon2 ? 'Digit2' : null;
    this.lastReload=Boolean(input.reload);
    this.advanceSkills(elapsed,events);
    // Inputs describe the end of the elapsed interval, not the beginning of a slow frame.
    if (startLaser && this.local.alive) {
      this.local.reload=0;
      const beam=attack('laser',this.local,++this.laserSequence);
      this.lasers.set('self',beam);
      this.stepAttack(beam,0,events);
      events.push({type:'laser-cast',attack:beam});
    } else if (startSlash && this.slashCooldown===0 && this.local.alive) {
      const wave=attack('slash',this.local,++this.slashSequence);
      this.slashes.set('self',wave);this.slashCooldown=SLASH.cooldown;
      events.push({type:'slash-cast',attack:wave});
    }
    this.tryCast(input.cast,events,locked);
    if (!locked) {
      if (this.local.reload > 0) { this.local.reload = Math.max(0, this.local.reload - dt); if (this.local.reload === 0) this.finishReload(events); }
      else if (input.fire) this.tryFire(events);
    }
    this.updateBots(dt, events);
    this.local.damageFlash = Math.max(0, this.local.damageFlash - dt);
    this.local.fireCooldown = Math.max(0, this.local.fireCooldown - dt);
    return events;
  }
  advanceSkills(elapsed,events) {
    // Keep the order of beam ticks, wall contacts and restoration even across a suspended tab.
    do {
      const busy=this.slashes.size || this.lasers.size || this.casts.size;
      const dt=busy ? Math.min(elapsed,.05) : elapsed;
      const start=events.length;
      advanceCover(this.cover,dt,this.local,this.remotePlayers,this.bots,events);
      this.slashCooldown=this.slashCooldown<=dt+1e-7 ? 0 : this.slashCooldown-dt;
      this.laserCooldown=this.laserCooldown<=dt+1e-7 ? 0 : this.laserCooldown-dt;
      this.advanceFireballs(dt,events);
      for (const table of [this.slashes,this.lasers]) for (const [id,a] of table) {
        if (this.stepAttack(a,dt,events)) continue;
        if (a===this.laser) this.stopLaser(events);
        else table.delete(id);
      }
      this.refreshFootprints(events,start);
      elapsed-=dt;
    } while (elapsed>1e-8);
  }
  refreshFootprints(events,start=0) {
    if (!this.casts.size) return;
    for (let i=start;i<events.length;i++) if (events[i].broken || events[i].type==='cover-restore') {
      for (const cast of this.casts.values()) updateFootprint(cast);
      break;
    }
  }
  stepAttack(a,dt,events) {
    const mine=a.owner==='self';
    const targets=mine ? this.bots : a.eliminated ? [] : [this.local];
    const hit=(t,damage,point,tick)=>{
      if (mine) return this.damageBot(t,damage,point,events,a.kind);
      if (a.eliminated || !t.alive) return;
      t.health=Math.max(0,t.health-damage);t.damageFlash=.25;
      a.eliminated=t.health===0;
      events.push({type:'damage',source:a.kind,damage});
      this.combatNet.receipt(a,tick,a.eliminated,this.skillTime);
      if (a.eliminated) this.respawn(events);
    };
    const block=(b,amount,p)=>{if (mine) strike(b,amount,p,a.direction,events,a.kind);};
    return a.kind==='slash' ? advanceSlash(a,dt,this.occluders,targets,hit,block)
      : advanceLaser(a,dt,mine?this.local:a.pose,this.occluders,targets,hit,block);
  }
  stopLaser(events) {
    if (!this.laser) return;
    this.combatNet.ended={sequence:this.laser.sequence,age:this.laser.age};
    this.lasers.delete('self');
    this.laserCooldown=LASER.cooldown;
    events.push({type:'laser-end'});
  }
  updateFireballs(elapsed, pressed, events) {
    this.advanceFireballs(elapsed,events);
    this.tryCast(pressed,events,Boolean(this.laser));
  }
  advanceFireballs(elapsed,events) {
    // Skill clocks use elapsed time even when movement is capped after a slow frame.
    this.skillTime+=elapsed;
    this.fireballCooldown=Math.max(0,this.fireballCooldown-elapsed);
    if (this.fireballCooldown<1e-7) this.fireballCooldown=0;
    for (const [owner,cast] of this.casts) {
      const active=advanceCast(cast,elapsed,(effect,damage,tick)=>this.firePulse(effect,damage,tick,events));
      if (!active) this.casts.delete(owner);
    }
  }
  tryCast(pressed,events,locked) {
    const trigger=pressed && !this.lastCastKey && !locked;
    this.lastCastKey=Boolean(pressed);
    if (!trigger || !this.local.alive || this.fireballCooldown>0) return;
    const cast=makeCast(this.local,++this.castSequence,'self',0,this.occluders);
    this.casts.set('self',cast);
    this.confirmedTick=-1;this.confirmedKill=false;
    this.fireballCooldown=FIREBALL.cooldown;
    events.push({type:'fireball-cast',cast});
  }
  firePulse(cast,damage,tick,events) {
    if (tick===0) events.push({type:'fireball-burst',cast});
    if (cast.owner!=='self') {
      if (cast.eliminated || !this.local.alive || !inFire(cast.path,this.local.position,tick===0)) return;
      this.local.health=Math.max(0,this.local.health-damage);
      this.local.damageFlash=.3;
      events.push({type:'damage',damage,source:'fireball'});
      cast.eliminated=this.local.health<=0;
      this.burnReport={owner:cast.owner,sequence:cast.sequence,tick,killed:cast.eliminated};
      this.reportUntil=this.skillTime+1;
      if (cast.eliminated) this.respawn(events);
      return;
    }
    for (const bot of this.bots) {
      if (!bot.alive || !inFire(cast.path,bot.position,tick===0)) continue;
      const {x,y,z}=bot.position;
      this.damageBot(bot,damage,{x,y:y+.42,z},events,'fireball');
    }
    splash(cast.path.impact,tick===0?FIREBALL.blastRadius:FIREBALL.burnRadius,damage,this.cover,events,tick>0);
  }
  damageBot(bot,damage,point,events,source='gun') {
    if (!bot.alive) return;
    bot.health=Math.max(0,bot.health-damage);
    events.push({type:'hit',entityId:bot.id,point,damage,source});
    if (bot.health>0) return;
    bot.alive=false; bot.respawn=2.4; this.local.kills++;
    events.push({type:'kill',entityId:bot.id,source});
  }
  updateMovement(dt, input) {
    const moveForward = Number.isFinite(input.moveForward) ? input.moveForward : ((input.forward ? 1 : 0) - (input.backward ? 1 : 0));
    const moveRight = Number.isFinite(input.moveRight) ? input.moveRight : ((input.right ? 1 : 0) - (input.left ? 1 : 0));
    const mag = Math.hypot(moveForward, moveRight) || 1;
    const speed = input.sprint ? MOTION.sprint : MOTION.walk;
    const forwardX = -Math.sin(this.local.yaw), forwardZ = -Math.cos(this.local.yaw);
    const rightX = Math.cos(this.local.yaw), rightZ = -Math.sin(this.local.yaw);
    const prevX = this.local.position.x, prevZ = this.local.position.z;
    moveSolid(this.local.position,(forwardX*moveForward+rightX*moveRight)*speed*dt/mag,
      (forwardZ*moveForward+rightZ*moveRight)*speed*dt/mag,this.cover,this.terrain);
    this.local.moveSpeed = dt > 0 ? Math.hypot(this.local.position.x - prevX, this.local.position.z - prevZ) / dt : 0;
    if (input.jump && !this.lastJump && this.local.onGround) { this.local.verticalVelocity = MOTION.jump; this.local.onGround = false; }
    this.lastJump = input.jump; updateVertical(this.local,dt,this.terrain);
  }
  switchWeapon(id, events) { if (this.laser || this.local.weaponId === id || this.local.reload > 0) return; this.local.weaponId = id; this.local.reload = 0; events.push({ type: 'weapon', id }); }
  beginReload(events) { const mag = this.inventory[this.local.weaponId]; if (this.laser || this.local.reload > 0 || mag.ammo >= this.weapon.magSize || mag.reserve <= 0) return; this.local.reload = RELOAD_SECONDS; events.push({ type: 'reload-start' }); }
  finishReload(events) { const mag = this.inventory[this.local.weaponId]; const needed = this.weapon.magSize - mag.ammo; const loaded = Math.min(needed, mag.reserve); mag.ammo += loaded; mag.reserve -= loaded; events.push({ type: 'reload-finish' }); }
  tryFire(events) {
    if (this.laser) return;
    const mag = this.inventory[this.local.weaponId]; if (this.local.fireCooldown > 0) return;
    if (mag.ammo <= 0) { this.beginReload(events); return; }
    mag.ammo -= 1; this.local.fireCooldown = this.weapon.fireInterval;
    const direction = this.forwardVector(); const origin = { x: this.local.position.x, y: this.local.position.y + EYE_HEIGHT, z: this.local.position.z };
    const hit = this.findHit(origin, direction); const shot = { origin, direction, hit: hit ? { entityId: hit.entityId, point: hit.point } : null, weaponId: this.local.weaponId };
    events.push({ type: 'shot', shot });
    if (hit?.entityId.startsWith('target-')) {
      const bot = this.bots.find((entry) => entry.id === hit.entityId);
      this.damageBot(bot,this.weapon.damage,hit.point,events);
    } else if (hit?.entityId.startsWith('remote-')) { events.push({ type: 'remote-hit', entityId: hit.entityId, point: hit.point, damage: this.weapon.damage }); }
    if (mag.ammo === 0) this.beginReload(events);
  }
  findHit(origin, direction) {
    const candidates = [];
    for (const bot of this.bots) if (bot.alive) candidates.push({ entityId: bot.id, position: bot.position, radius: 1.1 });
    for (const [id, player] of this.remotePlayers) if (player.alive !== false) candidates.push({ entityId: `remote-${id}`, position: { ...player.position, y: (player.position?.y || 1) + .7 }, radius: 1.0 });
    const wall=trace(origin,direction,this.weapon.range,this.occluders);
    let closest=wall.distance<this.weapon.range ? {...wall,entityId:wall.block?.id ?? 'arena'} : null;
    for (const candidate of candidates) {
      const to = { x: candidate.position.x - origin.x, y: candidate.position.y + .65 - origin.y, z: candidate.position.z - origin.z }; const along = to.x * direction.x + to.y * direction.y + to.z * direction.z;
      if (along <= 0 || along > this.weapon.range) continue; const px = to.x - direction.x * along, py = to.y - direction.y * along, pz = to.z - direction.z * along; const perpendicular = Math.hypot(px, py, pz);
      if (perpendicular <= candidate.radius && (!closest || along < closest.distance)) closest = { ...candidate, distance: along, point: { x: origin.x + direction.x * along, y: origin.y + direction.y * along, z: origin.z + direction.z * along } };
    }
    return closest;
  }
  updateBots(dt, events) {
    for (const bot of this.bots) {
      if (!bot.alive) {
        bot.respawn-=dt;
        if (bot.respawn<=0) {
          bot.alive=true;bot.health=100;
          if (bot.home) Object.assign(bot.position,bot.home);
          events.push({type:'bot-respawn',entityId:bot.id});
        }
        continue;
      }
      const home=bot.home ?? bot.position;
      const sx=clamp(bot.position.x+Math.cos(this.time*.55+bot.phase)*dt*.65,home.x-2.5,home.x+2.5);
      const sz=clamp(bot.position.z+Math.sin(this.time*.43+bot.phase)*dt*.5,home.z-2.5,home.z+2.5);
      moveSolid(bot.position,sx-bot.position.x,sz-bot.position.z,this.cover,this.terrain);
      const dx = this.local.position.x - bot.position.x, dz = this.local.position.z - bot.position.z; const distance = length2D(dx, dz);
      bot.lastAttack-=dt;
      if (distance>=25 || bot.lastAttack>0 || !this.local.alive || blocked(
        {...bot.position,y:bot.position.y+.85},{...this.local.position,y:this.local.position.y+.85},this.occluders)) continue;
      bot.lastAttack=2.8+bot.phase*.1;
      const damage=distance<11 ? 7 : 3;
      this.local.armor=Math.max(0,this.local.armor-damage*.55);this.local.health=Math.max(0,this.local.health-damage*.45);
      this.local.damageFlash=.25;events.push({type:'damage',entityId:bot.id,damage});
      if (this.local.health<=0) this.respawn(events);
    }
  }
  respawn(events) {
    this.stopLaser(events);
    this.local.deaths += 1;
    Object.assign(this.local, {health:100, armor:60, position:{...SPAWN}, alive:true, yaw:0,
      pitch:0, reload:0, verticalVelocity:0, moveSpeed:0, onGround:true, fireCooldown:0});
    events.push({ type:'respawn' });
  }
}

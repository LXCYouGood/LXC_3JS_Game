import { WEAPONS, EYE_HEIGHT, RELOAD_SECONDS } from '../config/assets.mjs';
import { FIREBALL } from '../config/fireball.mjs';
import { advanceCast, makeCast, inFire, readCast, updateFootprint } from './Fireball.mjs';
import { LASER, SLASH } from '../config/abilities.mjs';
import { advanceLaser, advanceSlash, attack, forward, trace, turn } from './Abilities.mjs';
import { advanceCover, blocked, createCover, moveSolid, splash, strike } from './Cover.mjs';
import { CombatState } from '../net/CombatState.mjs';
import { SPAWN, TARGETS, MOTION, MONSTER_SPAWNS, validPosition } from '../config/arena.mjs';
import { TERRAIN } from '../config/arena.mjs';
import { terrainHeightAt, updateVertical } from './Terrain.mjs';
import { ROGUE, monsterMultiplier, spawnInterval, upgradeCost, skillMultiplier, waveFor, xpToNext } from '../config/roguelike.mjs';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const length2D = (x, z) => Math.hypot(x, z);

export class GameSimulation {
  constructor({ onEvent }) {
    this.onEvent = onEvent;
    this.time = 0; this.matchTime = 600; this.started = false;
    this.local = { name: 'RAVEN-07', position: {...SPAWN}, yaw: 0, pitch: 0, health: 100, armor: 60, kills: 0, deaths: 0, coins: 0, level: 1, xp: 0, alive: true, weaponId: 'vanguard', reload: 0, verticalVelocity: 0, onGround: true, fireCooldown: 0, damageFlash: 0 };
    this.inventory = { vanguard: { ammo: 30, reserve: 90 }, wraith: { ammo: 12, reserve: 48 }, knife:{ammo:Infinity,reserve:0} };
    this.casts = new Map();
    this.slashes=new Map(); this.lasers=new Map(); this.cover=createCover();
    this.terrain=TERRAIN;
    this.combatNet=new CombatState();
    this.slashCooldown=0; this.laserCooldown=0;this.meleeCooldown=0;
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
    this.bots=[];this.acidShots=new Map();this.monsterSequence=0;this.spawnEnabled=false;this.spawnClock=0;
    this.infiniteAmmo=false;
    this.totalMonsterKills=0;this.wave=1;this.paused=false;this.noCooldown=false;
    this.skillUpgrades={Q:{damage:0,cooldown:0,range:0},E:{damage:0,cooldown:0,range:0},F:{damage:0,cooldown:0,range:0}};
    this.fullMap=false;this.beacons=new Set();
  }
  start(name) { this.local.name = name || this.local.name; this.started = true; }
  get weapon() { return WEAPONS[this.local.weaponId]; }
  get occluders() { return [...this.cover,...this.terrain]; }
  get xpNext() { return xpToNext(this.local.level); }
  skillStats(kind) {
    const u=this.skillUpgrades[kind]||{damage:0,cooldown:0,range:0},d=skillMultiplier(u.damage,'damage');
    if(kind==='Q') return {damage:FIREBALL.blastDamage*d,burnDamage:FIREBALL.burnDamage*d,
      cooldown:FIREBALL.cooldown*skillMultiplier(u.cooldown,'cooldown'),range:FIREBALL.burnRadius*skillMultiplier(u.range,'range'),blastRadius:FIREBALL.blastRadius*skillMultiplier(u.range,'range')};
    if(kind==='E') return {...SLASH,damage:SLASH.damage*d,cooldown:SLASH.cooldown*skillMultiplier(u.cooldown,'cooldown'),
      range:SLASH.range*skillMultiplier(u.range,'range'),width:SLASH.width*skillMultiplier(u.range,'range')};
    const f=skillMultiplier(u.damage,'damage');return {...LASER,damage:LASER.damage*f,cooldown:LASER.cooldown*skillMultiplier(u.cooldown,'cooldown'),
      range:LASER.range*skillMultiplier(u.range,'range'),width:LASER.width*skillMultiplier(u.range,'range')};
  }
  togglePause() { this.paused=!this.paused;return [{type:'pause-toggle',paused:this.paused}]; }
  buyUpgrade(skill,stat) {
    if(!this.paused || !this.skillUpgrades[skill]?.hasOwnProperty(stat)) return [];
    const level=this.skillUpgrades[skill][stat];if(level>=ROGUE.maxSkillLevel)return [];
    const cost=upgradeCost(skill,stat,level);if(this.local.coins<cost)return [{type:'upgrade-failed',skill,stat,cost}];
    this.local.coins-=cost;this.skillUpgrades[skill][stat]++;return [{type:'upgrade',skill,stat,level:level+1,cost}];
  }
  grantXp(amount,events) {
    if(!amount)return;
    this.local.xp+=amount;
    while(this.local.level<ROGUE.maxLevel && this.local.xp>=this.xpNext) {
      this.local.xp-=this.xpNext;this.local.level++;events.push({type:'level-up',level:this.local.level});
    }
  }
  get laser() { return this.lasers.get('self'); }
  get slash() { return this.slashes.get('self'); }
  getSnapshot() {
    const {name,position,yaw,pitch,health,weaponId,kills,alive,coins,level,xp}=this.local;
    const own=[...this.casts.values()].filter(c=>c.owner==='self').sort((a,b)=>b.sequence-a.sequence)[0];
    return {name,position:{...position},yaw,pitch,health,weaponId,kills,alive,coins,level,xp,wave:this.wave,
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
    const events = [];
    if (input.toggleNoCooldown) {this.noCooldown=!this.noCooldown;events.push({type:'cheat-toggle',enabled:this.noCooldown});}
    if (input.togglePause) {this.paused=!this.paused;events.push({type:'pause-toggle',paused:this.paused});}
    if(this.paused)return events;
    this.time += dt; this.matchTime = Math.max(0, this.matchTime - dt);
    if (input.toggleMap) this.fullMap=!this.fullMap;
    const Fstats=this.skillStats('F'),Estats=this.skillStats('E'),Qstats=this.skillStats('Q');
    const startLaser=input.laser && !this.lastLaser && !this.laser && this.local.alive && (this.noCooldown || this.laserCooldown<=elapsed+1e-7);
    const channeling=Boolean(this.laser || startLaser);
    const startSlash=input.slash && !this.lastSlash && !channeling;
    this.lastLaser=Boolean(input.laser);this.lastSlash=Boolean(input.slash);
    turn(this.local,input.look,elapsed,false);
    if (channeling) {
      // F is now a mobile channel: movement and normal mouse aim are allowed, but guns/other skills stay locked.
      this.updateMovement(dt,input);
      this.lastJump=Boolean(input.jump);
    } else {
      if (input.weapon1 && this.lastWeapon !== 'Digit1') this.switchWeapon('vanguard', events);
      if (input.weapon2 && this.lastWeapon !== 'Digit2') this.switchWeapon('wraith', events);
      if (input.weapon3 && this.lastWeapon !== 'Digit3') this.switchWeapon('knife', events);
      if (input.reload && !this.lastReload) this.beginReload(events);
      this.updateMovement(dt, input);
    }
    this.lastWeapon = input.weapon1 ? 'Digit1' : input.weapon2 ? 'Digit2' : input.weapon3 ? 'Digit3' : null;
    this.lastReload=Boolean(input.reload);
    this.advanceSkills(elapsed,events);
    // Inputs describe the end of the elapsed interval, not the beginning of a slow frame.
    if (startLaser && this.local.alive) {
      this.local.reload=0;
      const beam=attack('laser',this.local,++this.laserSequence,'self',0,Fstats);
      this.lasers.set('self',beam);
      this.stepAttack(beam,0,events);
      events.push({type:'laser-cast',attack:beam});
    } else if (startSlash && (this.noCooldown || this.slashCooldown===0) && this.local.alive) {
      const wave=attack('slash',this.local,++this.slashSequence,'self',0,Estats);
      this.slashes.set('self',wave);this.slashCooldown=this.noCooldown?0:Estats.cooldown;
      events.push({type:'slash-cast',attack:wave});
    }
    this.tryCast(input.cast,events,channeling);
    if (!channeling) {
      if (this.local.reload > 0) { this.local.reload = Math.max(0, this.local.reload - dt); if (this.local.reload === 0) this.finishReload(events); }
      else if(this.local.weaponId==='knife' && (input.firePressed||input.heavy)) this.tryMelee(Boolean(input.heavy),events);
      else if (input.fire) this.tryFire(events);
    }
    this.local.spawnProtection=Math.max(0,(this.local.spawnProtection||0)-dt);
    this.updateBots(dt, events);
    this.local.damageFlash = Math.max(0, this.local.damageFlash - dt);
    this.local.fireCooldown = Math.max(0, this.local.fireCooldown - dt);
    this.meleeCooldown=Math.max(0,this.meleeCooldown-dt);
    return events;
  }
  advanceSkills(elapsed,events) {
    // Keep the order of beam ticks, wall contacts and restoration even across a suspended tab.
    do {
      const busy=this.slashes.size || this.lasers.size || this.casts.size;
      const dt=busy ? Math.min(elapsed,.05) : elapsed;
      const start=events.length;
      advanceCover(this.cover,dt,this.local,this.remotePlayers,this.bots,events);
      if(!this.noCooldown){this.slashCooldown=this.slashCooldown<=dt+1e-7 ? 0 : this.slashCooldown-dt;this.laserCooldown=this.laserCooldown<=dt+1e-7 ? 0 : this.laserCooldown-dt;}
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
    if(a.kind==='laser' && mine)a.origin={...this.local.position,y:this.local.position.y+EYE_HEIGHT};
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
    this.laserCooldown=this.noCooldown?0:this.skillStats('F').cooldown;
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
    if (!trigger || !this.local.alive || (!this.noCooldown && this.fireballCooldown>0)) return;
    const sequence=++this.castSequence,cast=makeCast(this.local,sequence,'self',0,this.occluders);
    this.casts.set(this.casts.has('self')?`self#${sequence}`:'self',cast);
    this.confirmedTick=-1;this.confirmedKill=false;
    this.fireballCooldown=this.noCooldown?0:this.skillStats('Q').cooldown;
    events.push({type:'fireball-cast',cast});
  }
  firePulse(cast,damage,tick,events) {
    if(cast.owner==='self'){const q=this.skillStats('Q');damage=tick===0?q.damage:q.burnDamage;}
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
       if (!bot.alive || !inFire(cast.path,bot.position,tick===0,this.skillStats('Q').range-FIREBALL.burnRadius)) continue;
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
    bot.alive=false; bot.respawn=2.4; bot.deathTimer=1.15; this.local.kills++;
    if(this.spawnEnabled && bot.spawned){this.local.coins+=bot.gold;this.grantXp(bot.xp,events);this.totalMonsterKills++;this.wave=waveFor(this.totalMonsterKills);}
    events.push({type:'kill',entityId:bot.id,source,coins:this.spawnEnabled&&bot.spawned?bot.gold:0,monsterType:bot.monsterType});
  }
  chooseMonsterType() {
    const n=this.monsterSequence,w=this.wave;
    if(w>=4 && n%10===0)return 'brute';
    if(w>=2 && n%4===0)return 'acid';
    return 'crawler';
  }
  spawnMonster(events) {
    const far=MONSTER_SPAWNS.filter(p=>Math.hypot(p.x-this.local.position.x,p.z-this.local.position.z)>35);
    const point=(far.length?far:MONSTER_SPAWNS)[this.monsterSequence%Math.max(1,(far.length?far:MONSTER_SPAWNS).length)];
    const type=this.chooseMonsterType(),base=ROGUE.monster[type],hp=base.hp*monsterMultiplier(this.wave,'hp');
    const id=`monster-${++this.monsterSequence}`,position={x:point.x,y:1,z:point.z};
    position.y=1+terrainHeightAt(position.x,position.z,0,this.terrain);
    const monster={id,monsterType:type,animation:'idle',attackAnim:0,spawned:true,home:{...position},position,health:hp,maxHealth:hp,alive:true,
      phase:this.monsterSequence*.73,respawn:0,lastAttack:0,attackCooldown:base.interval,verticalVelocity:0,onGround:true,
      gold:base.gold,xp:base.xp,moveSpeed:base.speed* (this.wave>ROGUE.spawn.speedCapWave ? 1 : 1+.02*(this.wave-1)),stuck:0,steer:1};
    if(this.wave>ROGUE.spawn.speedCapWave){const post=this.wave-ROGUE.spawn.speedCapWave;monster.health*=1.08**post;monster.maxHealth=monster.health;monster.damageMultiplier=1.06**post;}
    this.bots.push(monster);events.push({type:'monster-spawn',entityId:id,monsterType:type,wave:this.wave});
  }
  updateSpawner(dt,events) {
    if(!this.spawnEnabled)return;
    this.wave=waveFor(this.totalMonsterKills);this.spawnClock-=dt;
    const maxAlive=Math.min(80,Math.floor(ROGUE.spawn.maxAliveBase+this.wave*ROGUE.spawn.maxAlivePerWave));
    if(this.spawnClock<=0 && this.bots.filter(b=>b.alive).length<maxAlive){this.spawnMonster(events);this.spawnClock=spawnInterval(this.wave);}
  }
  spawnAcid(bot,events) {
    const dx=this.local.position.x-bot.position.x,dy=(this.local.position.y+.65)-(bot.position.y+1.1),dz=this.local.position.z-bot.position.z;
    const len=Math.hypot(dx,dy,dz)||1,base=ROGUE.monster.acid;
    this.acidShots.set(`${bot.id}-${this.time}`,{id:`acid-${bot.id}-${this.time}`,position:{x:bot.position.x,y:bot.position.y+1.1,z:bot.position.z},
      velocity:{x:dx/len*16,y:dy/len*16,z:dz/len*16},life:3,damage:base.damage*(bot.damageMultiplier||1),owner:bot.id});
    events.push({type:'acid-spit',entityId:bot.id});
  }
  damagePlayer(amount,source,events) {
    if((this.local.spawnProtection||0)>0)return;
    const scaled=amount;this.local.armor=Math.max(0,this.local.armor-scaled*.55);this.local.health=Math.max(0,this.local.health-scaled*.45);
    this.local.damageFlash=.25;events.push({type:'damage',entityId:source,damage:scaled,source});
    if(this.local.health<=0)this.respawn(events);
  }
  updateAcid(dt,events) {
    for(const [id,shot] of this.acidShots){
      const prev={...shot.position};shot.position.x+=shot.velocity.x*dt;shot.position.y+=shot.velocity.y*dt;shot.position.z+=shot.velocity.z*dt;shot.life-=dt;
      if(blocked(prev,shot.position,this.occluders)){this.acidShots.delete(id);continue;}
      if(Math.hypot(shot.position.x-this.local.position.x,shot.position.z-this.local.position.z)<.85 && Math.abs(shot.position.y-(this.local.position.y+.7))<1.6){
        this.damagePlayer(shot.damage,'acid',events);events.push({type:'acid-hit',point:{...shot.position}});this.acidShots.delete(id);continue;
      }
      if(shot.life<=0)this.acidShots.delete(id);
    }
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
    if (this.laser || this.local.weaponId==='knife') return;
    const mag = this.inventory[this.local.weaponId]; if (this.local.fireCooldown > 0) return;
    if (mag.ammo <= 0) { this.beginReload(events); return; }
    if(!this.infiniteAmmo)mag.ammo -= 1; this.local.fireCooldown = this.weapon.fireInterval;
    const direction = this.forwardVector(); const origin = { x: this.local.position.x, y: this.local.position.y + EYE_HEIGHT, z: this.local.position.z };
    const hit = this.findHit(origin, direction); const shot = { origin, direction, hit: hit ? { entityId: hit.entityId, point: hit.point } : null, weaponId: this.local.weaponId };
    events.push({ type: 'shot', shot });
    if (hit?.entityId.startsWith('target-')) {
      const bot = this.bots.find((entry) => entry.id === hit.entityId);
      this.damageBot(bot,this.weapon.damage,hit.point,events);
    } else if (hit?.entityId.startsWith('remote-')) { events.push({ type: 'remote-hit', entityId: hit.entityId, point: hit.point, damage: this.weapon.damage }); }
    if (!this.infiniteAmmo && mag.ammo === 0) this.beginReload(events);
  }
  tryMelee(heavy,events) {
    if(this.meleeCooldown>0 || !this.local.alive)return;
    const range=heavy?3.35:3.05,damage=heavy?58:34,d=this.forwardVector();let target=null,best=range;
    for(const bot of this.bots)if(bot.alive){const dx=bot.position.x-this.local.position.x,dz=bot.position.z-this.local.position.z,along=dx*d.x+dz*d.z,side=dx*(-d.z)+dz*d.x;const dist=Math.hypot(dx,dz);if(along>0&&along<range&&Math.abs(side)<.95&&dist<best&&!blocked({...this.local.position,y:this.local.position.y+1},{...bot.position,y:bot.position.y+1},this.occluders)){target=bot;best=dist;}}
    this.meleeCooldown=heavy?1.15:.48;events.push({type:'melee-swing',heavy});
    if(target)this.damageBot(target,damage,{x:target.position.x,y:target.position.y+1,z:target.position.z},events,heavy?'knife-heavy':'knife');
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
    this.updateSpawner(dt,events);this.updateAcid(dt,events);
    for (let index=this.bots.length-1;index>=0;index--) {const bot=this.bots[index];
      if (!bot.alive) {
        if(bot.spawned){bot.deathTimer-=dt;if(bot.deathTimer<=0)this.bots.splice(index,1);continue;}
        bot.respawn-=dt;if (bot.respawn<=0) {
          bot.alive=true;bot.health=100;
          if (bot.home) Object.assign(bot.position,bot.home);
          events.push({type:'bot-respawn',entityId:bot.id});
        }
        continue;
      }
      bot.onGround ??=true;bot.verticalVelocity ??=0;const dx=this.local.position.x-bot.position.x,dz=this.local.position.z-bot.position.z,distance=length2D(dx,dz);
      const base=ROGUE.monster[bot.monsterType||'crawler']||ROGUE.monster.crawler;const ranged=bot.monsterType==='acid';
      const desired=ranged ? (distance<9?-1:distance>16?1:0) : (distance>base.meleeRange?1:0);
      const len=distance||1;let mx=dx/len*desired*(bot.moveSpeed||base.speed)*dt,mz=dz/len*desired*(bot.moveSpeed||base.speed)*dt;
      if(bot.stuck>0){const sideX=-dz/len*bot.steer,sideZ=dx/len*bot.steer;mx+=(sideX*.75*dt);mz+=(sideZ*.75*dt);}
      const bx=bot.position.x,bz=bot.position.z;bot.position.onGround=bot.onGround;moveSolid(bot.position,mx,mz,this.cover,this.terrain);const progress=Math.hypot(bot.position.x-bx,bot.position.z-bz);
      if(desired && progress<.01)bot.stuck+=dt;else bot.stuck=Math.max(0,bot.stuck-dt*.5);
      if(bot.stuck>.28 && bot.onGround){bot.verticalVelocity=MOTION.jump;bot.onGround=false;bot.steer*=-1;bot.stuck=0;}
      updateVertical(bot,dt,this.terrain);delete bot.position.onGround;
      bot.lastAttack-=dt;
      bot.attackAnim=Math.max(0,(bot.attackAnim||0)-dt);bot.animation=bot.attackAnim>0?'attack':(progress/dt>5?'run':progress>.005?'move':'idle');
      if (ranged && distance<=base.range && bot.lastAttack<=0 && !blocked(
        {...bot.position,y:bot.position.y+1},{...this.local.position,y:this.local.position.y+.7},this.occluders)){this.spawnAcid(bot,events);bot.lastAttack=base.interval;bot.attackAnim=.35;bot.animation='attack';continue;}
      if (!ranged && (distance>=base.meleeRange || bot.lastAttack>0 || !this.local.alive || blocked(
        {...bot.position,y:bot.position.y+.85},{...this.local.position,y:this.local.position.y+.85},this.occluders))) continue;
      bot.lastAttack=base.interval;bot.attackAnim=.35;bot.animation='attack';this.damagePlayer(base.damage*(bot.damageMultiplier||1),bot.id,events);
    }
  }
  respawn(events) {
    this.stopLaser(events);
    this.local.deaths += 1;
    Object.assign(this.local, {health:100, armor:60, spawnProtection:2.5, position:{...SPAWN}, alive:true, yaw:0,
      pitch:0, reload:0, verticalVelocity:0, moveSpeed:0, onGround:true, fireCooldown:0});
    this.meleeCooldown=0;
    events.push({ type:'respawn' });
  }
}

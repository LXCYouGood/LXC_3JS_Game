import { EYE_HEIGHT, reloadProgress } from '../config/assets.mjs';
import { FIREBALL } from '../config/fireball.mjs';
import { BARRIER, LASER, SLASH } from '../config/abilities.mjs';
import { boxDistance } from '../simulation/Abilities.mjs';
import { ARENA_SIZE, TERRAIN } from '../config/arena.mjs';
import { ROGUE, upgradeCost } from '../config/roguelike.mjs';

export class Hud {
  constructor() {
    this.root = document.querySelector('#hud'); this.boot = document.querySelector('#boot-screen'); this.toastTimer = 0; this.feed = [];
    const keyOf = (id) => id.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase());
    this.el = Object.fromEntries(['network-dot','network-status','match-timer','hud-player-name','hud-player-state','hud-ping','health-bar','health-value','armor-bar','armor-value','kills-value','deaths-value','kd-value','weapon-name','ammo-type','ammo-value','reserve-value','reload-bar','hit-marker','damage-vignette','toast','minimap','boot-status','player-name','server-url','start-button','weapon-1','weapon-2','weapon-3','kill-feed'].map((id) => [keyOf(id), document.getElementById(id)]));
    this.el.serverUrl.value = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname || '127.0.0.1'}:8787`;
    this.el.pingGroup = this.el.hudPing.closest('.ping');
    this.el.startButton.addEventListener('click', () => {
      this.el.bootStatus.textContent = '● 正在接入战斗节点…';
      this.start?.({ name: this.el.playerName.value.trim() || 'RAVEN-07', server: this.el.serverUrl.value.trim() });
    });
    this.el.weapon1.addEventListener('click', () => this.selectWeapon?.('vanguard')); this.el.weapon2.addEventListener('click', () => this.selectWeapon?.('wraith'));this.el.weapon3.addEventListener('click',()=>this.selectWeapon?.('knife'));
    this.el.minimapContext = this.el.minimap.getContext('2d');
    this.channel=document.getElementById('channel-info');this.coverInfo=document.getElementById('cover-info');this.coinButton=document.getElementById('coin-button');
    this.rogueOverlay=document.getElementById('rogue-overlay');this.shopCoins=document.getElementById('shop-coins');this.shopXp=document.getElementById('shop-xp');this.cheatStatus=document.getElementById('cheat-status');
    this.coinButton.addEventListener('click',()=>this.pause?.());
    this.upgradeButtons=[...this.rogueOverlay.querySelectorAll('[data-upgrade]')];
    this.upgradeButtons.forEach(button=>button.addEventListener('click',()=>{const [skill,stat]=button.dataset.upgrade.split(':');this.upgrade?.(skill,stat);}));
    for (const [id,key,title] of [
      ['fireball','Q',`火球 · 火海 ${FIREBALL.duration} 秒 · 冷却 ${FIREBALL.cooldown} 秒`],
      ['slash','E',`直线斩击 · 宽 ${SLASH.width} 米 · 冷却 ${SLASH.cooldown} 秒`],
      ['laser','F',`持续激光 · 锁定移动 ${LASER.duration} 秒 · 结束后冷却 ${LASER.cooldown} 秒`],
    ]) {
      const button=document.getElementById(`${id}-button`);
      this[id]={button,count:document.getElementById(`${id}-count`)};
      button.title=`${key} · ${title} | Esc 解锁后可点击`;
      for (const type of ['pointerdown','mousedown']) button.addEventListener(type,event=>{
        event.stopPropagation();if(type==='mousedown')event.preventDefault();
      });
      button.addEventListener('click',event=>{
        event.stopPropagation();
        if (!button.disabled && !this.root.classList.contains('is-hidden')) this.cast?.(key);
        button.blur();
      });
    }
    this.castButton=this.fireball.button;this.castCount=this.fireball.count;
  }
  onCast(fn) { this.cast=fn; }
  onUpgrade(fn) { this.upgrade=fn; }
  onPause(fn) { this.pause=fn; }
  updateFireball(sim) {
    this.updateButton(this.castButton,this.castCount,'火球（Q）',sim.fireballCooldown,FIREBALL.cooldown,sim);
  }
  updateButton(button,count,name,left,total,sim,active=false) {
    const seconds=Math.ceil(Math.max(0,left-1e-8));
    const disabled=Boolean(seconds || !sim.local.alive || sim.laser);
    const arc=Math.round(360*(active?left/total:1-left/total));
    if (button.arc!==arc) {button.style.setProperty('--arc',`${arc}deg`);button.arc=arc;}
    if (button.seconds===seconds && button.disabled===disabled && button.active===active) return;
    button.classList.toggle('just-ready',button.seconds>0 && !disabled);
    button.classList.toggle('channeling',active);
    button.disabled=disabled;button.seconds=seconds;button.active=active;
    count.textContent=seconds ? String(seconds) : '';
    button.setAttribute('aria-label',seconds ? `${name}，${active?'发射':'冷却'}剩余 ${seconds} 秒` : `${disabled?'暂不可用':'释放'}${name}`);
  }
  updateSkills(sim) {
    const qs=sim.skillStats?.('Q')||FIREBALL,es=sim.skillStats?.('E')||SLASH,fs=sim.skillStats?.('F')||LASER;
    this.updateButton(this.castButton,this.castCount,'火球（Q）',sim.fireballCooldown,qs.cooldown,sim);
    const {laser,slash}=this,beam=sim.laser;
    this.updateButton(slash.button,slash.count,'直线斩击（E）',sim.slashCooldown,es.cooldown,sim);
    const left=beam?fs.duration-beam.age:sim.laserCooldown;
    this.updateButton(laser.button,laser.count,'持续激光（F）',left,beam?fs.duration:fs.cooldown,sim,Boolean(beam));
    this.channel.hidden=!beam;
    if (beam) this.meter(this.channel,`锁定移动  /  慢速瞄准　${left.toFixed(1)} s`,left/LASER.duration);
    const p={...sim.local.position,y:sim.local.position.y+EYE_HEIGHT},d=sim.forwardVector();
    let best=Infinity,wall;
    for (const b of sim.cover) {
      const t=boxDistance(p,d,b,60);
      if (t<best) {wall=b;best=t;}
    }
    if (beam?.end?.block) wall=beam.end.block;
    this.coverInfo.hidden=!wall || (wall.hp===BARRIER.hp && best>15 && !beam);
    if (this.coverInfo.hidden) return;
    const text=wall.hp ? `掩体 ${String(wall.index+1).padStart(2,'0')}　${wall.hp} / ${BARRIER.hp}` :
      wall.remaining ? `复原　${Math.ceil(wall.remaining)} s` : '等待区域清空';
    this.meter(this.coverInfo,text,wall.hp ? wall.hp/BARRIER.hp : 1-wall.remaining/BARRIER.restore);
  }
  meter(el,text,k) {
    if (el.firstElementChild.textContent!==text) el.firstElementChild.textContent=text;
    el.lastElementChild.style.transform=`scaleX(${k})`;
  }
  onStart(fn) { this.start = fn; } onSelectWeapon(fn) { this.selectWeapon = fn; }
  enter(name) { this.el.hudPlayerName.textContent = name; this.root.classList.remove('is-hidden'); this.boot.style.display = 'none'; }
  setNetwork(status, kind = '') { this.el.networkStatus.textContent = status; this.el.networkDot.className = kind; }
  update(sim, network = {}, dt = 0) {
    const {local,weapon} = sim, mag = sim.inventory[local.weaponId], el = this.el;
    const progress = reloadProgress(local.reload), loading = local.reload > 0;
    const phase = progress < .20 ? '抬枪' : progress < .49 ? '取匣' : progress < .77 ? '装入' : '复位';
    el.healthValue.textContent = Math.ceil(local.health);
    el.healthBar.style.width = `${local.health}%`;
    el.armorValue.textContent = Math.ceil(local.armor);
    el.armorBar.style.width = `${(local.armor / 60) * 100}%`;
    el.killsValue.textContent = local.kills; el.deathsValue.textContent = local.deaths;
    el.kdValue.textContent = (local.kills / Math.max(1,local.deaths)).toFixed(2);
    el.weaponName.textContent = weapon.name;
    el.ammoType.textContent = loading ? `换弹 · ${phase}` : weapon.ammoType;
    el.ammoType.classList.toggle('loading',loading);
    el.ammoValue.textContent = local.weaponId==='knife'?'—':sim.infiniteAmmo?'∞':mag.ammo; el.reserveValue.textContent = local.weaponId==='knife'?'':sim.infiniteAmmo?'∞':'/ '+mag.reserve;
    el.reloadBar.style.width = `${progress*100}%`;
    el.weapon1.classList.toggle('active',local.weaponId === 'vanguard');
    el.weapon2.classList.toggle('active',local.weaponId === 'wraith');
    el.weapon3.classList.toggle('active',local.weaponId === 'knife');
    el.hudPlayerState.textContent = sim.laser ? 'LASER // LOCKED' : loading ? 'RELOADING' : (local.alive ? 'ASSAULT // ALIVE' : 'ASSAULT // RESPAWNING');
    const sampled = Number.isFinite(network.ping) && network.ping>0;
    el.pingGroup.style.display = sampled ? '' : 'none';
    if (sampled) el.hudPing.textContent = `${Math.round(network.ping)} ms`;
    el.matchTimer.textContent = sim.spawnEnabled ? '∞' : `${Math.floor(sim.matchTime / 60).toString().padStart(2,'0')}:${Math.floor(sim.matchTime % 60).toString().padStart(2,'0')}`;
    document.getElementById('coin-value').textContent=local.coins;
    document.getElementById('level-value').textContent=local.level;
    document.getElementById('wave-value').textContent=String(sim.wave).padStart(2,'0');
    this.updateRogueShop(sim);
    this.drawMap(sim);
    this.updateSkills(sim);
    el.damageVignette.classList.toggle('show',local.damageFlash>0);
    if (this.toastTimer > 0 && (this.toastTimer -= dt) <= 0) el.toast.classList.remove('show');
  }
  updateRogueShop(sim) {
    this.rogueOverlay.hidden=!sim.paused;this.shopCoins.textContent=sim.local.coins;
    this.shopXp.textContent=sim.local.level>=ROGUE.maxLevel ? 'MAX' : `${sim.local.xp} / ${sim.xpNext}`;
    this.cheatStatus.textContent=sim.noCooldown?'技能冷却：无限（Shift + K 关闭）':'技能冷却：正常（Shift + K 开启）';
    this.cheatStatus.style.color=sim.noCooldown?'#ffd36e':'';
    for(const button of this.upgradeButtons){const [skill,stat]=button.dataset.upgrade.split(':'),level=sim.skillUpgrades[skill][stat],cost=level>=ROGUE.maxSkillLevel?0:upgradeCost(skill,stat,level);button.textContent=level>=ROGUE.maxSkillLevel?`${stat.toUpperCase()}  MAX  / 20`:`${stat.toUpperCase()}  LV ${level}/20　·　${cost} ◈`;button.disabled=!sim.paused||level>=ROGUE.maxSkillLevel||sim.local.coins<cost;}
  }
  drawMap(sim) {
    const ctx=this.el.minimapContext,size=168,span=sim.fullMap?ARENA_SIZE:84,scale=size/span;
    const centerX=sim.fullMap?0:sim.local.position.x,centerZ=sim.fullMap?0:sim.local.position.z;
    const mapX=x=>(x-centerX+span/2)*scale,mapZ=z=>(z-centerZ+span/2)*scale;
    ctx.clearRect(0,0,size,size); ctx.fillStyle='rgba(6,25,33,.84)'; ctx.fillRect(0,0,size,size);
    ctx.strokeStyle='rgba(84,203,218,.23)'; ctx.lineWidth=1;
    for(let i=0;i<=span;i+=span/6) {
      ctx.beginPath(); ctx.moveTo(i*scale,0); ctx.lineTo(i*scale,size);
      ctx.moveTo(0,i*scale); ctx.lineTo(size,i*scale); ctx.stroke();
    }
    const dot=({position:p},radius,color)=>{
       ctx.fillStyle=color;ctx.beginPath();ctx.arc(mapX(p.x),mapZ(p.z),radius,0,Math.PI*2);ctx.fill();
    };
    for(const t of TERRAIN){ctx.fillStyle=t.top>=3?'#3a9cb0aa':'#6b849088';ctx.fillRect(mapX(t.x-t.w/2),mapZ(t.z-t.d/2),t.w*scale,t.d*scale);}
    for(const b of sim.cover) {
      ctx.fillStyle=b.hp===0?'#5b799066':b.stage?'#ffc16b':'#80a8bb';
      ctx.fillRect(mapX(b.x0),mapZ(b.z0),(b.x1-b.x0)*scale,(b.z1-b.z0)*scale);
    }
    for(const a of sim.lasers.values()) if(a.end) {
      ctx.strokeStyle=a===sim.laser?'#d1aaff':'#ff7587';ctx.beginPath();
      ctx.moveTo(mapX(a.origin.x),mapZ(a.origin.z));ctx.lineTo(mapX(a.end.point.x),mapZ(a.end.point.z));ctx.stroke();
    }
    for(const cast of sim.casts.values()) {
      const mine = cast.owner==='self';
      if (cast.age<cast.path.flight) dot(cast,2.4,mine?'#ffc550':'#ff575c');
      else {
        dot(cast,FIREBALL.burnRadius*scale,mine?'#ff921b66':'#ff263a70');
        ctx.strokeStyle = mine?'#ffbe56':'#ff6565'; ctx.stroke();
      }
    }
    for(const bot of sim.bots) if(bot.alive) dot(bot,2.6,'rgba(133,170,180,.65)');
    for(const player of sim.remotePlayers.values()) if(player.alive!==false) dot(player,3,'#65f4a9');
    dot(sim.local,3.3,'#48e8ff');
     const {position,yaw}=sim.local,x=mapX(position.x),z=mapZ(position.z);
    ctx.strokeStyle='#48e8ff';ctx.beginPath();ctx.moveTo(x,z);
    ctx.lineTo(x-Math.sin(yaw)*14,z-Math.cos(yaw)*14);ctx.stroke();
  }
  showHit() { this.el.hitMarker.classList.add('show'); clearTimeout(this.hitTimer); this.hitTimer = setTimeout(() => this.el.hitMarker.classList.remove('show'), 115); }
  toast(text, duration = 2.2) { this.el.toast.textContent = text; this.el.toast.classList.add('show'); this.toastTimer = duration; }
  addFeed(killer, victim = 'TRAINING TARGET') { this.feed.unshift({ killer, victim, id: `${Date.now()}-${Math.random()}` }); this.feed = this.feed.slice(0, 3); this.el.killFeed.innerHTML = this.feed.map((item) => `<div><b>${item.killer}</b> <em>✕</em> ${item.victim}</div>`).join(''); }
}

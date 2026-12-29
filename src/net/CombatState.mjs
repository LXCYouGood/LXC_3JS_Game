// Twin-player relay. Send launch poses, acknowledgements and monotonic contact counts,
// not per-frame particles or damage amounts. Each peer decides hits on its own body.
import { LASER, SLASH, BARRIER } from '../config/abilities.mjs';
import { FIREBALL } from '../config/fireball.mjs';
import { attack, advanceSlash } from '../simulation/Abilities.mjs';
import { strike, rebuild, inside } from '../simulation/Cover.mjs';

const kinds=['slash','laser'];
const rates=[SLASH.damage,LASER.coverDamage,FIREBALL.blastDamage,FIREBALL.burnDamage];
const sources=['slash','laser','fireball','burn'];
const pack=a=>a ? {sequence:a.sequence,launch:a.launch,age:a.age} : null;
const validPosition=p=>p && [p.x,p.y,p.z].every(Number.isFinite) && Math.abs(p.x)<=34 && Math.abs(p.z)<=34 && p.y>=1 && p.y<=2.5;
const validAngles=p=>Number.isFinite(p?.yaw) && Number.isFinite(p.pitch) && Math.abs(p.pitch)<=1.37;
const count=n=>Number.isSafeInteger(n) && n>=0;

function packCover(boxes) {
  const packets=[];
  for (const b of boxes) {
    if (!b.generation && b.hp===BARRIER.hp) continue;
    packets.push([b.index,b.generation,...b.own,b.hp?null:b.remaining,b.point]);
  }
  return packets;
}

function mergeCover(sim,packets,pose,events) {
  if (!Array.isArray(packets) || packets.length>sim.cover.length) return;
  for (const packet of packets) {
    if (!Array.isArray(packet) || packet.length!==8) continue;
    const [index,gen,e,f,q,burn,remaining,point]=packet,b=sim.cover[index],hits=[e,f,q,burn];
    if (!count(index) || !b || !count(gen) || gen<b.generation ||
      !hits.every((v,i)=>count(v) && v<=Math.ceil(BARRIER.hp/rates[i])) ||
      (remaining!==null && (!Number.isFinite(remaining) || remaining<0 || remaining>BARRIER.restore))) continue;
    if (hits.some(Boolean) && (!point || ![point.x,point.y,point.z].every(Number.isFinite) ||
      point.x<b.x0-.01 || point.x>b.x1+.01 || point.y<-.01 || point.y>b.top+.01 || point.z<b.z0-.01 || point.z>b.z1+.01)) continue;
    if (gen>b.generation) {
      if (!b.hp && inside(sim.local.position,b)) continue;
      rebuild(b,events);b.generation=gen;
    }
    let amount=0,source;
    for (let i=0;i<4;i++) {
      if (hits[i]<=b.heard[i]) continue;
      amount+=(hits[i]-b.heard[i])*rates[i];b.heard[i]=hits[i];source=sources[i];
    }
    if (amount && b.hp) {
      const x=point.x-pose.position.x,z=point.z-pose.position.z,m=Math.hypot(x,z)||1;
      strike(b,amount,point,{x:x/m,y:0,z:z/m},events,source,false);
    }
    if (!b.hp && remaining!==null) b.remaining=Math.min(b.remaining,remaining);
  }
}

export class CombatState {
  constructor() {
    this.history=new Map();this.reports=new Map();this.acks=new Map();this.ended=null;
  }
  pack(sim) {
    const reports=[];
    for (const {until,receipt} of this.reports.values()) if (until>sim.skillTime) reports.push(receipt);
    return {slash:pack(sim.slash),laser:pack(sim.laser),ended:this.ended,cover:packCover(sim.cover),reports};
  }
  forget(id,sim) {
    sim.slashes.delete(id);sim.lasers.delete(id);this.history.delete(id);this.reports.clear();
    // In a two-person room the survivor relays the previous partner's share to a new joiner.
    for (const b of sim.cover) {
      for (let i=0;i<4;i++) b.own[i]=Math.min(Math.ceil(BARRIER.hp/rates[i]),b.own[i]+b.heard[i]);
      b.heard.fill(0);
    }
  }
  receipt(a,tick,killed,now) {
    const {kind,owner,sequence}=a;
    this.reports.set(kind,{until:now+1.5,receipt:{kind,owner,sequence,tick,killed}});
  }
  acknowledge(sim,id,report,events) {
    const {kind,owner,sequence,tick,killed}=report ?? {};
    if (!sim.playerId || owner!==sim.playerId || !kinds.includes(kind) || !count(tick) || !tick ||
        !sequence || sequence!==sim[`${kind}Sequence`]) return;
    if (kind==='slash' ? (tick!==1 || !sim.slashCooldown) :
      (tick>LASER.duration/LASER.tick || (!sim.laser && !sim.laserCooldown))) return;
    const old=this.acks.get(kind);
    if (old?.sequence===sequence && (old.killed || tick<=old.tick)) return;
    this.acks.set(kind,{sequence,tick,killed:killed===true});
    events.push({type:'skill-confirm',source:kind});
    if (killed===true) {
      ++sim.local.kills;events.push({type:'kill',remote:true,entityId:id,source:kind});
    }
  }
  read(sim,id,state) {
    const msg=state.combat,events=[];
    if (!msg || !validPosition(state.position)) return events;
    const history=this.history.get(id) ?? {};
    this.history.set(id,history);
    for (const kind of kinds) {
      const laser=kind==='laser',table=laser?sim.lasers:sim.slashes;
      const duration=laser?LASER.duration:SLASH.range/SLASH.speed;
      const active=table.get(id),packet=msg[kind],old=history[kind];
      if (!packet) {
        if (laser && active && msg.ended?.sequence===active.sequence && Number.isFinite(msg.ended.age)
            && msg.ended.age>=0 && msg.ended.age<=duration) {
          sim.stepAttack(active,Math.max(0,msg.ended.age-active.age),events);
          table.delete(id);old.next=sim.skillTime+LASER.cooldown;
        }
        continue;
      }
      const {sequence,launch,age}=packet;
      if (!count(sequence) || !sequence || !validAngles(launch) || !validPosition(launch.position) ||
          !Number.isFinite(age) || age<0 || age>=duration || (laser && !validAngles(state))) continue;
      if (old?.sequence===sequence) {
        if (!active || age<=old.seen) continue;
        if (laser) {
          const dx=state.yaw-active.pose.yaw,dy=state.pitch-active.pose.pitch;
          const fraction=Math.min(1,LASER.turnRate*(age-old.seen+.001)/(Math.hypot(dx,dy)||1));
          active.pose.yaw+=dx*fraction;active.pose.pitch+=dy*fraction;
        }
        old.seen=age;
        if (age>active.age) sim.stepAttack(active,age-active.age,events);
      } else if (!old || (sequence>old.sequence && sim.skillTime+.08>=old.next)) {
        // Late join: start from the current front/tick, never replay damage from before joining.
        const a=attack(kind,launch,sequence,id,age);
        if (laser) {
          a.pose={yaw:state.yaw,pitch:state.pitch};sim.stepAttack(a,0,events);
        } else if (age>0) {
          a.age=0;advanceSlash(a,age,sim.cover,[],()=>{},()=>{});
        }
        table.set(id,a);
        history[kind]={sequence,seen:age,next:sim.skillTime+(laser?duration+LASER.cooldown:SLASH.cooldown)-age};
      }
    }
    mergeCover(sim,msg.cover,state,events);
    sim.refreshFootprints(events);
    if (Array.isArray(msg.reports)) for (const report of msg.reports.slice(0,2)) this.acknowledge(sim,id,report,events);
    return events;
  }
}

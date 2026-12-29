// The run is intentionally generous at the start and becomes an attrition test after the
// spawn cadence floor. All formulas are deterministic so a replay can reproduce a build.
export const ROGUE = Object.freeze({
  maxLevel:100, maxSkillLevel:20,
  xpBase:20, xpExponent:1.25,
  monster:{
    crawler:{hp:18,damage:4,speed:1.4,interval:1.5,gold:1,xp:10,meleeRange:1.8},
    acid:{hp:30,damage:6,speed:.8,interval:2.2,gold:2,xp:20,meleeRange:10,range:22},
    brute:{hp:80,damage:12,speed:1,interval:1.8,gold:2,xp:30,meleeRange:2.2},
  },
  spawn:{baseInterval:2.5,decay:.965,floor:.35,maxAliveBase:10,maxAlivePerWave:1.5,
    waveSize:10,interWaveBreak:6,interWaveFloor:2,speedCapWave:51},
  skillCosts:{
    Q:{damage:[6,1.10],cooldown:[8,1.12],range:[5,1.08]},
    E:{damage:[8,1.10],cooldown:[10,1.12],range:[7,1.08]},
    F:{damage:[14,1.10],cooldown:[18,1.12],range:[12,1.08]},
  },
});

export const xpToNext=level=>level>=ROGUE.maxLevel ? 0 : Math.ceil(ROGUE.xpBase*level**ROGUE.xpExponent);
export const upgradeCost=(skill,stat,level)=>{
  const [base,growth]=ROGUE.skillCosts[skill][stat];
  return Math.ceil(base*growth**level);
};
export const skillMultiplier=(level,stat)=>stat==='damage' ? 1+.06*level
  : stat==='cooldown' ? Math.max(.30,1-.035*level) : 1+.04*level;
export const waveFor=(kills)=>Math.max(1,1+Math.floor(kills/ROGUE.spawn.waveSize));
export const spawnInterval=wave=>Math.max(ROGUE.spawn.floor,ROGUE.spawn.baseInterval*ROGUE.spawn.decay**(wave-1));
export const monsterMultiplier=(wave,stat)=>{
  const capped=Math.min(wave,57),post=Math.max(0,wave-57);
  return stat==='hp' ? 1.04**(capped-1)*1.08**post : 1.025**(capped-1)*1.06**post;
};

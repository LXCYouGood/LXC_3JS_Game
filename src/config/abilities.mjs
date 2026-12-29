// Seconds, HP and world units. Width is the full span, not a radius.
export const SLASH = Object.freeze({
  range:42, width:8, speed:60, damage:40, cooldown:8, lanes:33,
});
export const LASER = Object.freeze({
  range:60, width:3, duration:8, tick:.2, damage:4, coverDamage:6,
  sensitivity:.18, turnRate:12*Math.PI/180, cooldown:16, // cooldown starts on release
});
export const BARRIER = Object.freeze({ hp:120, step:40, restore:10, clearance:.43 });

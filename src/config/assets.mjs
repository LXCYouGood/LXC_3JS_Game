// Stable runtime IDs. Replace the source path later without touching gameplay code.
export const ASSET_MANIFEST = Object.freeze({
  environment: {
    arena: { type: 'procedural', source: 'assets/environment/arena.glb', fallback: 'procedural-arena' },
    metalPanel: { type: 'texture', source: 'assets/environment/arena-metal-panel.png', fallback: 'flat-metal' },
    decals: { type: 'texture', source: 'assets/fx/hazard-decals.png', fallback: 'grid-lines' },
  },
  characters: {
    operator: { type: 'model', source: 'assets/characters/enemy-operator.glb', fallback: 'procedural-operator' },
    target: { type: 'model', source: 'assets/characters/enemy-operator.glb', fallback: 'procedural-target' },
    monster: { type:'model', source:'assets/monster-rigged.glb', fallback:'procedural-monster' },
  },
  weapons: {
    vanguard: { type: 'model', source: 'assets/weapons/vanguard.glb', fallback: 'procedural-carbine' },
    wraith: { type: 'model', source: 'assets/weapons/wraith.glb', fallback: 'procedural-pistol' },
    vanguardMaterial: { type: 'texture', source: 'assets/weapons/vanguard-material.png', fallback: 'gunmetal' },
  },
  ui: { font: { type: 'font', source: 'assets/ui/mono.woff2', fallback: 'system-mono' } },
  audio: {
    rifle: { type: 'audio', source: 'assets/audio/rifle-shot.ogg', fallback: 'procedural-beep' },
    hit: { type: 'audio', source: 'assets/audio/hit-confirm.ogg', fallback: 'procedural-beep' },
  },
});

export const EYE_HEIGHT = 1.45; // offset from simulation position, not floor height
export const RELOAD_SECONDS = 1.18;
export const reloadProgress = left => left > 0 ? Math.max(0, 1 - left / RELOAD_SECONDS) : 0;

export const WEAPONS = Object.freeze({
  vanguard: { id: 'vanguard', name: 'VANGUARD', ammoType: '5.56 NATO', magSize: 30, reserve: 90, fireInterval: 0.105, damage: 34, spread: .018, range: 95 },
  wraith: { id: 'wraith', name: 'WRAITH', ammoType: '9MM', magSize: 12, reserve: 48, fireInterval: .24, damage: 46, spread: .008, range: 70 },
  knife: { id:'knife', name:'CARVER', ammoType:'MELEE', magSize:Infinity, reserve:0, fireInterval:.42, damage:34, spread:0, range:3.1 },
});

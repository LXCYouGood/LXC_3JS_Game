import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/GLTFLoader.js';
import { ASSET_MANIFEST, EYE_HEIGHT } from '../config/assets.mjs';
import { ViewWeapon } from './WeaponRig.mjs';
import { OperatorRig, prepareOperator } from './OperatorRig.mjs';
import { ARENA_SIZE, BEACONS, PAD, TERRAIN, WALL_HEIGHT, WALL_INNER } from '../config/arena.mjs';
import { CombatFX } from './CombatFX.mjs';
import { FireballFX } from './FireballFX.mjs';

const mat = (color, roughness = .55, metalness = .2, emissive = 0x000000, emissiveIntensity = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity });

export class SceneView {
  constructor({ canvas, camera }) {
    this.canvas = canvas; this.camera = camera; this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(0x091923); this.scene.fog = new THREE.Fog(0x0a1c27, 72, ARENA_SIZE*1.35);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8)); this.renderer.setSize(innerWidth, innerHeight); this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.12; this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera.rotation.order = 'YXZ'; this.camera.fov = 78; this.camera.near = .05; this.camera.far = ARENA_SIZE*1.35; this.camera.updateProjectionMatrix();
    this.world = new THREE.Group(); this.scene.add(this.world); this.remote = new Map(); this.botMeshes = new Map(); this.acidMeshes = new Map(); this.effects = []; this.enemyTemplate = null;
    this.arenaMaterials = []; this.hazardMaterials = []; this.textureLoader = new THREE.TextureLoader(); this.gltfLoader = new GLTFLoader();this.monsterTemplate=null;this.monsterAnimations=[];
    this.setupLighting(); this.createArena();
    this.fireballs = new FireballFX(this.world);
    this.combat = new CombatFX(this.world);
    this.weapon = new ViewWeapon(this.loadRuntimeTextures());
    this.modelsReady = this.loadProductionModels();
    this.resize = this.resize.bind(this); addEventListener('resize', this.resize); this.resize();
  }
  loadRuntimeTextures() {
    const load = (path, bucket, repeatX, repeatY = repeatX) => this.textureLoader.load(path, (texture) => {
      texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
      texture.repeat.set(repeatX,repeatY);texture.anisotropy=Math.min(this.renderer.capabilities.getMaxAnisotropy(),8);
      bucket.forEach(material=>{material.map=texture;material.needsUpdate=true;});
      if (bucket===this.arenaMaterials) for (const wall of this.combat.walls) wall.setMetal(texture.image);
    }, undefined, () => { /* procedural material remains as fallback */ });
    load(ASSET_MANIFEST.environment.metalPanel.source, this.arenaMaterials, 3.2, 4.4);
    load(ASSET_MANIFEST.environment.decals.source, this.hazardMaterials, 2.5, 1);
    return load(ASSET_MANIFEST.weapons.vanguardMaterial.source, [], 1.35, 1.35);
  }
  registerMaterial(material, bucket) { bucket.push(material); return material; }
  async loadProductionModels() {
    const load = async (asset, install) => {
      try {
        const { scene, animations } = await this.gltfLoader.loadAsync(asset.source);
        install(scene,animations||[]);
        return true;
      } catch (error) {
        console.warn('Using fallback:', asset.source, error);
        return false;
      }
    };
    return Promise.all([
      load(ASSET_MANIFEST.characters.operator, scene => {
        this.enemyTemplate = prepareOperator(scene);
        this.replaceExistingActors();
        this.weapon.installHands(scene);
      }),
      load(ASSET_MANIFEST.characters.monster,(scene,animations)=>{this.monsterTemplate=scene;this.monsterAnimations=animations;this.replaceExistingMonsters();}),
      load(ASSET_MANIFEST.weapons.vanguard, scene => this.weapon.installRifle(scene)),
    ]);
  }
  createProductionActor(phase) {
    const rig = new OperatorRig(this.enemyTemplate, this.weapon.guns.vanguard, phase);
    rig.root.rig = rig;
    return rig.root;
  }
  removeActor(mesh) {
    if (mesh.rig) mesh.rig.dispose();
    else if(mesh.monsterRigged) mesh.removeFromParent();
    else {
      mesh.removeFromParent();
      mesh.traverse(node => { if (node.isMesh) { node.geometry.dispose(); node.material.dispose(); } });
    }
  }
  replaceExistingActors() {
    for (const actors of [this.remote]) {
      let phase = 0;
      for (const [id, old] of actors) {
        const mesh = this.createProductionActor(phase);
        mesh.position.copy(old.position); mesh.rotation.y = old.rotation.y; mesh.visible = old.visible;
        this.removeActor(old); actors.set(id,mesh); this.world.add(mesh);
        phase = (phase+.31)%1;
      }
    }
  }
  replaceExistingMonsters() {
    for(const [id,old] of this.botMeshes){const next=this.createMonsterActor(old.monsterType||'crawler');next.position.copy(old.position);next.visible=old.visible;this.removeActor(old);this.botMeshes.set(id,next);this.world.add(next);}
  }
  setupLighting() {
    this.scene.add(new THREE.HemisphereLight(0x98e7ff, 0x10202b, 1.6));
    const sun = new THREE.DirectionalLight(0xd1f5ff, 2.2); sun.position.set(-90, 100, 70); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = -190; sun.shadow.camera.right = 190; sun.shadow.camera.top = 190; sun.shadow.camera.bottom = -190; this.scene.add(sun);
    const cyan = new THREE.PointLight(0x4beeff, 17, 30, 2); cyan.position.set(-16, 4.5, -12); this.scene.add(cyan); const red = new THREE.PointLight(0xff3659, 13, 26, 2); red.position.set(18, 3.5, 16); this.scene.add(red);
  }
  createArena() {
    const skyMaterial = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { top: { value: new THREE.Color(0x06121d) }, middle: { value: new THREE.Color(0x102c37) }, horizon: { value: new THREE.Color(0x29515b) } },
      vertexShader: 'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: 'uniform vec3 top; uniform vec3 middle; uniform vec3 horizon; varying vec2 vUv; void main(){float h=smoothstep(0.0,0.62,vUv.y); vec3 c=mix(horizon,middle,h); c=mix(c,top,smoothstep(0.62,1.0,vUv.y)); float bands=smoothstep(0.48,0.52,abs(sin(vUv.y*38.0))); c+=bands*0.012; gl_FragColor=vec4(c,1.0);}',
    });
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(520, 300), skyMaterial); sky.position.set(0, 76, -226); this.world.add(sky);
    const floorMaterial = this.registerMaterial(mat(0xffffff, .78, .22), this.arenaMaterials); const floor = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE), floorMaterial); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; this.world.add(floor);
    const grid = new THREE.GridHelper(ARENA_SIZE, 84, 0x31515c, 0x1d303a); grid.position.y = .015; grid.material.opacity = .36; grid.material.transparent = true; this.world.add(grid);
    const addBox = (x, y, z, sx, sy, sz, color, accent = null, textured = false) => { const group = new THREE.Group(); const boxMaterial = textured ? this.registerMaterial(mat(0xffffff, .48, .36), this.arenaMaterials) : mat(color, .48, .36); const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), boxMaterial); mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh); if (accent) { const stripeMaterial = textured ? this.registerMaterial(mat(0xffffff, .32, .4, accent, 2.6), this.hazardMaterials) : mat(accent, .32, .4, accent, 2.6); const stripe = new THREE.Mesh(new THREE.BoxGeometry(sx * .78, .06, .04), stripeMaterial); stripe.position.set(x, y + sy * .3, z - sz / 2 - .025); group.add(stripe); } this.world.add(group); return group; };
    const outer=WALL_INNER+.6,span=ARENA_SIZE+1.2;
    addBox(0,WALL_HEIGHT/2,-outer,span,WALL_HEIGHT,1.2,0x12222c,0x38cfe2,true);
    addBox(0,WALL_HEIGHT/2,outer,span,WALL_HEIGHT,1.2,0x12222c,0x38cfe2,true);
    addBox(-outer,WALL_HEIGHT/2,0,1.2,WALL_HEIGHT,span,0x12222c,0x38cfe2,true);
    addBox(outer,WALL_HEIGHT/2,0,1.2,WALL_HEIGHT,span,0x12222c,0xff4c6c,true);
    for (const t of TERRAIN) {
      const accent=BEACONS.find(b=>b.key===t.sector)?.color ?? 0x43d8e8;
      const body=t.kind==='step'||t.kind==='jump-box' ? 0x273d48 : 0x1b303c;
      addBox(t.x,(t.base+t.top)/2,t.z,t.w,t.top-t.base,t.d,body,accent,false);
      const cap=new THREE.Mesh(new THREE.BoxGeometry(Math.max(.5,t.w*.88),.08,Math.max(.5,t.d*.88)),mat(accent,.32,.42,accent,1.6));
      cap.position.set(t.x,t.top+.04,t.z);cap.castShadow=true;this.world.add(cap);
    }
    for (const beacon of BEACONS) {
      const post=new THREE.Mesh(new THREE.CylinderGeometry(.28,.44,beacon.y+5,8),mat(0x203942,.42,.5));
      post.position.set(beacon.x,(beacon.y+5)/2,beacon.z);post.castShadow=true;this.world.add(post);
      const light=new THREE.Mesh(new THREE.BoxGeometry(2.4,.12,.12),mat(beacon.color,.22,.3,beacon.color,4));
      light.position.set(beacon.x,beacon.y+4.8,beacon.z);this.world.add(light);
      const ring=new THREE.Mesh(new THREE.TorusGeometry(2.1,.08,8,36),mat(beacon.color,.3,.5,beacon.color,2.2));
      ring.rotation.x=Math.PI/2;ring.position.set(beacon.x,beacon.y+.12,beacon.z);this.world.add(ring);
    }
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(PAD.radius, PAD.radius, PAD.height, 48), mat(0x23434d, .5, .3, 0x0c6473, .4)); pad.position.set(PAD.x,PAD.height/2,PAD.z); this.world.add(pad);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.2, .07, 8, 48), mat(0x53edf8, .3, .5, 0x32d7e8, 2)); ring.rotation.x = Math.PI / 2; ring.position.set(PAD.x, .1, PAD.z); this.world.add(ring);
  }
  createActor(color, accent, target = false) {
    const root = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(.43, .69, 5, 10),mat(color));
    body.position.y = 1.48; body.castShadow = true; root.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(.32,14,10), mat(0xc5d4d5));
    head.position.y = 2.36; root.add(head);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(.42,.1,.05),mat(accent,.2,.4,accent,1.2));
    visor.position.set(0,2.4,.28); root.add(visor);
    root.feet = [-1,1].map(side => {
      const leg = new THREE.Group(), boot = new THREE.Mesh(new THREE.CapsuleGeometry(.16,.85,4,8),mat(color));
      boot.position.y = -.51; leg.add(boot); leg.position.set(side*.2,1.1,0); root.add(leg); return leg;
    });
    return root;
  }
  createMonsterActor(type='crawler') {
    if(this.monsterTemplate){
      const wrapper=new THREE.Group(),visual=this.monsterTemplate.clone(true);wrapper.monsterType=type;wrapper.monsterRigged=true;wrapper.monsterVisual=visual;wrapper.monsterMixer=new THREE.AnimationMixer(visual);wrapper.monsterActions={};wrapper.monsterCurrent=null;
      visual.traverse(n=>{if(n.isMesh){n.castShadow=true;n.receiveShadow=true;}});
      const raw=new THREE.Box3().setFromObject(visual),height=Math.max(.01,raw.max.y-raw.min.y),scale=2.45/height;visual.scale.setScalar(scale);visual.position.y=-raw.min.y*scale;wrapper.add(visual);
      for(const clip of this.monsterAnimations){const name=clip.name.toLowerCase();const key=name.includes('walk')||name.includes('run')?'walk':name.includes('idle')?'idle':name.includes('attack')?'attack':null;if(key&&!wrapper.monsterActions[key])wrapper.monsterActions[key]=wrapper.monsterMixer.clipAction(clip);}
      return wrapper;
    }
    const palette={crawler:[0x8d3f5d,0xff7890],acid:[0x416f58,0x8affad],brute:[0x5b4d85,0xc49bff]}[type]||[0x8d3f5d,0xff7890];
    const root=new THREE.Group();root.monsterType=type;root.feet=[];root.animTime=0;
    const body=new THREE.Mesh(new THREE.SphereGeometry(.72,14,10),mat(palette[0],.78,.18));body.scale.set(1.15,.92,1.35);body.position.y=1.05;root.add(body);root.monsterBody=body;
    const head=new THREE.Mesh(new THREE.SphereGeometry(.46,12,9),mat(palette[0],.72,.18));head.scale.set(1,.9,.8);head.position.set(0,1.86,-.18);root.add(head);root.monsterHead=head;
    for(const side of [-1,1]){
      const eye=new THREE.Mesh(new THREE.SphereGeometry(.085,8,6),mat(palette[1],.25,.05,palette[1],5));eye.position.set(side*.2,1.94,-.55);root.add(eye);
      for(let i=0;i<2;i++){const leg=new THREE.Mesh(new THREE.CapsuleGeometry(.12,.65,4,7),mat(palette[0],.8,.1));leg.position.set(side*(.32+i*.18),.55,.12-i*.35);leg.rotation.z=side*(.25+i*.18);root.add(leg);root.feet.push(leg);}
    }
    if(type==='acid'){const sac=new THREE.Mesh(new THREE.SphereGeometry(.34,12,8),mat(0x3f9d65,.35,.1,0x56ff9a,2.5));sac.scale.set(1.25,.8,1);sac.position.set(0,1.45,.35);root.add(sac);}
    if(type==='brute')for(let i=0;i<3;i++){const spike=new THREE.Mesh(new THREE.ConeGeometry(.16,.65,6),mat(palette[1],.55,.25,palette[1],1));spike.position.set((i-1)*.28,1.95,.15);spike.rotation.x=-Math.PI/2;root.add(spike);}
    return root;
  }
  syncActor(table, actor, dt, remote) {
    const {id, position:p} = actor;
    if (!p || ![p.x,p.y,p.z].every(Number.isFinite)) return;
    let mesh = table.get(id),kind=actor.monsterType||'crawler';
    if (!mesh || (!remote && mesh.monsterType!==kind)) {
      if(mesh)this.removeActor(mesh);
      mesh = remote ? (this.enemyTemplate ? this.createProductionActor((table.size*.31)%1)
        : this.createActor(0x287888,0x48ecff)) : this.createMonsterActor(kind);
      mesh.visible = false; table.set(id,mesh); this.world.add(mesh);
    }
    const old = mesh.position;
    const snap = !mesh.visible || Math.hypot(p.x-old.x,p.z-old.z)>2.5;
    const amount = remote && !snap ? 1-Math.exp(-dt*24) : 1;
    const dx = (p.x-old.x)*amount, dz = (p.z-old.z)*amount;
    old.set(old.x+dx, old.y+(p.y-1-old.y)*amount, old.z+dz);
    const toEyeX = this.camera.position.x-old.x, toEyeZ = this.camera.position.z-old.z;
    mesh.visible = actor.alive !== false && Math.hypot(toEyeX,toEyeZ)>.52;
    if (!mesh.visible) return;
    const yaw = remote ? (Number.isFinite(actor.yaw) ? actor.yaw : 0)+Math.PI : Math.atan2(toEyeX,toEyeZ);
    const diff = yaw-mesh.rotation.y;
    mesh.rotation.y += Math.atan2(Math.sin(diff),Math.cos(diff)) * (snap ? 1 : 1-Math.exp(-dt*17));
    if (mesh.rig) {
      mesh.rig.carry(this.weapon.guns[actor.weaponId === 'wraith' ? 'wraith' : 'vanguard']);
      if (snap) mesh.rig.resetMotion();
      mesh.rig.pose(dt, snap?0:dx, snap?0:dz, mesh.rotation.y);
    } else if (mesh.monsterType) {
      if(mesh.monsterMixer){const state=actor.animation||'idle',key=state==='attack'?'attack':(state==='move'||state==='run'?'walk':'idle'),action=mesh.monsterActions[key]||mesh.monsterActions.walk;if(action&&mesh.monsterCurrent!==action){mesh.monsterCurrent?.fadeOut(.12);action.reset().fadeIn(.12).play();mesh.monsterCurrent=action;}mesh.monsterMixer.update(dt);if(!action)mesh.monsterVisual.position.y=-.01+.025*Math.sin((mesh.animTime+=dt)*2.4);}
      mesh.animTime=(mesh.animTime||0)+dt;const state=actor.animation||((Math.hypot(dx,dz)/Math.max(dt,.001))>5?'run':Math.hypot(dx,dz)>0.005?'move':'idle');
      const rate=state==='run'?15:state==='move'?9:2.4,gait=state==='idle'?Math.sin(mesh.animTime*rate)*.018:Math.sin(mesh.animTime*rate)*.42;
      mesh.monsterBody.position.y=1.05+Math.abs(gait)*.035;mesh.monsterHead.position.y=1.86+Math.sin(mesh.animTime*rate*2)*.018;
      for(let i=0;i<mesh.feet.length;i++)mesh.feet[i].rotation.x=(i%2? -1:1)*gait;
      if(state==='attack'){const pulse=Math.sin(Math.min(1,(actor.attackAnim||0)/.35)*Math.PI);mesh.monsterHead.rotation.x=-pulse*.42;mesh.monsterBody.rotation.z=Math.sin(mesh.animTime*31)*.06*pulse;}
      else {mesh.monsterHead.rotation.x*=Math.exp(-dt*12);mesh.monsterBody.rotation.z*=Math.exp(-dt*12);}
    } else if (mesh.feet?.length) {
      mesh.step = (mesh.step || 0) + (snap ? 0 : Math.hypot(dx,dz)*6);
      const stride = Math.sin(mesh.step)*Math.min(.34,Math.hypot(dx,dz)/Math.max(dt,.001));
      mesh.feet[0].rotation.x = stride; mesh.feet[1].rotation.x = -stride;
    }
  }
  syncBots(bots,dt) {
    for (const bot of bots) this.syncActor(this.botMeshes,bot,dt,false);
    for (const [id,mesh] of this.botMeshes) if (!bots.some(bot=>bot.id===id)) { this.removeActor(mesh); this.botMeshes.delete(id); }
  }
  syncRemote(players,dt) {
    for (const player of players.values()) this.syncActor(this.remote,player,dt,true);
    for (const [id,mesh] of this.remote) if (!players.has(id)) { this.removeActor(mesh); this.remote.delete(id); }
  }
  syncAcid(shots,dt) {
    for(const [id,shot] of shots){
      let mesh=this.acidMeshes.get(id);
      if(!mesh){mesh=new THREE.Mesh(new THREE.SphereGeometry(.14,10,8),mat(0x62ff9b,.22,.08,0x49ff8f,3));mesh.trail=new THREE.PointLight(0x48ff8a,2,4);mesh.add(mesh.trail);this.acidMeshes.set(id,mesh);this.world.add(mesh);}
      mesh.position.set(shot.position.x,shot.position.y,shot.position.z);mesh.rotation.x+=dt*8;mesh.rotation.z+=dt*5;
    }
    for(const [id,mesh] of this.acidMeshes)if(!shots.has(id)){mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();this.acidMeshes.delete(id);}
  }
  updateCamera(local, dt) {
    this.camera.position.set(local.position.x, local.position.y + EYE_HEIGHT, local.position.z);
    this.camera.rotation.set(local.pitch, local.yaw, 0, 'YXZ');
    this.weapon.update(local, dt, this.camera.aspect);
  }
  handleEvent(event) {
    this.combat.handle(event);
    if (event.type==='fireball-cast' || event.type==='slash-cast') this.weapon.cast();
    if(event.type==='melee-swing')this.weapon.melee(event.heavy);
    if (event.type === 'shot') {
      if (event.local) this.weapon.fire();
      else {
        const rig = this.remote.get(event.id)?.rig;
        if (rig) rig.recoil = 1;
      }
      const { origin, direction, hit, muzzle } = event.shot;
      const start = event.local ? this.getMuzzleWorldPosition() : (muzzle || origin);
      const end = hit?.point || new THREE.Vector3().copy(origin).addScaledVector(direction, 55);
      this.tracer(start, end);
    }
    if (event.type === 'hit') {
      const rig = this.botMeshes.get(event.entityId)?.rig;
      if (rig) rig.reaction = 1;
      this.impact(event.point, 0xff647b);
    }
    if (event.type === 'damage') {
      const rig = this.botMeshes.get(event.entityId)?.rig;
      if (rig) rig.recoil = 1;
    }
    if(event.type==='acid-hit')this.impact(event.point,0x6dff9a);
  }
  getMuzzleWorldPosition() { return this.weapon.muzzlePosition(this.camera); }
  tracer(origin, point) {
    const start = new THREE.Vector3().copy(origin), end = new THREE.Vector3().copy(point);
    const delta = end.clone().sub(start), length = delta.length();
    if (!(length > .01 && length < 200)) return;
    const geometry = new THREE.CylinderGeometry(.014, .0026, length, 6, 1, true);
    const material = new THREE.MeshBasicMaterial({color:0xffd58a, transparent:true, depthWrite:false, toneMapped:false});
    const tracer = new THREE.Mesh(geometry, material);
    tracer.position.copy(start).lerp(end, .5);
    tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0), delta.normalize());
    this.world.add(tracer);
    this.effects.push({object:tracer, life:.035, max:.035, line:true});
  }
  impact(point, color) { const mesh = new THREE.Mesh(new THREE.SphereGeometry(.12, 8, 8), mat(color, .25, .1, color, 3)); mesh.position.set(point.x, point.y, point.z); this.world.add(mesh); this.effects.push({ object: mesh, life: .22, max: .22 }); }
  updateEffects(dt) {
    this.effects = this.effects.filter(effect => {
      const remaining = (effect.life -= dt) / effect.max;
      if (remaining <= 0) {
        effect.object.removeFromParent(); effect.object.geometry.dispose(); effect.object.material.dispose();
        return false;
      }
      if (!effect.line) effect.object.scale.setScalar(remaining);
      effect.object.material.opacity = remaining;
      return true;
    });
  }
  render(dt) {
    this.renderer.render(this.scene, this.camera);
    this.renderer.autoClear = false;
    this.weapon.draw(this.renderer);
    this.renderer.autoClear = true;
    this.updateEffects(dt);
  }
  resize() { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); this.renderer.setSize(innerWidth, innerHeight); }
}

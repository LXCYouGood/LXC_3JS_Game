export class Controls {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.presses = new Set();
    this.downOnCanvas = false;
    this.mouse = { dx: 0, dy: 0, left: false, pressed: false, right:false, rightPressed:false };
    this.pointerLocked = false;
    this.callbacks = { lock: [], unlock: [] };
    this._onKeyDown = (event) => {
      if (event.target?.matches?.('input, textarea, [contenteditable=true]')) return;
      if (['Space','Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.code)) event.preventDefault?.();
      const key = event.code || event.key?.toLowerCase();
      const shiftHeld=event.shiftKey || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('shift');
      if(key==='KeyK' && shiftHeld){if(!event.repeat)this.presses.add('ToggleNoCooldown');return;}
      if(key==='Tab'){if(!event.repeat)this.presses.add('TogglePause');return;}
      if (['KeyQ','KeyE','KeyF','q','e','f'].includes(key) &&
          (event.ctrlKey || event.altKey || event.metaKey || event.repeat || this.keys.has(key))) return;
      this.keys.add(key);
      if (!event.repeat) this.presses.add(key);
    };
    this._onKeyUp = (event) => this.keys.delete(event.code || event.key?.toLowerCase());
    this._onMouseMove = (event) => {
      if (!this.pointerLocked) return;
      this.mouse.dx += event.movementX || 0;
      this.mouse.dy += event.movementY || 0;
    };
    this._onMouseDown = (event) => {
      if (event.target?.closest?.('button')) return;
      if (![0,2].includes(event.button) || (!this.pointerLocked && event.target !== this.canvas)) return;
      event.preventDefault?.();
      if(event.button===0){if (!this.mouse.left) this.mouse.pressed = true;this.downOnCanvas = true;this.mouse.left = true;}
      else {if(!this.mouse.right)this.mouse.rightPressed=true;this.mouse.right=true;}
    };
    this._onMouseUp = (event) => { if (event.button === 0) this.mouse.left = false; if(event.button===2)this.mouse.right=false; };
    this._onPointerDown = this._onMouseDown;
    this._onPointerUp = (event) => { if (event.button === 0) this.mouse.left = false; if(event.button===2)this.mouse.right=false; };
    this._onContextMenu = event => event.preventDefault();
    this._onCanvasClick = (event) => {
      if (event.button !== 0) return;
      if (!this.downOnCanvas) this.mouse.pressed = true;
      this.downOnCanvas = false;
      this.lock();
    };
    this._onPointerLock = () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked) this.reset();
      (this.callbacks[this.pointerLocked ? 'lock' : 'unlock'] || []).forEach((fn) => fn());
    };
    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    document.addEventListener('pointerlockchange', this._onPointerLock);
    canvas.addEventListener('click', this._onCanvasClick);
    canvas.addEventListener('contextmenu',this._onContextMenu);
  }

  lock() {
    if (document.pointerLockElement === this.canvas) return;
    try { this.canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* optional on embedded browsers */ }
  }
  unlock() { if (document.pointerLockElement === this.canvas) document.exitPointerLock?.(); }
  on(event, callback) { this.callbacks[event]?.push(callback); return () => this.callbacks[event] = this.callbacks[event].filter((fn) => fn !== callback); }
  isDown(...codes) { return codes.some(code => this.keys.has(code) || this.presses.has(code)); }
  queueFireball() { this.presses.add('KeyQ'); }
  queueSkill(key) { if (['Q','E','F'].includes(key)) this.presses.add(`Key${key}`); }
  sample() {
    const look = { dx: this.mouse.dx, dy: this.mouse.dy };
    this.mouse.dx = 0; this.mouse.dy = 0;
    const moveForward = (this.isDown('KeyW', 'w', 'ArrowUp') ? 1 : 0) - (this.isDown('KeyS', 's', 'ArrowDown') ? 1 : 0);
    const moveRight = (this.isDown('KeyD', 'd', 'ArrowRight') ? 1 : 0) - (this.isDown('KeyA', 'a', 'ArrowLeft') ? 1 : 0);
    const actions = {
      moveForward, moveRight,
      forward: moveForward > 0, backward: moveForward < 0, left: moveRight < 0, right: moveRight > 0,
      sprint: this.isDown('ShiftLeft', 'ShiftRight', 'shift'), jump: this.isDown('Space', ' '),
      cast: this.presses.has('KeyQ') || this.presses.has('q'),
      slash: this.presses.has('KeyE') || this.presses.has('e'),
      laser: this.presses.has('KeyF') || this.presses.has('f'),
      toggleMap: this.presses.has('KeyM') || this.presses.has('m'),
      toggleNoCooldown:this.presses.has('ToggleNoCooldown'),togglePause:this.presses.has('TogglePause'),
      fire: this.mouse.left || this.mouse.pressed,firePressed:this.mouse.pressed,heavy:this.mouse.rightPressed,heavyHeld:this.mouse.right,reload: this.isDown('KeyR', 'r'), weapon1: this.isDown('Digit1', '1'), weapon2: this.isDown('Digit2', '2'), weapon3: this.presses.has('Digit3') || this.presses.has('3'), look,
    };
    this.mouse.pressed = false;
    this.mouse.rightPressed=false;
    this.presses.clear();
    return actions;
  }
  dispose() {
    window.removeEventListener('keydown', this._onKeyDown); window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove); window.removeEventListener('mousedown', this._onMouseDown); window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('pointerdown', this._onPointerDown); window.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('click', this._onCanvasClick);
    this.canvas.removeEventListener('contextmenu',this._onContextMenu);
    document.removeEventListener('pointerlockchange', this._onPointerLock);
  }

  reset() { this.keys.clear(); this.presses.clear(); this.downOnCanvas = false; this.mouse.left = false; this.mouse.pressed = false; this.mouse.right=false;this.mouse.rightPressed=false; this.mouse.dx = 0; this.mouse.dy = 0; }
}

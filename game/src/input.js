// Keyboard, mouse and touch input. Held keys give a steering direction;
// one-shot presses (start, pause, pass, shoot) are queued and taken once by
// the loop, so a press between two frames is never lost or counted twice.
// Space charges a shot while held and fires on release; a mouse click or a
// tap shoots straight at that spot.

export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_MUTE = 4;

const LEFT = new Set(['ArrowLeft', 'KeyA']);
const RIGHT = new Set(['ArrowRight', 'KeyD']);
const UP = new Set(['ArrowUp', 'KeyW']);
const DOWN = new Set(['ArrowDown', 'KeyS']);
const CONFIRM = new Set(['Enter', 'NumpadEnter']);
const SHOOT = new Set(['Space']);
const PASS = new Set(['KeyX', 'KeyC']);
const PAUSE = new Set(['KeyP', 'Escape']);
const MUTE = new Set(['KeyM']);
const SPRINT = new Set(['ShiftLeft', 'ShiftRight']);

export function createInput(canvas) {
  const keys = new Set();
  let actions = 0;
  let shootRequest = null; // {power, aimX, aimY}
  let passRequest = false;
  let chargeStart = 0;
  let charging = false;
  let pointerAim = null; // last mouse position in logical coords
  let touchMove = null; // {x, y} drag vector, -1..1

  function toLogical(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (1280 / rect.width),
      y: (clientY - rect.top) * (720 / rect.height),
    };
  }

  function fireShot(power, aim) {
    shootRequest = { power, aimX: aim?.x ?? null, aimY: aim?.y ?? null };
  }

  window.addEventListener('keydown', (event) => {
    if (LEFT.has(event.code) || RIGHT.has(event.code) || UP.has(event.code) ||
        DOWN.has(event.code) || SHOOT.has(event.code) || CONFIRM.has(event.code) ||
        PASS.has(event.code) || PAUSE.has(event.code) || MUTE.has(event.code)) {
      event.preventDefault();
    }
    if (event.repeat) return;
    keys.add(event.code);
    if (CONFIRM.has(event.code)) actions |= ACTION_CONFIRM;
    else if (PAUSE.has(event.code)) actions |= ACTION_PAUSE;
    else if (MUTE.has(event.code)) actions |= ACTION_MUTE;
    else if (PASS.has(event.code)) passRequest = true;
    else if (SHOOT.has(event.code)) {
      charging = true;
      chargeStart = performance.now();
    }
  });
  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
    if (SHOOT.has(event.code) && charging) {
      charging = false;
      const held = (performance.now() - chargeStart) / 1000;
      const power = 0.35 + Math.min(held / 0.6, 1) * 0.65;
      fireShot(power, pointerAim);
    }
  });
  window.addEventListener('blur', () => {
    keys.clear();
    charging = false;
    touchMove = null;
  });

  canvas.addEventListener('pointermove', (event) => {
    pointerAim = toLogical(event.clientX, event.clientY);
  });
  canvas.addEventListener('pointerdown', (event) => {
    const p = toLogical(event.clientX, event.clientY);
    pointerAim = p;
    if (event.pointerType === 'touch') {
      touchMove = { startX: p.x, startY: p.y, x: 0, y: 0, t: performance.now() };
    } else {
      // Mouse click: shoot at the clicked spot; also confirms on menus.
      actions |= ACTION_CONFIRM;
      fireShot(0.85, p);
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    if (touchMove && event.pointerType === 'touch') {
      const p = toLogical(event.clientX, event.clientY);
      touchMove.x = (p.x - touchMove.startX) / 90;
      touchMove.y = (p.y - touchMove.startY) / 90;
    }
  });
  canvas.addEventListener('pointerup', (event) => {
    if (touchMove && event.pointerType === 'touch') {
      const held = performance.now() - touchMove.t;
      const moved = Math.hypot(touchMove.x, touchMove.y);
      if (held < 220 && moved < 0.25) {
        const p = toLogical(event.clientX, event.clientY);
        fireShot(0.85, p);
      }
      touchMove = null;
    }
  });
  canvas.addEventListener('pointercancel', () => { touchMove = null; });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  return {
    /** Steering direction from keys (or a touch drag), each axis -1..1. */
    move() {
      let x = 0; let y = 0;
      if (keys.has('ArrowLeft') || keys.has('KeyA')) x -= 1;
      if (keys.has('ArrowRight') || keys.has('KeyD')) x += 1;
      if (keys.has('ArrowUp') || keys.has('KeyW')) y -= 1;
      if (keys.has('ArrowDown') || keys.has('KeyS')) y += 1;
      if (x === 0 && y === 0 && touchMove) {
        x = Math.max(-1, Math.min(1, touchMove.x));
        y = Math.max(-1, Math.min(1, touchMove.y));
      }
      return { x, y };
    },
    sprint() {
      for (const code of SPRINT) if (keys.has(code)) return true;
      return false;
    },
    /** 0..1 while Space is held, for the on-screen power bar. */
    charge() {
      if (!charging) return 0;
      return Math.min((performance.now() - chargeStart) / 600, 1);
    },
    pointerAim() { return pointerAim; },
    takeShoot() {
      const shot = shootRequest;
      shootRequest = null;
      return shot;
    },
    takePass() {
      const pass = passRequest;
      passRequest = false;
      return pass;
    },
    shootNow(power, aim) { fireShot(power, aim); },
    passNow() { passRequest = true; },
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
  };
}

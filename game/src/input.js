// Sunset Strikers — keyboard input.
//
// One small state machine sits between the browser's key events and the
// simulation. It answers three questions for the world each tick:
//   * which way is the player pushing (WASD or arrow keys),
//   * is Space held down right now (shot charging / sprinting),
//   * did a key just get tapped (shoot release, pass, Enter).
//
// Taps are edge-triggered and consumed: the world calls take(code) and the
// tap disappears, so one physical press can never fire twice. The world
// clears all pending taps whenever the phase changes, so a key pressed
// during a goal celebration cannot accidentally restart the match later.

const RELEVANT_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'KeyX',
  'KeyK',
  'Enter',
]);

// The four movement keys, each mapped to a unit step. Arrow keys and WASD
// share the same table so either hand can drive.
const MOVE_KEYS = {
  KeyW: { x: 0, y: -1 },
  ArrowUp: { x: 0, y: -1 },
  KeyS: { x: 0, y: 1 },
  ArrowDown: { x: 0, y: 1 },
  KeyA: { x: -1, y: 0 },
  ArrowLeft: { x: -1, y: 0 },
  KeyD: { x: 1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
};

export function createInput() {
  // Keys currently held down.
  const down = new Set();
  // Keys tapped since the last time they were consumed. A tap is recorded
  // once per physical press (auto-repeat is ignored).
  const tapped = new Set();

  let attached = false;

  function onKeyDown(event) {
    if (!RELEVANT_KEYS.has(event.code)) return;
    // Stop arrows and Space scrolling the page while playing.
    event.preventDefault();
    if (!event.repeat) tapped.add(event.code);
    down.add(event.code);
  }

  function onKeyUp(event) {
    down.delete(event.code);
  }

  function onBlur() {
    // If the window loses focus mid-charge, forget every held key so the
    // player does not keep running or charging when they come back.
    down.clear();
  }

  const input = {
    attach() {
      if (attached) return;
      attached = true;
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
    },

    detach() {
      if (!attached) return;
      attached = false;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      down.clear();
      tapped.clear();
    },

    // Is this key held down right now?
    held(code) {
      return down.has(code);
    },

    // Was this key tapped since it was last consumed? Consumes the tap.
    take(code) {
      if (!tapped.has(code)) return false;
      tapped.delete(code);
      return true;
    },

    // Forget every pending tap without acting on it. Used on phase changes.
    discardAll() {
      tapped.clear();
    },

    // True if any relevant key was tapped and not yet consumed.
    anyTapped() {
      return tapped.size > 0;
    },

    // Movement direction from WASD / arrows, normalised to length 1.
    // Returns { x, y } with x right, y down. Zero when nothing is pressed.
    axis() {
      let x = 0;
      let y = 0;
      for (const code of down) {
        const step = MOVE_KEYS[code];
        if (!step) continue;
        x += step.x;
        y += step.y;
      }
      if (x === 0 && y === 0) return { x: 0, y: 0 };
      const length = Math.hypot(x, y);
      return { x: x / length, y: y / length };
    },

    // Is the player pushing in any direction at all?
    moving() {
      return down.has('KeyW') || down.has('KeyA') || down.has('KeyS') ||
        down.has('KeyD') || down.has('ArrowUp') || down.has('ArrowDown') ||
        down.has('ArrowLeft') || down.has('ArrowRight');
    },

    // Space is the shoot button: hold to charge, release to shoot.
    get shootHeld() {
      return down.has('Space');
    },

    // X (or K) is the pass button while attacking, and the tackle button
    // while defending. take('KeyX') / take('KeyK') is how the world reads it.
    passTapped() {
      return this.take('KeyX') || this.take('KeyK');
    },

    // Enter starts the match from the title screen and restarts it after
    // full time. take('Enter') is how the world and main loop read it.
    enterTapped() {
      return this.take('Enter');
    },
  };

  return input;
}

// Sunset Strikers — game loop and wiring.
//
// Boots the canvas, input and renderer, owns the fixed-timestep loop, and
// stages the four screenshot scenes (?shot=1..4) by fast-forwarding a
// seeded autopilot match and freezing it at the right moment.
//
// The loop advances the world in fixed 1/60s steps so a seeded match is
// reproducible tick for tick. Rendering happens once per animation frame
// and is driven by world.time, never the wall clock.

import { CONFIG } from './config.js';
import { createInput } from './input.js';
import { createWorld, updateWorld, stageGoal } from './world.js';
import { createRenderer } from './render.js';

const STEP = CONFIG.stepSeconds;
const params = new URLSearchParams(window.location.search);

// The seed picks the match: same seed, same match. Defaults to 7.
const seedParam = Number.parseInt(params.get('seed') || '7', 10);
const seed = Number.isFinite(seedParam) ? seedParam : 7;
// ?shot=1..4 stages a screenshot scene (see stageShotScene below).
const shot = params.get('shot');
// ?auto=1 plays the match with the autopilot driving both teams.
const autoParam = params.get('auto') === '1';
const autoMode = autoParam || shot !== null;

// ------------------------------------------------------------ canvas setup
// Use the page's canvas if it has one; otherwise create one and centre it.
let canvas = document.querySelector('canvas');
if (!canvas) {
  canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
}
canvas.width = CONFIG.canvas.width;
canvas.height = CONFIG.canvas.height;
canvas.style.display = 'block';
canvas.style.margin = '0 auto';
canvas.style.background = '#241536';

function fitCanvas() {
  const scale = Math.min(
    window.innerWidth / CONFIG.canvas.width,
    window.innerHeight / CONFIG.canvas.height,
  );
  canvas.style.width = Math.floor(CONFIG.canvas.width * scale) + 'px';
  canvas.style.height = Math.floor(CONFIG.canvas.height * scale) + 'px';
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

// ------------------------------------------------------------------- wiring
const input = createInput();
input.attach();
const renderer = createRenderer(canvas);

let restarts = 0;
let world = createWorld(seed, { auto: autoMode });

if (shot !== null) {
  stageShotScene(world, shot);
}

// Exposed for the automated play test and for debugging in the console:
// window.__sunset.world is the live match state.
window.__sunset = {
  get world() {
    return world;
  },
  input,
  CONFIG,
};

// ------------------------------------------------------------ shot scenes
// Fast-forward a seeded autopilot match to a staged moment, then freeze
// it so the screenshot is stable. All stepping uses the fixed step and
// the world's seeded generator, so the same ?shot=&seed= always stages
// the same frame.
function stageShotScene(stagedWorld, shotKind) {
  const maxTicks = 60 * 220;
  if (shotKind === '1') {
    // Title screen: let the ambience drift for two seconds, then freeze.
    // Autopilot is off for this scene so the title does not auto-start.
    stagedWorld.auto = false;
    for (let i = 0; i < 120; i += 1) updateWorld(stagedWorld, input, STEP);
  } else if (shotKind === '2') {
    // Mid-match play, about 40 seconds in: step the match, then keep
    // stepping a little further if a goal celebration or a kickoff is
    // showing instead of open play.
    stagedWorld.auto = true;
    let ticks = 0;
    while (ticks < 2400 && ticks < maxTicks) {
      updateWorld(stagedWorld, input, STEP);
      ticks += 1;
    }
    let extra = 0;
    while (stagedWorld.phase !== 'play' && extra < 400) {
      updateWorld(stagedWorld, input, STEP);
      extra += 1;
    }
  } else if (shotKind === '3') {
    // A goal celebration: step until a goal happens, then 0.7 seconds
    // into the celebration so the confetti is in the air. If a seeded
    // match somehow ends goalless, stage a home goal instead.
    stagedWorld.auto = true;
    let ticks = 0;
    while (stagedWorld.phase !== 'goal' && stagedWorld.phase !== 'fulltime' && ticks < maxTicks) {
      updateWorld(stagedWorld, input, STEP);
      ticks += 1;
    }
    if (stagedWorld.phase === 'fulltime') {
      stageGoal(stagedWorld, 'home');
    }
    for (let i = 0; i < 42; i += 1) updateWorld(stagedWorld, input, STEP);
  } else if (shotKind === '4') {
    // The end of the match: step until the full-time whistle.
    stagedWorld.auto = true;
    let ticks = 0;
    while (stagedWorld.phase !== 'fulltime' && ticks < maxTicks) {
      updateWorld(stagedWorld, input, STEP);
      ticks += 1;
    }
  }
  stagedWorld.frozen = true;
}

// ---------------------------------------------------------------- game loop
let last = performance.now();
let accumulator = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const frameSeconds = Math.min(0.1, (now - last) / 1000);
  last = now;
  accumulator += frameSeconds;

  // Fixed steps, so the simulation never depends on the frame rate.
  let steps = 0;
  while (accumulator >= STEP && steps < 8) {
    updateWorld(world, input, STEP);
    accumulator -= STEP;
    steps += 1;
  }
  if (steps === 8) accumulator = 0;

  // Full time + Enter starts a fresh match with the next seed, so every
  // rematch plays differently.
  if (world.restartRequested) {
    restarts += 1;
    world = createWorld(seed + restarts, { auto: autoMode });
  }

  renderer.draw(world);
}

requestAnimationFrame(frame);

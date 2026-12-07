// Boot and the one loop: input is read every frame, the world advances in
// fixed 1/60 s steps (several in a slow frame, none in a fast one), and the
// renderer paints what is there. The game moves between five screens:
// title, play, goal, paused and full time.
//
// ?seed=N fixes the match. ?shot=start|play|goal|end (with &seed=N) stages
// that scene instead of running the loop, paints it twice and sets
// window.__shotReady for a screenshot.
import { BEST_KEY, STEP } from './config.js';
import { createRandom } from './random.js';
import {
  EVENT_GOAL_AWAY, EVENT_GOAL_HOME, EVENT_KICK, EVENT_OVER, EVENT_PASS,
  EVENT_SAVE, EVENT_STEAL, PHASE_GOAL, PHASE_OVER, PHASE_PLAY, createWorld,
} from './world.js';
import { TEAMS } from './config.js';
import { ACTION_CONFIRM, ACTION_MUTE, ACTION_PAUSE, createInput } from './input.js';
import { createAudio } from './audio.js';
import {
  SCREEN_GOAL, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE,
  createRenderer,
} from './render.js';
import { stageShot } from './shots.js';

/** The longest frame the loop catches up on; a longer stall is dropped. */
const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const shootBtn = document.getElementById('btn-shoot');
const passBtn = document.getElementById('btn-pass');
const world = createWorld(createRandom(seed));
const renderer = createRenderer(canvas);
const audio = createAudio();

function readBest() {
  try {
    return Number.parseInt(window.localStorage.getItem(BEST_KEY) ?? '0', 10) || 0;
  } catch {
    return 0;
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Storage can be off (private windows): the best then lasts this visit only.
  }
}

function runShot(name) {
  const scene = stageShot(name, world);
  // A goal scene shows its banner; an end scene shows the final whistle.
  const ui = {
    best: scene.best,
    muted: true,
    charge: 0,
    banner: null,
  };
  if (name === 'goal' && world.state.lastScorer >= 0) {
    const team = TEAMS[world.state.lastScorer];
    ui.banner = {
      text: 'GOAL!',
      sub: `${team.name} score — ${world.state.score[0]} : ${world.state.score[1]}`,
      colour: team.colour,
      age: 0.6,
    };
    renderer.confettiBurst(640, 260, team.colour);
  }
  let painted = 0;
  let last = performance.now();
  function paint(now) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    renderer.draw(world.state, scene.screen, ui, dt, now);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  let screen = SCREEN_TITLE;
  let best = readBest();
  let accumulator = 0;
  let last = performance.now();
  let banner = null; // {text, sub, colour, age}
  let bannerT = 0;

  shootBtn?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    audio.ensure();
    input.shootNow(0.85, input.pointerAim());
  });
  passBtn?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    audio.ensure();
    input.passNow();
  });
  canvas.addEventListener('pointerdown', () => audio.ensure(), { once: true });

  function announce(message) {
    status.textContent = message;
  }

  function startGame() {
    audio.ensure();
    audio.click();
    world.startMatch();
    screen = SCREEN_PLAY;
    banner = null;
    announce(`Kick off. ${TEAMS[0].name} versus ${TEAMS[1].name}.`);
  }

  function endGame() {
    screen = SCREEN_OVER;
    audio.fullTime();
    if (world.state.score[0] > best) {
      best = world.state.score[0];
      saveBest(best);
    }
    const s = world.state.score;
    announce(`Full time. ${TEAMS[0].name} ${s[0]}, ${TEAMS[1].name} ${s[1]}.`);
  }

  function handleEvents(events) {
    if (events & EVENT_KICK) audio.kick(0.8);
    if (events & EVENT_PASS) audio.pass();
    if (events & EVENT_STEAL) audio.steal();
    if (events & EVENT_SAVE) audio.save();
    if (events & (EVENT_GOAL_HOME | EVENT_GOAL_AWAY)) {
      const team = (events & EVENT_GOAL_HOME) ? 0 : 1;
      const t = TEAMS[team];
      banner = {
        text: 'GOAL!',
        sub: `${t.name} score — ${world.state.score[0]} : ${world.state.score[1]}`,
        colour: t.colour,
        age: 0,
      };
      bannerT = 2.0;
      renderer.confettiBurst(640, 260, t.colour);
      audio.goal();
      audio.whistle(1);
      announce(`Goal for ${t.name}. ${world.state.score[0]} - ${world.state.score[1]}.`);
    }
    if (events & EVENT_OVER) endGame();
  }

  function handleActions() {
    const actions = input.takeActions();
    if (actions & ACTION_MUTE) {
      const muted = audio.toggleMute();
      announce(muted ? 'Sound off.' : 'Sound on.');
    }
    if (actions & ACTION_CONFIRM && (screen === SCREEN_TITLE || screen === SCREEN_OVER)) startGame();
    else if (actions & ACTION_PAUSE && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    } else if (actions & (ACTION_PAUSE | ACTION_CONFIRM) && screen === SCREEN_PAUSED) {
      screen = SCREEN_PLAY;
      announce('Playing.');
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions();
    if (banner) {
      banner.age += dt;
      bannerT -= dt;
      if (bannerT <= 0) banner = null;
    }
    if (screen === SCREEN_TITLE || screen === SCREEN_PLAY || screen === SCREEN_GOAL) {
      accumulator += dt;
      let guard = 0;
      while (accumulator >= STEP && guard < 8) {
        const move = input.move();
        const shotReq = input.takeShoot();
        const worldInput = {
          mx: move.x, my: move.y,
          shoot: shotReq !== null,
          shootPower: shotReq?.power ?? 0.8,
          pass: input.takePass(),
          sprint: input.sprint(),
          aimX: shotReq?.aimX ?? null,
          aimY: shotReq?.aimY ?? null,
        };
        const events = world.step(STEP, worldInput);
        handleEvents(events);
        accumulator -= STEP;
        guard += 1;
        if (world.state.phase === PHASE_GOAL) screen = SCREEN_GOAL;
        else if (world.state.phase === PHASE_PLAY) screen = SCREEN_PLAY;
        else if (world.state.phase === PHASE_OVER) screen = SCREEN_OVER;
      }
      if (guard >= 8) accumulator = 0;
    } else {
      accumulator = 0;
    }
    const ui = {
      best,
      muted: audio.muted,
      charge: input.charge(),
      banner,
    };
    renderer.draw(world.state, screen, ui, dt, now);
  }

  // Leaving the tab pauses a running game rather than letting play run unseen.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    }
  });

  announce('Sunset Strikers. Press Enter or click to kick off.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();

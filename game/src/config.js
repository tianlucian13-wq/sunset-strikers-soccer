// Sunset Strikers — 3v3 arcade street soccer. Every tuning number and colour
// lives here. The playfield is a fixed 1280x720 logical area; the renderer
// scales it to the window, so no rule below depends on the screen size.

export const FIELD = { width: 1280, height: 720 };

// The pitch: boards keep the ball in play except through the goal mouths.
export const PITCH = { x: 48, y: 64, width: 1184, height: 592 };
export const GOAL = { mouth: 132, depth: 30, post: 6 };
export const CENTRE = {
  x: PITCH.x + PITCH.width / 2,
  y: PITCH.y + PITCH.height / 2,
};

export const STEP = 1 / 60;

/** A 2-minute match: short enough to finish, long enough for a comeback. */
export const MATCH_SECONDS = 120;
export const GOAL_CELEBRATION = 2.0;
export const KICKOFF_PAUSE = 0.6;

export const BALL = {
  radius: 11,
  friction: 1.55, // exponential damping per second while rolling
  stopSpeed: 12,
  maxSpeed: 980,
  dribbleGap: 15,
  pickupSpeed: 300,
  pickupRadius: 20,
  kickCooldown: 0.28,
};

export const PLAYER = {
  radius: 17,
  speed: 265,
  sprintMultiplier: 1.32,
  carrierMultiplier: 0.9,
  accel: 14, // velocity lerp rate per second
  tackleRadius: 40, // must exceed PLAYER.separation (34): separation holds
  // a marker at 34px, so a smaller radius could never trigger a tackle
  tackleCooldown: 1.0,
  stealChance: 0.3,
  stumbleTime: 0.5,
  separation: 34,
};

export const SHOOT = {
  baseSpeed: 540,
  powerSpeed: 430,
};

export const PASS = { maxRange: 560, receiveWindow: 0.6 };

export const TEAMS = [
  {
    key: 'home',
    name: 'Sunset Strikers',
    short: 'SUNSET',
    colour: '#2f7de1',
    dark: '#1c4f92',
    light: '#8fc2f7',
    attacksRight: true,
  },
  {
    key: 'away',
    name: 'Harbour Foxes',
    short: 'FOXES',
    colour: '#e14b32',
    dark: '#8f2a1a',
    light: '#f7a48f',
    attacksRight: false,
  },
];

// Formation anchors, as fractions of the pitch (x along attack direction).
// Each team: goalkeeper, defender, midfielder, forward.
export const FORMATION = [
  { role: 'GK', x: 0.04, y: 0.5, num: 1, speed: 250 },
  { role: 'DF', x: 0.3, y: 0.3, num: 4, speed: 252 },
  { role: 'MF', x: 0.48, y: 0.68, num: 8, speed: 262 },
  { role: 'FW', x: 0.68, y: 0.45, num: 9, speed: 272 },
];

export const PALETTE = {
  backdrop: '#0d1a12',
  stand: '#12241a',
  standLine: '#1d3a2a',
  boardA: '#123f2c',
  boardB: '#7a2d12',
  boardText: '#ffe9a8',
  grassA: '#3da33d',
  grassB: '#359636',
  line: 'rgba(255,255,255,0.92)',
  lineSoft: 'rgba(255,255,255,0.55)',
  net: 'rgba(255,255,255,0.75)',
  post: '#f5f5f5',
  ball: '#ffffff',
  ballPatch: '#222831',
  shadow: 'rgba(0,0,0,0.28)',
  panel: 'rgba(10,20,14,0.88)',
  text: '#f4f7f2',
  muted: '#b9c8bb',
  gold: '#f2c94c',
  banner: '#ffd94d',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where the best result is kept between visits (this browser only). */
export const BEST_KEY = 'sunset-strikers.best';

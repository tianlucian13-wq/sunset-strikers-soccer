// Sunset Strikers — tuning constants.
//
// Everything the match simulation and the renderer agree on lives here:
// pitch geometry, team identity, player and ball physics, shooting and
// passing feel, goalkeeper behaviour, AI tendencies and presentation juice.
// All distances are in logical canvas units (the canvas is 960 x 600) and
// all times are in seconds. Nothing in this file reads the DOM or the clock,
// so the simulation stays deterministic for a given seed.

export const CONFIG = {
  // ---------------------------------------------------------------- canvas
  canvas: {
    width: 960,
    height: 600,
  },

  // ------------------------------------------------------------------ pitch
  // The playable rectangle. Goals sit on the left (home defends) and right
  // (home attacks) edges, centred vertically on the pitch centre line.
  pitch: {
    x: 46,
    y: 84,
    width: 868,
    height: 452,
    // Centre of the pitch, derived at runtime, kept here for clarity.
    goalWidth: 156,
    goalDepth: 30,
    lineWidth: 3,
    // Street-soccer walls: the ball bounces off the touchlines instead of
    // going out for a throw-in, which keeps a 2-minute game flowing.
    wallBounce: 0.55,
  },

  // ------------------------------------------------------------------ match
  matchSeconds: 120,
  kickoffCountdown: 1.0,
  goalCelebrationSeconds: 2.8,
  // Fixed simulation step. The main loop always advances the world in
  // multiples of this, which is what makes a seeded match reproducible.
  stepSeconds: 1 / 60,

  // ------------------------------------------------------------------ teams
  teams: {
    home: {
      key: 'home',
      name: 'Sunset Strikers',
      short: 'SUN',
      // Warm sunset orange-red shirts, gold trim, dark shorts.
      jersey: '#ff5a3c',
      jerseyDark: '#d63d22',
      trim: '#ffd166',
      shorts: '#2b2440',
      socks: '#ff5a3c',
      // Player names shown on the goal banner and the result screen.
      players: ['M. Reyes', 'J. Okafor', 'L. Tan', 'K. Ito'],
      numbers: [1, 4, 7, 10],
    },
    away: {
      key: 'away',
      name: 'Harbour Foxes',
      short: 'HAR',
      // Cool harbour blue shirts, pale trim, dark navy shorts.
      jersey: '#2f9be8',
      jerseyDark: '#1d6fb8',
      trim: '#bfe6ff',
      shorts: '#16283a',
      socks: '#2f9be8',
      players: ['A. Novak', 'S. Berg', 'D. Costa', 'R. Hale'],
      numbers: [1, 3, 8, 9],
    },
  },

  // Formation spots, as fractions of the pitch (x across, y down) for the
  // home team, which attacks to the right. The away team mirrors them.
  // Order is always [GK, DF, MF, FW].
  formation: [
    { role: 'GK', x: 0.055, y: 0.5 },
    { role: 'DF', x: 0.3, y: 0.64 },
    { role: 'MF', x: 0.48, y: 0.36 },
    { role: 'FW', x: 0.66, y: 0.56 },
  ],

  // ---------------------------------------------------------------- players
  player: {
    radius: 13,
    // Acceleration towards the desired velocity, units per second squared.
    accel: 1650,
    // Top speed for a human-controlled player, units per second.
    maxSpeed: 258,
    // Top speed for AI players (slightly below the human top speed so a
    // human can beat a marker with a good touch).
    aiMaxSpeed: 238,
    // Holding Space while defending gives a short burst; see world.js.
    sprintMultiplier: 1.18,
    // How quickly a player stops when no input is given.
    stopDamping: 6.5,
    // How far a player must be from the ball to pick it up while it rolls.
    captureRadius: 21,
    // A fast ball can only be trapped by its intended receiver.
    fastBallCaptureSpeed: 400,
    // Seconds after a pass during which the passer cannot win it straight
    // back, so a pass always travels.
    passSettleSeconds: 0.22,
    // Goalkeeper burst speed while diving.
    diveSpeed: 640,
    // Goalkeeper top speed while rushing out to collect a loose ball.
    rushSpeed: 300,
  },

  // -------------------------------------------------------------------- ball
  ball: {
    radius: 7,
    // Rolling friction: velocity is multiplied by exp(-friction * dt).
    friction: 0.62,
    // Extra drag while the ball is in the air.
    airDrag: 0.22,
    // Gravity applied to the ball's height, units per second squared.
    gravity: 1500,
    // How much vertical speed survives a bounce off the ground.
    bounceRestitution: 0.52,
    // Horizontal speed kept after a ground bounce.
    bounceKeep: 0.86,
    // Magnus curve: sideways acceleration = spin * curveStrength * speed.
    curveStrength: 0.0038,
    // How far ahead of the dribbler's feet the ball sits while dribbling.
    dribbleOffset: 17,
    // The ball is "loose" (anyone may win it) below this speed.
    looseSpeed: 60,
    // Distance over which the ball trail is drawn, in stored positions.
    trailLength: 16,
  },

  // -------------------------------------------------------------- shooting
  shoot: {
    // Seconds of holding Space to reach a full-power shot.
    chargeSeconds: 0.85,
    // A tap still shoots, but weakly: minimum charge counts as this much.
    minCharge: 0.18,
    // Shot speed at zero charge and at full charge, units per second.
    baseSpeed: 470,
    maxSpeed: 830,
    // Lift given to a shot: a little height makes it beat a diving keeper.
    baseLift: 55,
    maxLift: 170,
    // Aiming: the shot goes at the goal centre plus this much sideways
    // offset at full stick deflection, in pitch units at the goal line.
    aimRange: 62,
    // Maximum sideways spin (curve) from a fully deflected aim, in
    // spin units. Positive curves one way, negative the other.
    maxCurve: 300,
    // AI shooting: distance inside which an AI player starts to consider
    // pulling the trigger, and how eager it is per second once in range.
    aiRange: 305,
    aiEagerness: 0.85,
    aiCloseRange: 150,
  },

  // --------------------------------------------------------------- passing
  pass: {
    // Base pass speed, plus a per-unit-of-distance term, capped below.
    baseSpeed: 360,
    perDistance: 0.42,
    maxSpeed: 560,
    // Lift on a longer pass so it carries over a defender's foot.
    liftPerDistance: 0.12,
    maxLift: 90,
    // AI passing: how often per second an AI carrier looks for a pass
    // when a team-mate is clearly more open than it is.
    aiEagerness: 0.85,
    // A team-mate must beat the carrier's own shooting lane by this much
    // openness before the AI prefers the pass. High on purpose: a carrier
    // that passes at the first sign of pressure never gets a shot away,
    // and the attack just circulates sideways forever.
    aiOpennessBonus: 60,
  },

  // --------------------------------------------------------------- tackling
  tackle: {
    // How close a defender must be to start a lunge.
    range: 30,
    // Lunge burst speed and how long the burst lasts.
    lungeSpeed: 430,
    lungeSeconds: 0.2,
    // Seconds before the same player may lunge again.
    cooldownSeconds: 1.3,
    // Base chance a lunge wins the ball; a lunge from in front is better.
    baseChance: 0.46,
    frontBonus: 0.18,
    // How fast the ball pops loose after a successful tackle.
    loosePopSpeed: 190,
    // Seconds the tackled carrier cannot win the ball straight back.
    loserSettleSeconds: 0.3,
  },

  // ------------------------------------------------------------ goalkeeping
  keeper: {
    // How far off the goal line the keeper stands by default.
    lineOffset: 30,
    // The keeper tracks the ball's height on the pitch but never strays
    // further than this from the goal centre.
    trackLimit: 62,
    // The keeper starts a dive when a shot is this close to the line.
    // It is deliberately generous: the keeper needs a head start to cover
    // a far-post finish before the ball arrives.
    diveTriggerDistance: 260,
    // Base save chance before distance, speed and dive adjustments.
    baseSave: 0.9,
    // Save chance lost per unit the ball crosses from the keeper.
    saveFalloffPerUnit: 0.004,
    // Save chance lost per unit of shot speed.
    saveFalloffPerSpeed: 0.00018,
    // A shot slower than this is almost always held.
    holdSpeed: 430,
    // Seconds the keeper holds the ball before distributing it.
    holdSeconds: 0.75,
    // Away keeper is a touch slower to react, which is the home edge.
    awayReaction: 0.92,
  },

  // --------------------------------------------------------------------- AI
  ai: {
    // Seconds between full re-thinks for one player (staggered per player
    // so the whole team never changes its mind on the same tick).
    thinkInterval: 0.14,
    // Pressing: how many outfield players chase the ball carrier.
    pressers: 2,
    // How close a presser gets before it lunges.
    pressDistance: 34,
    // Support runs: how far ahead of the ball a team-mate pushes.
    runAhead: 95,
    // Dribbling: how far from the goal a carrier aims its run, and how
    // strongly it steers around the nearest defender.
    dribbleAvoid: 70,
    // Skill multipliers. Home is a shade sharper, which is why the
    // autopilot usually edges a narrow home win instead of a draw. The
    // gap is kept small on purpose: speed is nearly equal, so the away
    // team stays competitive and wins come from finishing, not footraces.
    homeSkill: 1.0,
    awaySkill: 0.96,
    // Aim error for AI shots, in pitch units at the goal line. A human
    // aiming well can beat this; the AI misses the corner sometimes.
    aimError: 17,
    // Decision noise: AI choices are jittered by up to this fraction.
    noise: 0.08,
  },

  // --------------------------------------------------------------------- fx
  fx: {
    // Screen shake in pixels at its strongest (on a goal).
    goalShake: 13,
    smallShake: 5,
    shakeDecay: 9,
    // Confetti pieces spawned on a goal.
    confettiCount: 110,
    confettiColours: ['#ffd166', '#ff5a3c', '#ffffff', '#2f9be8', '#ff8fb2', '#7ee081'],
    // Shockwave rings on a goal.
    shockwaveRings: 2,
    // Seconds a goal banner stays big before it settles.
    bannerPopSeconds: 0.45,
  },

  // -------------------------------------------------------------- rendering
  render: {
    // Long golden-hour shadows stretch this far, in the direction away
    // from the low sun (down and to the right).
    shadowLength: 30,
    shadowSkewX: 0.55,
    // Sun disc position in canvas units. It sits low, just above the
    // skyline in the top band, so it reads as a sun setting behind the
    // harbour rather than a disc floating over the pitch.
    sunX: 700,
    sunY: 62,
    sunRadius: 34,
    // Floodlight poles (canvas units) and the reach of their light cones.
    floodlights: [
      { x: 96, y: 96, height: 74 },
      { x: 864, y: 96, height: 74 },
    ],
  },
};

// The two goal mouths, in canvas units. Derived once so world.js and
// render.js never disagree about where a goal counts.
export const GOALS = {
  home: {
    // The goal the home team defends: on the left edge of the pitch.
    lineX: 46,
    mouthTop: 310 - 156 / 2,
    mouthBottom: 310 + 156 / 2,
    centreY: 310,
  },
  away: {
    // The goal the home team attacks: on the right edge of the pitch.
    lineX: 46 + 868,
    mouthTop: 310 - 156 / 2,
    mouthBottom: 310 + 156 / 2,
    centreY: 310,
  },
};

// Pitch centre, also shared so kickoff always starts from the same spot.
export const PITCH_CENTRE = { x: 46 + 868 / 2, y: 84 + 452 / 2 };

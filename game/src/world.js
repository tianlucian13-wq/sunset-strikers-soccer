// Sunset Strikers — the match simulation.
//
// A 2-minute 4-versus-4 street soccer match: home (Sunset Strikers, attacking
// right) against away (Harbour Foxes, attacking left). The world owns every
// number that decides a match — players, ball, clock, score, AI decisions —
// and nothing else. It never touches the DOM, the canvas, or the wall clock,
// and every random choice comes from one seeded generator, so the same seed
// always plays the same match tick for tick.
//
// Phases: title -> kickoff -> play -> goal -> kickoff ... -> fulltime.
// The clock only runs during play, so a match is always exactly 120 seconds
// of football plus celebrations. Fixed 1/60s steps keep it deterministic.

import { CONFIG, GOALS, PITCH_CENTRE } from './config.js';

// ------------------------------------------------------------------- random
// Mulberry32: a tiny, fast seeded generator with a good distribution.
// The state lives in a closure; the world keeps the function and a few
// helpers built on it. Never use Math.random anywhere in this file.

function makeRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// -------------------------------------------------------------------- maths
function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function distance(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

function angleTo(ax, ay, bx, by) {
  return Math.atan2(by - ay, bx - ax);
}

// Unit vector from (ax, ay) towards (bx, by). Returns { x: 0, y: 0 } when
// the two points coincide, so callers never divide by zero.
function directionTo(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 0.0001) return { x: 0, y: 0 };
  return { x: dx / len, y: dy / len };
}

// ------------------------------------------------------------------- world
export function createWorld(seed, opts = {}) {
  const world = {
    seed: seed >>> 0,
    rng: null,
    // Total simulated seconds, across all phases. The renderer drives
    // clouds, idle bobs and other ambience from this, never from the clock.
    time: 0,
    // Match clock, counts down from 120 during play only.
    clock: CONFIG.matchSeconds,
    phase: 'title',
    phaseT: 0,
    // The phase the world was in last tick; used to clear stale input.
    prevPhase: 'title',
    score: { home: 0, away: 0 },
    players: [],
    ball: null,
    // Index into players[] of the home player the human drives. Always a
    // home outfield player (never the keeper); the AI owns the keeper.
    controlled: 3,
    // When true, the "human" player is driven by the same AI as everyone
    // else. Used for the autopilot balance test and the staged screenshots.
    auto: !!opts.auto,
    // Global skill scaler for the autopilot (1 = full strength). A weaker
    // autopilot (for example 0.85) should lose narrowly, not be routed.
    skill: opts.skill || 1,
    // Which team kicks off next.
    kickoffTeam: 'home',
    // The AI may not shoot before this world time. Set to 2 seconds after
    // every kickoff, so a kickoff cannot become a footrace straight at
    // the keeper: the carrier must build up while the defence sets.
    noShootUntil: 0,
    // Chronological match events for the result screen.
    events: [],
    stats: {
      shots: { home: 0, away: 0 },
      onTarget: { home: 0, away: 0 },
      saves: { home: 0, away: 0 },
      tackles: { home: 0, away: 0 },
      passes: { home: 0, away: 0 },
    },
    // Seconds each team has held the ball, for the possession stat.
    possession: { home: 0, away: 0 },
    // Details of the most recent goal, for the banner and result screen.
    goalInfo: null,
    // Confetti and shockwave state while a goal is being celebrated.
    celebration: null,
    // Current banner: { text, sub, kind, t, dur } or null.
    banner: null,
    // Screen shake strength in pixels; decays every tick.
    shake: 0,
    // Shot charging for the controlled player: 0..1, and whether Space is
    // currently held while that player has the ball.
    charge: 0,
    charging: false,
    // Where the charged shot is currently aimed (unit vector). The
    // renderer draws the aim preview from this.
    aim: { x: 1, y: 0 },
    // How much the charged shot will curve (-1..1). The renderer bends
    // the aim preview by this amount.
    aimCurve: 0,
    // True once a staged screenshot scene has been frozen by main.js.
    frozen: false,
    // Set when the player presses Enter on the full-time screen.
    restartRequested: false,
    // How many goals have been scored in total.
    goalCount: 0,
    // Which team scored the most recent goal (for the next kickoff).
    lastGoalTeam: null,
    // The last shot taken: { power, dist, curve, team } — used to pick
    // the goal banner's finish-style line.
    lastShot: null,
    // Edge memory for the Space key: true while Space was held last tick.
    prevShootHeld: false,
    // Final result, set at full time: { home, away, winner }.
    result: null,
  };

  world.rng = makeRng(world.seed);
  // Random helpers bound to this world's generator.
  world.rand = (min, max) => min + world.rng() * (max - min);
  world.randInt = (min, max) => Math.floor(world.rand(min, max + 1));
  world.chance = (p) => world.rng() < p;
  world.pick = (list) => list[Math.floor(world.rng() * list.length)];

  // Eight players: indices 0..3 are home, 4..7 are away. Each index maps
  // to a formation slot (GK, DF, MF, FW) in the same order for both teams.
  for (let team = 0; team < 2; team += 1) {
    const teamKey = team === 0 ? 'home' : 'away';
    for (let slot = 0; slot < 4; slot += 1) {
      world.players.push(makePlayer(world, teamKey, slot));
    }
  }

  // A weaker autopilot (skill below 1) scales the whole home team's
  // sharpness down, so it loses narrowly instead of being routed.
  if (opts.skill && opts.skill !== 1) {
    for (const p of world.players) {
      if (p.team === 'home') p.skill *= opts.skill;
    }
  }

  world.ball = {
    x: PITCH_CENTRE.x,
    y: PITCH_CENTRE.y,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    spin: 0,
    owner: null,
    // The player a pass was aimed at; they may trap a fast ball.
    passTarget: null,
    lastTouch: null,
    // Seconds during which nobody may pick the ball up (after a tackle).
    looseT: 0,
    // Recent positions for the motion trail, newest last.
    trail: [],
  };

  resetPositions(world, 'home');
  return world;
}

// One player, placed on its formation spot. The away team mirrors the home
// formation across the pitch centre line.
function makePlayer(world, teamKey, slot) {
  const team = CONFIG.teams[teamKey];
  const spot = CONFIG.formation[slot];
  const mirrored = teamKey === 'away';
  const fx = mirrored ? 1 - spot.x : spot.x;
  const x = CONFIG.pitch.x + CONFIG.pitch.width * fx;
  const y = CONFIG.pitch.y + CONFIG.pitch.height * spot.y;
  return {
    id: teamKey + '-' + slot,
    team: teamKey,
    role: spot.role,
    num: team.numbers[slot],
    name: team.players[slot],
    x,
    y,
    hx: x,
    hy: y,
    vx: 0,
    vy: 0,
    // Direction the player is facing, in radians. Home faces right (0),
    // away faces left (Math.PI).
    faceAngle: mirrored ? Math.PI : 0,
    // Run-cycle phase, staggered so the team does not bob in unison.
    runPhase: world.rand(0, Math.PI * 2),
    skill: teamKey === 'home' ? CONFIG.ai.homeSkill : CONFIG.ai.awaySkill,
    // Countdown to the next full AI re-think, staggered per player.
    thinkT: world.rand(0, CONFIG.ai.thinkInterval),
    // Current AI move target.
    tx: x,
    ty: y,
    // AI mode label, useful when debugging behaviour: hold, press, mark,
    // support, chase, dribble, dive, distribute.
    mode: 'hold',
    tackleCd: 0,
    lungeT: 0,
    lungeX: 0,
    lungeY: 0,
    // Seconds until this player may trap the ball again.
    settleT: 0,
    // Keeper only: seconds the ball has been held, for distribution.
    holdT: 0,
    // Keeper only: seconds left of a dive, and the dive direction.
    diveT: 0,
    diveX: 0,
    diveY: 0,
    // Brief slow-down after a failed lunge.
    stumbleT: 0,
    // Seconds of goal celebration left for this player (the scorer jumps).
    celebrateT: 0,
  };
}

// Put every player back on its formation spot and the ball at the centre,
// owned by the kicking team's forward. Called at kickoff and at reset.
function resetPositions(world, kickoffTeam) {
  for (const p of world.players) {
    p.x = p.hx;
    p.y = p.hy;
    p.vx = 0;
    p.vy = 0;
    p.faceAngle = p.team === 'home' ? 0 : Math.PI;
    p.tackleCd = 0;
    p.lungeT = 0;
    p.settleT = 0;
    p.holdT = 0;
    p.diveT = 0;
    p.stumbleT = 0;
    p.celebrateT = 0;
    p.tx = p.hx;
    p.ty = p.hy;
    p.mode = 'hold';
  }
  const kicker = kickoffTeam === 'home' ? world.players[3] : world.players[7];
  // The kicker stands over the ball at the centre spot, not on its
  // formation slot: a kickoff builds up from halfway instead of starting
  // 295 units from goal with a free run at the keeper.
  kicker.x = PITCH_CENTRE.x - attackDir(kickoffTeam) * 12;
  kicker.y = PITCH_CENTRE.y;
  kicker.tx = kicker.x;
  kicker.ty = kicker.y;
  const ball = world.ball;
  ball.x = PITCH_CENTRE.x;
  ball.y = PITCH_CENTRE.y;
  ball.z = 0;
  ball.vx = 0;
  ball.vy = 0;
  ball.vz = 0;
  ball.spin = 0;
  ball.owner = kicker;
  ball.passTarget = null;
  ball.lastTouch = kicker;
  ball.looseT = 0;
  ball.trail.length = 0;
  // The human always starts on the home forward after a kickoff.
  world.controlled = 3;
  world.charge = 0;
  world.charging = false;
  world.aim = { x: 1, y: 0 };
  world.aimCurve = 0;
  world.prevShootHeld = false;
}

// The goal a team attacks: home attacks the right-hand goal.
function attackedGoal(teamKey) {
  return teamKey === 'home' ? GOALS.away : GOALS.home;
}

// The goal a team defends.
function defendedGoal(teamKey) {
  return teamKey === 'home' ? GOALS.home : GOALS.away;
}

// Attack direction: +1 means the team moves towards larger x (home).
function attackDir(teamKey) {
  return teamKey === 'home' ? 1 : -1;
}

// The other team.
function otherTeam(teamKey) {
  return teamKey === 'home' ? 'away' : 'home';
}

// Is this player on the pitch's outfield (not the keeper)?
function isOutfield(p) {
  return p.role !== 'GK';
}

// Home players live at indices 0..3, away at 4..7.
function teamPlayers(world, teamKey) {
  return teamKey === 'home' ? world.players.slice(0, 4) : world.players.slice(4, 8);
}

function homeKeeper(world) {
  return world.players[0];
}

function awayKeeper(world) {
  return world.players[4];
}

function keeperOf(world, teamKey) {
  return teamKey === 'home' ? world.players[0] : world.players[4];
}

// Distance from a player to the nearest opponent.
function nearestOpponentDistance(world, p) {
  let best = Infinity;
  for (const q of world.players) {
    if (q.team === p.team) continue;
    const d = distance(p.x, p.y, q.x, q.y);
    if (d < best) best = d;
  }
  return best;
}

// The nearest opponent to a point, and how far away it is.
function nearestOpponentTo(world, teamKey, x, y) {
  let best = null;
  let bestD = Infinity;
  for (const q of world.players) {
    if (q.team === teamKey) continue;
    const d = distance(x, y, q.x, q.y);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return { player: best, dist: bestD };
}

// ------------------------------------------------------------------- update
// Advance the world by one fixed step. The main loop calls this with a
// constant dt (1/60s); the staged screenshot scenes call it in a tight loop.
export function updateWorld(world, input, dt) {
  if (world.frozen) return;
  world.time += dt;
  world.phaseT += dt;
  const phaseBefore = world.phase;

  if (world.phase === 'title') {
    updateTitle(world, input, dt);
  } else if (world.phase === 'kickoff') {
    updateKickoff(world, input, dt);
  } else if (world.phase === 'play') {
    updatePlay(world, input, dt);
  } else if (world.phase === 'goal') {
    updateGoal(world, input, dt);
  } else if (world.phase === 'fulltime') {
    updateFulltime(world, input, dt);
  }

  // Screen shake always decays, whatever the phase.
  world.shake = Math.max(0, world.shake - 30 * dt);

  // A phase change invalidates any key tapped during the old phase, so a
  // stray Enter cannot skip a celebration or restart a finished match.
  if (world.phase !== phaseBefore) {
    input.discardAll();
  }
  world.prevPhase = world.phase;
}

function setPhase(world, phase) {
  world.phase = phase;
  world.phaseT = 0;
}

// ------------------------------------------------------------ title phase
// The title screen: players stand on their spots, the ball sits at the
// centre, and the renderer draws the sunset behind everything. Enter (or
// the autopilot, for staged scenes) starts the match.
function updateTitle(world, input, dt) {
  if (input.enterTapped() || world.auto) {
    beginMatch(world);
  }
}

function beginMatch(world) {
  world.score.home = 0;
  world.score.away = 0;
  world.goalCount = 0;
  world.events.length = 0;
  world.stats.shots.home = 0;
  world.stats.shots.away = 0;
  world.stats.onTarget.home = 0;
  world.stats.onTarget.away = 0;
  world.stats.saves.home = 0;
  world.stats.saves.away = 0;
  world.stats.tackles.home = 0;
  world.stats.tackles.away = 0;
  world.stats.passes.home = 0;
  world.stats.passes.away = 0;
  world.possession.home = 0;
  world.possession.away = 0;
  world.clock = CONFIG.matchSeconds;
  world.goalInfo = null;
  world.celebration = null;
  world.result = null;
  world.kickoffTeam = 'home';
  resetPositions(world, 'home');
  world.banner = { text: 'KICK OFF', sub: 'Sunset Strikers vs Harbour Foxes', kind: 'kickoff', t: 0, dur: 1.2 };
  setPhase(world, 'kickoff');
}

// ---------------------------------------------------------- kickoff phase
// A short pause on the formation while the banner shows, then play begins.
function updateKickoff(world, input, dt) {
  if (world.banner) world.banner.t += dt;
  if (world.phaseT >= CONFIG.kickoffCountdown) {
    world.banner = null;
    // Two seconds of build-up before anyone may shoot after a kickoff.
    world.noShootUntil = world.time + 2.0;
    setPhase(world, 'play');
  }
}

// ------------------------------------------------------------- goal phase
// The celebration runs on a timer: confetti falls, the banner pops, then
// the conceding team kicks off — unless the clock has run out, in which
// case the match is over.
function updateGoal(world, input, dt) {
  if (world.banner) world.banner.t += dt;
  if (world.celebration) {
    world.celebration.t += dt;
    updateConfetti(world, dt);
  }
  for (const p of world.players) {
    if (p.celebrateT > 0) p.celebrateT -= dt;
  }
  if (world.phaseT >= CONFIG.goalCelebrationSeconds) {
    world.celebration = null;
    world.banner = null;
    world.goalInfo = null;
    if (world.clock <= 0) {
      endMatch(world);
    } else {
      // The team that conceded kicks off.
      const conceded = otherTeam(world.lastGoalTeam);
      world.kickoffTeam = conceded;
      resetPositions(world, conceded);
      world.banner = { text: 'KICK OFF', sub: '', kind: 'kickoff', t: 0, dur: 1.0 };
      setPhase(world, 'kickoff');
    }
  }
}

// --------------------------------------------------------- fulltime phase
// The result screen waits for Enter. The main loop watches
// world.restartRequested and builds a fresh world when it is set.
function updateFulltime(world, input, dt) {
  if (world.banner) world.banner.t += dt;
  if (input.enterTapped()) {
    world.restartRequested = true;
  }
}

// ------------------------------------------------------------- play phase
function updatePlay(world, input, dt) {
  // The clock only runs while the ball is live.
  world.clock -= dt;
  if (world.clock <= 0) {
    world.clock = 0;
    endMatch(world);
    return;
  }

  const ball = world.ball;
  if (ball.owner) {
    world.possession[ball.owner.team] += dt;
  }

  // 1. Decide what every player wants to do this tick.
  controlPlayers(world, input, dt);

  // 2. Move the players towards what they decided.
  for (const p of world.players) {
    integratePlayer(world, p, dt);
  }

  // 3. Move the ball: glued to its owner's feet, or free physics.
  if (ball.owner) {
    updateDribbledBall(world, dt);
  } else {
    updateFreeBall(world, dt);
  }

  // 4. Tackles resolve, the keeper reacts, loose balls get trapped.
  resolveTackles(world, dt);
  updateKeeperReactions(world, dt);
  tryCaptures(world, dt);

  // 5. Bookkeeping: timers, trail, run cycles, facing, control switch.
  for (const p of world.players) {
    p.tackleCd = Math.max(0, p.tackleCd - dt);
    p.settleT = Math.max(0, p.settleT - dt);
    p.stumbleT = Math.max(0, p.stumbleT - dt);
    p.thinkT -= dt;
    const speed = Math.hypot(p.vx, p.vy);
    p.runPhase += speed * dt * 0.055;
    if (speed > 25) {
      p.faceAngle = Math.atan2(p.vy, p.vx);
    }
  }
  if (ball.looseT > 0) ball.looseT -= dt;
  pushTrail(world);
  ensureControl(world);
}

// Decide the desired velocity of every player, then store it on the
// player as _dvx/_dvy for the integrator. The human drives one player;
// the AI drives the other seven (or all eight on autopilot).
function controlPlayers(world, input, dt) {
  for (const p of world.players) {
    p._dvx = 0;
    p._dvy = 0;
    p._maxSpeed = CONFIG.player.aiMaxSpeed * p.skill;
  }

  const controlled = world.players[world.controlled];
  if (!world.auto && controlled) {
    controlHuman(world, input, controlled, dt);
  }

  for (const p of world.players) {
    if (!world.auto && p === controlled) continue;
    decideAI(world, p, dt);
  }
}

// Human control: WASD / arrows move, Space charges a shot (or sprints
// while defending), X passes while attacking and lunges while defending.
function controlHuman(world, input, controlled, dt) {
  const ball = world.ball;
  const hasBall = ball.owner === controlled;

  // --- movement ------------------------------------------------------------
  const axis = input.axis();
  controlled._dvx = axis.x * CONFIG.player.maxSpeed;
  controlled._dvy = axis.y * CONFIG.player.maxSpeed;
  controlled._maxSpeed = CONFIG.player.maxSpeed;

  // --- sprint while defending ----------------------------------------------
  // Holding Space without the ball gives a burst to chase the carrier.
  if (!hasBall && input.shootHeld) {
    controlled._dvx *= CONFIG.player.sprintMultiplier;
    controlled._dvy *= CONFIG.player.sprintMultiplier;
    controlled._maxSpeed = CONFIG.player.maxSpeed * CONFIG.player.sprintMultiplier;
  }

  // --- shooting ------------------------------------------------------------
  if (hasBall) {
    if (input.shootHeld) {
      world.charging = true;
      world.charge = Math.min(1, world.charge + dt / CONFIG.shoot.chargeSeconds);
      // Aim: the goal centre, nudged up or down by the movement keys so
      // the player can pick a corner while charging.
      const goal = attackedGoal(controlled.team);
      const aimY = clamp(axis.y, -1, 1);
      const targetY = goal.centreY + aimY * CONFIG.shoot.aimRange;
      const dir = directionTo(ball.x, ball.y, goal.lineX, targetY);
      world.aim = dir;
      world.aimCurve = clamp(-axis.y * 0.7, -1, 1);
    } else if (world.prevShootHeld && world.charging) {
      // Space was just released: shoot with the built-up charge.
      const aimY = clamp(axis.y, -1, 1);
      const curve = clamp(-axis.y * 0.7, -1, 1);
      shootBall(world, controlled, Math.max(CONFIG.shoot.minCharge, world.charge), aimY, curve);
      world.charging = false;
      world.charge = 0;
    }
  } else if (world.charging) {
    // Lost the ball mid-charge: cancel the shot.
    world.charging = false;
    world.charge = 0;
  }
  world.prevShootHeld = input.shootHeld;

  // --- pass or tackle --------------------------------------------------------
  if (input.passTapped()) {
    if (hasBall) {
      passBall(world, controlled, axis);
    } else {
      lunge(world, controlled);
    }
  }
}

// Integrate one player towards its desired velocity, then clamp it to the
// pitch. Goalkeepers are additionally fenced into their own goal area.
function integratePlayer(world, p, dt) {
  // A diving keeper or a lunging tackler moves on a fixed burst vector.
  if (p.diveT > 0) {
    p.diveT -= dt;
    p.vx = p.diveX * CONFIG.player.diveSpeed;
    p.vy = p.diveY * CONFIG.player.diveSpeed;
  } else if (p.lungeT > 0) {
    p.lungeT -= dt;
    p.vx = p.lungeX * CONFIG.tackle.lungeSpeed;
    p.vy = p.lungeY * CONFIG.tackle.lungeSpeed;
  } else {
    const maxSpeed = p.stumbleT > 0 ? p._maxSpeed * 0.55 : p._maxSpeed;
    const accel = CONFIG.player.accel;
    p.vx += clamp(p._dvx - p.vx, -accel * dt, accel * dt);
    p.vy += clamp(p._dvy - p.vy, -accel * dt, accel * dt);
    // Hard cap, in case a desired velocity was set above the top speed.
    const speed = Math.hypot(p.vx, p.vy);
    if (speed > maxSpeed) {
      p.vx = (p.vx / speed) * maxSpeed;
      p.vy = (p.vy / speed) * maxSpeed;
    }
    // No input at all: friction brings the player to a stop.
    if (p._dvx === 0 && p._dvy === 0) {
      const damp = Math.exp(-CONFIG.player.stopDamping * dt);
      p.vx *= damp;
      p.vy *= damp;
    }
  }

  p.x += p.vx * dt;
  p.y += p.vy * dt;

  // Stay inside the pitch.
  const pitch = CONFIG.pitch;
  const r = CONFIG.player.radius;
  p.x = clamp(p.x, pitch.x + r, pitch.x + pitch.width - r);
  p.y = clamp(p.y, pitch.y + r, pitch.y + pitch.height - r);

  // Keepers stay near their own goal.
  if (p.role === 'GK') {
    const goal = defendedGoal(p.team);
    const nearX = p.team === 'home'
      ? pitch.x + 175
      : pitch.x + pitch.width - 175;
    if (p.team === 'home') {
      p.x = clamp(p.x, pitch.x - 2, nearX);
    } else {
      p.x = clamp(p.x, nearX, pitch.x + pitch.width + 2);
    }
    p.y = clamp(p.y, goal.mouthTop - 78, goal.mouthBottom + 78);
  }
}

// The ball rides just ahead of its owner's feet, with a little lag so a
// sharp turn does not teleport it. The target is clamped inside the
// pitch: without this, a dribble tight to the goal line could push the
// ball past the line, where a tackle would leave it stranded behind the
// goal and the match would stall.
function updateDribbledBall(world, dt) {
  const ball = world.ball;
  const owner = ball.owner;
  const pitch = CONFIG.pitch;
  const targetX = clamp(
    owner.x + Math.cos(owner.faceAngle) * CONFIG.ball.dribbleOffset,
    pitch.x,
    pitch.x + pitch.width,
  );
  const targetY = clamp(
    owner.y + Math.sin(owner.faceAngle) * CONFIG.ball.dribbleOffset,
    pitch.y,
    pitch.y + pitch.height,
  );
  const follow = Math.min(1, 20 * dt);
  ball.x = lerp(ball.x, targetX, follow);
  ball.y = lerp(ball.y, targetY, follow);
  ball.z = Math.max(0, ball.z - 260 * dt);
  ball.vx = owner.vx * 0.6;
  ball.vy = owner.vy * 0.6;
  ball.vz = 0;
  ball.spin *= Math.exp(-2 * dt);
}

// Free-ball physics: friction, Magnus curve, gravity and bounces, wall
// bounces on the touchlines, and goal-line resolution.
function updateFreeBall(world, dt) {
  const ball = world.ball;
  const pitch = CONFIG.pitch;

  // Magnus curve: spin bends the ball sideways, proportional to speed.
  const speed = Math.hypot(ball.vx, ball.vy);
  if (ball.spin !== 0 && speed > 30) {
    const curve = ball.spin * CONFIG.ball.curveStrength * speed * dt;
    const nx = -ball.vy / speed;
    const ny = ball.vx / speed;
    ball.vx += nx * curve;
    ball.vy += ny * curve;
  }

  // Friction, plus extra drag in the air.
  const drag = Math.exp(-(CONFIG.ball.friction + (ball.z > 1 ? CONFIG.ball.airDrag : 0)) * dt);
  ball.vx *= drag;
  ball.vy *= drag;
  ball.spin *= Math.exp(-1.1 * dt);

  // Height: gravity pulls it down, the ground bounces it back up.
  ball.vz -= CONFIG.ball.gravity * dt;
  ball.z += ball.vz * dt;
  if (ball.z <= 0) {
    ball.z = 0;
    if (ball.vz < -60) {
      ball.vz = -ball.vz * CONFIG.ball.bounceRestitution;
      ball.vx *= CONFIG.ball.bounceKeep;
      ball.vy *= CONFIG.ball.bounceKeep;
    } else {
      ball.vz = 0;
    }
  }

  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  // Touchlines (top and bottom): street-soccer walls, the ball bounces.
  if (ball.y < pitch.y + CONFIG.ball.radius) {
    ball.y = pitch.y + CONFIG.ball.radius;
    ball.vy = Math.abs(ball.vy) * CONFIG.pitch.wallBounce;
  } else if (ball.y > pitch.y + pitch.height - CONFIG.ball.radius) {
    ball.y = pitch.y + pitch.height - CONFIG.ball.radius;
    ball.vy = -Math.abs(ball.vy) * CONFIG.pitch.wallBounce;
  }

  // Goal lines: inside the mouth a shot is resolved (goal or save);
  // outside the mouth the ball bounces off the wall behind the goal.
  resolveGoalLine(world);
}

// Decide what happens when the ball is beyond a goal line. This runs
// whenever the ball is past the line, not just on the crossing tick: a
// ball can end up past the line without crossing it in one step (for
// example after a tackle pops it loose while it is being dribbled tight
// to the line), and without this guard it would sit behind the goal
// where no player can reach it and the match would stall.
function resolveGoalLine(world) {
  const ball = world.ball;
  const pitch = CONFIG.pitch;
  const r = CONFIG.ball.radius;

  // Beyond the home (left) goal line.
  if (ball.x < GOALS.home.lineX) {
    if (ball.y >= GOALS.home.mouthTop && ball.y <= GOALS.home.mouthBottom) {
      if (ball.z > 58) {
        // Over the bar: it rattles off the crossbar and comes back out.
        ball.x = GOALS.home.lineX + r;
        ball.vx = Math.abs(ball.vx) * 0.4;
        ball.vz = -Math.abs(ball.vz) * 0.4;
      } else {
        resolveShotOnGoal(world, 'away', GOALS.home);
      }
    } else {
      ball.x = GOALS.home.lineX + r;
      ball.vx = Math.abs(ball.vx) * CONFIG.pitch.wallBounce;
    }
    return;
  }

  // Beyond the away (right) goal line.
  if (ball.x > GOALS.away.lineX) {
    if (ball.y >= GOALS.away.mouthTop && ball.y <= GOALS.away.mouthBottom) {
      if (ball.z > 58) {
        ball.x = GOALS.away.lineX - r;
        ball.vx = -Math.abs(ball.vx) * 0.4;
        ball.vz = -Math.abs(ball.vz) * 0.4;
      } else {
        resolveShotOnGoal(world, 'home', GOALS.away);
      }
    } else {
      ball.x = GOALS.away.lineX - r;
      ball.vx = -Math.abs(ball.vx) * CONFIG.pitch.wallBounce;
    }
  }

  // Last resort: the ball must never rest outside the pitch, where no
  // player can reach it.
  ball.x = clamp(ball.x, pitch.x, pitch.x + pitch.width);
}

// A shot has crossed the line inside the mouth. The keeper gets one chance:
// the closer the ball crosses to the keeper, and the slower it travels,
// the more likely the save. Otherwise it is a goal.
function resolveShotOnGoal(world, attackingTeam, goal) {
  const ball = world.ball;
  const keeper = keeperOf(world, otherTeam(attackingTeam));
  const speed = Math.hypot(ball.vx, ball.vy);
  const distToKeeper = Math.abs(ball.y - keeper.y);
  let saveChance = CONFIG.keeper.baseSave
    - distToKeeper * CONFIG.keeper.saveFalloffPerUnit
    - speed * CONFIG.keeper.saveFalloffPerSpeed;
  if (keeper.team === 'away') saveChance *= CONFIG.keeper.awayReaction;
  // A pass flying at goal is easier to read than a shot: the keeper gets
  // a better chance against it, so through-balls do not become cheap goals.
  if (ball.passTarget) saveChance += 0.25;
  saveChance = clamp(saveChance, 0.05, 0.85);

  world.stats.onTarget[attackingTeam] += 1;

  if (world.chance(saveChance)) {
    // Saved! The keeper parries it back into play.
    world.stats.saves[otherTeam(attackingTeam)] += 1;
    world.events.push({ type: 'save', team: otherTeam(attackingTeam), t: elapsedSeconds(world) });
    // Put the ball just inside the pitch, then deflect it back into play.
    ball.x = goal.lineX + (attackingTeam === 'home' ? -CONFIG.ball.radius : CONFIG.ball.radius);
    ball.vx = -ball.vx * 0.32;
    ball.vy += world.rand(-170, 170);
    ball.vz = world.rand(50, 150);
    ball.spin = world.rand(-140, 140);
    ball.looseT = 0.18;
    ball.passTarget = null;
    world.shake = Math.max(world.shake, CONFIG.fx.smallShake);
    return;
  }

  // Goal.
  const scorer = ball.lastTouch && ball.lastTouch.team === attackingTeam
    ? ball.lastTouch
    : world.players[attackingTeam === 'home' ? 3 : 7];
  scoreGoal(world, attackingTeam, scorer);
}

// ---------------------------------------------------------------------- AI
// Every AI player re-thinks its target every thinkInterval seconds (the
// timer is staggered per player). Between re-thinks it just runs at the
// target it already picked, which makes the movement look committed
// rather than jittery. Decisions are probabilities per second, rolled
// with the world's seeded generator, so they are deterministic per seed.

// One AI re-think for one player. Sets the player's desired velocity
// target (tx, ty) and may immediately shoot, pass or lunge.
function decideAI(world, p, dt) {
  if (p.thinkT > 0) {
    // Not time to re-think yet: keep running at the old target.
    steerTo(world, p, p.tx, p.ty, p._maxSpeed);
    return;
  }
  p.thinkT = CONFIG.ai.thinkInterval * (1 + world.rand(-0.25, 0.25));

  const ball = world.ball;
  const dir = attackDir(p.team);

  if (p.role === 'GK') {
    decideKeeper(world, p, dt);
    return;
  }

  // A pass is in flight to this player: run to meet it, even though
  // nobody owns the ball right now.
  if (!ball.owner && ball.passTarget === p) {
    decideSupport(world, p, dt);
    return;
  }

  // The keeper's distribution pass may hand the ball to this player.
  if (ball.owner === p) {
    decideCarrier(world, p, dt);
    return;
  }

  if (ball.owner && ball.owner.team === p.team) {
    decideSupport(world, p, dt);
    return;
  }

  decideDefending(world, p, dt);
}

// Steer a player towards a point at up to maxSpeed, slowing as it arrives
// so it does not orbit its target forever. The target is stored on the
// player, because between re-thinks the player keeps steering at the last
// target it was given. Pass useArrive=false when chasing a moving ball or
// carrier, where slowing down near the target would let it escape.
function steerTo(world, p, tx, ty, maxSpeed, useArrive = true) {
  p.tx = tx;
  p.ty = ty;
  const d = distance(p.x, p.y, tx, ty);
  if (d < 4) {
    p._dvx = 0;
    p._dvy = 0;
    return;
  }
  const arrive = useArrive ? clamp(d / 42, 0.25, 1) : 1;
  const speed = maxSpeed * arrive;
  const dir = directionTo(p.x, p.y, tx, ty);
  p._dvx = dir.x * speed;
  p._dvy = dir.y * speed;
}

// ------------------------------------------------------------- goalkeeper
// The keeper shuffles along its line tracking the ball, dives at shots,
// rushes out for slow loose balls near the goal, and distributes quickly
// after a catch.
function decideKeeper(world, p, dt) {
  const ball = world.ball;
  const goal = defendedGoal(p.team);
  const dir = attackDir(p.team);
  p.mode = 'hold';

  // Holding the ball: wait a beat, then play it out to a team-mate.
  if (ball.owner === p) {
    p.holdT += dt;
    p.tx = p.x;
    p.ty = p.y;
    p._dvx = 0;
    p._dvy = 0;
    if (p.holdT >= CONFIG.keeper.holdSeconds) {
      p.holdT = 0;
      passBall(world, p, { x: dir, y: 0 });
    }
    return;
  }
  p.holdT = 0;

  // A shot is flying at my goal: dive at the crossing point.
  if (!ball.owner && ball.z < 40) {
    const towardsMe = (p.team === 'home' && ball.vx < -240) ||
      (p.team === 'away' && ball.vx > 240);
    const distToLine = Math.abs(ball.x - goal.lineX);
    if (towardsMe && distToLine < CONFIG.keeper.diveTriggerDistance && p.diveT <= 0) {
      const timeToLine = distToLine / Math.max(60, Math.abs(ball.vx));
      const crossY = ball.y + ball.vy * timeToLine;
      if (crossY >= goal.mouthTop - 12 && crossY <= goal.mouthBottom + 12) {
        p.diveT = 0.42;
        const diveDir = directionTo(p.x, p.y, p.x, crossY);
        p.diveX = diveDir.x;
        p.diveY = diveDir.y;
        p.mode = 'dive';
        return;
      }
    }
  }

  // A slow loose ball near my goal is mine to collect.
  if (!ball.owner && ball.z < 24) {
    const ballSpeed = Math.hypot(ball.vx, ball.vy);
    const d = distance(p.x, p.y, ball.x, ball.y);
    if (ballSpeed < 320 && d < 170 && Math.abs(ball.x - goal.lineX) < 210) {
      p.mode = 'rush';
      steerTo(world, p, ball.x, ball.y, CONFIG.player.rushSpeed);
      return;
    }
  }

  // Default: shuffle along the line, tracking the ball's height on the
  // pitch but never straying far from the goal centre.
  const lineX = goal.lineX + (p.team === 'home' ? CONFIG.keeper.lineOffset : -CONFIG.keeper.lineOffset);
  const trackY = clamp(
    ball.y,
    goal.centreY - CONFIG.keeper.trackLimit,
    goal.centreY + CONFIG.keeper.trackLimit,
  );
  p.tx = lineX;
  p.ty = trackY;
  steerTo(world, p, lineX, trackY, CONFIG.player.aiMaxSpeed * 0.8);
}

// --------------------------------------------------------- ball carrier AI
// The player with the ball: dribble at the goal, shoot when the chance is
// good, pass when a team-mate is more open or a defender is on top of it.
function decideCarrier(world, p, dt) {
  const ball = world.ball;
  const goal = attackedGoal(p.team);
  const dir = attackDir(p.team);
  p.mode = 'dribble';

  const distToGoal = distance(ball.x, ball.y, goal.lineX, goal.centreY);
  const goalAngle = Math.abs(ball.y - goal.centreY);
  const keeper = keeperOf(world, otherTeam(p.team));
  const nearestOpp = nearestOpponentDistance(world, p);
  const pressed = nearestOpp < 36;

  // --- shoot? ---------------------------------------------------------------
  // Close and central is a near-certain shot; further out it depends on
  // the angle, the range and a roll of the dice. The curve is steep on
  // purpose: from kickoff distance the carrier dribbles closer first
  // instead of shooting from the halfway line. The angle penalty is
  // gentle, though, so a carrier that has cut inside from the wing will
  // still pull the trigger instead of passing sideways forever.
  const shootQuality = clamp(1.35 - distToGoal / 250, 0, 1)
    * clamp(1.2 - goalAngle / 170, 0.2, 1);
  const shootProb = CONFIG.shoot.aiEagerness * shootQuality * CONFIG.ai.thinkInterval;
  // No shooting in the two seconds after a kickoff: build up first.
  const settled = world.time >= world.noShootUntil;
  // Close and central is a shot more often than not, but not a certainty:
  // a presser still has a beat to make the tackle.
  const closeShot = distToGoal < CONFIG.shoot.aiCloseRange && goalAngle < 130;
  if (settled && ((closeShot && world.chance(0.55)) || world.chance(shootProb))) {
    const charge = clamp(0.5 + (1 - distToGoal / CONFIG.shoot.aiRange) * 0.45 + world.rand(-0.08, 0.12), 0.3, 1);
    // Aim at the far post from the keeper: away from where it stands.
    // Away shooters are a little wilder with their aim, which is part of
    // the home edge: they miss the corner more often.
    const awayFromKeeper = keeper.y >= goal.centreY ? -1 : 1;
    const aimError = CONFIG.ai.aimError * (p.team === 'away' ? 1.6 : 1);
    const aimY = awayFromKeeper * world.rand(0.45, 0.95) + world.rand(-1, 1) * aimError / CONFIG.shoot.aimRange;
    const curve = world.rand(-0.45, 0.45);
    shootBall(world, p, charge, clamp(aimY, -1, 1), curve);
    return;
  }

  // --- pass? ----------------------------------------------------------------
  // Under pressure, or when a team-mate is clearly more open, move it on.
  const bestMate = bestPassTarget(world, p, { x: dir, y: 0 });
  if (bestMate) {
    const mateOpenness = bestMate.openness - nearestOpp;
    const passProb = CONFIG.pass.aiEagerness * CONFIG.ai.thinkInterval * (pressed ? 1.4 : 1);
    if ((pressed && world.chance(passProb)) ||
      (mateOpenness > CONFIG.pass.aiOpennessBonus && world.chance(passProb * 0.7))) {
      passBall(world, p, { x: dir, y: 0 });
      return;
    }
  }

  // --- dribble ---------------------------------------------------------------
  // Run at the goal, steering around the nearest defender — unless already
  // close to goal, where the direct route and the shot matter more than
  // sidestepping a marker.
  const opp = nearestOpponentTo(world, p.team, p.x, p.y);
  let tx = goal.lineX;
  let ty = goal.centreY + clamp(ball.y - goal.centreY, -70, 70) * 0.4;
  if (distToGoal > 220 && opp.player && opp.dist < CONFIG.ai.dribbleAvoid + 30) {
    // Step to the side the defender is not on.
    const side = (p.y <= opp.player.y) ? -1 : 1;
    ty = p.y + side * CONFIG.ai.dribbleAvoid;
    tx = p.x + dir * 60;
  }
  // Do not dribble into the keeper's lap from a wide angle; cut inside.
  if (Math.abs(ball.y - goal.centreY) > 150 && distToGoal < 260) {
    ty = goal.centreY;
  }
  p.tx = clamp(tx, CONFIG.pitch.x, CONFIG.pitch.x + CONFIG.pitch.width);
  p.ty = clamp(ty, CONFIG.pitch.y, CONFIG.pitch.y + CONFIG.pitch.height);
  steerTo(world, p, p.tx, p.ty, p._maxSpeed);
}

// ------------------------------------------------------- supporting runners
// Team-mates of the carrier: spread out, push forward, and call for the
// through ball. The intended receiver runs to meet the pass.
function decideSupport(world, p, dt) {
  const ball = world.ball;
  const dir = attackDir(p.team);
  p.mode = 'support';

  // I am the pass target: run to the interception point.
  if (ball.passTarget === p && !ball.owner) {
    const flight = distance(ball.x, ball.y, p.x, p.y) / Math.max(120, Math.hypot(ball.vx, ball.vy));
    const meetX = ball.x + ball.vx * flight;
    const meetY = ball.y + ball.vy * flight;
    p.tx = meetX;
    p.ty = meetY;
    steerTo(world, p, meetX, meetY, p._maxSpeed);
    return;
  }

  // Otherwise take up a supporting spot: my formation slot, pushed up
  // towards the ball and spread across the pitch by role.
  const carrier = ball.owner;
  const push = clamp((ball.x - PITCH_CENTRE.x) * dir, -120, 170);
  let tx = p.hx + dir * (push * 0.55 + (p.role === 'FW' ? CONFIG.ai.runAhead * 0.6 : 0));
  let ty = p.hy + (ball.y - PITCH_CENTRE.y) * 0.28;
  if (p.role === 'FW') {
    // The forward makes runs behind the defence when a team-mate has it.
    tx = p.hx + dir * (CONFIG.ai.runAhead + push * 0.4);
    ty = carrier ? carrier.y + (p.hy > PITCH_CENTRE.y ? 62 : -62) : p.hy;
  } else if (p.role === 'DF') {
    // The defender holds a deeper line and covers the middle.
    tx = p.hx + dir * push * 0.3;
    ty = PITCH_CENTRE.y + (p.hy - PITCH_CENTRE.y) * 0.55;
  }
  p.tx = clamp(tx, CONFIG.pitch.x + 20, CONFIG.pitch.x + CONFIG.pitch.width - 20);
  p.ty = clamp(ty, CONFIG.pitch.y + 20, CONFIG.pitch.y + CONFIG.pitch.height - 20);
  steerTo(world, p, p.tx, p.ty, p._maxSpeed * 0.92);
}

// ------------------------------------------------------------ defending AI
// Without the ball: the closest outfielders press the carrier (and lunge
// when they get there), everyone else drops goal-side to mark and cover.
function decideDefending(world, p, dt) {
  const ball = world.ball;
  const dir = attackDir(p.team);
  const ownGoal = defendedGoal(p.team);
  p.mode = 'mark';

  // Loose ball and I am the closest of my team: go and win it.
  if (!ball.owner) {
    const mates = teamPlayers(world, p.team).filter(isOutfield);
    let closest = mates[0];
    let closestD = Infinity;
    for (const m of mates) {
      const d = distance(m.x, m.y, ball.x, ball.y);
      if (d < closestD) {
        closestD = d;
        closest = m;
      }
    }
    if (closest === p) {
      p.mode = 'chase';
      steerTo(world, p, ball.x, ball.y, p._maxSpeed, false);
      return;
    }
  }

  // Rank the outfielders by distance to the ball: the nearest two press.
  const outfield = teamPlayers(world, p.team).filter(isOutfield);
  const ranked = outfield.slice().sort((a, b) =>
    distance(a.x, a.y, ball.x, ball.y) - distance(b.x, b.y, ball.x, ball.y));
  const pressRank = ranked.indexOf(p);

  if (ball.owner && pressRank >= 0 && pressRank < CONFIG.ai.pressers) {
    const carrier = ball.owner;
    p.mode = 'press';
    // Aim a step ahead of the carrier, cutting off the goal.
    const lead = 0.22;
    const tx = carrier.x + carrier.vx * lead + dir * -6;
    const ty = carrier.y + carrier.vy * lead;
    p.tx = tx;
    p.ty = ty;
    steerTo(world, p, tx, ty, p._maxSpeed * 1.02, false);
    // Close enough to lunge: go for the ball.
    if (distance(p.x, p.y, carrier.x, carrier.y) < CONFIG.ai.pressDistance) {
      lunge(world, p);
    }
    return;
  }

  // Everyone else: drop goal-side of the ball and pick up the nearest
  // opponent, staying between them and the goal.
  const opp = nearestOpponentTo(world, p.team, p.x, p.y);
  if (opp.player) {
    const gx = ownGoal.lineX;
    const gy = ownGoal.centreY;
    const mx = (opp.player.x + gx) / 2 + dir * 26;
    const my = (opp.player.y + gy) / 2;
    p.tx = clamp(mx, CONFIG.pitch.x + 16, CONFIG.pitch.x + CONFIG.pitch.width - 16);
    p.ty = clamp(my, CONFIG.pitch.y + 16, CONFIG.pitch.y + CONFIG.pitch.height - 16);
    steerTo(world, p, p.tx, p.ty, p._maxSpeed * 0.9);
  } else {
    steerTo(world, p, p.hx, p.hy, p._maxSpeed * 0.9);
  }
}

// ------------------------------------------------------------ keeper reacts
// Called every tick (not just on re-thinks): if a shot is already flying
// and the keeper is in its path, the dive starts immediately.
function updateKeeperReactions(world, dt) {
  for (const teamKey of ['home', 'away']) {
    const keeper = keeperOf(world, teamKey);
    if (keeper.diveT > 0) continue;
    const ball = world.ball;
    if (ball.owner || ball.z > 40) continue;
    const goal = defendedGoal(teamKey);
    const towardsMe = (teamKey === 'home' && ball.vx < -240) ||
      (teamKey === 'away' && ball.vx > 240);
    if (!towardsMe) continue;
    const distToLine = Math.abs(ball.x - goal.lineX);
    if (distToLine > CONFIG.keeper.diveTriggerDistance) continue;
    const timeToLine = distToLine / Math.max(60, Math.abs(ball.vx));
    const crossY = ball.y + ball.vy * timeToLine;
    if (crossY < goal.mouthTop - 12 || crossY > goal.mouthBottom + 12) continue;
    keeper.diveT = 0.42;
    const diveDir = directionTo(keeper.x, keeper.y, keeper.x, crossY);
    keeper.diveX = diveDir.x;
    keeper.diveY = diveDir.y;
    keeper.mode = 'dive';
  }
}

// ------------------------------------------------------------- shooting
// Release a shot: the ball leaves the shooter's feet towards the goal
// with speed from the charge, sideways aim from aimY, and Magnus curve
// from the curve parameter. aimY and curve are both in the range -1..1.
function shootBall(world, shooter, power, aimY, curve) {
  const ball = world.ball;
  const goal = attackedGoal(shooter.team);
  const targetY = goal.centreY + clamp(aimY, -1, 1) * CONFIG.shoot.aimRange;
  const dir = directionTo(ball.x, ball.y, goal.lineX, targetY);
  const speed = CONFIG.shoot.baseSpeed + power * (CONFIG.shoot.maxSpeed - CONFIG.shoot.baseSpeed);
  ball.owner = null;
  ball.passTarget = null;
  ball.vx = dir.x * speed;
  ball.vy = dir.y * speed;
  ball.vz = CONFIG.shoot.baseLift + power * (CONFIG.shoot.maxLift - CONFIG.shoot.baseLift);
  ball.spin = clamp(curve, -1, 1) * CONFIG.shoot.maxCurve;
  ball.lastTouch = shooter;
  ball.looseT = 0;
  shooter.settleT = CONFIG.player.passSettleSeconds;
  world.lastShot = {
    power,
    dist: distance(ball.x, ball.y, goal.lineX, goal.centreY),
    curve,
    team: shooter.team,
  };
  world.stats.shots[shooter.team] += 1;
  // A shot rings the stadium: a little shake sells the strike.
  world.shake = Math.max(world.shake, 2.5);
}

// -------------------------------------------------------------- passing
// Pick the best team-mate for a pass and play it to their feet, leading
// them so the ball arrives where they are running to, not where they are.
function passBall(world, passer, dirHint) {
  const best = bestPassTarget(world, passer, dirHint);
  if (!best) return false;
  const mate = best.player;
  const ball = world.ball;
  const dist = distance(ball.x, ball.y, mate.x, mate.y);
  const speed = clamp(
    CONFIG.pass.baseSpeed + dist * CONFIG.pass.perDistance,
    CONFIG.pass.baseSpeed,
    CONFIG.pass.maxSpeed,
  );
  const flight = dist / speed;
  const targetX = mate.x + mate.vx * flight;
  const targetY = mate.y + mate.vy * flight;
  const dir = directionTo(ball.x, ball.y, targetX, targetY);
  ball.owner = null;
  ball.passTarget = mate;
  ball.vx = dir.x * speed;
  ball.vy = dir.y * speed;
  ball.vz = clamp(dist * CONFIG.pass.liftPerDistance, 0, CONFIG.pass.maxLift);
  ball.spin = 0;
  ball.lastTouch = passer;
  ball.looseT = 0;
  passer.settleT = CONFIG.player.passSettleSeconds;
  world.stats.passes[passer.team] += 1;

  // Control follows the ball: the human now drives the receiver.
  if (!world.auto && passer === world.players[world.controlled]) {
    const idx = world.players.indexOf(mate);
    if (idx >= 0 && idx < 4) world.controlled = idx;
  }
  return true;
}

// Score every team-mate as a pass target and return the best one with its
// openness (distance to the nearest opponent). dirHint steers the choice:
// the human's movement keys, or "up the pitch" for the AI.
function bestPassTarget(world, passer, dirHint) {
  const mates = teamPlayers(world, passer.team).filter((m) => m !== passer);
  if (mates.length === 0) return null;
  const goal = attackedGoal(passer.team);
  const forward = { x: attackDir(passer.team), y: 0 };
  const hint = dirHint && (dirHint.x !== 0 || dirHint.y !== 0) ? dirHint : forward;
  const hintLen = Math.hypot(hint.x, hint.y) || 1;
  const hx = hint.x / hintLen;
  const hy = hint.y / hintLen;

  let best = null;
  let bestScore = -Infinity;
  for (const mate of mates) {
    // The keeper is a last resort, not a passing option.
    if (mate.role === 'GK' && passer.role !== 'GK') continue;
    const toMate = directionTo(passer.x, passer.y, mate.x, mate.y);
    const alignment = toMate.x * hx + toMate.y * hy;
    const openness = nearestOpponentDistance(world, mate);
    const progress = (mate.x - passer.x) * attackDir(passer.team);
    const dist = distance(passer.x, passer.y, mate.x, mate.y);
    // Prefer mates in the hinted direction, open, and up the pitch; do
    // not force very long passes when a short one is available. Forward
    // progress weighs heaviest: a sideways pass to the most open mate
    // just circulates the ball and the attack never reaches the goal,
    // and a backwards pass is only worth it when nothing else is on.
    let score = alignment * 90 + openness * 1.0 + progress * 1.3 - dist * 0.12;
    if (progress < -20) score -= 80;
    if (score > bestScore) {
      bestScore = score;
      best = { player: mate, score, openness };
    }
  }
  // A backwards pass to the keeper is allowed for the keeper itself, and
  // for anyone when nothing else is on.
  if (!best) {
    const keeper = keeperOf(world, passer.team);
    if (keeper !== passer) {
      best = { player: keeper, score: 0, openness: nearestOpponentDistance(world, keeper) };
    }
  }
  return best;
}

// -------------------------------------------------------------- tackling
// Start a lunge: a burst straight at the ball (or the carrier) that lasts
// a fifth of a second. Resolved in resolveTackles when it connects.
function lunge(world, p) {
  if (p.tackleCd > 0 || p.lungeT > 0 || p.diveT > 0) return false;
  const ball = world.ball;
  const target = ball.owner || ball;
  const dir = directionTo(p.x, p.y, target.x, target.y);
  if (dir.x === 0 && dir.y === 0) return false;
  p.lungeT = CONFIG.tackle.lungeSeconds;
  p.lungeX = dir.x;
  p.lungeY = dir.y;
  p.tackleCd = CONFIG.tackle.cooldownSeconds;
  return true;
}

// A lunging player that reaches the carrier tries to win the ball. A
// lunge from the front is more likely to succeed; a failed lunge leaves
// the tackler stumbling for a beat.
function resolveTackles(world, dt) {
  const ball = world.ball;
  for (const p of world.players) {
    if (p.lungeT <= 0) continue;
    if (!ball.owner || ball.owner.team === p.team) continue;
    const carrier = ball.owner;
    if (distance(p.x, p.y, carrier.x, carrier.y) > CONFIG.player.radius + 12) continue;
    // Front-on? The tackler is between the carrier and where it is going.
    const carrierDir = { x: Math.cos(carrier.faceAngle), y: Math.sin(carrier.faceAngle) };
    const toTackler = directionTo(carrier.x, carrier.y, p.x, p.y);
    const fromFront = carrierDir.x * toTackler.x + carrierDir.y * toTackler.y;
    const chance = CONFIG.tackle.baseChance + (fromFront > 0.25 ? CONFIG.tackle.frontBonus : 0);
    if (world.chance(chance)) {
      // Won it: the ball pops loose in a random direction.
      const popAngle = world.rand(0, Math.PI * 2);
      ball.owner = null;
      ball.passTarget = null;
      ball.vx = Math.cos(popAngle) * CONFIG.tackle.loosePopSpeed + carrier.vx * 0.3;
      ball.vy = Math.sin(popAngle) * CONFIG.tackle.loosePopSpeed + carrier.vy * 0.3;
      ball.vz = world.rand(25, 85);
      ball.spin = world.rand(-90, 90);
      ball.looseT = 0.12;
      carrier.settleT = CONFIG.tackle.loserSettleSeconds;
      world.stats.tackles[p.team] += 1;
      p.lungeT = 0;
    } else {
      // Missed: stumble past the carrier.
      p.stumbleT = 0.35;
      p.lungeT = 0;
    }
  }
}

// -------------------------------------------------------------- captures
// A free ball is trapped by the first player who gets close enough. A
// fast ball can only be trapped by its intended receiver (or a keeper
// catching a soft shot); a slow ball is anyone's. Settle timers stop a
// passer or a tackled player winning it straight back.
function tryCaptures(world, dt) {
  const ball = world.ball;
  if (ball.owner || ball.looseT > 0 || ball.z > 30) return;
  const speed = Math.hypot(ball.vx, ball.vy);
  let best = null;
  let bestD = Infinity;
  for (const p of world.players) {
    if (p.settleT > 0) continue;
    const d = distance(p.x, p.y, ball.x, ball.y);
    if (d > CONFIG.player.captureRadius + 4) continue;
    if (speed > CONFIG.player.fastBallCaptureSpeed && ball.passTarget !== p) continue;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  if (!best) return;
  ball.owner = best;
  ball.passTarget = null;
  ball.vx = 0;
  ball.vy = 0;
  ball.vz = 0;
  ball.z = 0;
  ball.spin = 0;
  // The human's control switches to the player who won the ball — but
  // only if it is a home player, and never to the keeper.
  if (!world.auto && best.team === 'home' && best.role !== 'GK') {
    world.controlled = world.players.indexOf(best);
  }
  // A keeper that collects a loose ball holds it before distributing.
  if (best.role === 'GK') best.holdT = 0;
}

// -------------------------------------------------------------- ball trail
// Keep the last few ball positions so the renderer can draw a motion
// trail. Recorded every tick, newest last, capped by the config.
function pushTrail(world) {
  const ball = world.ball;
  const trail = ball.trail;
  trail.push({ x: ball.x, y: ball.y });
  while (trail.length > CONFIG.ball.trailLength) trail.shift();
}

// ----------------------------------------------------------------- goals
// Elapsed match seconds, for event timestamps on the result screen.
function elapsedSeconds(world) {
  return CONFIG.matchSeconds - world.clock;
}

// The finish-style line for the goal banner, picked from how the goal
// was scored: distance, power and curve of the shot that made it.
function finishStyle(world) {
  const shot = world.lastShot;
  if (!shot) return 'Calm finish under pressure';
  if (shot.dist > 270) return 'Thunderbolt from distance';
  if (Math.abs(shot.curve) > 0.55) return 'Curled into the far corner';
  if (shot.power > 0.82) return 'Driven into the top corner';
  if (shot.dist < 120) return 'Neat finish at the near post';
  return 'Calm finish under pressure';
}

// Register a goal: score, events, banner, confetti, shake, celebration.
function scoreGoal(world, team, scorer) {
  world.score[team] += 1;
  world.goalCount += 1;
  world.lastGoalTeam = team;
  const style = finishStyle(world);
  const when = elapsedSeconds(world);
  world.events.push({ type: 'goal', team, scorer: scorer.name, style, t: when });
  world.goalInfo = { team, scorer: scorer.name, style, t: when };
  world.banner = {
    text: 'GOAL!',
    sub: scorer.name + ' — ' + style,
    kind: 'goal',
    t: 0,
    dur: CONFIG.goalCelebrationSeconds,
  };
  world.celebration = makeCelebration(world, team);
  world.shake = CONFIG.fx.goalShake;
  // The ball ends up in the back of the net, dead.
  const goal = attackedGoal(team);
  const ball = world.ball;
  ball.x = goal.lineX + (team === 'home' ? 14 : -14);
  ball.y = clamp(ball.y, goal.mouthTop + 10, goal.mouthBottom - 10);
  ball.z = 0;
  ball.vx = 0;
  ball.vy = 0;
  ball.vz = 0;
  ball.spin = 0;
  ball.owner = null;
  ball.passTarget = null;
  // The scorer celebrates; the renderer makes them jump.
  scorer.celebrateT = CONFIG.goalCelebrationSeconds;
  setPhase(world, 'goal');
}

// Stage a goal celebration without a shot (used by the screenshot scene
// when a seeded match somehow ends goalless). Same visuals, same banner.
export function stageGoal(world, team) {
  const scorer = world.players[team === 'home' ? 3 : 7];
  world.lastShot = { power: 0.7, dist: 190, curve: 0.6, team };
  scoreGoal(world, team, scorer);
}

// Confetti for a goal: seeded positions and velocities around the goal
// mouth that scored, so the celebration looks the same for one seed.
function makeCelebration(world, team) {
  const goal = attackedGoal(team);
  const colours = CONFIG.fx.confettiColours;
  const pieces = [];
  for (let i = 0; i < CONFIG.fx.confettiCount; i += 1) {
    pieces.push({
      x: goal.lineX + world.rand(-30, 30),
      y: goal.centreY + world.rand(-70, 70),
      vx: world.rand(-160, 160) + (team === 'home' ? 120 : -120),
      vy: world.rand(-320, -60),
      size: world.rand(3, 7),
      colour: colours[Math.floor(world.rng() * colours.length)],
      rot: world.rand(0, Math.PI * 2),
      vr: world.rand(-9, 9),
      life: world.rand(1.4, 2.6),
    });
  }
  return { team, t: 0, pieces };
}

// Confetti falls, drifts and spins until its life runs out.
function updateConfetti(world, dt) {
  const celebration = world.celebration;
  if (!celebration) return;
  for (const piece of celebration.pieces) {
    piece.vy += 520 * dt;
    piece.vx *= Math.exp(-0.6 * dt);
    piece.x += piece.vx * dt;
    piece.y += piece.vy * dt;
    piece.rot += piece.vr * dt;
    piece.life -= dt;
  }
  celebration.pieces = celebration.pieces.filter((piece) => piece.life > 0);
}

// -------------------------------------------------------------- full time
function endMatch(world) {
  const home = world.score.home;
  const away = world.score.away;
  const winner = home > away ? 'home' : away > home ? 'away' : 'draw';
  world.result = { home, away, winner };
  const winnerText = winner === 'draw'
    ? 'Honours even at the harbour'
    : CONFIG.teams[winner].name + ' take the sunset derby';
  world.banner = { text: 'FULL TIME', sub: winnerText, kind: 'fulltime', t: 0, dur: 999 };
  world.shake = Math.max(world.shake, CONFIG.fx.smallShake);
  setPhase(world, 'fulltime');
}

// -------------------------------------------------------------- switching
// If the human's player loses the ball to an opponent, control passes to
// the nearest home outfield player so the human is never stranded. Called
// from main.js after each tick is not needed: captures already switch
// control, and this covers tackles won by the away team.
export function ensureControl(world) {
  if (world.auto) return;
  const controlled = world.players[world.controlled];
  const ball = world.ball;
  if (ball.owner && ball.owner.team === 'away') {
    // Find the nearest home outfield player to the ball and switch.
    let best = null;
    let bestD = Infinity;
    for (let i = 1; i < 4; i += 1) {
      const p = world.players[i];
      const d = distance(p.x, p.y, ball.x, ball.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best !== null && best !== world.controlled) {
      world.controlled = best;
    }
  }
  // Never leave control on a player that no longer exists on the pitch
  // (defensive; the index is always valid, but cheap to assert).
  if (!controlled || controlled.team !== 'home') {
    world.controlled = 3;
  }
}

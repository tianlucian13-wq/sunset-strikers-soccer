// The match rules and state, with no drawing and no browser in it: the pitch,
// the ball, two teams of four, dribbling, spin/curve physics, settle control,
// lead and through-ball passing, hold-to-charge shooting with far-corner aim,
// tackling, coordinated AI team-mates and opponents, diving goalkeepers, the
// clock and the score. step() advances one fixed step and returns what happened
// as bit flags, so the caller can react (sounds, banners) without the world
// knowing about them. Every random draw goes through the injected seeded RNG.

import {
  BALL, CENTRE, FORMATION, GOAL, GOAL_CELEBRATION, KICKOFF_PAUSE,
  MATCH_SECONDS, PASS, PITCH, PLAYER, SHOOT, TEAMS,
} from './config.js';

export const PHASE_TITLE = 'title';
export const PHASE_PLAY = 'play';
export const PHASE_GOAL = 'goal';
export const PHASE_OVER = 'over';

export const EVENT_KICK = 1;
export const EVENT_PASS = 2;
export const EVENT_SHOT = 4;
export const EVENT_STEAL = 8;
export const EVENT_SAVE = 16;
export const EVENT_GOAL_HOME = 32;
export const EVENT_GOAL_AWAY = 64;
export const EVENT_OVER = 128;
export const EVENT_WHISTLE = 256;

const TAU = Math.PI * 2;
const GOAL_HALF = GOAL.mouth / 2;
const MOUTH_OPEN_HALF = GOAL_HALF - 2;

const PHYSICS = {
  // Two-phase ball deceleration: zippy glide at shot speed, crisp rolling stop.
  lowSpeedThreshold: 150,
  highSpeedThreshold: 480,
  lowDragScale: 1.15,
  highDragScale: 0.80,
  rollingDecelLow: 68,
  rollingDecelHigh: 14,
  // Magnus lateral curve (velocity rotation proportional to spin and speed).
  maxSpin: 1.25,
  spinRefSpeed: 540,
  spinSpeedMaxFactor: 1.35,
  spinDecay: 1.75,
  spinStop: 0.01,
  // Board bounce variation (deterministic via seeded RNG) and spin coupling.
  wallRestitutionMin: 0.77,
  wallRestitutionSpan: 0.11,
  wallTangentFriction: 0.93,
  wallAngleJitter: 0.14,
  wallSpinTransfer: 62,
  wallSpinFlip: -0.45,
  wallMinNormalRatio: 0.22,
  postRadius: GOAL.post * 0.45,
  // Reception and first-touch settle control.
  passPickupSpeed: 495,
  passPickupBonus: 6,
  interceptPickupSpeed: 370,
  heavyTouchSpeed: 425,
  settleMinSpeed: 75,
  settleMinTime: 0.05,
  settleMaxTime: 0.19,
  settleDamp: 16,
  settleSpeedPenalty: 0.86,
  dribbleOrbitRate: 18,
};

const CHARGE = {
  duration: 0.60, // matches input.js Space hold window
  minPower: 0.32,
  maxPower: 1.0,
  moveMul: 0.76,
  pullBackMax: 9,
  buzzThreshold: 0.85,
  cornerMargin: 16,
  longRangeCornerMargin: 21,
  longRangeDist: 420,
  centralThreshold: 18,
  aiPressedWindup: 0.18,
  aiBaseWindup: 0.25,
  aiPowerWindup: 0.13,
  shotReactionBase: 0.145,
};

const PASS_TUNE = {
  effectiveDrag: 1.48,
  minSpeed: 300,
  maxSpeed: 590,
  throughMinSpeed: 365,
  throughMaxSpeed: 645,
  arrivalLead: 185,
  arrivalThrough: 145,
  throughLeadMin: 95,
  throughLeadMax: 215,
  throughGoalMargin: 108,
  laneBlockRadius: 34,
  passCurveMax: 0.42,
  pitchMargin: 26,
};

const AI_TUNE = {
  turnoverDuration: 2.8,
  trackBackSpeed: 1.04,
  wrongSideSpeed: 1.11,
  pressPrimarySpeed: 0.82,
  pressSecondarySpeed: 0.74,
  doubleTeamDist: 66,
  doubleTeamStealDist: 46,
  doubleTeamStealBonus: 0.0,
  pressHoldSqueezeT: 2.3,
  tackleReach: 37,
  tackleLungeBonus: 9,
  tackleCdMul: 2.6,
  tackleStealBase: 0.09,
  tackleFailStumbleMul: 2.9,
  runnerSprintSpeed: 1.16,
  supportSpeed: 1.04,
  coverSpeed: 1.01,
  callMinDist: 110,
  callMaxDist: 515,
  callOpenDist: 52,
  callSpaceOpenDist: 50,
  callHoldTime: 0.40,
  gkMinDepth: 13,
  gkMaxDepth: 23,
  gkClampDepth: 41,
  gkLateralShade: 0.50,
  awayGkLateralShade: 0.64,
  gkProjBlend: 0.56,
  awayGkProjBlend: 0.42,
  gkDiveDuration: 0.25,
  gkDiveCooldown: 0.94,
  homeGkDiveCooldown: 0.74,
  awayGkDiveCooldown: 0.96,
  gkDiveRecover: 0.26,
  gkDiveMinSpeed: 145,
  gkDiveMaxSpeed: 252,
  awayGkDiveMaxSpeed: 196,
  gkDiveGloveOffset: 12.2,
  awayGkDiveGloveOffset: 8.2,
  homeGkBodyReach: 25.6,
  awayGkBodyReach: 24.0,
  homeGkCoreReach: 20.8,
  awayGkCoreReach: 10.8,
  gkDiveMinGap: 16,
  gkDiveMaxGap: 92,
  gkCatchSpeed: 425,
  gkHoldMin: 0.24,
  gkHoldSpan: 0.14,
  gkRushDist: 126,
  lungeDuration: 0.14,
  lungeSpeedMul: 1.32,
};

const RUN_Y_FRACS = [0.16, 0.33, 0.50, 0.67, 0.84];
const RUN_X_OFFSETS = [155, 225, 295];

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
function dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }
function angleTo(ax, ay, bx, by) { return Math.atan2(by - ay, bx - ax); }

function wrapAngle(a) {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  else if (r < -Math.PI) r += TAU;
  return r;
}

function lerpAngle(a, b, t) {
  return wrapAngle(a + wrapAngle(b - a) * t);
}

/** Closest point distance from P to line segment A-B, plus parametric t in [0, 1]. */
function pointToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return { d: Math.hypot(px - ax, py - ay), t: 0, cx: ax, cy: ay };
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return { d: Math.hypot(px - cx, py - cy), t, cx, cy };
}

/** Initial pass speed and approximate travel time to arrive at `arrivalSpeed`. */
function weightedPassKinematics(distance, arrivalSpeed, minSpeed, maxSpeed) {
  const k = PASS_TUNE.effectiveDrag;
  const rawV0 = arrivalSpeed + k * distance;
  const speed = clamp(rawV0, minSpeed, maxSpeed);
  const vEnd = Math.max(45, speed - k * distance * 0.92);
  const travelT = clamp(Math.log(speed / vEnd) / k, 0.08, 1.15);
  return { speed, travelT };
}

/** Rotate a 2D vector (x, y) by `theta` radians without changing magnitude. */
function rotateVec(x, y, theta) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** Goal mouth centre for the goal `team` defends (0 = left, 1 = right). */
export function defendedGoal(team) {
  return team === 0
    ? { x: PITCH.x, y: CENTRE.y }
    : { x: PITCH.x + PITCH.width, y: CENTRE.y };
}

/** Goal mouth centre for the goal `team` attacks. */
export function attackedGoal(team) {
  return defendedGoal(1 - team);
}

export function createWorld(random) {
  const players = [];
  for (let team = 0; team < 2; team += 1) {
    for (let i = 0; i < FORMATION.length; i += 1) {
      const slot = FORMATION[i];
      players.push({
        id: team * 4 + i,
        team,
        role: slot.role,
        num: slot.num,
        gk: slot.role === 'GK',
        x: 0, y: 0, vx: 0, vy: 0,
        hx: 0, hy: 0, // formation anchor, recomputed each step
        speed: slot.speed,
        facing: team === 0 ? 0 : Math.PI,
        tackleCd: 0,
        stumble: 0,
        controlled: false,
        gkHold: 0, // goalkeeper distribution timer after a catch
        aiShootCd: 0,
        aiPassCd: 0,
        celebrate: 0,
        // Extended gameplay state (additive to existing interface).
        settleT: 0,
        charging: false,
        shotCharge: 0,
        chargeHoldT: 0,
        chargeAimX: 0,
        chargeAimY: 0,
        chargeCurve: 0,
        aiChargeT: 0,
        aiChargeDur: 0,
        aiShotPower: 0,
        runActive: false,
        runTargetX: 0,
        runTargetY: 0,
        runT: 0,
        callingForBall: false,
        callT: 0,
        trackBackT: 0,
        defRole: 'cover', // 'press1' | 'press2' | 'cover'
        defPartnerId: -1,
        offRole: 'support', // 'runner' | 'support'
        supportX: 0,
        supportY: 0,
        diveT: 0,
        diveCd: 0,
        diveVx: 0,
        diveVy: 0,
        diveDirY: 0,
        lungeT: 0,
        lungeDirX: 0,
        lungeDirY: 0,
      });
    }
  }

  const ball = {
    x: CENTRE.x, y: CENTRE.y,
    prevX: CENTRE.x, prevY: CENTRE.y,
    vx: 0, vy: 0,
    owner: null,
    kickCd: 0,
    passTo: -1,
    passT: 0,
    passType: 'none', // 'none' | 'short' | 'lead' | 'through'
    passTargetX: CENTRE.x,
    passTargetY: CENTRE.y,
    lastTouch: 0,
    lastKickerId: -1,
    gkCd: 0,
    shotT: 0,
    shotPower: 0,
    spin: 0, // signed lateral Magnus curve rate (rad/s)
    spinAngle: 0,
    settleT: 0,
    settleOffX: 0,
    settleOffY: 0,
    dribbleAngle: 0,
    wallBounces: 0,
  };

  const score = [0, 0];
  const stats = [
    { shots: 0, onTarget: 0, saves: 0 },
    { shots: 0, onTarget: 0, saves: 0 },
  ];

  const telegraph = {
    active: false,
    playerId: -1,
    team: -1,
    power: 0,
    aimX: 0,
    aimY: 0,
    angle: 0,
    curve: 0,
  };

  const state = {
    players, ball, score, stats,
    clock: MATCH_SECONDS,
    phase: PHASE_TITLE,
    phaseT: 0,
    possession: [0, 0], // seconds each team has held the ball
    kickoffTeam: 0,
    lastScorer: -1,
    scorerName: '',
    controlledId: 2, // updated to home forward by reset()
    switchT: 0,
    // Extended deterministic match telemetry (additive).
    simTime: 0,
    lastPossTeam: -1,
    turnoverT: [0, 0],
    carrierHoldT: 0,
    telegraph,
  };

  const posts = [
    { x: PITCH.x, y: CENTRE.y - GOAL_HALF },
    { x: PITCH.x, y: CENTRE.y + GOAL_HALF },
    { x: PITCH.x + PITCH.width, y: CENTRE.y - GOAL_HALF },
    { x: PITCH.x + PITCH.width, y: CENTRE.y + GOAL_HALF },
  ];

  function getKeeper(team) {
    return players[team * 4];
  }

  function attackDir(team) {
    return TEAMS[team].attacksRight ? 1 : -1;
  }

  function clearCharge(p) {
    p.charging = false;
    p.shotCharge = 0;
    p.chargeHoldT = 0;
    p.aiChargeT = 0;
    p.aiChargeDur = 0;
    p.aiShotPower = 0;
    p.chargeCurve = 0;
    if (telegraph.playerId === p.id) {
      telegraph.active = false;
      telegraph.playerId = -1;
      telegraph.team = -1;
      telegraph.power = 0;
      telegraph.curve = 0;
    }
  }

  function clearAllCharges() {
    for (const p of players) clearCharge(p);
    telegraph.active = false;
    telegraph.playerId = -1;
    telegraph.team = -1;
    telegraph.power = 0;
    telegraph.curve = 0;
  }

  function setTelegraph(p, power, aimX, aimY, curve) {
    telegraph.active = true;
    telegraph.playerId = p.id;
    telegraph.team = p.team;
    telegraph.power = clamp(power, 0, 1);
    telegraph.aimX = aimX;
    telegraph.aimY = aimY;
    telegraph.angle = angleTo(p.x, p.y, aimX, aimY);
    telegraph.curve = curve;
  }

  function isAheadOf(team, ax, bx) {
    return TEAMS[team].attacksRight ? ax > bx : ax < bx;
  }

  function registerPossession(newTeam) {
    if (state.lastPossTeam !== -1 && state.lastPossTeam !== newTeam) {
      const lostTeam = state.lastPossTeam;
      state.turnoverT[lostTeam] = AI_TUNE.turnoverDuration;
      for (const p of players) {
        if (p.team !== lostTeam || p.gk) continue;
        // Players caught upfield of the ball urgently sprint back goal-side.
        if (isAheadOf(lostTeam, p.x, ball.x - attackDir(lostTeam) * 40)) {
          p.trackBackT = AI_TUNE.turnoverDuration;
        }
      }
    }
    state.lastPossTeam = newTeam;
    state.carrierHoldT = 0;
  }

  function minOppDistAt(team, x, y, includeGk = false) {
    let best = Infinity;
    for (const o of players) {
      if (o.team === team) continue;
      if (!includeGk && o.gk) continue;
      const d = dist(x, y, o.x, o.y);
      if (d < best) best = d;
    }
    return best;
  }

  /** Closest opposing outfielder distance to interior of pass segment A -> B. */
  function passLaneClearance(team, ax, ay, bx, by, includeGk = false) {
    let best = Infinity;
    let closestOpp = null;
    let sideSign = 0;
    const sdx = bx - ax;
    const sdy = by - ay;
    for (const o of players) {
      if (o.team === team) continue;
      if (!includeGk && o.gk) continue;
      const seg = pointToSegment(o.x, o.y, ax, ay, bx, by);
      // Ignore defenders strictly behind the passer or well past the target.
      if (seg.t < 0.06 || seg.t > 0.96) continue;
      if (seg.d < best) {
        best = seg.d;
        closestOpp = o;
        // Cross product gives which side of segment A->B the opponent lies on.
        const cross = sdx * (o.y - ay) - sdy * (o.x - ax);
        sideSign = cross >= 0 ? 1 : -1;
      }
    }
    return { d: best, opp: closestOpp, sideSign };
  }

  function placeFormation(kickoffTeam) {
    clearAllCharges();
    for (const p of players) {
      const slot = FORMATION[p.id % 4];
      const right = TEAMS[p.team].attacksRight;
      let fx = slot.x;
      if (!right) fx = 1 - fx;
      if (p.team === kickoffTeam && p.role === 'FW') {
        p.x = CENTRE.x + (right ? -26 : 26);
        p.y = CENTRE.y + 14;
      } else if (p.team !== kickoffTeam && p.role === 'FW') {
        p.x = CENTRE.x + (right ? 150 : -150);
        p.y = CENTRE.y - 40;
      } else {
        p.x = PITCH.x + fx * PITCH.width;
        p.y = PITCH.y + slot.y * PITCH.height;
      }
      p.hx = p.x; p.hy = p.y;
      p.vx = 0; p.vy = 0;
      p.facing = right ? 0 : Math.PI;
      p.tackleCd = p.team === kickoffTeam ? 0 : 1.2; // kickoff grace: no instant steal
      p.stumble = 0;
      p.gkHold = 0;
      p.celebrate = 0;
      p.aiShootCd = 0.25;
      p.aiPassCd = 0.2;
      p.settleT = 0;
      p.runActive = false;
      p.runTargetX = p.x;
      p.runTargetY = p.y;
      p.runT = 0;
      p.callingForBall = false;
      p.callT = 0;
      p.trackBackT = 0;
      p.defRole = 'cover';
      p.defPartnerId = -1;
      p.offRole = 'support';
      p.supportX = p.x;
      p.supportY = p.y;
      p.diveT = 0;
      p.diveCd = 0;
      p.diveVx = 0;
      p.diveVy = 0;
      p.diveDirY = 0;
      p.lungeT = 0;
      p.lungeDirX = 0;
      p.lungeDirY = 0;
    }
    const taker = players[kickoffTeam * 4 + 3];
    ball.x = CENTRE.x; ball.y = CENTRE.y;
    ball.prevX = CENTRE.x; ball.prevY = CENTRE.y;
    ball.vx = 0; ball.vy = 0;
    ball.owner = taker;
    ball.kickCd = 0.4;
    ball.passTo = -1; ball.passT = 0; ball.passType = 'none';
    ball.passTargetX = CENTRE.x; ball.passTargetY = CENTRE.y;
    ball.lastTouch = kickoffTeam;
    ball.lastKickerId = taker.id;
    ball.gkCd = 0;
    ball.shotT = 0;
    ball.shotPower = 0;
    ball.spin = 0;
    ball.settleT = 0; ball.settleOffX = 0; ball.settleOffY = 0;
    ball.dribbleAngle = taker.facing;
    ball.wallBounces = 0;
    state.kickoffTeam = kickoffTeam;
    state.lastPossTeam = kickoffTeam;
    state.turnoverT[0] = 0;
    state.turnoverT[1] = 0;
    state.carrierHoldT = 0;
  }

  function reset() {
    score[0] = 0; score[1] = 0;
    stats[0] = { shots: 0, onTarget: 0, saves: 0 };
    stats[1] = { shots: 0, onTarget: 0, saves: 0 };
    state.clock = MATCH_SECONDS;
    state.phase = PHASE_TITLE;
    state.phaseT = 0;
    state.possession = [0, 0];
    state.lastScorer = -1;
    state.scorerName = '';
    state.switchT = 0;
    state.simTime = 0;
    placeFormation(0);
    setControlled(nearestToBall(0));
  }

  function kickoff(team) {
    placeFormation(team);
    state.phase = PHASE_PLAY;
    state.phaseT = KICKOFF_PAUSE;
    setControlled(nearestToBall(0));
  }

  function setControlled(player) {
    for (const p of players) p.controlled = false;
    if (player) {
      player.controlled = true;
      state.controlledId = player.id;
    }
  }

  function nearestToBall(team) {
    let best = null; let bestD = Infinity;
    for (const p of players) {
      if (p.team !== team || p.gk) continue;
      const d = dist(p.x, p.y, ball.x, ball.y);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best ?? players[team * 4 + 3];
  }

  /** Far corner Y inside the attacked goal mouth, opposite shooter or keeper. */
  function farCornerY(shooter, dGoal) {
    const goal = attackedGoal(shooter.team);
    const margin = dGoal > CHARGE.longRangeDist ? CHARGE.longRangeCornerMargin : CHARGE.cornerMargin;
    const offset = GOAL_HALF - margin;
    const dy = shooter.y - CENTRE.y;
    let sign;
    if (Math.abs(dy) > CHARGE.centralThreshold) {
      sign = dy < 0 ? 1 : -1; // above centre -> bottom corner; below -> top corner
    } else {
      const oppGk = getKeeper(1 - shooter.team);
      sign = oppGk && oppGk.y >= CENTRE.y ? -1 : 1;
    }
    return { y: goal.y + sign * offset, sign, offset };
  }

  /**
   * Plan target (tx, ty), launch angle compensation, and Magnus spin for a shot.
   * Honors explicit aimX/aimY when provided; defaults to aimed far-corner
   * placement on keyboard shots. Lateral curve scales with shot angle input.
   */
  function resolveShotPlan(shooter, input, power, addSpread) {
    const goal = attackedGoal(shooter.team);
    const dir = attackDir(shooter.team);
    const dGoal = dist(shooter.x, shooter.y, goal.x, goal.y);
    const mx = input?.mx ?? 0;
    const my = input?.my ?? 0;
    const hasSteer = Math.hypot(mx, my) > 0.12;
    const hasExplicitAim = input?.aimX !== null && input?.aimX !== undefined &&
      input?.aimY !== null && input?.aimY !== undefined;
    const explicitCurve = typeof input?.curve === 'number' ? clamp(input.curve, -1, 1) : null;

    let tx;
    let ty;
    let spin = 0;
    let compensateCurve = false;

    if (hasExplicitAim) {
      tx = input.aimX;
      ty = input.aimY;
      const shotAng = angleTo(shooter.x, shooter.y, tx, ty);
      if (explicitCurve !== null) {
        spin = explicitCurve * PHYSICS.maxSpin * (0.45 + 0.55 * power);
      } else if (hasSteer) {
        const steerAng = Math.atan2(my, mx);
        const angleDiff = wrapAngle(steerAng - shotAng);
        spin = clamp(Math.sin(angleDiff), -1, 1) * PHYSICS.maxSpin * (0.45 + 0.55 * power);
      } else {
        // Subtle natural curl on angled, firmly struck shots off the dribble.
        const offCentre = Math.abs(ty - CENTRE.y) > 12;
        if (power > 0.62 && offCentre) {
          const bodyDiff = wrapAngle(shooter.facing - shotAng);
          spin = clamp(Math.sin(bodyDiff) * 0.42, -0.55, 0.55) * PHYSICS.maxSpin * power;
        }
      }
    } else {
      // Explicit hard backward clearance from own half shoots along move key.
      const steeringBack = hasSteer && (dir * mx) < -0.6 && dGoal > PITCH.width * 0.56;
      if (steeringBack) {
        const len = Math.hypot(mx, my);
        tx = shooter.x + (mx / len) * 340;
        ty = shooter.y + (my / len) * 340;
        spin = 0;
      } else {
        const fc = farCornerY(shooter, dGoal);
        tx = goal.x;
        ty = fc.y;
        compensateCurve = true;

        if (Math.abs(my) > 0.15) {
          const steerSign = Math.sign(my);
          const steerAmt = clamp(Math.abs(my), 0, 1);
          if (steerSign !== fc.sign) {
            // Player actively bends aim back toward the near corner.
            ty = lerp(fc.y, goal.y + steerSign * (fc.offset - 3), steerAmt);
          } else {
            // Extra lean into the far corner tucks it slightly tighter.
            ty = goal.y + fc.sign * clamp(fc.offset + 3 * steerAmt, 20, GOAL_HALF - 11);
          }
        }

        const shotAng = angleTo(shooter.x, shooter.y, tx, ty);
        if (explicitCurve !== null) {
          spin = explicitCurve * PHYSICS.maxSpin * (0.45 + 0.55 * power);
        } else if (hasSteer) {
          const steerAng = Math.atan2(my, mx);
          const angleDiff = wrapAngle(steerAng - shotAng);
          // Combine input angle difference with vertical bend so pressing up/down curls clearly.
          const rawCurve = Math.sin(angleDiff) * 0.85 + clamp(my, -1, 1) * 0.35 * dir;
          spin = clamp(rawCurve, -1, 1) * PHYSICS.maxSpin * (0.45 + 0.55 * power);
        } else {
          // Default far-corner finesse curler: bends wide around the keeper, then back inside the post.
          const lateralFrac = clamp((shooter.y - CENTRE.y) / (PITCH.height * 0.42), -1, 1);
          const whipSign = Math.abs(lateralFrac) > 0.08 ? Math.sign(lateralFrac) * dir : -fc.sign * dir;
          const whipMag = 0.22 + 0.36 * Math.abs(lateralFrac);
          spin = whipSign * whipMag * PHYSICS.maxSpin * (0.4 + 0.6 * power);
        }
      }
    }

    if (addSpread) {
      const presser = nearestOpponent(shooter, 44);
      const powerSpread = power > 0.82 ? lerp(5, 13, (power - 0.82) / 0.18) : lerp(3, 6, power);
      const totalSpread = powerSpread + (presser ? 8 : 0);
      ty += (random() - 0.5) * 2 * totalSpread;
      if (compensateCurve) {
        ty = clamp(ty, CENTRE.y - (GOAL_HALF - 8), CENTRE.y + (GOAL_HALF - 8));
      }
    }

    return { tx, ty, spin, compensateCurve };
  }

  function shootBall(shooter, tx, ty, power, spin = 0, compensateCurve = false) {
    const p = clamp(power, 0, 1);
    const effPower = Math.pow(p, 0.9);
    const speed = Math.min(BALL.maxSpeed, SHOOT.baseSpeed + SHOOT.powerSpeed * effPower);

    // Ensure the ball launches cleanly from the striker's foot even if recently repositioned.
    if (dist(ball.x, ball.y, shooter.x, shooter.y) > PLAYER.radius + BALL.dribbleGap + 18) {
      const fa = angleTo(shooter.x, shooter.y, tx, ty);
      ball.x = clamp(shooter.x + Math.cos(fa) * (PLAYER.radius + BALL.dribbleGap), PITCH.x + 4, PITCH.x + PITCH.width - 4);
      ball.y = clamp(shooter.y + Math.sin(fa) * (PLAYER.radius + BALL.dribbleGap), PITCH.y + 4, PITCH.y + PITCH.height - 4);
    }

    const d = dist(ball.x, ball.y, tx, ty);
    let a = angleTo(ball.x, ball.y, tx, ty);

    // Compensate initial angle on auto-placed curlers so the ball bends
    // past the keeper and finishes inside the aimed corner instead of going wide.
    const clampedSpin = clamp(spin, -PHYSICS.maxSpin, PHYSICS.maxSpin);
    if (compensateCurve && Math.abs(clampedSpin) > 0.05 && d > 40) {
      const approxT = clamp(d / Math.max(speed * 0.80, 260), 0.08, 0.65);
      const decayFactor = (1 - Math.exp(-PHYSICS.spinDecay * approxT)) / (PHYSICS.spinDecay * approxT);
      const speedFactor = clamp((speed * 0.86) / PHYSICS.spinRefSpeed, 0, PHYSICS.spinSpeedMaxFactor);
      const expectedDeflect = clampedSpin * speedFactor * approxT * decayFactor;
      a -= expectedDeflect * 0.50;
    }

    clearCharge(shooter);
    shooter.facing = a;
    shooter.settleT = 0;

    ball.owner = null;
    ball.vx = Math.cos(a) * speed;
    ball.vy = Math.sin(a) * speed;
    ball.spin = clampedSpin;
    ball.shotPower = p;
    ball.kickCd = BALL.kickCooldown;
    ball.passTo = -1;
    ball.passT = 0;
    ball.passType = 'none';
    ball.settleT = 0;
    ball.settleOffX = 0;
    ball.settleOffY = 0;
    ball.wallBounces = 0;
    ball.lastTouch = shooter.team;
    ball.lastKickerId = shooter.id;
    // Brief keeper dive reaction delay — slightly shorter for tame taps, sharper for rockets.
    ball.shotT = CHARGE.shotReactionBase * (0.75 + 0.5 * p);

    stats[shooter.team].shots += 1;
    const goal = attackedGoal(shooter.team);
    const dGoal = dist(tx, ty, goal.x, goal.y);
    if (dGoal < GOAL_HALF + 22) stats[shooter.team].onTarget += 1;
    return EVENT_SHOT | EVENT_KICK;
  }

  function passBall(passer, tx, ty, opts = null) {
    const a = angleTo(passer.x, passer.y, tx, ty);
    const d = dist(passer.x, passer.y, tx, ty);
    const isThrough = opts?.type === 'through';
    const arrival = isThrough ? PASS_TUNE.arrivalThrough : PASS_TUNE.arrivalLead;
    const minSpd = isThrough ? PASS_TUNE.throughMinSpeed : PASS_TUNE.minSpeed;
    const maxSpd = isThrough ? PASS_TUNE.throughMaxSpeed : PASS_TUNE.maxSpeed;
    const kin = opts?.speed
      ? { speed: opts.speed, travelT: opts.travelT ?? clamp(d / opts.speed, 0.1, 1.0) }
      : weightedPassKinematics(d, arrival, minSpd, maxSpd);

    let spin = clamp(opts?.spin ?? 0, -PASS_TUNE.passCurveMax, PASS_TUNE.passCurveMax);
    let launchA = a;
    if (Math.abs(spin) > 0.04) {
      // Slight counter-angle so the curved pass lands cleanly on the target spot.
      const speedFactor = clamp(kin.speed / PHYSICS.spinRefSpeed, 0, 1.1);
      launchA -= spin * speedFactor * kin.travelT * 0.36;
    }

    clearCharge(passer);
    passer.facing = launchA;
    passer.settleT = 0;

    ball.owner = null;
    ball.vx = Math.cos(launchA) * kin.speed;
    ball.vy = Math.sin(launchA) * kin.speed;
    ball.spin = spin;
    ball.shotPower = 0;
    ball.kickCd = BALL.kickCooldown * 0.85;
    ball.shotT = 0;
    ball.settleT = 0;
    ball.settleOffX = 0;
    ball.settleOffY = 0;
    ball.wallBounces = 0;
    ball.lastTouch = passer.team;
    ball.lastKickerId = passer.id;
    ball.passTargetX = tx;
    ball.passTargetY = ty;
    ball.passType = opts?.type ?? 'short';
    if (opts?.targetId !== undefined && opts.targetId >= 0) {
      ball.passTo = opts.targetId;
      const extraWindow = isThrough ? 0.55 : 0.36;
      ball.passT = clamp(kin.travelT + extraWindow, PASS.receiveWindow, isThrough ? 1.5 : 1.18);
    } else {
      ball.passTo = -1;
      ball.passT = 0;
    }
    return EVENT_PASS | EVENT_KICK;
  }

  /** Compute a weighted through-ball point into open space ahead of a running teammate. */
  function computeThroughBallSpot(passer, target) {
    const dir = attackDir(passer.team);
    const goal = attackedGoal(passer.team);
    const d0 = dist(passer.x, passer.y, target.x, target.y);

    // Run direction blends the runner's planned pocket with velocity and attack direction.
    let rx = target.runActive ? (target.runTargetX - target.x) : target.vx;
    let ry = target.runActive ? (target.runTargetY - target.y) : target.vy;
    const rLen = Math.hypot(rx, ry);
    if (rLen > 12) {
      rx = (rx / rLen) * 0.72 + dir * 0.28;
      ry = (ry / rLen) * 0.72;
    } else {
      rx = dir;
      ry = clamp((goal.y - target.y) / 360, -0.35, 0.35);
    }
    const nLen = Math.hypot(rx, ry) || 1;
    rx /= nLen;
    ry /= nLen;

    const leadDist = clamp(PASS_TUNE.throughLeadMin + d0 * 0.24, PASS_TUNE.throughLeadMin, PASS_TUNE.throughLeadMax);
    const minX = dir > 0 ? PITCH.x + PASS_TUNE.pitchMargin : PITCH.x + PASS_TUNE.throughGoalMargin;
    const maxX = dir > 0 ? PITCH.x + PITCH.width - PASS_TUNE.throughGoalMargin : PITCH.x + PITCH.width - PASS_TUNE.pitchMargin;

    let sx = clamp(target.x + rx * leadDist, minX, maxX);
    let sy = clamp(target.y + ry * leadDist, PITCH.y + PASS_TUNE.pitchMargin + 8, PITCH.y + PITCH.height - PASS_TUNE.pitchMargin - 8);

    // Must actually move the ball forward into new space rather than right at the runner's heels.
    if (dist(target.x, target.y, sx, sy) < 55) return null;

    // Nudge laterally away from any single defender shading the passing lane.
    const lane = passLaneClearance(passer.team, passer.x, passer.y, sx, sy, false);
    let spin = 0;
    if (lane.opp && lane.d < 46) {
      const pAng = angleTo(passer.x, passer.y, sx, sy);
      const awaySign = -lane.sideSign;
      const nudge = clamp((46 - lane.d) * 0.7, 8, 28);
      sx = clamp(sx - Math.sin(pAng) * awaySign * nudge, minX, maxX);
      sy = clamp(sy + Math.cos(pAng) * awaySign * nudge, PITCH.y + 32, PITCH.y + PITCH.height - 32);
      // Bend the ball back toward the runner around the defender.
      spin = -awaySign * PASS_TUNE.passCurveMax * 0.75;
    }

    const oppToSpot = minOppDistAt(passer.team, sx, sy, false);
    const gk = getKeeper(1 - passer.team);
    const gkToSpot = dist(gk.x, gk.y, sx, sy);
    const runnerToSpot = dist(target.x, target.y, sx, sy);
    if (gkToSpot < 88 || oppToSpot < 42) return null;
    if (oppToSpot + 28 < runnerToSpot * 0.85) return null;

    const finalLane = passLaneClearance(passer.team, passer.x, passer.y, sx, sy, false);
    if (finalLane.d < 18) return null;

    return { x: sx, y: sy, spin };
  }

  /** Iteratively predict where a moving teammate will be when a lead pass arrives. */
  function computeLeadPassSpot(passer, target) {
    let tx = target.x;
    let ty = target.y;
    let vx = target.vx;
    let vy = target.vy;

    // If the teammate has an active run, blend target velocity along their run intent.
    if (target.runActive) {
      const rdx = target.runTargetX - target.x;
      const rdy = target.runTargetY - target.y;
      const rLen = Math.hypot(rdx, rdy);
      if (rLen > 24) {
        const desiredSpd = target.speed * 0.85;
        vx = lerp(vx, (rdx / rLen) * desiredSpd, 0.35);
        vy = lerp(vy, (rdy / rLen) * desiredSpd, 0.35);
      }
    }

    const m = PASS_TUNE.pitchMargin;
    let kin = { speed: 380, travelT: 0.25 };
    for (let iter = 0; iter < 3; iter += 1) {
      const d = dist(passer.x, passer.y, tx, ty);
      kin = weightedPassKinematics(d, PASS_TUNE.arrivalLead, PASS_TUNE.minSpeed, PASS_TUNE.maxSpeed);
      const leadT = clamp(kin.travelT * 0.78, 0.05, 0.62);
      tx = clamp(target.x + vx * leadT, PITCH.x + m, PITCH.x + PITCH.width - m);
      ty = clamp(target.y + vy * leadT, PITCH.y + m, PITCH.y + PITCH.height - m);
    }

    const finalD = dist(passer.x, passer.y, tx, ty);
    kin = weightedPassKinematics(finalD, PASS_TUNE.arrivalLead, PASS_TUNE.minSpeed, PASS_TUNE.maxSpeed);

    // Subtle bend away from an opponent close to the passing line.
    const lane = passLaneClearance(passer.team, passer.x, passer.y, tx, ty, false);
    let spin = 0;
    if (lane.opp && lane.d < 38 && finalD > 120) {
      spin = lane.sideSign * PASS_TUNE.passCurveMax * 0.55;
    }
    return { x: tx, y: ty, speed: kin.speed, travelT: kin.travelT, spin };
  }

  /** Execute either a through-ball into space or a weighted lead pass to `target`. */
  function executeSmartPass(passer, target, preferThrough = false) {
    if (!target) return 0;
    const targetForward = isAheadOf(passer.team, target.x, passer.x - attackDir(passer.team) * 20);
    const wantsThrough = !target.gk && (
      preferThrough ||
      target.callingForBall ||
      (target.runActive && targetForward && dist(passer.x, passer.y, target.x, target.y) > 105)
    );

    if (wantsThrough) {
      const spot = computeThroughBallSpot(passer, target);
      if (spot) {
        return passBall(passer, spot.x, spot.y, {
          type: 'through',
          targetId: target.id,
          spin: spot.spin,
        });
      }
    }

    const lead = computeLeadPassSpot(passer, target);
    const moving = Math.hypot(target.vx, target.vy) > 45 || target.runActive;
    return passBall(passer, lead.x, lead.y, {
      type: moving ? 'lead' : 'short',
      targetId: target.id,
      speed: lead.speed,
      travelT: lead.travelT,
      spin: lead.spin,
    });
  }

  /** Best team-mate to pass to: input alignment, calling/run bonus, lane clearance, openness. */
  function bestPassTarget(passer, dirX, dirY, rangeMul = 1.0) {
    let best = null;
    let bestScore = -Infinity;
    const maxR = PASS.maxRange * rangeMul;
    const right = TEAMS[passer.team].attacksRight;

    for (const p of players) {
      if (p.team !== passer.team || p === passer) continue;
      const d = dist(passer.x, passer.y, p.x, p.y);
      if (d > maxR || d < 24) continue;
      const a = angleTo(passer.x, passer.y, p.x, p.y);
      const align = Math.cos(a) * dirX + Math.sin(a) * dirY;
      const fwd = right ? Math.cos(a) : -Math.cos(a);
      const open = Math.min(minOppDistAt(passer.team, p.x, p.y, false), 220) / 105;
      const lane = passLaneClearance(passer.team, passer.x, passer.y, p.x, p.y, false);
      const lanePenalty = lane.d < PASS_TUNE.laneBlockRadius
        ? (1 - lane.d / PASS_TUNE.laneBlockRadius) * 1.9
        : 0;

      // Teammates actively running and calling for through-balls earn strong priority
      // unless the passer is pointing directly away from them.
      const runBonus = align > -0.2
        ? (p.callingForBall ? 1.15 : p.runActive ? 0.55 : 0)
        : 0;
      const gkPenalty = p.gk ? (align > 0.65 ? 0.35 : 1.75) : 0;
      const fwBonus = p.role === 'FW' ? 0.32 : 0;

      const s = align * 2.15 + fwd * 0.85 - d / 440 + open + runBonus + fwBonus - lanePenalty - gkPenalty;
      if (s > bestScore) {
        bestScore = s;
        best = p;
      }
    }
    return best;
  }

  function nearestOpponent(p, range, includeGk = true) {
    let best = null; let bestD = range;
    for (const o of players) {
      if (o.team === p.team) continue;
      if (!includeGk && o.gk) continue;
      const d = dist(p.x, p.y, o.x, o.y);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  }

  function countNearbyOpponents(p, range) {
    let n = 0;
    for (const o of players) {
      if (o.team === p.team || o.gk || o.stumble > 0) continue;
      if (dist(p.x, p.y, o.x, o.y) < range) n += 1;
    }
    return n;
  }

  /** Choose the best attacking space pocket for an off-ball runner. */
  function pickRunPocket(runner, carrier, avoidY) {
    const team = runner.team;
    const dir = attackDir(team);
    const goal = attackedGoal(team);
    const marginY = 44;
    const minX = dir > 0 ? PITCH.x + 85 : PITCH.x + 76;
    const maxX = dir > 0 ? PITCH.x + PITCH.width - 76 : PITCH.x + PITCH.width - 85;
    const dCarrierGoal = Math.abs(goal.x - carrier.x);

    let bestX = clamp(carrier.x + dir * 210, minX, maxX);
    let bestY = clamp(CENTRE.y + (carrier.y > CENTRE.y ? -115 : 115), PITCH.y + marginY, PITCH.y + PITCH.height - marginY);
    let bestScore = -Infinity;

    // Close to goal, offer sharp back-post / box-cutback pockets too.
    const xCandidates = dCarrierGoal < 260
      ? [goal.x - dir * 98, goal.x - dir * 155, goal.x - dir * 215]
      : RUN_X_OFFSETS.map((off) => clamp(carrier.x + dir * off, minX, maxX));

    for (const cx of xCandidates) {
      const clampedX = clamp(cx, minX, maxX);
      for (const yf of RUN_Y_FRACS) {
        const cy = PITCH.y + yf * PITCH.height;
        const oppSpace = Math.min(minOppDistAt(team, clampedX, cy, false), 220) / 90;
        const lane = passLaneClearance(team, carrier.x, carrier.y, clampedX, cy, false);
        const laneScore = Math.min(lane.d, 100) / 110;
        const carrierLaneSep = Math.min(Math.abs(cy - carrier.y), 170) / 170;
        const mateSep = avoidY === null ? 0 : Math.min(Math.abs(cy - avoidY), 160) / 140;
        const dToGoal = dist(clampedX, cy, goal.x, goal.y);
        const goalThreat = clamp(1 - dToGoal / 680, 0, 1) * 1.1;
        // Prefer dangerous central/half-space channels over hugging the extreme touchline.
        const centralBias = 1 - clamp(Math.abs(cy - CENTRE.y) / (PITCH.height * 0.52), 0, 1);
        // Penalize long cross-pitch sprints unless way more open.
        const travelCost = dist(runner.x, runner.y, clampedX, cy) / 560;
        // Sticky hysteresis so runners commit cleanly to a channel instead of jittering.
        const sticky = runner.runActive && dist(clampedX, cy, runner.runTargetX, runner.runTargetY) < 95 ? 0.52 : 0;
        // Stay out of GK's immediate smother radius.
        const gk = getKeeper(1 - team);
        const gkPenalty = dist(clampedX, cy, gk.x, gk.y) < 105 ? 1.4 : 0;

        const score = oppSpace * 1.45 + laneScore * 0.95 + carrierLaneSep * 0.65 +
          mateSep * 0.55 + goalThreat + centralBias * 0.45 + sticky - travelCost - gkPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestX = clampedX;
          bestY = cy;
        }
      }
    }
    return { x: bestX, y: bestY };
  }

  /** Choose a clean diagonal triangle support outlet for the second off-ball teammate. */
  function pickSupportSpot(mate, carrier, runnerY) {
    const team = mate.team;
    const dir = attackDir(team);
    const goal = attackedGoal(team);
    const deepInAttack = Math.abs(goal.x - carrier.x) < 340;
    const isDf = mate.role === 'DF';

    const xOffsets = isDf && deepInAttack
      ? [-135, -75, 25]
      : carrier.gk
        ? [210, 290]
        : [95, 155, -55];
    const sidePref = runnerY < carrier.y ? 1 : -1;
    const yOffsets = [sidePref * 115, sidePref * 175, -sidePref * 120, 0];

    let bestX = clamp(carrier.x + dir * 110, PITCH.x + 56, PITCH.x + PITCH.width - 56);
    let bestY = clamp(carrier.y + sidePref * 120, PITCH.y + 42, PITCH.y + PITCH.height - 42);
    let bestScore = -Infinity;

    for (const xo of xOffsets) {
      const cx = clamp(carrier.x + dir * xo, PITCH.x + 58, PITCH.x + PITCH.width - 58);
      for (const yo of yOffsets) {
        const cy = clamp(carrier.y + yo, PITCH.y + 42, PITCH.y + PITCH.height - 42);
        const dCar = dist(cx, cy, carrier.x, carrier.y);
        if (dCar < 95 || dCar > 360) continue;
        const open = Math.min(minOppDistAt(team, cx, cy, false), 190) / 95;
        const lane = passLaneClearance(team, carrier.x, carrier.y, cx, cy, false);
        const laneScore = Math.min(lane.d, 90) / 90;
        const runnerSep = Math.min(Math.abs(cy - runnerY), 190) / 140;
        const sticky = dist(cx, cy, mate.supportX, mate.supportY) < 80 ? 0.35 : 0;
        const travel = dist(mate.x, mate.y, cx, cy) / 540;
        const fwdBias = xo > 0 ? 0.35 : (isDf && deepInAttack ? 0.42 : 0.05);
        const s = open * 1.2 + laneScore * 1.15 + runnerSep * 0.75 + fwdBias + sticky - travel;
        if (s > bestScore) {
          bestScore = s;
          bestX = cx;
          bestY = cy;
        }
      }
    }
    return { x: bestX, y: bestY };
  }

  /** Coordinate off-ball runs, through-ball calls, and paired pressing once per step. */
  function updateTeamTactics(dt) {
    for (let t = 0; t < 2; t += 1) {
      if (state.turnoverT[t] > 0) state.turnoverT[t] = Math.max(0, state.turnoverT[t] - dt);
    }
    if (ball.owner) state.carrierHoldT += dt;
    else state.carrierHoldT = 0;

    for (let t = 0; t < 2; t += 1) {
      const right = TEAMS[t].attacksRight;
      const dir = right ? 1 : -1;
      const outfield = [];
      for (let i = 1; i < 4; i += 1) {
        const p = players[t * 4 + i];
        const slot = FORMATION[i];
        const fx = right ? slot.x : 1 - slot.x;
        p.hx = PITCH.x + fx * PITCH.width + (ball.x - CENTRE.x) * 0.24;
        p.hy = PITCH.y + slot.y * PITCH.height + (ball.y - CENTRE.y) * 0.18;
        if (p.trackBackT > 0) p.trackBackT = Math.max(0, p.trackBackT - dt);
        if (p.callT > 0) p.callT = Math.max(0, p.callT - dt);
        outfield.push(p);
      }

      const owner = ball.owner;
      if (owner && owner.team === t) {
        // Attacking tactics: designate off-ball space runner(s) and triangle support.
        for (const p of outfield) p.trackBackT = 0;
        const mates = outfield.filter((p) => p !== owner);
        // Prefer FW as primary space runner, else the furthest forward teammate.
        mates.sort((a, b) => {
          const fwDiff = (b.role === 'FW' ? 1 : 0) - (a.role === 'FW' ? 1 : 0);
          if (fwDiff !== 0) return fwDiff;
          const posDiff = (b.x - a.x) * dir;
          if (Math.abs(posDiff) > 4) return posDiff;
          return a.id - b.id;
        });

        owner.runActive = false;
        owner.runT = 0;
        owner.callingForBall = false;
        owner.callT = 0;
        owner.offRole = 'carrier';

        const primaryRunner = mates[0];
        if (primaryRunner) {
          primaryRunner.offRole = 'runner';
          const pocket = pickRunPocket(primaryRunner, owner, null);
          primaryRunner.runActive = true;
          primaryRunner.runTargetX = pocket.x;
          primaryRunner.runTargetY = pocket.y;
          primaryRunner.runT += dt;
          updateThroughBallCall(primaryRunner, owner);
        }

        for (let m = 1; m < mates.length; m += 1) {
          const mate = mates[m];
          const runnerY = primaryRunner ? primaryRunner.runTargetY : CENTRE.y;
          // After a GK save, push a second outlet forward for rapid counterattack distribution.
          if (owner.gk && m === 1) {
            mate.offRole = 'runner';
            const pocket = pickRunPocket(mate, owner, runnerY);
            mate.runActive = true;
            mate.runTargetX = pocket.x;
            mate.runTargetY = pocket.y;
            mate.runT += dt;
            updateThroughBallCall(mate, owner);
          } else {
            mate.offRole = 'support';
            const spot = pickSupportSpot(mate, owner, runnerY);
            mate.supportX = spot.x;
            mate.supportY = spot.y;
            // On a wide-open counterattack, a high support teammate can also surge and call.
            const breakawayOpen = isAheadOf(t, mate.x, owner.x + dir * 25) &&
              minOppDistAt(t, mate.x, mate.y, false) > 105 &&
              dist(mate.x, mate.y, attackedGoal(t).x, attackedGoal(t).y) < 520;
            if (breakawayOpen) {
              mate.runActive = true;
              mate.runTargetX = clamp(mate.x + dir * 165, PITCH.x + 80, PITCH.x + PITCH.width - 80);
              mate.runTargetY = spot.y;
              mate.runT += dt;
              updateThroughBallCall(mate, owner);
            } else {
              mate.runActive = false;
              mate.runT = 0;
              mate.callingForBall = false;
              mate.callT = 0;
            }
          }
        }
      } else if (owner && owner.team !== t) {
        // Defensive tactics: press the carrier in pairs + goal-side sweeper/tracker.
        const ranked = outfield.map((p) => {
          const d = dist(p.x, p.y, owner.x, owner.y);
          const wrongSide = isAheadOf(t, p.x, owner.x + dir * 18);
          const stumblePen = p.stumble > 0 ? 180 : 0;
          return { p, score: d + (wrongSide ? 58 : 0) + stumblePen };
        }).sort((a, b) => (a.score !== b.score ? a.score - b.score : a.p.id - b.p.id));

        for (const p of outfield) {
          p.runActive = false;
          p.runT = 0;
          p.callingForBall = false;
          p.callT = 0;
        }
        if (ranked[0]) {
          ranked[0].p.defRole = 'press1';
          ranked[0].p.defPartnerId = ranked[1]?.p.id ?? -1;
        }
        if (ranked[1]) {
          ranked[1].p.defRole = 'press2';
          ranked[1].p.defPartnerId = ranked[0]?.p.id ?? -1;
        }
        if (ranked[2]) {
          ranked[2].p.defRole = 'cover';
          ranked[2].p.defPartnerId = -1;
        }
      } else {
        // Loose ball: intended pass receiver maintains run state; others reset calls.
        for (const p of outfield) {
          p.callingForBall = false;
          p.callT = 0;
          if (!(ball.passTo === p.id && ball.passT > 0)) {
            p.runActive = false;
            p.runT = 0;
          }
        }
      }
    }
  }

  function updateThroughBallCall(runner, carrier) {
    const dir = attackDir(runner.team);
    const dCarrier = dist(runner.x, runner.y, carrier.x, carrier.y);
    const ahead = isAheadOf(runner.team, runner.x, carrier.x - dir * 10);
    const open = minOppDistAt(runner.team, runner.x, runner.y, false) > AI_TUNE.callOpenDist;
    const spaceX = clamp(runner.x + dir * 115, PITCH.x + 95, PITCH.x + PITCH.width - 95);
    const spaceY = clamp(lerp(runner.y, runner.runTargetY, 0.55), PITCH.y + 38, PITCH.y + PITCH.height - 38);
    const spaceOpen = minOppDistAt(runner.team, spaceX, spaceY, false) > AI_TUNE.callSpaceOpenDist;
    const lane = passLaneClearance(runner.team, carrier.x, carrier.y, spaceX, spaceY, false);
    const movingForward = (runner.vx * dir) > 45 || runner.runT > 0.25;

    const wantCall = runner.runActive &&
      !runner.controlled &&
      ahead &&
      movingForward &&
      dCarrier >= AI_TUNE.callMinDist &&
      dCarrier <= AI_TUNE.callMaxDist &&
      open &&
      spaceOpen &&
      lane.d > 24;

    if (wantCall) {
      runner.callingForBall = true;
      runner.callT = AI_TUNE.callHoldTime;
    } else if (runner.callT > 0 && runner.runActive && ahead && dCarrier <= AI_TUNE.callMaxDist + 40) {
      runner.callingForBall = true;
    } else {
      runner.callingForBall = false;
    }
  }

  function movePlayer(p, tx, ty, speedMul, dt) {
    if (p.stumble > 0) {
      const k = Math.exp(-6 * dt);
      p.vx *= k;
      p.vy *= k;
      return;
    }
    const a = angleTo(p.x, p.y, tx, ty);
    const d = dist(p.x, p.y, tx, ty);
    const settleMul = p.settleT > 0 ? PHYSICS.settleSpeedPenalty : 1;
    const speed = p.speed * speedMul * settleMul * (d < 22 ? d / 22 : 1);
    const tvx = Math.cos(a) * speed;
    const tvy = Math.sin(a) * speed;
    const k = Math.min(1, PLAYER.accel * dt);
    p.vx += (tvx - p.vx) * k;
    p.vy += (tvy - p.vy) * k;
    if (!p.charging && Math.hypot(p.vx, p.vy) > 28) {
      p.facing = Math.atan2(p.vy, p.vx);
    }
  }

  function stepPlayer(p, dt) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.gk) {
      const g = defendedGoal(p.team);
      const dir = attackDir(p.team);
      const minX = dir > 0 ? g.x - 6 : g.x - AI_TUNE.gkClampDepth;
      const maxX = dir > 0 ? g.x + AI_TUNE.gkClampDepth : g.x + 6;
      p.x = clamp(p.x, minX, maxX);
      p.y = clamp(p.y, CENTRE.y - GOAL_HALF - 46, CENTRE.y + GOAL_HALF + 46);
    } else {
      p.x = clamp(p.x, PITCH.x + 6, PITCH.x + PITCH.width - 6);
      p.y = clamp(p.y, PITCH.y + 6, PITCH.y + PITCH.height - 6);
    }
    if (p.tackleCd > 0) p.tackleCd = Math.max(0, p.tackleCd - dt);
    if (p.stumble > 0) p.stumble = Math.max(0, p.stumble - dt);
    if (p.aiShootCd > 0) p.aiShootCd = Math.max(0, p.aiShootCd - dt);
    if (p.aiPassCd > 0) p.aiPassCd = Math.max(0, p.aiPassCd - dt);
    if (p.settleT > 0) p.settleT = Math.max(0, p.settleT - dt);
    if (p.diveCd > 0) p.diveCd = Math.max(0, p.diveCd - dt);
    if (p.lungeT > 0) p.lungeT = Math.max(0, p.lungeT - dt);
    if (p.celebrate > 0) p.celebrate = Math.max(0, p.celebrate - dt);
  }

  function separatePlayers() {
    for (let i = 0; i < players.length; i += 1) {
      for (let j = i + 1; j < players.length; j += 1) {
        const a = players[i]; const b = players[j];
        const dx = b.x - a.x; const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const min = PLAYER.separation;
        if (d > 0.01 && d < min) {
          const push = (min - d) / 2;
          const nx = dx / d; const ny = dy / d;
          a.x -= nx * push; a.y -= ny * push;
          b.x += nx * push; b.y += ny * push;
        }
      }
    }
  }

  /** Goalkeeper AI: angle-narrowing ball line, diving with save reach, quick distribution. */
  function aiKeeper(gk, dt) {
    const myGoal = defendedGoal(gk.team);
    const dir = attackDir(gk.team);

    // Quick distribution after a save or catch.
    if (ball.owner === gk) {
      gk.diveT = 0;
      // Drift slightly toward the front of the box while scanning for an outlet.
      const readyX = myGoal.x + dir * 24;
      movePlayer(gk, readyX, CENTRE.y + clamp((ball.y - CENTRE.y) * 0.25, -24, 24), 0.55, dt);
      gk.gkHold -= dt;
      if (gk.gkHold <= 0) {
        const target = bestPassTarget(gk, dir, 0, 1.12) ?? players[gk.team * 4 + 2];
        gk.facing = angleTo(gk.x, gk.y, target.x, target.y);
        return executeSmartPass(gk, target, target.callingForBall);
      }
      return 0;
    }

    // Active dive glide.
    if (gk.diveT > 0) {
      gk.diveT = Math.max(0, gk.diveT - dt);
      const damp = Math.exp(-2.8 * dt);
      gk.vx = gk.diveVx;
      gk.vy = gk.diveVy;
      gk.diveVx *= damp;
      gk.diveVy *= damp;
      gk.facing = Math.atan2(gk.diveVy, gk.diveVx || dir);
      return 0;
    }

    const ballSpd = Math.hypot(ball.vx, ball.vy);
    const towardGoal = (gk.team === 0 && ball.vx < -50) || (gk.team === 1 && ball.vx > 50);
    const dGoalBall = dist(myGoal.x, myGoal.y, ball.x, ball.y);

    // Evaluate diving save on incoming struck ball (linear projection: curving shots can deceive!).
    if (!ball.owner && towardGoal && ballSpd > 270 && ball.shotT <= 0 && gk.diveCd <= 0) {
      const ttc = (gk.x - ball.x) / ball.vx;
      if (ttc > 0.03 && ttc < 0.58) {
        const interceptY = ball.y + ball.vy * ttc;
        if (Math.abs(interceptY - CENTRE.y) < GOAL_HALF + 24) {
          const clampedTargetY = clamp(interceptY, CENTRE.y - GOAL_HALF - 16, CENTRE.y + GOAL_HALF + 16);
          const gap = clampedTargetY - gk.y;
          const absGap = Math.abs(gap);
          if (absGap >= AI_TUNE.gkDiveMinGap && absGap <= AI_TUNE.gkDiveMaxGap) {
            const diveMax = gk.team === 0 ? AI_TUNE.gkDiveMaxSpeed : AI_TUNE.awayGkDiveMaxSpeed;
            const diveSpd = clamp(absGap / Math.max(ttc * 0.91, 0.13), AI_TUNE.gkDiveMinSpeed, diveMax);
            gk.diveDirY = Math.sign(gap);
            gk.diveT = AI_TUNE.gkDiveDuration;
            gk.diveCd = gk.team === 0 ? AI_TUNE.homeGkDiveCooldown : AI_TUNE.awayGkDiveCooldown;
            gk.diveVx = dir * 24;
            gk.diveVy = gk.diveDirY * diveSpd;
            gk.vx = gk.diveVx;
            gk.vy = gk.diveVy;
            gk.facing = Math.atan2(gk.diveVy, gk.diveVx);
            return 0;
          }
        }
      }
    }

    // Brief post-dive recovery slow-down as the keeper gets back to their feet.
    const recovering = gk.diveCd > (AI_TUNE.gkDiveCooldown - AI_TUNE.gkDiveRecover);
    const recMul = recovering ? 0.58 : 1.0;

    // Rush out to claim loose balls inside the box when the keeper can win them.
    if (!ball.owner && dGoalBall < AI_TUNE.gkRushDist && ballSpd < 340) {
      const dGk = dist(gk.x, gk.y, ball.x, ball.y);
      const nearestOpp = minOppDistAt(gk.team, ball.x, ball.y, false);
      if (dGk < nearestOpp + 18 || (towardGoal && dGk < 110)) {
        const rx = dir > 0
          ? clamp(ball.x + ball.vx * 0.12, myGoal.x + 4, myGoal.x + AI_TUNE.gkClampDepth)
          : clamp(ball.x + ball.vx * 0.12, myGoal.x - AI_TUNE.gkClampDepth, myGoal.x - 4);
        const leadY = clamp(ball.y + ball.vy * 0.12, CENTRE.y - GOAL_HALF - 34, CENTRE.y + GOAL_HALF + 34);
        movePlayer(gk, rx, leadY, 1.12 * recMul, dt);
        return 0;
      }
    }

    // Ball-line positioning on an angle-narrowing arc across the goal mouth.
    const bx = ball.x - myGoal.x;
    const by = ball.y - myGoal.y;
    const bDist = Math.hypot(bx, by) || 1;
    const closeness = 1 - smoothstep(130, 560, bDist);
    const depth = lerp(AI_TUNE.gkMinDepth, AI_TUNE.gkMaxDepth, closeness);
    // Pull back slightly toward the line if the ball is very wide near the byline.
    const angleWide = Math.abs(by) / bDist;
    const effDepth = depth * (1 - angleWide * 0.36);
    const gx = myGoal.x + dir * effDepth;

    // Shade along the ball-to-goal-centre line, leaving a fair far-corner window.
    const latShade = gk.team === 0 ? AI_TUNE.gkLateralShade : AI_TUNE.awayGkLateralShade;
    let targetY = CENTRE.y + clamp((by / bDist) * (GOAL_HALF * 1.12) * latShade, -(GOAL_HALF - 15), GOAL_HALF - 15);
    // When a medium shot is already crossing toward the box, track its line.
    if (!ball.owner && towardGoal && ballSpd > 180 && ball.shotT <= 0 && bDist < 360) {
      const ttc = clamp((gx - ball.x) / ball.vx, 0, 0.55);
      const projY = clamp(ball.y + ball.vy * ttc, CENTRE.y - GOAL_HALF - 10, CENTRE.y + GOAL_HALF + 10);
      targetY = lerp(targetY, projY, gk.team === 0 ? AI_TUNE.gkProjBlend : AI_TUNE.awayGkProjBlend);
    }

    const fastClose = towardGoal && ballSpd > 640 && bDist < 320;
    const trackSpeed = (fastClose ? 0.56 : 0.96) * recMul;
    movePlayer(gk, gx, targetY, trackSpeed, dt);
    gk.facing = angleTo(gk.x, gk.y, ball.x, ball.y);
    return 0;
  }

  /** One AI brain for a non-controlled player. Returns event flags. */
  function aiControl(p, dt) {
    if (p.gk) return aiKeeper(p, dt);

    const myGoal = defendedGoal(p.team);
    const theirGoal = attackedGoal(p.team);
    const dir = attackDir(p.team);
    const ballOwner = ball.owner;
    const weHaveIt = ballOwner !== null && ballOwner.team === p.team;
    const theyHaveIt = ballOwner !== null && ballOwner.team !== p.team;

    if (ballOwner === p) {
      // Continue an active shot wind-up telegraph and release when charged.
      if (p.charging) {
        p.aiChargeT += dt;
        const frac = clamp(p.aiChargeT / Math.max(p.aiChargeDur, 0.01), 0, 1);
        p.shotCharge = frac * p.aiShotPower;
        p.facing = lerpAngle(p.facing, angleTo(p.x, p.y, p.chargeAimX, p.chargeAimY), Math.min(1, 20 * dt));
        setTelegraph(p, p.shotCharge, p.chargeAimX, p.chargeAimY, p.chargeCurve);
        // Planted stance while winding up.
        p.vx *= Math.exp(-8 * dt);
        p.vy *= Math.exp(-8 * dt);

        const urgentPresser = nearestOpponent(p, 35, false);
        if (p.aiChargeT >= p.aiChargeDur || (urgentPresser && frac >= 0.62)) {
          const releasePower = clamp(p.aiShotPower * (0.72 + 0.28 * frac), CHARGE.minPower, CHARGE.maxPower);
          return shootBall(p, p.chargeAimX, p.chargeAimY, releasePower, p.chargeCurve, true);
        }
        return 0;
      }

      const dGoal = dist(p.x, p.y, theirGoal.x, theirGoal.y);
      const presser = nearestOpponent(p, 64, false);
      const swarmCount = countNearbyOpponents(p, 108);

      // Shoot when in range — start a brief readable wind-up aimed toward the far corner.
      const shootRange = presser ? 355 : 310;
      const shootProb = presser ? 2.85 : (dGoal < 230 ? 2.9 : 1.45);
      if (dGoal < shootRange && p.aiShootCd <= 0 && random() < dt * shootProb) {
        p.aiShootCd = 1.9;
        const fc = farCornerY(p, dGoal);
        // Mix far-corner placement with near-post and central finishes, plus realistic spread.
        const aimRoll = random();
        const cornerOff = fc.offset * 0.78;
        const baseAimY = aimRoll < 0.24
          ? theirGoal.y
          : (aimRoll < 0.48 ? theirGoal.y - fc.sign * (cornerOff * 0.80) : theirGoal.y + fc.sign * cornerOff);
        const aimY = clamp(baseAimY + (random() - 0.5) * 46, CENTRE.y - (GOAL_HALF + 5), CENTRE.y + (GOAL_HALF + 5));
        const power = clamp(0.46 + dGoal / 680 + (random() - 0.5) * 0.16, 0.44, 0.88);
        const lateralFrac = clamp((p.y - CENTRE.y) / (PITCH.height * 0.42), -1, 1);
        const curveSign = Math.abs(lateralFrac) > 0.12 ? Math.sign(lateralFrac) * dir : -(aimY > CENTRE.y ? 1 : -1) * dir;
        const curve = curveSign * (0.13 + 0.26 * Math.abs(lateralFrac)) * PHYSICS.maxSpin * power;

        p.charging = true;
        p.aiChargeT = 0;
        p.aiChargeDur = presser
          ? CHARGE.aiPressedWindup
          : CHARGE.aiBaseWindup + power * CHARGE.aiPowerWindup;
        p.aiShotPower = power;
        p.shotCharge = 0.08;
        p.chargeAimX = theirGoal.x;
        p.chargeAimY = aimY;
        p.chargeCurve = curve;
        setTelegraph(p, p.shotCharge, theirGoal.x, aimY, curve);
        return 0;
      }

      // Feed a teammate actively calling for a through-ball into space!
      if (p.aiPassCd <= 0 && dGoal > 165) {
        let caller = null;
        let bestCallScore = -Infinity;
        for (const m of players) {
          if (m.team !== p.team || m === p || m.gk || !m.callingForBall) continue;
          const mGoal = dist(m.x, m.y, theirGoal.x, theirGoal.y);
          if (mGoal < dGoal - 25) {
            const s = (dGoal - mGoal) + minOppDistAt(p.team, m.x, m.y, false);
            if (s > bestCallScore) { bestCallScore = s; caller = m; }
          }
        }
        const feedRate = presser ? 5.5 : 2.4;
        if (caller && random() < dt * feedRate) {
          p.aiPassCd = 0.95;
          return executeSmartPass(p, caller, true);
        }
      }

      // Escape pass when pressed (especially when caught by a pressing pair).
      if ((presser || swarmCount >= 2) && p.aiPassCd <= 0) {
        const target = bestPassTarget(p, Math.cos(p.facing) * 0.5 + dir * 0.5, Math.sin(p.facing) * 0.5);
        const passChance = swarmCount >= 2 ? 0.9 : 0.72;
        if (target && !target.gk && random() < dt * passChance * 6) {
          p.aiPassCd = 0.95;
          return executeSmartPass(p, target, target.callingForBall);
        }
      }

      // Dribble toward goal, cutting inside from the wings and dodging nearby markers.
      let goalOffY = clamp((p.y - CENTRE.y) * 0.24, -65, 65);
      let tx = theirGoal.x;
      let ty = theirGoal.y + goalOffY;
      let evadeX = 0;
      let evadeY = 0;
      for (const o of players) {
        if (o.team === p.team || o.gk) continue;
        const d = dist(p.x, p.y, o.x, o.y);
        if (d < 108 && d > 1) {
          const w = (108 - d) / 108;
          evadeX += ((p.x - o.x) / d) * w;
          evadeY += ((p.y - o.y) / d) * w;
        }
      }
      if (Math.hypot(evadeX, evadeY) > 0.08) {
        tx = p.x + evadeX * 82 + dir * 68;
        ty = p.y + evadeY * 82 + clamp((CENTRE.y - p.y) * 0.18, -28, 28);
        // Stay away from pinning oneself against the top/bottom boards.
        ty = clamp(ty, PITCH.y + 42, PITCH.y + PITCH.height - 42);
      }
      const openBreak = minOppDistAt(p.team, p.x, p.y, false) > 135;
      movePlayer(p, tx, ty, openBreak ? 1.07 : 0.99, dt);
      return 0;
    }

    if (weHaveIt) {
      if (p.offRole === 'runner' || p.runActive) {
        movePlayer(p, p.runTargetX, p.runTargetY, AI_TUNE.runnerSprintSpeed, dt);
      } else {
        movePlayer(p, p.supportX, p.supportY, AI_TUNE.supportSpeed, dt);
      }
      return 0;
    }

    if (theyHaveIt) {
      const carrier = ballOwner;
      const wrongSide = isAheadOf(p.team, p.x, carrier.x + dir * 16);
      const urgentTrackBack = (p.trackBackT > 0 || state.turnoverT[p.team] > 0) && wrongSide;

      if (p.defRole === 'press1') {
        // Primary presser closes down from a slightly goal-side intercept angle.
        const toGoalAng = angleTo(carrier.x, carrier.y, myGoal.x, myGoal.y);
        const lead = 0.16;
        const goalBias = wrongSide ? 24 : 10;
        const px = carrier.x + carrier.vx * lead + Math.cos(toGoalAng) * goalBias;
        const py = carrier.y + carrier.vy * lead + Math.sin(toGoalAng) * goalBias;
        const bonus = carrier.charging ? 1.06 : 1.0;
        const spd = (urgentTrackBack ? AI_TUNE.trackBackSpeed : AI_TUNE.pressPrimarySpeed) * bonus;
        movePlayer(p, px, py, spd, dt);
        return 0;
      }

      if (p.defRole === 'press2') {
        // Secondary presser forms a coordinated pair with press1: pinch opposite
        // flank to trap the carrier, or step directly in if press1 got beaten.
        const partner = p.defPartnerId >= 0 ? players[p.defPartnerId] : null;
        const partnerDist = partner ? dist(partner.x, partner.y, carrier.x, carrier.y) : Infinity;
        const partnerBeaten = partner ? isAheadOf(p.team, partner.x, carrier.x + dir * 14) : true;
        const carrierInDanger = Math.abs(carrier.x - myGoal.x) < PITCH.width * 0.72;

        if (partnerBeaten) {
          // Immediately step goal-side onto the carrier while partner tracks back.
          const mx = lerp(carrier.x, myGoal.x, 0.18);
          const my = lerp(carrier.y, myGoal.y, 0.18);
          movePlayer(p, mx, my, AI_TUNE.pressPrimarySpeed, dt);
          return 0;
        }

        // Pinch from the complementary lateral side of the carrier relative to press1.
        const partnerSide = partner && partner.y >= carrier.y ? 1 : -1;
        const pinchSide = -partnerSide;
        const squeeze = (partnerDist < AI_TUNE.doubleTeamDist && carrierInDanger) ||
          state.carrierHoldT > AI_TUNE.pressHoldSqueezeT || carrier.charging;
        const goalStep = squeeze ? 54 : 96;
        const lateralStep = squeeze ? 56 : 74;
        const toGoalAng = angleTo(carrier.x, carrier.y, myGoal.x, myGoal.y);
        let tx = carrier.x + carrier.vx * 0.12 + Math.cos(toGoalAng) * goalStep;
        let ty = carrier.y + carrier.vy * 0.12 + Math.sin(toGoalAng) * goalStep + pinchSide * lateralStep;

        // Bias slightly toward shading the most dangerous open forward opponent's pass lane.
        if (!squeeze) {
          let dangerOpp = null;
          let dangerD = Infinity;
          for (const o of players) {
            if (o.team === p.team || o.gk || o === carrier) continue;
            const dG = dist(o.x, o.y, myGoal.x, myGoal.y);
            if (dG < dangerD) { dangerD = dG; dangerOpp = o; }
          }
          if (dangerOpp) {
            tx = lerp(tx, (carrier.x + dangerOpp.x) * 0.5, 0.28);
            ty = lerp(ty, (carrier.y + dangerOpp.y) * 0.5, 0.28);
          }
        }

        const spd = urgentTrackBack ? AI_TUNE.trackBackSpeed : AI_TUNE.pressSecondarySpeed;
        movePlayer(p, clamp(tx, PITCH.x + 22, PITCH.x + PITCH.width - 22), clamp(ty, PITCH.y + 22, PITCH.y + PITCH.height - 22), spd, dt);
        return 0;
      }

      // Third outfielder: track back urgently on turnovers and shadow opposing runners goal-side.
      let threat = null;
      let bestThreat = Infinity;
      for (const o of players) {
        if (o.team === p.team || o.gk || o === carrier) continue;
        const dG = dist(o.x, o.y, myGoal.x, myGoal.y) - (o.runActive ? 90 : 0);
        if (dG < bestThreat) { bestThreat = dG; threat = o; }
      }
      if (threat) {
        const goalBias = urgentTrackBack ? 0.44 : 0.34;
        const tx = lerp(threat.x, myGoal.x, goalBias);
        const ty = lerp(threat.y, CENTRE.y, 0.28);
        const spd = urgentTrackBack ? AI_TUNE.trackBackSpeed : (wrongSide ? AI_TUNE.wrongSideSpeed : AI_TUNE.coverSpeed);
        movePlayer(p, tx, ty, spd, dt);
      } else {
        const gx = lerp(p.hx, myGoal.x, 0.25);
        movePlayer(p, gx, lerp(p.hy, CENTRE.y, 0.2), urgentTrackBack ? AI_TUNE.trackBackSpeed : 0.96, dt);
      }
      return 0;
    }

    // Loose ball: intended pass receiver attacks the pass target; nearest chases; others hold/recover.
    const nearest = nearestToBall(p.team);
    if (ball.passTo === p.id && ball.passT > 0) {
      const dBall = dist(p.x, p.y, ball.x, ball.y);
      const ballSpd = Math.hypot(ball.vx, ball.vy);
      if (dBall < 78 || ballSpd < 120) {
        movePlayer(p, ball.x + ball.vx * 0.08, ball.y + ball.vy * 0.08, 1.15, dt);
      } else {
        // Blend between the planned arrival spot and moving ball projection.
        const projX = clamp(ball.x + ball.vx * 0.36, PITCH.x + 14, PITCH.x + PITCH.width - 14);
        const projY = clamp(ball.y + ball.vy * 0.36, PITCH.y + 14, PITCH.y + PITCH.height - 14);
        const tx = lerp(ball.passTargetX, projX, 0.45);
        const ty = lerp(ball.passTargetY, projY, 0.45);
        movePlayer(p, tx, ty, 1.16, dt);
      }
    } else if (nearest === p) {
      movePlayer(p, ball.x + ball.vx * 0.24, ball.y + ball.vy * 0.24, 1.09, dt);
    } else if (p.trackBackT > 0 && isAheadOf(p.team, p.x, ball.x)) {
      movePlayer(p, lerp(ball.x, myGoal.x, 0.38), lerp(p.hy, CENTRE.y, 0.25), AI_TUNE.trackBackSpeed, dt);
    } else {
      movePlayer(p, p.hx, p.hy, 0.94, dt);
    }
    return 0;
  }

  function tryTackles() {
    let events = 0;
    const carrier = ball.owner;
    if (!carrier || carrier.stumble > 0 || carrier.gk) return events;

    const swarmCount = countNearbyOpponents(carrier, AI_TUNE.doubleTeamStealDist);
    const pairBonus = swarmCount >= 2 ? AI_TUNE.doubleTeamStealBonus : 0;

    for (const o of players) {
      if (o.team === carrier.team || o.gk || o.tackleCd > 0 || o.stumble > 0) continue;
      const reach = AI_TUNE.tackleReach + (o.lungeT > 0 ? AI_TUNE.tackleLungeBonus : 0);
      if (dist(o.x, o.y, carrier.x, carrier.y) < reach) {
        o.tackleCd = PLAYER.tackleCooldown * AI_TUNE.tackleCdMul;
        const chargeBonus = carrier.charging ? 0.08 : 0;
        const chance = clamp(AI_TUNE.tackleStealBase + pairBonus + chargeBonus, 0.05, 0.60);
        if (random() < chance) {
          // Ball pops loose cleanly toward the tackler's side; cancel any shot telegraph.
          clearCharge(carrier);
          const a = angleTo(carrier.x, carrier.y, o.x, o.y) + (random() - 0.5) * 0.75;
          ball.owner = null;
          ball.vx = Math.cos(a) * 235;
          ball.vy = Math.sin(a) * 235;
          ball.spin = 0;
          ball.kickCd = 0.20;
          ball.passTo = -1;
          ball.passT = 0;
          ball.passType = 'none';
          ball.settleT = 0;
          ball.lastTouch = o.team;
          ball.lastKickerId = o.id;
          carrier.stumble = PLAYER.stumbleTime;
          o.lungeT = 0;
          registerPossession(o.team);
          events |= EVENT_STEAL;
        } else {
          o.stumble = PLAYER.stumbleTime * AI_TUNE.tackleFailStumbleMul;
          o.lungeT = 0;
        }
        break;
      }
    }
    return events;
  }

  /** Attach the ball to receiver `p` with cushioned first-touch settle control. */
  function receiveBall(p) {
    const inSpd = Math.hypot(ball.vx, ball.vy);
    const dribbleDist = PLAYER.radius + BALL.dribbleGap;
    const pocketX = p.x + Math.cos(p.facing) * dribbleDist;
    const pocketY = p.y + Math.sin(p.facing) * dribbleDist;

    if (!p.gk && inSpd > PHYSICS.settleMinSpeed) {
      const ratio = clamp((inSpd - PHYSICS.settleMinSpeed) / 380, 0, 1);
      const settleTime = lerp(PHYSICS.settleMinTime, PHYSICS.settleMaxTime, ratio);
      const knock = ratio * 10;
      ball.settleT = settleTime;
      ball.settleOffX = clamp((ball.x - pocketX) * 0.65 + (ball.vx / inSpd) * knock, -24, 24);
      ball.settleOffY = clamp((ball.y - pocketY) * 0.65 + (ball.vy / inSpd) * knock, -24, 24);
      p.settleT = settleTime * 0.72;
    } else {
      ball.settleT = 0;
      ball.settleOffX = 0;
      ball.settleOffY = 0;
      p.settleT = 0;
    }

    ball.owner = p;
    ball.vx = p.vx;
    ball.vy = p.vy;
    ball.spin = 0;
    ball.shotT = 0;
    ball.passTo = -1;
    ball.passT = 0;
    ball.passType = 'none';
    ball.wallBounces = 0;
    ball.dribbleAngle = p.facing;
    ball.lastTouch = p.team;
    registerPossession(p.team);
  }

  function tryPickup() {
    if (ball.owner || ball.kickCd > 0) return 0;
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > PHYSICS.passPickupSpeed) return 0;

    const passReserved = ball.passTo >= 0 && ball.passT > 0;
    const baseRadius = BALL.pickupRadius + BALL.radius;

    // Give the intended pass receiver first look with an enlarged trap cushion.
    if (passReserved) {
      const receiver = players[ball.passTo];
      if (receiver && receiver.stumble <= 0 &&
          dist(receiver.x, receiver.y, ball.x, ball.y) < baseRadius + PHYSICS.passPickupBonus) {
        if (receiver.gk) {
          receiveBall(receiver);
          receiver.gkHold = AI_TUNE.gkHoldMin + random() * AI_TUNE.gkHoldSpan;
          return 0;
        }
        receiveBall(receiver);
        return 0;
      }
    }

    for (const p of players) {
      if (p.stumble > 0) continue;
      // Reserve an active pass against OTHER teammates so nobody steals their own side's pass,
      // while still allowing sharp opponents directly in the lane to intercept it.
      if (passReserved && p.id !== ball.passTo) {
        const target = players[ball.passTo];
        if (target && p.team === target.team) continue;
        if (speed > PHYSICS.interceptPickupSpeed) continue;
        if (dist(p.x, p.y, ball.x, ball.y) < PLAYER.radius + BALL.radius * 0.78) {
          receiveBall(p);
          return EVENT_STEAL;
        }
        continue;
      }

      const d = dist(p.x, p.y, ball.x, ball.y);
      if (d >= baseRadius) continue;

      if (p.gk) {
        if (speed > PHYSICS.interceptPickupSpeed) continue;
        const towardGoal = (p.team === 0 && ball.vx < -30) || (p.team === 1 && ball.vx > 30);
        const isSave = towardGoal && speed > 180;
        receiveBall(p);
        p.gkHold = AI_TUNE.gkHoldMin + random() * AI_TUNE.gkHoldSpan;
        if (isSave) {
          stats[p.team].saves += 1;
          return EVENT_SAVE;
        }
        return 0;
      }

      if (speed <= BALL.pickupSpeed) {
        receiveBall(p);
        return 0;
      }

      // Fast loose ball: clean cushioned trap if intercepting mid-pace, heavy knock-on if hotter.
      if (speed <= PHYSICS.interceptPickupSpeed && d < PLAYER.radius + BALL.radius * 0.9) {
        receiveBall(p);
        return 0;
      }
      if (speed <= PHYSICS.heavyTouchSpeed && d < PLAYER.radius + BALL.radius * 0.8) {
        ball.vx = Math.cos(p.facing) * 145 + ball.vx * 0.22;
        ball.vy = Math.sin(p.facing) * 145 + ball.vy * 0.22;
        ball.spin *= 0.2;
        ball.kickCd = 0.14;
        ball.passTo = -1;
        ball.passT = 0;
        ball.passType = 'none';
        ball.lastTouch = p.team;
        ball.lastKickerId = p.id;
        return EVENT_KICK;
      }
    }
    return 0;
  }

  /** Bounce the ball off a horizontal or vertical board with slight seeded variation and spin kick. */
  function bounceBoard(axis, normalSign, clearFastPass) {
    const rest = PHYSICS.wallRestitutionMin + random() * PHYSICS.wallRestitutionSpan;
    const jitter = (random() - 0.5) * PHYSICS.wallAngleJitter;
    const spinKick = ball.spin * PHYSICS.wallSpinTransfer;
    const preSpeed = Math.hypot(ball.vx, ball.vy);

    if (axis === 'y') {
      ball.vy = normalSign * Math.abs(ball.vy) * rest;
      ball.vx = ball.vx * PHYSICS.wallTangentFriction - normalSign * spinKick;
      if (preSpeed > BALL.stopSpeed * 2) {
        const rot = rotateVec(ball.vx, ball.vy, jitter);
        const minNormal = Math.hypot(rot.x, rot.y) * PHYSICS.wallMinNormalRatio;
        ball.vx = rot.x;
        ball.vy = normalSign * Math.max(Math.abs(rot.y), minNormal);
      }
    } else {
      ball.vx = normalSign * Math.abs(ball.vx) * rest;
      ball.vy = ball.vy * PHYSICS.wallTangentFriction + normalSign * spinKick;
      if (preSpeed > BALL.stopSpeed * 2) {
        const rot = rotateVec(ball.vx, ball.vy, jitter);
        const minNormal = Math.hypot(rot.x, rot.y) * PHYSICS.wallMinNormalRatio;
        ball.vy = rot.y;
        ball.vx = normalSign * Math.max(Math.abs(rot.x), minNormal);
      }
    }

    // Wall friction reverses and damps spin slightly.
    ball.spin = clamp(ball.spin * PHYSICS.wallSpinFlip + (random() - 0.5) * 0.12, -PHYSICS.maxSpin, PHYSICS.maxSpin);
    ball.wallBounces += 1;
    if (clearFastPass && preSpeed > 260) {
      ball.passTo = -1;
      ball.passT = 0;
      ball.passType = 'none';
    }
  }

  /** Deflect the ball off a tiny circular goal post if it catches the lip outside the open mouth. */
  function checkGoalPosts() {
    const hitR = BALL.radius + PHYSICS.postRadius;
    for (const post of posts) {
      const dx = ball.x - post.x;
      const dy = ball.y - post.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.001 && d < hitR) {
        const nx = dx / d;
        const ny = dy / d;
        const vn = ball.vx * nx + ball.vy * ny;
        if (vn < 0) {
          const rest = 0.78 + random() * 0.10;
          ball.vx -= (1 + rest) * vn * nx;
          ball.vy -= (1 + rest) * vn * ny;
          ball.spin *= 0.4;
          ball.wallBounces += 1;
        }
        ball.x = post.x + nx * (hitR + 0.5);
        ball.y = post.y + ny * (hitR + 0.5);
        return true;
      }
    }
    return false;
  }

  /** Check continuous ball path against both goalkeepers (body + outstretched diving glove). */
  function checkKeeperSaves() {
    for (const gk of players) {
      if (!gk.gk) continue;
      const towardGoal = (gk.team === 0 && ball.vx < -35) || (gk.team === 1 && ball.vx > 35);
      if (!towardGoal) continue;
      const spd = Math.hypot(ball.vx, ball.vy);

      const segBody = pointToSegment(gk.x, gk.y, ball.prevX, ball.prevY, ball.x, ball.y);
      const bodyReach = gk.team === 0 ? AI_TUNE.homeGkBodyReach : AI_TUNE.awayGkBodyReach;
      const coreReach = gk.team === 0 ? AI_TUNE.homeGkCoreReach : AI_TUNE.awayGkCoreReach;

      // During shotT reaction window, angled corner shots beat outer reach,
      // while shots hit directly at the keeper's chest are still blocked.
      let hit = false;
      let fingertip = false;
      if (ball.shotT > 0 && spd >= AI_TUNE.gkCatchSpeed) {
        hit = segBody.d < coreReach;
      } else if (segBody.d < bodyReach) {
        hit = true;
      } else if (gk.diveT > 0) {
        const gloveX = gk.x + gk.diveVx * 0.015;
        const gloveOff = gk.team === 0 ? AI_TUNE.gkDiveGloveOffset : AI_TUNE.awayGkDiveGloveOffset;
        const gloveY = gk.y + gk.diveDirY * gloveOff;
        const segGlove = pointToSegment(gloveX, gloveY, ball.prevX, ball.prevY, ball.x, ball.y);
        if (segGlove.d < PLAYER.radius * 0.72 + BALL.radius * 0.5) {
          hit = true;
          fingertip = true;
        }
      }

      if (!hit) continue;

      const myGoal = defendedGoal(gk.team);
      const tLine = Math.abs(ball.vx) > 1 ? (myGoal.x - ball.prevX) / ball.vx : 0;
      const projY = tLine >= 0 && tLine < 0.8 ? ball.prevY + ball.vy * tLine : segBody.cy;
      const onTarget = Math.abs(projY - CENTRE.y) < GOAL_HALF + 8 || Math.abs(ball.y - CENTRE.y) < GOAL_HALF + 6;
      ball.gkCd = 0.28;
      if (onTarget) stats[gk.team].saves += 1;

      if (spd < AI_TUNE.gkCatchSpeed && !fingertip && segBody.d < bodyReach - 2) {
        receiveBall(gk);
        gk.gkHold = AI_TUNE.gkHoldMin + random() * AI_TUNE.gkHoldSpan;
        gk.diveT = 0;
        return EVENT_SAVE;
      }

      // Parry fast or fingertip-reached shots strongly wide and up the pitch.
      const dir = attackDir(gk.team);
      const deflectSide = gk.diveT > 0 && gk.diveDirY !== 0
        ? gk.diveDirY
        : (Math.abs(segBody.cy - gk.y) > 4 ? Math.sign(segBody.cy - gk.y) : (random() < 0.5 ? -1 : 1));
      const outVx = Math.max(Math.abs(ball.vx) * (0.54 + random() * 0.14), 265);
      ball.vx = dir * outVx;
      ball.vy = ball.vy * 0.28 + deflectSide * (255 + random() * 205);
      ball.x = clamp(gk.x + dir * (fingertip ? 34 : 40), PITCH.x + BALL.radius + 4, PITCH.x + PITCH.width - BALL.radius - 4);
      ball.y = clamp(segBody.cy + deflectSide * 6, PITCH.y + BALL.radius + 4, PITCH.y + PITCH.height - BALL.radius - 4);
      ball.spin = clamp(-ball.spin * 0.35 + (random() - 0.5) * 0.35, -PHYSICS.maxSpin, PHYSICS.maxSpin);
      ball.passTo = -1;
      ball.passT = 0;
      ball.passType = 'none';
      ball.shotT = 0;
      ball.lastTouch = gk.team;
      ball.lastKickerId = gk.id;
      return EVENT_SAVE;
    }
    return 0;
  }

  function stepBall(dt) {
    ball.prevX = ball.x;
    ball.prevY = ball.y;

    if (ball.owner) {
      const o = ball.owner;
      if (o.gk) {
        const gap = PLAYER.radius + BALL.radius * 0.65;
        ball.x = o.x + Math.cos(o.facing) * gap;
        ball.y = o.y + Math.sin(o.facing) * gap;
      } else {
        ball.dribbleAngle = lerpAngle(ball.dribbleAngle, o.facing, Math.min(1, PHYSICS.dribbleOrbitRate * dt));
        let gap = PLAYER.radius + BALL.dribbleGap;
        let latX = 0;
        let latY = 0;
        if (o.charging) {
          // Visible physical wind-up telegraph: pull ball tight into the kicking stride.
          gap -= o.shotCharge * CHARGE.pullBackMax;
          const curveBias = clamp(o.chargeCurve / PHYSICS.maxSpin, -1, 1) * o.shotCharge * 3.5;
          const buzz = o.shotCharge > CHARGE.buzzThreshold ? Math.sin(state.simTime * 54) * 1.4 : 0;
          const perp = curveBias + buzz;
          latX = -Math.sin(ball.dribbleAngle) * perp;
          latY = Math.cos(ball.dribbleAngle) * perp;
        }
        let offX = 0;
        let offY = 0;
        if (ball.settleT > 0) {
          ball.settleT = Math.max(0, ball.settleT - dt);
          const sDamp = Math.exp(-PHYSICS.settleDamp * dt);
          ball.settleOffX *= sDamp;
          ball.settleOffY *= sDamp;
          offX = ball.settleOffX;
          offY = ball.settleOffY;
        }
        ball.x = o.x + Math.cos(ball.dribbleAngle) * gap + latX + offX;
        ball.y = o.y + Math.sin(ball.dribbleAngle) * gap + latY + offY;
      }
      ball.x = clamp(ball.x, PITCH.x + 4, PITCH.x + PITCH.width - 4);
      ball.y = clamp(ball.y, PITCH.y + 4, PITCH.y + PITCH.height - 4);
      ball.vx = o.vx;
      ball.vy = o.vy;
      ball.spinAngle = wrapAngle(ball.spinAngle + Math.hypot(o.vx, o.vy) * dt * 0.08);
      return 0;
    }

    if (ball.kickCd > 0) ball.kickCd = Math.max(0, ball.kickCd - dt);
    if (ball.passT > 0) {
      ball.passT = Math.max(0, ball.passT - dt);
      if (ball.passT <= 0) {
        ball.passTo = -1;
        ball.passType = 'none';
      }
    }
    if (ball.shotT > 0) ball.shotT = Math.max(0, ball.shotT - dt);

    // 1. Lateral Magnus spin curve (pure rotation preserves speed before drag).
    let speed = Math.hypot(ball.vx, ball.vy);
    if (Math.abs(ball.spin) > PHYSICS.spinStop && speed > BALL.stopSpeed) {
      const speedFactor = clamp(speed / PHYSICS.spinRefSpeed, 0, PHYSICS.spinSpeedMaxFactor);
      const dTheta = ball.spin * speedFactor * dt;
      const rot = rotateVec(ball.vx, ball.vy, dTheta);
      ball.vx = rot.x;
      ball.vy = rot.y;
      ball.spinAngle = wrapAngle(ball.spinAngle + ball.spin * dt * 9);
      ball.spin *= Math.exp(-PHYSICS.spinDecay * dt);
      if (Math.abs(ball.spin) <= PHYSICS.spinStop) ball.spin = 0;
    } else if (speed > BALL.stopSpeed) {
      ball.spinAngle = wrapAngle(ball.spinAngle + speed * dt * 0.08);
    }

    // 2. Natural two-phase friction: smooth aerodynamic drag + turf rolling resistance.
    if (speed > 0) {
      const hiBlend = smoothstep(PHYSICS.lowSpeedThreshold, PHYSICS.highSpeedThreshold, speed);
      const dragRate = BALL.friction * lerp(PHYSICS.lowDragScale, PHYSICS.highDragScale, hiBlend);
      const rollingDecel = lerp(PHYSICS.rollingDecelLow, PHYSICS.rollingDecelHigh, hiBlend);
      let nextSpeed = speed * Math.exp(-dragRate * dt) - rollingDecel * dt;
      if (nextSpeed < BALL.stopSpeed) {
        ball.vx = 0;
        ball.vy = 0;
        ball.spin = 0;
      } else {
        if (nextSpeed > BALL.maxSpeed) nextSpeed = BALL.maxSpeed;
        const scale = nextSpeed / speed;
        ball.vx *= scale;
        ball.vy *= scale;
      }
    }

    // 3. Advance position.
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // 4. Side boards (top/bottom) with deterministic bounce variation & spin coupling.
    if (ball.y < PITCH.y + BALL.radius) {
      ball.y = PITCH.y + BALL.radius;
      bounceBoard('y', 1, false);
    } else if (ball.y > PITCH.y + PITCH.height - BALL.radius) {
      ball.y = PITCH.y + PITCH.height - BALL.radius;
      bounceBoard('y', -1, false);
    }

    // 5. Goalkeeper block / diving save (checked before goal line crossing).
    if (ball.gkCd > 0) {
      ball.gkCd = Math.max(0, ball.gkCd - dt);
    } else {
      const saveEvent = checkKeeperSaves();
      if (saveEvent) return saveEvent;
    }

    // 6. Continuous goal-line crossing check (prevents diagonal tunneling misses).
    if (ball.x <= PITCH.x) {
      const dx = ball.x - ball.prevX;
      const t = dx < -1e-4 ? clamp((PITCH.x - ball.prevX) / dx, 0, 1) : 1;
      const crossY = lerp(ball.prevY, ball.y, t);
      if (Math.abs(crossY - CENTRE.y) < MOUTH_OPEN_HALF) return EVENT_GOAL_AWAY;
    }
    if (ball.x >= PITCH.x + PITCH.width) {
      const dx = ball.x - ball.prevX;
      const t = dx > 1e-4 ? clamp((PITCH.x + PITCH.width - ball.prevX) / dx, 0, 1) : 1;
      const crossY = lerp(ball.prevY, ball.y, t);
      if (Math.abs(crossY - CENTRE.y) < MOUTH_OPEN_HALF) return EVENT_GOAL_HOME;
    }

    // 7. End boards outside the goal mouth + tiny round goal posts.
    const inMouth = Math.abs(ball.y - CENTRE.y) < MOUTH_OPEN_HALF;
    if (!inMouth) {
      checkGoalPosts();
      if (ball.x < PITCH.x + BALL.radius) {
        ball.x = PITCH.x + BALL.radius;
        bounceBoard('x', 1, true);
      } else if (ball.x > PITCH.x + PITCH.width - BALL.radius) {
        ball.x = PITCH.x + PITCH.width - BALL.radius;
        bounceBoard('x', -1, true);
      }
    }

    // Safety net bounds.
    if (ball.x < PITCH.x - GOAL.depth) { ball.x = PITCH.x - GOAL.depth; ball.vx = Math.abs(ball.vx) * 0.3; }
    if (ball.x > PITCH.x + PITCH.width + GOAL.depth) { ball.x = PITCH.x + PITCH.width + GOAL.depth; ball.vx = -Math.abs(ball.vx) * 0.3; }
    return 0;
  }

  function goalScored(team) {
    clearAllCharges();
    score[team] += 1;
    state.lastScorer = team;
    if (ball.lastTouch !== team) {
      state.scorerName = 'a scrappy one';
    } else if (ball.wallBounces > 0) {
      state.scorerName = 'off the boards';
    } else if (Math.abs(ball.spin) > 0.48) {
      state.scorerName = 'curled beauty';
    } else if (ball.shotPower > 0.86) {
      state.scorerName = 'top-corner rocket';
    } else {
      state.scorerName = 'clinical finish';
    }
    state.phase = PHASE_GOAL;
    state.phaseT = GOAL_CELEBRATION;
    for (const p of players) {
      if (p.team === team) p.celebrate = GOAL_CELEBRATION;
      p.runActive = false;
      p.callingForBall = false;
    }
    // Settle the ball just inside the net pocket for a clear visual goal.
    const netX = team === 0 ? PITCH.x + PITCH.width + GOAL.depth * 0.55 : PITCH.x - GOAL.depth * 0.55;
    ball.owner = null;
    ball.x = netX;
    ball.y = clamp(ball.y, CENTRE.y - MOUTH_OPEN_HALF + BALL.radius, CENTRE.y + MOUTH_OPEN_HALF - BALL.radius);
    ball.vx = 0;
    ball.vy = 0;
    ball.spin = 0;
    ball.passTo = -1;
    ball.passT = 0;
    ball.passType = 'none';
  }

  /** Step human-controlled outfield player including hold-to-charge telegraph, aimed shot, smart pass. */
  function stepHuman(p, input, dt) {
    let events = 0;
    const mx = input.mx ?? 0;
    const my = input.my ?? 0;
    const moveLen = Math.hypot(mx, my);
    const carrier = ball.owner === p;

    const sprint = input.sprint ? PLAYER.sprintMultiplier : 1;
    const chargeMul = (carrier && p.charging) ? CHARGE.moveMul : 1;
    const settleMul = p.settleT > 0 ? PHYSICS.settleSpeedPenalty : 1;
    const speedMul = sprint * (carrier ? PLAYER.carrierMultiplier : 1) * chargeMul * settleMul;

    if (p.stumble > 0) {
      const d = Math.exp(-6 * dt);
      p.vx *= d;
      p.vy *= d;
    } else if (p.lungeT > 0 && !carrier) {
      const speed = p.speed * AI_TUNE.lungeSpeedMul;
      p.vx = p.lungeDirX * speed;
      p.vy = p.lungeDirY * speed;
      p.facing = Math.atan2(p.lungeDirY, p.lungeDirX);
    } else if (moveLen > 0.001) {
      const nx = mx / moveLen;
      const ny = my / moveLen;
      // Preserve analog drag magnitude (< 1) while clamping diagonal keyboard vectors to 1.
      const mag = Math.min(1, moveLen);
      const speed = p.speed * speedMul * mag;
      const k = Math.min(1, PLAYER.accel * dt);
      p.vx += (nx * speed - p.vx) * k;
      p.vy += (ny * speed - p.vy) * k;
      if (!p.charging) p.facing = Math.atan2(ny, nx);
    } else {
      const k = Math.min(1, PLAYER.accel * dt);
      p.vx += (0 - p.vx) * k;
      p.vy += (0 - p.vy) * k;
    }

    if (carrier) {
      const wantHold = Boolean(input.shootHeld);
      const extCharge = (typeof input.charge === 'number' && input.charge > 0)
        ? clamp(input.charge, 0, 1)
        : 0;

      if (input.pass) {
        // Shot fake / cancel into smart lead or through-ball pass.
        clearCharge(p);
        const dirX = moveLen > 0.05 ? mx / moveLen : Math.cos(p.facing);
        const dirY = moveLen > 0.05 ? my / moveLen : Math.sin(p.facing);
        const target = bestPassTarget(p, dirX, dirY, 1.0) ?? bestPassTarget(p, dirX, dirY, 1.25);
        if (target) {
          events |= executeSmartPass(p, target, target.callingForBall);
        }
        return events;
      }

      if (wantHold) {
        p.charging = true;
        p.chargeHoldT += dt;
        p.shotCharge = clamp(p.chargeHoldT / CHARGE.duration, 0, 1);
        const previewPower = lerp(CHARGE.minPower, CHARGE.maxPower, p.shotCharge);
        const plan = resolveShotPlan(p, input, previewPower, false);
        p.chargeAimX = plan.tx;
        p.chargeAimY = plan.ty;
        p.chargeCurve = plan.spin;
        p.facing = lerpAngle(p.facing, angleTo(p.x, p.y, plan.tx, plan.ty), Math.min(1, 22 * dt));
        setTelegraph(p, previewPower, plan.tx, plan.ty, plan.spin);
        return events;
      }

      const releasedHold = p.charging && p.chargeHoldT > 0 && !wantHold;
      if (input.shoot || releasedHold) {
        const power = releasedHold
          ? lerp(CHARGE.minPower, CHARGE.maxPower, p.shotCharge)
          : clamp(input.shootPower ?? 0.8, CHARGE.minPower, CHARGE.maxPower);
        const plan = resolveShotPlan(p, input, power, true);
        events |= shootBall(p, plan.tx, plan.ty, power, plan.spin, plan.compensateCurve);
        return events;
      }

      if (extCharge > 0) {
        p.charging = true;
        p.shotCharge = extCharge;
        const previewPower = lerp(CHARGE.minPower, CHARGE.maxPower, extCharge);
        const plan = resolveShotPlan(p, input, previewPower, false);
        p.chargeAimX = plan.tx;
        p.chargeAimY = plan.ty;
        p.chargeCurve = plan.spin;
        p.facing = lerpAngle(p.facing, angleTo(p.x, p.y, plan.tx, plan.ty), Math.min(1, 22 * dt));
        setTelegraph(p, previewPower, plan.tx, plan.ty, plan.spin);
      } else if (p.charging) {
        clearCharge(p);
      }
    } else {
      if (p.charging) clearCharge(p);
      const weHaveIt = ball.owner !== null && ball.owner.team === p.team;
      // Defensive Pass tap manually switches to the closest other outfield defender.
      if (input.pass && !weHaveIt) {
        const best = nearestToBall(0);
        if (best && best !== p) {
          setControlled(best);
          state.switchT = 0.25;
        }
      } else if (input.shoot && ball.owner && ball.owner.team !== p.team && p.tackleCd <= 0 && p.stumble <= 0 && p.lungeT <= 0) {
        // Defensive Shoot tap launches a snappy lunge tackle when close to the carrier.
        const dCar = dist(p.x, p.y, ball.owner.x, ball.owner.y);
        if (dCar < PLAYER.tackleRadius + 30 && dCar > 1) {
          p.lungeT = AI_TUNE.lungeDuration;
          p.lungeDirX = (ball.owner.x - p.x) / dCar;
          p.lungeDirY = (ball.owner.y - p.y) / dCar;
        }
      }
    }
    return events;
  }

  /**
   * One fixed step. `input` drives the controlled player:
   * {mx, my} move direction, {shoot} edge-triggered shot, {shootPower 0..1},
   * {shootHeld} optional hold-to-charge flag, {charge 0..1} optional external
   * charge telegraph, {pass} edge-triggered pass, {sprint}, {aimX, aimY}
   * mouse target or null, {curve -1..1} optional explicit spin override.
   */
  function step(dt, input = {}) {
    let events = 0;
    state.simTime += dt;

    if (state.phase === PHASE_OVER || state.phase === PHASE_TITLE) {
      // The title screen plays a lively, harmless kickabout behind the panel.
      if (state.phase === PHASE_TITLE) {
        updateTeamTactics(dt);
        for (const p of players) {
          aiControl(p, dt);
          stepPlayer(p, dt);
        }
        separatePlayers();
        tryTackles();
        const goalEvent = stepBall(dt);
        if (goalEvent === EVENT_GOAL_HOME || goalEvent === EVENT_GOAL_AWAY) {
          placeFormation(state.kickoffTeam);
        }
        tryPickup();
      }
      return events;
    }

    if (state.phase === PHASE_GOAL) {
      state.phaseT -= dt;
      const damp = Math.exp(-5 * dt);
      for (const p of players) {
        p.vx *= damp;
        p.vy *= damp;
        stepPlayer(p, dt);
      }
      if (state.phaseT <= 0) kickoff(1 - state.lastScorer);
      return events;
    }

    // PHASE_PLAY
    if (state.phaseT > 0) {
      state.phaseT -= dt; // brief kickoff pause
      return events;
    }
    state.clock -= dt;
    if (ball.owner) state.possession[ball.owner.team] += dt;

    // Auto-switch control to the home ball carrier, pass receiver nearing arrival, or nearest player.
    const controlled = players[state.controlledId];
    if (ball.owner && ball.owner.team === 0 && !ball.owner.gk && ball.owner !== controlled) {
      clearCharge(controlled);
      setControlled(ball.owner);
      state.switchT = 0.20;
    } else {
      state.switchT -= dt;
      if (state.switchT <= 0) {
        state.switchT = 0.22;
        if (!(ball.owner && ball.owner.team === 0)) {
          let want = nearestToBall(0);
          if (ball.passTo >= 0 && ball.passT > 0) {
            const target = players[ball.passTo];
            if (target && target.team === 0 && !target.gk && dist(target.x, target.y, ball.x, ball.y) < 190) {
              want = target;
            }
          }
          if (want && want !== controlled) {
            clearCharge(controlled);
            setControlled(want);
          }
        }
      }
    }

    updateTeamTactics(dt);

    const activeControlled = players[state.controlledId];
    for (const p of players) {
      if (p === activeControlled && p.team === 0 && !p.gk) {
        events |= stepHuman(p, input, dt);
      } else {
        events |= aiControl(p, dt);
      }
    }

    for (const p of players) stepPlayer(p, dt);
    separatePlayers();
    events |= tryTackles();
    const ballEvent = stepBall(dt);
    if (ballEvent === EVENT_GOAL_HOME || ballEvent === EVENT_GOAL_AWAY) {
      const team = ballEvent === EVENT_GOAL_HOME ? 0 : 1;
      goalScored(team);
      events |= ballEvent;
    } else {
      events |= ballEvent; // a save, or nothing
    }
    events |= tryPickup();

    // Ensure telegraph clears if the charging player no longer owns the ball.
    if (telegraph.active && (!ball.owner || ball.owner.id !== telegraph.playerId || !ball.owner.charging)) {
      telegraph.active = false;
      telegraph.playerId = -1;
      telegraph.team = -1;
      telegraph.power = 0;
      telegraph.curve = 0;
    }

    if (state.clock <= 0) {
      state.clock = 0;
      state.phase = PHASE_OVER;
      state.phaseT = 0;
      clearAllCharges();
      events |= EVENT_OVER | EVENT_WHISTLE;
    }
    return events;
  }

  function startMatch() {
    reset();
    kickoff(0);
  }

  reset();
  return { state, reset, startMatch, kickoff, step, setControlled, nearestToBall };
}

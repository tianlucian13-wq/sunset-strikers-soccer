// The match rules and state, with no drawing and no browser in it: the pitch,
// the ball, two teams of four, dribbling, passing, shooting, tackling, AI
// team-mates and opponents, goalkeepers, the clock and the score. step()
// advances one fixed step and returns what happened as bit flags, so the
// caller can react (sounds, banners) without the world knowing about them.

import {
  BALL, CENTRE, FIELD, FORMATION, GOAL, GOAL_CELEBRATION, KICKOFF_PAUSE,
  MATCH_SECONDS, PASS, PITCH, PLAYER, SHOOT, STEP, TEAMS,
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

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }
function angleTo(ax, ay, bx, by) { return Math.atan2(by - ay, bx - ax); }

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
      });
    }
  }

  const ball = { x: CENTRE.x, y: CENTRE.y, vx: 0, vy: 0, owner: null, kickCd: 0, passTo: -1, passT: 0, lastTouch: 0, gkCd: 0, shotT: 0 };
  const score = [0, 0];
  const stats = [
    { shots: 0, onTarget: 0, saves: 0 },
    { shots: 0, onTarget: 0, saves: 0 },
  ];
  const state = {
    players, ball, score, stats,
    clock: MATCH_SECONDS,
    phase: PHASE_TITLE,
    phaseT: 0,
    possession: [0, 0], // seconds each team has held the ball
    kickoffTeam: 0,
    lastScorer: -1,
    scorerName: '',
    controlledId: 2, // home forward starts on the ball
    switchT: 0,
  };

  function placeFormation(kickoffTeam) {
    for (const p of players) {
      const slot = FORMATION[p.id % 4];
      const attackRight = TEAMS[p.team].attacksRight;
      // x along the team's own attack direction, then mirrored for the away team.
      let fx = slot.x;
      if (!attackRight) fx = 1 - fx;
      // Kickoff: the kicking team's forward stands beside the ball.
      if (p.team === kickoffTeam && p.role === 'FW') {
        p.x = CENTRE.x + (attackRight ? -26 : 26);
        p.y = CENTRE.y + 14;
      } else if (p.team !== kickoffTeam && p.role === 'FW') {
        p.x = CENTRE.x + (attackRight ? 150 : -150);
        p.y = CENTRE.y - 40;
      } else {
        p.x = PITCH.x + fx * PITCH.width;
        p.y = PITCH.y + slot.y * PITCH.height;
      }
      p.vx = 0; p.vy = 0;
      p.facing = attackRight ? 0 : Math.PI;
      p.tackleCd = p.team === kickoffTeam ? 0 : 1.2; // kickoff grace: no instant steal
      p.stumble = 0; p.gkHold = 0; p.celebrate = 0;
    }
    ball.x = CENTRE.x; ball.y = CENTRE.y; ball.vx = 0; ball.vy = 0;
    ball.owner = players[kickoffTeam * 4 + 3]; // kicking team's forward
    ball.kickCd = 0.4; ball.passTo = -1; ball.passT = 0;
    ball.lastTouch = kickoffTeam;
    state.kickoffTeam = kickoffTeam;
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


  function shootBall(shooter, tx, ty, power) {
    const a = angleTo(shooter.x, shooter.y, tx, ty);
    const speed = SHOOT.baseSpeed + SHOOT.powerSpeed * clamp(power, 0, 1);
    ball.owner = null;
    ball.vx = Math.cos(a) * speed;
    ball.vy = Math.sin(a) * speed;
    ball.kickCd = BALL.kickCooldown;
    ball.passTo = -1; ball.passT = 0;
    ball.lastTouch = shooter.team;
    ball.shotT = 0.15; // the keeper's reaction time to a struck ball
    stats[shooter.team].shots += 1;
    const goal = attackedGoal(shooter.team);
    const dGoal = dist(tx, ty, goal.x, goal.y);
    if (dGoal < 90) stats[shooter.team].onTarget += 1;
    return EVENT_SHOT | EVENT_KICK;
  }

  function passBall(passer, tx, ty) {
    const a = angleTo(passer.x, passer.y, tx, ty);
    // Short passes are soft, long passes are firm: the ball should arrive
    // catchable, not rocket past the receiver.
    const d = dist(passer.x, passer.y, tx, ty);
    const speed = clamp(d * 2.0, 300, 520);
    ball.owner = null;
    ball.vx = Math.cos(a) * speed;
    ball.vy = Math.sin(a) * speed;
    ball.kickCd = BALL.kickCooldown;
    ball.lastTouch = passer.team;
    return EVENT_PASS | EVENT_KICK;
  }

  /** Best team-mate to pass to: prefer the input direction, then openness. */
  function bestPassTarget(passer, dirX, dirY) {
    let best = null; let bestScore = -Infinity;
    for (const p of players) {
      if (p.team !== passer.team || p === passer) continue;
      const d = dist(passer.x, passer.y, p.x, p.y);
      if (d > PASS.maxRange) continue;
      const a = angleTo(passer.x, passer.y, p.x, p.y);
      const align = Math.cos(a) * dirX + Math.sin(a) * dirY;
      // Prefer moving the ball forward, toward the goal we attack.
      const fwd = TEAMS[passer.team].attacksRight ? Math.cos(a) : -Math.cos(a);
      let nearestOpp = Infinity;
      for (const o of players) {
        if (o.team === passer.team) continue;
        nearestOpp = Math.min(nearestOpp, dist(p.x, p.y, o.x, o.y));
      }
      const s = align * 2 + fwd * 0.8 - d / 400 + Math.min(nearestOpp, 200) / 100 + (p.role === 'FW' ? 0.35 : 0);
      if (s > bestScore) { bestScore = s; best = p; }
    }
    return best;
  }

  function nearestOpponent(p, range) {
    let best = null; let bestD = range;
    for (const o of players) {
      if (o.team === p.team) continue;
      const d = dist(p.x, p.y, o.x, o.y);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  }

  function movePlayer(p, tx, ty, speedMul, dt) {
    const a = angleTo(p.x, p.y, tx, ty);
    const d = dist(p.x, p.y, tx, ty);
    const speed = p.speed * speedMul * (d < 24 ? d / 24 : 1);
    const tvx = Math.cos(a) * speed;
    const tvy = Math.sin(a) * speed;
    const k = Math.min(1, PLAYER.accel * dt);
    p.vx += (tvx - p.vx) * k;
    p.vy += (tvy - p.vy) * k;
    if (Math.hypot(p.vx, p.vy) > 30) p.facing = Math.atan2(p.vy, p.vx);
  }

  function stepPlayer(p, dt) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.x = clamp(p.x, PITCH.x - GOAL.depth, PITCH.x + PITCH.width + GOAL.depth);
    // Goalkeepers stay near their own goal; outfielders stay on the pitch.
    if (p.gk) {
      const g = defendedGoal(p.team);
      p.x = clamp(p.x, Math.min(g.x - 26, g.x + 26), Math.max(g.x - 26, g.x + 26));
      p.y = clamp(p.y, CENTRE.y - GOAL.mouth / 2 - 46, CENTRE.y + GOAL.mouth / 2 + 46);
    } else {
      p.x = clamp(p.x, PITCH.x + 6, PITCH.x + PITCH.width - 6);
      p.y = clamp(p.y, PITCH.y + 6, PITCH.y + PITCH.height - 6);
    }
    if (p.tackleCd > 0) p.tackleCd -= dt;
    if (p.stumble > 0) p.stumble -= dt;
    if (p.aiShootCd > 0) p.aiShootCd -= dt;
    if (p.aiPassCd > 0) p.aiPassCd -= dt;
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

  /** One AI brain for a non-controlled player. Returns event flags. */
  function aiControl(p, dt) {
    let events = 0;
    const myGoal = defendedGoal(p.team);
    const theirGoal = attackedGoal(p.team);
    const ballOwner = ball.owner;
    const weHaveIt = ballOwner !== null && ballOwner.team === p.team;
    const theyHaveIt = ballOwner !== null && ballOwner.team !== p.team;
    const attackRight = TEAMS[p.team].attacksRight;

    // Formation anchor, shifted toward the ball: the team shape follows play.
    const slot = FORMATION[p.id % 4];
    let fx = slot.x;
    if (!attackRight) fx = 1 - fx;
    const anchorX = PITCH.x + fx * PITCH.width + (ball.x - CENTRE.x) * 0.22;
    const anchorY = PITCH.y + slot.y * PITCH.height + (ball.y - CENTRE.y) * 0.18;
    p.hx = anchorX; p.hy = anchorY;

    if (p.gk) {
      // Stay on the line, track the ball; rush out when it comes close.
      const dBall = dist(p.x, p.y, ball.x, ball.y);
      const ballComing = (p.team === 0 && ball.vx < -60) || (p.team === 1 && ball.vx > 60);
      if (ball.owner === p) {
        p.gkHold -= dt;
        if (p.gkHold <= 0) {
          const target = bestPassTarget(p, attackRight ? 1 : -1, 0) ?? players[p.team * 4 + 2];
          events |= passBall(p, target.x + target.vx * 0.25, target.y + target.vy * 0.25);
        }
        return events;
      }
      if (dBall < 150 && ballComing) {
        movePlayer(p, ball.x, ball.y, 1.15, dt);
      } else {
        // Track the ball along the line, but a fast close-range shot beats
        // the keeper's reactions: slow the tracking when the ball is flying in.
        // The keeper shades toward the ball rather than mirroring it, so a
        // well-placed shot into the corner still beats them.
        const gx = myGoal.x + (attackRight ? 16 : -16);
        const gy = clamp(
          CENTRE.y + (ball.y - CENTRE.y) * 0.65,
          CENTRE.y - GOAL.mouth / 2 - 20,
          CENTRE.y + GOAL.mouth / 2 + 20,
        );
        const ballSpeed = Math.hypot(ball.vx, ball.vy);
        const closing = dist(ball.x, ball.y, myGoal.x, myGoal.y);
        const reaction = ballSpeed > 700 && closing < 280 ? 0.6 : 1.05;
        movePlayer(p, gx, gy, reaction, dt);
      }
      return events;
    }

    if (ballOwner === p) {
      // I have the ball: shoot when in range (even under pressure — a
      // pressured carrier shoots from further out), pass when pressed,
      // otherwise drive at goal.
      const dGoal = dist(p.x, p.y, theirGoal.x, theirGoal.y);
      const presser = nearestOpponent(p, 58);
      const shootRange = presser ? 420 : 350;
      const shootProb = presser ? 4.0 : 2.6;
      if (dGoal < shootRange && p.aiShootCd <= 0 && random() < dt * shootProb) {
        p.aiShootCd = 1.4;
        const aimY = theirGoal.y + (random() - 0.5) * (GOAL.mouth - 36);
        const power = clamp(1.15 - dGoal / 700, 0.45, 1);
        events |= shootBall(p, theirGoal.x, aimY, power);
        return events;
      }
      if (presser && p.aiPassCd <= 0) {
        const target = bestPassTarget(p, Math.cos(p.facing), Math.sin(p.facing));
        if (target && random() < 0.8) {
          p.aiPassCd = 1.1;
          ball.passTo = target.id; ball.passT = PASS.receiveWindow;
          events |= passBall(p, target.x + target.vx * 0.3, target.y + target.vy * 0.3);
          return events;
        }
      }
      // Dribble: toward goal, veering away from the nearest opponent.
      const opp = nearestOpponent(p, 90);
      let tx = theirGoal.x; let ty = theirGoal.y + (p.y - CENTRE.y) * 0.25;
      if (opp) {
        const away = angleTo(opp.x, opp.y, p.x, p.y);
        tx = p.x + Math.cos(away) * 60 + (attackRight ? 60 : -60);
        ty = p.y + Math.sin(away) * 60;
      }
      movePlayer(p, tx, ty, 1.0, dt);
      return events;
    }

    if (weHaveIt) {
      // Support: the team-mate nearest the carrier closes in to offer a
      // short pass; the forward makes a run; the rest hold a lane.
      const carrier = ballOwner;
      const dCarrier = dist(p.x, p.y, carrier.x, carrier.y);
      const nearestMate = players
        .filter((q) => q.team === p.team && !q.gk && q !== carrier)
        .sort((a, b) => dist(a.x, a.y, carrier.x, carrier.y) - dist(b.x, b.y, carrier.x, carrier.y))[0];
      if (nearestMate === p) {
        const dir = attackRight ? 1 : -1;
        const side = p.id % 2 === 0 ? -1 : 1;
        movePlayer(p, carrier.x + dir * 120, carrier.y + side * 95, 1.05, dt);
        return events;
      }
      const ahead = attackRight ? 130 : -130;
      const runX = p.role === 'FW' ? ball.x + ahead * 1.4 : anchorX + ahead * 0.4;
      const runY = p.role === 'FW'
        ? clamp(ball.y + (p.id % 2 === 0 ? -90 : 90), PITCH.y + 40, PITCH.y + PITCH.height - 40)
        : anchorY;
      movePlayer(p, runX, runY, 0.92, dt);
      return events;
    }

    if (theyHaveIt) {
      // Defend: the nearest presses, the second cuts the lane to goal,
      // the rest stay goal-side.
      const rank = players
        .filter((q) => q.team === p.team && !q.gk)
        .map((q) => ({ q, d: dist(q.x, q.y, ball.x, ball.y) }))
        .sort((a, b) => a.d - b.d);
      const pressing = rank[0]?.q === p;
      const containing = rank[1]?.q === p;
      if (pressing) {
        // Close down at a sprint: a carrier who can simply outrun every
        // marker dribbles forever, so the presser is faster than the ball.
        const lead = 0.18;
        movePlayer(p, ball.x + ball.vx * lead, ball.y + ball.vy * lead, 1.12, dt);
      } else if (containing) {
        const mx = (ball.x + myGoal.x) / 2;
        const my = (ball.y + myGoal.y) / 2;
        movePlayer(p, mx, my, 0.95, dt);
      } else {
        const gx = anchorX + (attackRight ? -70 : 70) * 0.4;
        movePlayer(p, gx, anchorY, 0.9, dt);
      }
      return events;
    }

    // Loose ball: the pass receiver runs to where the pass will arrive,
    // the nearest chases, the rest hold shape.
    const nearest = nearestToBall(p.team);
    if (ball.passTo === p.id && ball.passT > 0) {
      // Run to where the pass will arrive; once close, go straight at the
      // ball — chasing the intercept point alone overshoots a slowing ball.
      const dBall = dist(p.x, p.y, ball.x, ball.y);
      if (dBall < 70) {
        movePlayer(p, ball.x, ball.y, 1.1, dt);
      } else {
        const tx = clamp(ball.x + ball.vx * 0.55, PITCH.x + 10, PITCH.x + PITCH.width - 10);
        const ty = clamp(ball.y + ball.vy * 0.55, PITCH.y + 10, PITCH.y + PITCH.height - 10);
        movePlayer(p, tx, ty, 1.1, dt);
      }
    } else if (nearest === p) {
      movePlayer(p, ball.x + ball.vx * 0.3, ball.y + ball.vy * 0.3, 1.05, dt);
    } else {
      movePlayer(p, anchorX, anchorY, 0.9, dt);
    }
    return events;
  }

  function tryTackles() {
    let events = 0;
    const carrier = ball.owner;
    if (!carrier || carrier.stumble > 0) return events;
    for (const o of players) {
      if (o.team === carrier.team || o.tackleCd > 0 || o.stumble > 0) continue;
      if (dist(o.x, o.y, carrier.x, carrier.y) < PLAYER.tackleRadius) {
        o.tackleCd = PLAYER.tackleCooldown;
        if (random() < PLAYER.stealChance) {
          // Ball pops loose; the tackler gets a head start on it.
          const a = angleTo(carrier.x, carrier.y, o.x, o.y) + (random() - 0.5) * 0.9;
          ball.owner = null;
          ball.vx = Math.cos(a) * 240;
          ball.vy = Math.sin(a) * 240;
          ball.kickCd = 0.22;
          ball.passTo = -1; ball.passT = 0;
          carrier.stumble = PLAYER.stumbleTime;
          events |= EVENT_STEAL;
        } else {
          o.stumble = PLAYER.stumbleTime;
        }
        break;
      }
    }
    return events;
  }

  function tryPickup() {
    if (ball.owner || ball.kickCd > 0) return;
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > BALL.pickupSpeed) return;
    // A pass reserves the ball for its target for a short window.
    let candidates = players;
    if (ball.passTo >= 0 && ball.passT > 0) {
      candidates = players.filter((p) => p.id === ball.passTo);
    }
    for (const p of candidates) {
      if (p.stumble > 0) continue;
      if (dist(p.x, p.y, ball.x, ball.y) < BALL.pickupRadius + BALL.radius) {
        // Goalkeeper catch: a slow ball on target is smothered.
        if (p.gk) {
          const g = defendedGoal(p.team);
          const towardGoal = (p.team === 0 && ball.vx < 0) || (p.team === 1 && ball.vx > 0);
          if (towardGoal && speed > 200) {
            stats[p.team].saves += 1;
            ball.owner = p;
            ball.vx = 0; ball.vy = 0;
            p.gkHold = 0.9;
            return;
          }
        }
        ball.owner = p;
        ball.vx = 0; ball.vy = 0;
        ball.lastTouch = p.team;
        return;
      }
    }
  }

  function stepBall(dt) {
    if (ball.owner) {
      const o = ball.owner;
      ball.x = o.x + Math.cos(o.facing) * (PLAYER.radius + BALL.dribbleGap);
      ball.y = o.y + Math.sin(o.facing) * (PLAYER.radius + BALL.dribbleGap);
      ball.x = clamp(ball.x, PITCH.x + 4, PITCH.x + PITCH.width - 4);
      ball.y = clamp(ball.y, PITCH.y + 4, PITCH.y + PITCH.height - 4);
      ball.vx = o.vx; ball.vy = o.vy;
      return 0;
    }
    if (ball.kickCd > 0) ball.kickCd -= dt;
    if (ball.passT > 0) ball.passT -= dt;
    if (ball.shotT > 0) ball.shotT -= dt;
    const damp = Math.exp(-BALL.friction * dt);
    ball.vx *= damp; ball.vy *= damp;
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed < BALL.stopSpeed) { ball.vx = 0; ball.vy = 0; }
    const sp = Math.hypot(ball.vx, ball.vy);
    if (sp > BALL.maxSpeed) { ball.vx *= BALL.maxSpeed / sp; ball.vy *= BALL.maxSpeed / sp; }
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // Boards: bounce off the top/bottom and the sides outside the goal mouth.
    if (ball.y < PITCH.y + BALL.radius) { ball.y = PITCH.y + BALL.radius; ball.vy = Math.abs(ball.vy) * 0.82; }
    if (ball.y > PITCH.y + PITCH.height - BALL.radius) { ball.y = PITCH.y + PITCH.height - BALL.radius; ball.vy = -Math.abs(ball.vy) * 0.82; }
    const inMouth = Math.abs(ball.y - CENTRE.y) < GOAL.mouth / 2 - 2;
    if (!inMouth) {
      if (ball.x < PITCH.x + BALL.radius) { ball.x = PITCH.x + BALL.radius; ball.vx = Math.abs(ball.vx) * 0.82; }
      if (ball.x > PITCH.x + PITCH.width - BALL.radius) { ball.x = PITCH.x + PITCH.width - BALL.radius; ball.vx = -Math.abs(ball.vx) * 0.82; }
    }

    // Goalkeeper block: a ball flying at the keeper is smothered when slow
    // and parried when fast — goals need a real opening, not a straight shot.
    // A struck ball beats the keeper's reactions for a moment: no block
    // while shotT runs, unless the ball is slow enough to smother.
    if (ball.gkCd > 0) ball.gkCd -= dt;
    else {
      for (const gk of players) {
        if (!gk.gk) continue;
        const towardGoal = (gk.team === 0 && ball.vx < -40) || (gk.team === 1 && ball.vx > 40);
        if (!towardGoal) continue;
        const spd = Math.hypot(ball.vx, ball.vy);
        if (ball.shotT > 0 && spd >= 430) continue;
        if (dist(ball.x, ball.y, gk.x, gk.y) < PLAYER.radius + BALL.radius) {
          const onTarget = Math.abs(ball.y - CENTRE.y) < GOAL.mouth / 2;
          ball.gkCd = 0.3;
          if (onTarget) stats[gk.team].saves += 1;
          if (spd < 430) {
            ball.owner = gk; ball.vx = 0; ball.vy = 0; gk.gkHold = 0.9;
            return EVENT_SAVE;
          }
          // Parry it hard and wide, up the pitch — a soft parry back to the
          // shooter's feet is a rebound goal, not a save.
          ball.vx = -ball.vx * 0.7;
          ball.vy += (random() < 0.5 ? -1 : 1) * (260 + random() * 220);
          ball.x = gk.x + (gk.team === 0 ? 58 : -58);
          return EVENT_SAVE;
        }
      }
    }

    // Goals: the ball crossed the goal line inside the mouth. The line, not
    // the back of the net, decides — a diagonal shot is still inside the
    // mouth where it crosses, even if it drifts wide by the net's back.
    if (ball.x <= PITCH.x && inMouth) return EVENT_GOAL_AWAY;
    if (ball.x >= PITCH.x + PITCH.width && inMouth) return EVENT_GOAL_HOME;
    if (ball.x < PITCH.x - GOAL.depth) { ball.x = PITCH.x - GOAL.depth; ball.vx = Math.abs(ball.vx) * 0.3; }
    if (ball.x > PITCH.x + PITCH.width + GOAL.depth) { ball.x = PITCH.x + PITCH.width + GOAL.depth; ball.vx = -Math.abs(ball.vx) * 0.3; }
    return 0;
  }

  function goalScored(team) {
    score[team] += 1;
    state.lastScorer = team;
    const scorer = ball.lastTouch === team ? 'clinical finish' : 'a scrappy one';
    state.scorerName = scorer;
    state.phase = PHASE_GOAL;
    state.phaseT = GOAL_CELEBRATION;
    for (const p of players) {
      if (p.team === team) p.celebrate = GOAL_CELEBRATION;
    }
    ball.owner = null;
    ball.vx = 0; ball.vy = 0;
  }

  /**
   * One fixed step. `input` drives the controlled player:
   * {mx, my} move direction, {shoot} edge-triggered shot, {shootPower 0..1},
   * {pass} edge-triggered pass, {sprint}, {aimX, aimY} mouse target or null.
   */
  function step(dt, input) {
    let events = 0;
    if (state.phase === PHASE_OVER || state.phase === PHASE_TITLE) {
      // The title screen plays a harmless kickabout behind the panel.
      if (state.phase === PHASE_TITLE) {
        for (const p of players) {
          if (p.gk) continue;
          aiControl(p, dt);
          stepPlayer(p, dt);
        }
        const goalEvent = stepBall(dt);
        // A kickabout goal just restarts the kickabout.
        if (goalEvent === EVENT_GOAL_HOME || goalEvent === EVENT_GOAL_AWAY) {
          placeFormation(state.kickoffTeam);
        }
        tryPickup();
      }
      return events;
    }

    if (state.phase === PHASE_GOAL) {
      state.phaseT -= dt;
      for (const p of players) stepPlayer(p, dt);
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

    const controlled = players[state.controlledId];
    // Auto-switch control to the home player nearest the ball.
    state.switchT -= dt;
    if (state.switchT <= 0) {
      state.switchT = 0.25;
      const want = ball.owner && ball.owner.team === 0
        ? ball.owner
        : nearestToBall(0);
      if (want && want !== controlled && !(ball.owner && ball.owner.team === 0)) {
        setControlled(want);
      } else if (ball.owner && ball.owner.team === 0 && ball.owner !== controlled) {
        setControlled(ball.owner);
      }
    }

    for (const p of players) {
      if (p === players[state.controlledId] && p.team === 0 && !p.gk) {
        // Human control.
        const sprint = input.sprint ? PLAYER.sprintMultiplier : 1;
        const carrier = ball.owner === p;
        const speedMul = sprint * (carrier ? PLAYER.carrierMultiplier : 1);
        if (p.stumble > 0) {
          p.vx *= 0.9; p.vy *= 0.9;
        } else if (input.mx !== 0 || input.my !== 0) {
          const len = Math.hypot(input.mx, input.my);
          const nx = input.mx / len; const ny = input.my / len;
          const speed = p.speed * speedMul;
          const k = Math.min(1, PLAYER.accel * dt);
          p.vx += (nx * speed - p.vx) * k;
          p.vy += (ny * speed - p.vy) * k;
          p.facing = Math.atan2(ny, nx);
        } else {
          const k = Math.min(1, PLAYER.accel * dt);
          p.vx += (0 - p.vx) * k;
          p.vy += (0 - p.vy) * k;
        }
        if (ball.owner === p) {
          if (input.shoot) {
            const tx = input.aimX ?? (p.x + Math.cos(p.facing) * 300);
            const ty = input.aimY ?? (p.y + Math.sin(p.facing) * 300);
            events |= shootBall(p, tx, ty, input.shootPower ?? 0.8);
          } else if (input.pass) {
            const dirX = input.mx !== 0 || input.my !== 0
              ? input.mx / Math.hypot(input.mx, input.my) : Math.cos(p.facing);
            const dirY = input.mx !== 0 || input.my !== 0
              ? input.my / Math.hypot(input.mx, input.my) : Math.sin(p.facing);
            const target = bestPassTarget(p, dirX, dirY);
            if (target) {
              ball.passTo = target.id; ball.passT = PASS.receiveWindow;
              events |= passBall(p, target.x + target.vx * 0.3, target.y + target.vy * 0.3);
            }
          }
        }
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
    tryPickup();

    if (state.clock <= 0) {
      state.clock = 0;
      state.phase = PHASE_OVER;
      state.phaseT = 0;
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

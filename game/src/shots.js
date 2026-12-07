// The screenshot scenes behind ?shot=start|play|goal|end. Each one plays the
// real rules forward from a fresh world for a fixed script, steered by a
// simple autopilot (chase the ball, dribble at goal, shoot in range), so the
// frame is what a real match looks like and the same seed always gives the
// same frame.

import { CENTRE, PITCH, STEP } from './config.js';
import { attackedGoal } from './world.js';
import {
  EVENT_GOAL_AWAY, EVENT_GOAL_HOME, EVENT_OVER, PHASE_OVER, PHASE_PLAY,
} from './world.js';
import { SCREEN_GOAL, SCREEN_OVER, SCREEN_PLAY, SCREEN_TITLE } from './render.js';

const START_SECONDS = 4;
const PLAY_SECONDS = 14;
const GOAL_LIMIT_SECONDS = 150;
const MATCH_LIMIT_SECONDS = 300;

/** Autopilot input for the human side: chase, dribble, shoot in range.
 *  Deliberately human-like — no sprint, shoots only from close range, aims
 *  near (not into) the corners — so staged matches look like real games.
 *  `weak` plays like a tired Sunday-league player: half pace, no finishing,
 *  so the staged full-time scene is a loss, not a rout. */
function autopilot(state, weak = false) {
  const me = state.players[state.controlledId];
  const ball = state.ball;
  const goal = attackedGoal(0);
  const input = { mx: 0, my: 0, shoot: false, shootPower: 0.85, pass: false, sprint: false, aimX: null, aimY: null };
  if (ball.owner === me) {
    const dGoal = Math.hypot(me.x - goal.x, me.y - goal.y);
    if (!weak && dGoal < 200) {
      input.shoot = true;
      input.aimX = goal.x;
      input.aimY = goal.y + (me.y > CENTRE.y ? -30 : 30);
      return input;
    }
    if (weak && dGoal < 120) {
      // A tame shot straight at the keeper.
      input.shoot = true;
      input.shootPower = 0.5;
      input.aimX = goal.x;
      input.aimY = goal.y;
      return input;
    }
    input.mx = goal.x - me.x;
    input.my = (goal.y + (me.y - CENTRE.y) * 0.3) - me.y;
  } else if (ball.owner && ball.owner.team === 0) {
    // A team-mate has it: push up in support.
    input.mx = goal.x - me.x;
    input.my = ball.y - me.y;
  } else {
    input.mx = ball.x + ball.vx * 0.15 - me.x;
    input.my = ball.y + ball.vy * 0.15 - me.y;
  }
  const len = Math.hypot(input.mx, input.my) || 1;
  input.mx /= len;
  input.my /= len;
  if (weak) { input.mx *= 0.45; input.my *= 0.45; }
  return input;
}

function simulate(world, seconds, untilGoal, weak = false) {
  const steps = Math.floor(seconds / STEP);
  for (let i = 0; i < steps; i += 1) {
    const events = world.step(STEP, autopilot(world.state, weak));
    if (untilGoal && (events & (EVENT_GOAL_HOME | EVENT_GOAL_AWAY))) return true;
    if (events & EVENT_OVER) return false;
    if (world.state.phase === PHASE_OVER) return false;
  }
  return false;
}

/**
 * Set `world` to the named scene (start, play, goal or end; any other name is
 * start) and return the screen to draw over it and the best score to show.
 */
export function stageShot(name, world) {
  if (name !== 'play' && name !== 'goal' && name !== 'end') {
    world.reset();
    for (let i = 0; i < START_SECONDS / STEP; i += 1) world.step(STEP, { mx: 0, my: 0 });
    return { screen: SCREEN_TITLE, best: 0 };
  }
  if (name === 'play') {
    world.startMatch();
    simulate(world, PLAY_SECONDS, false);
    return { screen: SCREEN_PLAY, best: 2 };
  }
  if (name === 'goal') {
    world.startMatch();
    simulate(world, GOAL_LIMIT_SECONDS, true);
    // Let the celebration run a little so the banner is up.
    for (let i = 0; i < 0.8 / STEP; i += 1) world.step(STEP, { mx: 0, my: 0 });
    return { screen: SCREEN_GOAL, best: 2 };
  }
  // end: play a whole match out with a weak home side, so full time is a
  // believable loss rather than a rout.
  world.startMatch();
  simulate(world, MATCH_LIMIT_SECONDS, false, true);
  return { screen: world.state.phase === PHASE_OVER ? SCREEN_OVER : SCREEN_PLAY, best: 3 };
}

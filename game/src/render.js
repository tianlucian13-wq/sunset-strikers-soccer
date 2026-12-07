// Drawing only: the world's state and the current screen in, pixels out.
// The 1280x720 playfield is scaled to fit the window and centred. Canvas
// shapes and text only — no images, no network. Every procedural element
// (skyline, crowd, clouds, goal bursts, trails) is deterministic from seeded
// RNG and simulation/phase time so identical ?shot=&seed= scenes match exactly.

import {
  BALL, CENTRE, FIELD, FONT, GOAL, GOAL_CELEBRATION, MATCH_SECONDS,
  PALETTE, PITCH, PLAYER, TEAMS,
} from './config.js';
import { createRandom } from './random.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_GOAL = 'goal';
export const SCREEN_OVER = 'over';

const TAU = Math.PI * 2;
const SUN_X = 215;
const SUN_Y = 40;
const HORIZON_Y = 45;

const CROWD_COLOURS = [
  '#ffd166', '#ef5d48', '#4a90e2', '#f7ede2',
  '#ff9f68', '#90d890', '#c78df5', '#f4a261',
];
const BOARDS = [
  'SUNSET STRIKERS', 'MAKE.FUN CUP', 'HARBOUR FOXES',
  'STREET SOCCER', 'SUNSET STRIKERS', 'MAKE.FUN CUP',
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function clockText(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function chargeColour(charge) {
  if (charge > 0.85) return '#ff4233';
  if (charge > 0.52) return '#ff8c38';
  return '#ffd54f';
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Sun shadow direction vector from the low upper-left sun toward lower-right. */
function shadowDirAt(x) {
  const lx = (x - SUN_X) * 0.00038 + 0.80;
  const ly = 0.48;
  const len = Math.hypot(lx, ly) || 1;
  return { x: lx / len, y: ly / len };
}

export function createRenderer(canvas) {
  const context = canvas.getContext('2d');
  const view = { scale: 1, x: 0, y: 0 };

  // Dynamic visual-only state (trails, shot/save shakes, external confetti).
  const trail = [];
  const externalConfetti = [];
  const saveRings = [];
  let prevSimTime = -1;
  let prevShots = -1;
  let prevSaves = -1;
  let prevBounces = 0;
  let impactShakeT = 0;
  let impactShakeDur = 0.2;
  let impactShakeMag = 0;
  let impactShakeSeed = 1;
  let burstCounter = 0;
  let lastGoalKey = '';
  let goalBurstColour = TEAMS[0].colour;

  // --- Static seeded scenery data (computed once, 100% deterministic) ---

  // 1. Drifting layered clouds across the upper sunset sky.
  const clouds = [];
  {
    const rng = createRandom(41);
    for (let i = 0; i < 10; i += 1) {
      const puffs = [];
      const count = 3 + Math.floor(rng() * 3);
      for (let k = 0; k < count; k += 1) {
        puffs.push({
          ox: (k - (count - 1) * 0.5) * (16 + rng() * 14),
          oy: (rng() - 0.5) * 6,
          rx: 18 + rng() * 24,
          ry: 5 + rng() * 5.5,
        });
      }
      clouds.push({
        baseX: (i / 10) * (FIELD.width + 220) - 80 + (rng() - 0.5) * 60,
        y: 9 + rng() * 23,
        speed: 4.5 + rng() * 6.5,
        alpha: 0.28 + rng() * 0.26,
        puffs,
      });
    }
  }

  // 2. Distant coastal/street skyline silhouette along the top horizon.
  const skyline = [];
  {
    const rng = createRandom(109);
    let x = 0;
    while (x < FIELD.width) {
      const w = 18 + rng() * 38;
      // Leave a natural scenic dip around the sun so the sun sits proudly open.
      const nearSun = Math.abs(x + w * 0.5 - SUN_X) < 76;
      const h = nearSun ? 4 + rng() * 6 : 8 + rng() * 18;
      const roof = rng() < 0.25 ? 'gable' : rng() < 0.16 ? 'crane' : 'flat';
      const windows = [];
      if (h > 13 && roof === 'flat') {
        const cols = Math.floor((w - 6) / 7);
        for (let c = 0; c < cols; c += 1) {
          if (rng() < 0.45) {
            windows.push({ ox: 4 + c * 7, oy: 4 + Math.floor(rng() * 2) * 5 });
          }
        }
      }
      skyline.push({ x, w, h, roof, windows });
      x += w + 2 + rng() * 9;
    }
  }

  // 3. Spectators placed cleanly in the left/right terraces and far lower corners
  //    (kept clear of goal net pockets and the bottom controls hint strip).
  const crowd = [];
  {
    const rng = createRandom(7);
    const goalTop = CENTRE.y - GOAL.mouth / 2 - 12;
    const goalBot = CENTRE.y + GOAL.mouth / 2 + 12;

    const addFan = (x, y) => {
      crowd.push({
        x,
        y,
        c: CROWD_COLOURS[Math.floor(rng() * CROWD_COLOURS.length)],
        r: 2.3 + rng() * 2.1,
        phase: rng() * TAU,
      });
    };

    // Left and right sideline terraces (two tiers, clear of goal nets).
    for (let i = 0; i < 240; i += 1) {
      const right = i % 2 === 1;
      const x = right
        ? FIELD.width - 42 + rng() * 36
        : 6 + rng() * 36;
      const y = PITCH.y + 4 + rng() * (PITCH.height - 8);
      if (y > goalTop && y < goalBot) {
        // Only place fans behind the deep end of the net, never inside the net box.
        if (!right && x > 14) continue;
        if (right && x < FIELD.width - 14) continue;
      }
      addFan(x, y);
    }

    // Far bottom-left and bottom-right terrace corners (clear of bottom hint bar).
    for (let i = 0; i < 64; i += 1) {
      const right = i % 2 === 1;
      const x = right
        ? FIELD.width - 138 + rng() * 126
        : 12 + rng() * 126;
      const y = FIELD.height - 34 + rng() * 26;
      addFan(x, y);
    }
  }

  // 4. Deterministic goal-celebration particle templates (zero per-frame RNG).
  const goalSparks = [];
  const goalConfetti = [];
  {
    const rng = createRandom(303);
    // Goal-mouth sparks & streamers erupting out from the scored net.
    for (let i = 0; i < 64; i += 1) {
      const spread = (rng() - 0.5) * 2.15;
      const speed = 135 + rng() * 340;
      goalSparks.push({
        angle: spread,
        speed,
        upBias: -75 - rng() * 135,
        size: 3 + rng() * 4.5,
        kind: i % 3 === 0 ? 'star' : 'spark',
        rot0: rng() * TAU,
        vr: (rng() - 0.5) * 14,
        life: 0.75 + rng() * 0.95,
        colourSlot: i % 4,
      });
    }
    // Stadium side-cannon confetti & fluttering ribbons framing the pitch.
    for (let i = 0; i < 120; i += 1) {
      const side = i % 2 === 0 ? -1 : 1; // left or right cannon
      const baseAngle = side < 0 ? (-0.92 + rng() * 0.65) : (-Math.PI + 0.27 + rng() * 0.65);
      const speed = 260 + rng() * 440;
      goalConfetti.push({
        side,
        yOff: (rng() - 0.5) * 90,
        vx: Math.cos(baseAngle) * speed,
        vy: Math.sin(baseAngle) * speed - 60,
        drag: 1.05 + rng() * 0.75,
        gravity: 210 + rng() * 130,
        swayAmp: 12 + rng() * 22,
        swayFreq: 3.5 + rng() * 4.5,
        swayPhase: rng() * TAU,
        w: 6 + rng() * 5,
        h: 3.5 + rng() * 3.5,
        rot0: rng() * TAU,
        vr: (rng() - 0.5) * 11,
        life: 1.35 + rng() * 0.65,
        colourSlot: i % 5,
      });
    }
  }

  // 5. Cached logical-space gradients (1280x720 coordinates never change).
  const skyGrad = context.createLinearGradient(0, 0, 0, HORIZON_Y + 6);
  skyGrad.addColorStop(0.00, '#18122b');
  skyGrad.addColorStop(0.28, '#4e2249');
  skyGrad.addColorStop(0.58, '#b34244');
  skyGrad.addColorStop(0.82, '#ec7c3a');
  skyGrad.addColorStop(1.00, '#ffc764');

  const backdropGrad = context.createLinearGradient(0, 0, 0, FIELD.height);
  backdropGrad.addColorStop(0.0, '#1a1228');
  backdropGrad.addColorStop(0.5, '#171722');
  backdropGrad.addColorStop(1.0, '#101218');

  const sunBloomGrad = context.createRadialGradient(SUN_X, PITCH.y, 12, SUN_X, PITCH.y, 330);
  sunBloomGrad.addColorStop(0.00, 'rgba(255, 226, 146, 0.24)');
  sunBloomGrad.addColorStop(0.28, 'rgba(255, 184, 96, 0.14)');
  sunBloomGrad.addColorStop(0.62, 'rgba(242, 118, 62, 0.06)');
  sunBloomGrad.addColorStop(1.00, 'rgba(242, 118, 62, 0.0)');

  const sunCoreGrad = context.createRadialGradient(SUN_X, SUN_Y - 2, 2, SUN_X, SUN_Y, 26);
  sunCoreGrad.addColorStop(0.00, '#fffce6');
  sunCoreGrad.addColorStop(0.55, '#ffd770');
  sunCoreGrad.addColorStop(0.88, '#ff9842');
  sunCoreGrad.addColorStop(1.00, 'rgba(255, 130, 56, 0)');

  const horizonHazeGrad = context.createLinearGradient(0, HORIZON_Y - 14, 0, PITCH.y + 150);
  horizonHazeGrad.addColorStop(0.00, 'rgba(255, 196, 112, 0.24)');
  horizonHazeGrad.addColorStop(0.22, 'rgba(255, 152, 84, 0.13)');
  horizonHazeGrad.addColorStop(0.60, 'rgba(255, 132, 76, 0.04)');
  horizonHazeGrad.addColorStop(1.00, 'rgba(255, 132, 76, 0.0)');

  const pitchSunWashGrad = context.createLinearGradient(
    PITCH.x, PITCH.y,
    PITCH.x + PITCH.width, PITCH.y + PITCH.height
  );
  pitchSunWashGrad.addColorStop(0.00, 'rgba(255, 198, 105, 0.15)');
  pitchSunWashGrad.addColorStop(0.45, 'rgba(255, 168, 88, 0.04)');
  pitchSunWashGrad.addColorStop(0.78, 'rgba(30, 18, 48, 0.04)');
  pitchSunWashGrad.addColorStop(1.00, 'rgba(20, 12, 38, 0.16)');

  const vignetteGrad = context.createRadialGradient(
    CENTRE.x, CENTRE.y, FIELD.width * 0.30,
    CENTRE.x, CENTRE.y, FIELD.width * 0.64
  );
  vignetteGrad.addColorStop(0.0, 'rgba(18, 8, 28, 0.0)');
  vignetteGrad.addColorStop(1.0, 'rgba(18, 8, 28, 0.34)');

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * ratio);
    const height = Math.round(window.innerHeight * ratio);
    canvas.width = width;
    canvas.height = height;
    view.scale = Math.min(width / FIELD.width, height / FIELD.height);
    view.x = (width - FIELD.width * view.scale) / 2;
    view.y = (height - FIELD.height * view.scale) / 2;
  }

  const fonts = new Map();
  function setFont(size, weight = '') {
    const key = `${weight}|${size}`;
    if (!fonts.has(key)) fonts.set(key, `${weight} ${size}px ${FONT}`.trim());
    context.font = fonts.get(key);
  }

  function text(value, x, y, size, color, align = 'left', weight = '') {
    setFont(size, weight);
    context.fillStyle = color;
    context.textAlign = align;
    context.fillText(value, x, y);
  }

  function strokedText(value, x, y, size, fill, stroke, strokeW, align = 'center', weight = '800') {
    setFont(size, weight);
    context.textAlign = align;
    context.lineJoin = 'round';
    context.lineWidth = strokeW;
    context.strokeStyle = stroke;
    context.strokeText(value, x, y);
    context.fillStyle = fill;
    context.fillText(value, x, y);
  }

  /** Deterministic animation clock driven by world simulation/phase time. */
  function getAnimTime(state) {
    if (typeof state.simTime === 'number') return state.simTime;
    const base = Math.max(0, MATCH_SECONDS - (state.clock ?? MATCH_SECONDS));
    const goalPart = state.phase === 'goal'
      ? Math.max(0, GOAL_CELEBRATION - (state.phaseT ?? 0))
      : 0;
    return base + goalPart;
  }

  /** Update visual-only trackers (ball trail, shot/save shakes) on sim advances. */
  function syncVisualTrackers(state, animTime) {
    const simDt = prevSimTime >= 0 ? Math.max(0, animTime - prevSimTime) : 0;
    const isFresh = prevSimTime < 0 || animTime < prevSimTime - 0.5;
    if (isFresh) {
      trail.length = 0;
      saveRings.length = 0;
      impactShakeT = 0;
      prevShots = (state.stats?.[0]?.shots ?? 0) + (state.stats?.[1]?.shots ?? 0);
      prevSaves = (state.stats?.[0]?.saves ?? 0) + (state.stats?.[1]?.saves ?? 0);
      prevBounces = state.ball?.wallBounces ?? 0;
      prevSimTime = animTime;
    }

    const totalShots = (state.stats?.[0]?.shots ?? 0) + (state.stats?.[1]?.shots ?? 0);
    const totalSaves = (state.stats?.[0]?.saves ?? 0) + (state.stats?.[1]?.saves ?? 0);
    const bounces = state.ball?.wallBounces ?? 0;

    if (simDt > 0) {
      // Decay active impact shakes deterministically with simDt.
      if (impactShakeT > 0) impactShakeT = Math.max(0, impactShakeT - simDt);

      // Decay save highlight rings.
      for (let i = saveRings.length - 1; i >= 0; i -= 1) {
        saveRings[i].age += simDt;
        if (saveRings[i].age >= saveRings[i].dur) saveRings.splice(i, 1);
      }

      // Trigger subtle screen shake on powerful shots.
      if (totalShots > prevShots) {
        const power = state.ball?.shotPower ?? 0;
        const speed = Math.hypot(state.ball?.vx ?? 0, state.ball?.vy ?? 0);
        const eff = Math.max(power, clamp((speed - 520) / 420, 0, 1));
        if (eff >= 0.58) {
          const mag = lerp(2.2, 6.2, clamp((eff - 0.58) / 0.42, 0, 1));
          if (mag >= impactShakeMag * (impactShakeT / Math.max(impactShakeDur, 0.01))) {
            impactShakeMag = mag;
            impactShakeDur = 0.18 + eff * 0.08;
            impactShakeT = impactShakeDur;
            impactShakeSeed = totalShots * 19 + 3;
          }
        }
      }

      // Trigger crisp micro-shake + spark ring on goalkeeper saves.
      if (totalSaves > prevSaves) {
        impactShakeMag = Math.max(impactShakeMag, 3.6);
        impactShakeDur = 0.16;
        impactShakeT = impactShakeDur;
        impactShakeSeed = totalSaves * 31 + 7;
        saveRings.push({
          x: state.ball.x,
          y: state.ball.y,
          age: 0,
          dur: 0.36,
          colour: '#ffe082',
        });
      }

      // Tiny thump on hard board/post ricochet.
      if (bounces > prevBounces && !state.ball.owner) {
        const spd = Math.hypot(state.ball.vx, state.ball.vy);
        if (spd > 420) {
          const mag = clamp((spd - 420) / 360, 0.3, 1) * 2.4;
          if (impactShakeT <= 0.04) {
            impactShakeMag = mag;
            impactShakeDur = 0.11;
            impactShakeT = impactShakeDur;
            impactShakeSeed = bounces * 13 + 5;
          }
        }
      }

      // Maintain curved ball trail during live flight.
      const ball = state.ball;
      const speed = Math.hypot(ball.vx, ball.vy);
      if (ball.owner || state.phase === 'goal' || speed < 70) {
        // Smoothly taper off existing trail instead of hard-popping.
        if (trail.length > 0) trail.splice(0, Math.min(trail.length, 2));
      } else {
        const last = trail[trail.length - 1];
        const jump = last ? Math.hypot(ball.x - last.x, ball.y - last.y) : 0;
        if (jump > 130) trail.length = 0;
        if (!last || jump >= 3) {
          trail.push({
            x: ball.x,
            y: ball.y,
            spin: ball.spin ?? 0,
            speed,
            shotPower: ball.shotPower ?? 0,
            passType: ball.passType ?? 'none',
          });
          if (trail.length > 20) trail.shift();
        }
      }

      // Advance external confetti (only used outside PHASE_GOAL).
      for (let i = externalConfetti.length - 1; i >= 0; i -= 1) {
        const c = externalConfetti[i];
        c.life -= simDt;
        if (c.life <= 0) { externalConfetti.splice(i, 1); continue; }
        c.vy += 300 * simDt;
        c.x += c.vx * simDt;
        c.y += c.vy * simDt;
        c.rot += c.vr * simDt;
      }

      prevShots = totalShots;
      prevSaves = totalSaves;
      prevBounces = bounces;
      prevSimTime = animTime;
    }

    // Track goal scorer colour for deterministic goal bursts.
    if (state.phase === 'goal' && state.lastScorer >= 0) {
      const key = `${state.score[0]}-${state.score[1]}-${state.lastScorer}`;
      if (key !== lastGoalKey) {
        lastGoalKey = key;
        goalBurstColour = TEAMS[state.lastScorer]?.colour ?? PALETTE.gold;
      }
    }
  }

  /** Compute deterministic camera shake & subtle slow-mo goal zoom. */
  function computeCamera(state, animTime) {
    let sx = 0;
    let sy = 0;
    let zoom = 1;

    // Goal impact shake + subtle dramatic slow-mo zoom feel via phaseT.
    if (state.phase === 'goal') {
      const elapsed = clamp(GOAL_CELEBRATION - (state.phaseT ?? 0), 0, GOAL_CELEBRATION);
      if (elapsed < 0.46) {
        const u = 1 - elapsed / 0.46;
        const amp = 9.5 * u * u;
        sx += Math.sin(elapsed * 78 + 0.4) * amp;
        sy += Math.cos(elapsed * 64 + 1.2) * amp * 0.72;
      }
      // Subtle smooth zoom-in punch during goal celebration, easing back before kickoff.
      const zoomIn = smoothstep(0, 0.24, elapsed);
      const zoomOut = 1 - smoothstep(1.35, GOAL_CELEBRATION, elapsed);
      zoom = 1 + 0.024 * zoomIn * zoomOut;
    }

    // Decaying shot/save/post shake during live play.
    if (impactShakeT > 0 && impactShakeDur > 0) {
      const u = clamp(impactShakeT / impactShakeDur, 0, 1);
      const amp = impactShakeMag * u * u;
      const t = animTime * 92 + impactShakeSeed;
      sx += Math.sin(t) * amp;
      sy += Math.cos(t * 0.83 + 1.7) * amp * 0.78;
    }

    return { sx, sy, zoom };
  }

  /** Layered sunset sky, drifting clouds, low sun with bloom, horizon skyline & haze. */
  function drawSunsetSky(animTime) {
    // 1. Deep twilight base fill behind arena perimeter.
    context.fillStyle = backdropGrad;
    context.fillRect(0, 0, FIELD.width, FIELD.height);

    // 2. Layered sunset gradient sky strip along the top horizon.
    context.fillStyle = skyGrad;
    context.fillRect(0, 0, FIELD.width, HORIZON_Y + 4);

    // 3. Soft warm haze bands near the horizon.
    context.fillStyle = 'rgba(255, 224, 148, 0.28)';
    context.fillRect(0, HORIZON_Y - 7, FIELD.width, 6);
    context.fillStyle = 'rgba(255, 178, 102, 0.22)';
    context.fillRect(0, HORIZON_Y - 15, FIELD.width, 7);
    context.fillStyle = 'rgba(242, 116, 82, 0.15)';
    context.fillRect(0, HORIZON_Y - 25, FIELD.width, 8);

    // 4. Low sun glow + crisp solar disc clipped cleanly to the horizon.
    context.save();
    context.beginPath();
    context.rect(0, 0, FIELD.width, HORIZON_Y + 2);
    context.clip();

    // Solar corona behind clouds.
    const corona = context.createRadialGradient(SUN_X, SUN_Y, 4, SUN_X, SUN_Y, 125);
    corona.addColorStop(0.0, 'rgba(255, 245, 195, 0.85)');
    corona.addColorStop(0.32, 'rgba(255, 192, 95, 0.45)');
    corona.addColorStop(0.70, 'rgba(244, 114, 62, 0.16)');
    corona.addColorStop(1.0, 'rgba(244, 114, 62, 0.0)');
    context.fillStyle = corona;
    context.fillRect(SUN_X - 130, 0, 260, HORIZON_Y + 4);

    // Solar disc.
    context.fillStyle = sunCoreGrad;
    context.beginPath();
    context.arc(SUN_X, SUN_Y, 24, 0, TAU);
    context.fill();

    // Subtle animated drifting clouds (driven by animTime).
    const span = FIELD.width + 260;
    for (const c of clouds) {
      const cx = ((c.baseX + animTime * c.speed) % span + span) % span - 130;
      const sunProximity = clamp(1 - Math.abs(cx - SUN_X) / 440, 0, 1);
      // Warm sunlit under-rim.
      context.fillStyle = sunProximity > 0.35
        ? `rgba(255, 216, 138, ${c.alpha * 1.05})`
        : `rgba(255, 166, 118, ${c.alpha * 0.85})`;
      for (const p of c.puffs) {
        context.beginPath();
        context.ellipse(cx + p.ox, c.y + p.oy + 2.2, p.rx, p.ry * 0.82, 0, 0, TAU);
        context.fill();
      }
      // Dusky rose-lavender upper cloud body.
      context.fillStyle = `rgba(94, 46, 86, ${c.alpha * 0.72})`;
      for (const p of c.puffs) {
        context.beginPath();
        context.ellipse(cx + p.ox, c.y + p.oy, p.rx * 0.96, p.ry * 0.76, 0, 0, TAU);
        context.fill();
      }
    }

    // Distant coastal harbour / street skyline silhouette along horizon.
    context.fillStyle = '#24142c';
    for (const b of skyline) {
      const topY = HORIZON_Y - b.h;
      context.fillRect(b.x, topY, b.w, b.h + 4);
      if (b.roof === 'gable') {
        context.beginPath();
        context.moveTo(b.x - 1, topY);
        context.lineTo(b.x + b.w * 0.5, topY - 6);
        context.lineTo(b.x + b.w + 1, topY);
        context.closePath();
        context.fill();
      } else if (b.roof === 'crane') {
        // Harbour crane silhouette hint.
        context.strokeStyle = '#2a1833';
        context.lineWidth = 1.6;
        context.beginPath();
        context.moveTo(b.x + b.w * 0.4, topY);
        context.lineTo(b.x + b.w * 0.4, topY - 12);
        context.lineTo(b.x + b.w * 0.4 + 22, topY - 16);
        context.stroke();
      }
      if (b.windows.length > 0) {
        context.fillStyle = 'rgba(255, 206, 116, 0.55)';
        for (const win of b.windows) {
          context.fillRect(b.x + win.ox, topY + win.oy, 3, 2.5);
        }
        context.fillStyle = '#24142c';
      }
    }

    // Floodlight towers flanking the street court.
    for (const fx of [96, FIELD.width - 96]) {
      context.strokeStyle = '#2d1c36';
      context.lineWidth = 2.4;
      context.beginPath();
      context.moveTo(fx, HORIZON_Y + 2);
      context.lineTo(fx, 14);
      context.stroke();
      context.fillStyle = '#3a2644';
      context.fillRect(fx - 9, 10, 18, 5);
      // Warm stadium lamp bulbs.
      context.fillStyle = '#fff1b8';
      context.fillRect(fx - 7, 11.5, 4, 2.5);
      context.fillRect(fx - 2, 11.5, 4, 2.5);
      context.fillRect(fx + 3, 11.5, 4, 2.5);
      const lampGlow = context.createRadialGradient(fx, 13, 1, fx, 13, 22);
      lampGlow.addColorStop(0, 'rgba(255, 228, 152, 0.45)');
      lampGlow.addColorStop(1, 'rgba(255, 228, 152, 0)');
      context.fillStyle = lampGlow;
      context.beginPath();
      context.arc(fx, 13, 22, 0, TAU);
      context.fill();
    }

    // Bright horizon glint line.
    context.fillStyle = 'rgba(255, 222, 145, 0.42)';
    context.fillRect(0, HORIZON_Y - 1, FIELD.width, 2);
    context.restore();
  }

  /** Sideline terraces, cheering fans, and crisp perimeter boards. */
  function drawStands(state, animTime) {
    // Left & right twilight spectator terraces.
    context.fillStyle = '#1b1526';
    context.fillRect(0, HORIZON_Y, PITCH.x - 2, FIELD.height - HORIZON_Y);
    context.fillRect(PITCH.x + PITCH.width + 2, HORIZON_Y, FIELD.width - (PITCH.x + PITCH.width + 2), FIELD.height - HORIZON_Y);

    // Bottom twilight foreground apron.
    context.fillStyle = '#161221';
    context.fillRect(0, PITCH.y + PITCH.height + 2, FIELD.width, FIELD.height - (PITCH.y + PITCH.height + 2));

    // Subtle concrete terrace step lines on left and right sides.
    context.strokeStyle = 'rgba(255, 198, 132, 0.08)';
    context.lineWidth = 1;
    for (const sx of [14, 28, FIELD.width - 14, FIELD.width - 28]) {
      context.beginPath();
      context.moveTo(sx, PITCH.y);
      context.lineTo(sx, PITCH.y + PITCH.height);
      context.stroke();
    }

    // Spectators (bob joyfully during goal celebrations!).
    const cheering = state.phase === 'goal';
    for (const fan of crowd) {
      const hop = cheering ? Math.abs(Math.sin(animTime * 11 + fan.phase)) * -3.2 : 0;
      // Soft dark seat base.
      context.fillStyle = 'rgba(8, 6, 14, 0.55)';
      context.beginPath();
      context.arc(fan.x + 1, fan.y + 1.4, fan.r + 0.5, 0, TAU);
      context.fill();
      // Fan head/jersey dot.
      context.fillStyle = fan.c;
      context.globalAlpha = 0.86;
      context.beginPath();
      context.arc(fan.x, fan.y + hop, fan.r, 0, TAU);
      context.fill();
    }
    context.globalAlpha = 1;

    // Perimeter advertising boards (cleanly framed at top y:46..62 and bottom y:659..676).
    const topBoardY = HORIZON_Y + 1;
    const topBoardH = PITCH.y - topBoardY - 2; // 16px tall, zero overlap with HUD
    const botBoardY = PITCH.y + PITCH.height + 3;
    const botBoardH = 17;
    const segW = PITCH.width / 6;

    for (let i = 0; i < 6; i += 1) {
      const bx = PITCH.x + i * segW;
      const even = i % 2 === 0;
      const fillTop = even ? '#1c3b34' : '#7b3222';
      const fillBot = even ? '#6b2c20' : '#1b3630';

      // Top board.
      context.fillStyle = fillTop;
      context.fillRect(bx + 1.5, topBoardY, segW - 3, topBoardH);
      context.fillStyle = 'rgba(255, 212, 140, 0.25)';
      context.fillRect(bx + 1.5, topBoardY, segW - 3, 1.5);
      context.textBaseline = 'middle';
      text(BOARDS[i], bx + segW * 0.5, topBoardY + topBoardH * 0.5 + 0.5, 11, '#ffebb8', 'center', '800');

      // Bottom board.
      context.fillStyle = fillBot;
      context.fillRect(bx + 1.5, botBoardY, segW - 3, botBoardH);
      context.fillStyle = 'rgba(255, 198, 128, 0.18)';
      context.fillRect(bx + 1.5, botBoardY, segW - 3, 1.5);
      text(BOARDS[(i + 3) % 6], bx + segW * 0.5, botBoardY + botBoardH * 0.5 + 0.5, 11, '#f7dfb0', 'center', '800');
    }
    context.textBaseline = 'alphabetic';
  }

  /** Golden-hour sunlit turf, crisp pitch lines, and animated goal nets. */
  function drawPitch(state, animTime) {
    // 1. Mowing stripes with rich warm-golden-hour emerald palette.
    const stripes = 12;
    const stripeW = PITCH.width / stripes;
    for (let i = 0; i < stripes; i += 1) {
      context.fillStyle = i % 2 === 0 ? '#3e9e42' : '#358e3b';
      context.fillRect(PITCH.x + i * stripeW, PITCH.y, stripeW + 1, PITCH.height);
    }

    // Subtle horizontal grass cross-cut texture bands.
    context.fillStyle = 'rgba(255, 232, 168, 0.028)';
    for (let row = 0; row < 8; row += 2) {
      context.fillRect(PITCH.x, PITCH.y + (row * PITCH.height) / 8, PITCH.width, PITCH.height / 8);
    }

    // Subtle sunlit golden-hour diagonal wash across the turf.
    context.fillStyle = pitchSunWashGrad;
    context.fillRect(PITCH.x, PITCH.y, PITCH.width, PITCH.height);

    // Soft warm haze spilling from the sunset horizon onto the top edge of the pitch.
    context.fillStyle = horizonHazeGrad;
    context.fillRect(PITCH.x, PITCH.y, PITCH.width, 150);

    // Subtle golden-hour sun pool & diagonal sunbeams clipped strictly to the turf
    // (keeps the perimeter boards crisp and legible).
    context.save();
    context.beginPath();
    context.rect(PITCH.x, PITCH.y, PITCH.width, PITCH.height);
    context.clip();
    context.fillStyle = sunBloomGrad;
    context.fillRect(PITCH.x, PITCH.y, SUN_X + 340, 340);

    // Delicate diagonal golden sunbeams fanning across the upper pitch.
    const beamOffsets = [
      { x0: 140, x1: 310, spread: 190, alpha: 0.055 },
      { x0: 210, x1: 420, spread: 260, alpha: 0.045 },
      { x0: 260, x1: 560, spread: 340, alpha: 0.032 },
    ];
    for (const b of beamOffsets) {
      const rayGrad = context.createLinearGradient(SUN_X, PITCH.y, SUN_X + b.spread, PITCH.y + 300);
      rayGrad.addColorStop(0, `rgba(255, 224, 140, ${b.alpha})`);
      rayGrad.addColorStop(1, 'rgba(255, 180, 90, 0)');
      context.fillStyle = rayGrad;
      context.beginPath();
      context.moveTo(b.x0, PITCH.y);
      context.lineTo(b.x1, PITCH.y);
      context.lineTo(b.x1 + b.spread, PITCH.y + 310);
      context.lineTo(b.x0 + b.spread * 0.72, PITCH.y + 310);
      context.closePath();
      context.fill();
    }
    context.restore();

    // Subtle worn goal-mouth & centre-spot turf accents.
    context.fillStyle = 'rgba(138, 116, 62, 0.14)';
    context.beginPath();
    context.ellipse(PITCH.x + 14, CENTRE.y, 18, 42, 0, 0, TAU);
    context.ellipse(PITCH.x + PITCH.width - 14, CENTRE.y, 18, 42, 0, 0, TAU);
    context.fill();

    // Subtle inner perimeter board shadows for physical depth.
    const topEdgeShadow = context.createLinearGradient(0, PITCH.y, 0, PITCH.y + 14);
    topEdgeShadow.addColorStop(0, 'rgba(10, 14, 18, 0.30)');
    topEdgeShadow.addColorStop(1, 'rgba(10, 14, 18, 0)');
    context.fillStyle = topEdgeShadow;
    context.fillRect(PITCH.x, PITCH.y, PITCH.width, 14);

    // 2. Pitch markings (chalk lines with subtle ground contrast).
    const paintLines = (strokeStyle, width, ox = 0, oy = 0) => {
      context.strokeStyle = strokeStyle;
      context.lineWidth = width;
      context.strokeRect(PITCH.x + ox, PITCH.y + oy, PITCH.width, PITCH.height);

      // Halfway line and centre circle.
      context.beginPath();
      context.moveTo(CENTRE.x + ox, PITCH.y + oy);
      context.lineTo(CENTRE.x + ox, PITCH.y + PITCH.height + oy);
      context.stroke();

      context.beginPath();
      context.arc(CENTRE.x + ox, CENTRE.y + oy, 74, 0, TAU);
      context.stroke();

      // Penalty boxes, 6-yard boxes, penalty arcs, and proper quarter-circle corners.
      for (const side of [0, 1]) {
        const x0 = side === 0 ? PITCH.x : PITCH.x + PITCH.width;
        const dir = side === 0 ? 1 : -1;
        context.strokeRect(Math.min(x0, x0 + dir * 150) + ox, CENTRE.y - 130 + oy, 150, 260);
        context.strokeRect(Math.min(x0, x0 + dir * 62) + ox, CENTRE.y - 74 + oy, 62, 148);
        context.beginPath();
        context.arc(
          x0 + dir * 150 + ox,
          CENTRE.y + oy,
          62,
          side === 0 ? -Math.PI / 3 : (Math.PI * 2) / 3,
          side === 0 ? Math.PI / 3 : (Math.PI * 4) / 3
        );
        context.stroke();
      }

      // Proper quarter-circle corner arcs strictly inside the pitch.
      const r = 16;
      const rx = PITCH.x + PITCH.width;
      const by = PITCH.y + PITCH.height;
      context.beginPath();
      context.arc(PITCH.x + ox, PITCH.y + oy, r, 0, Math.PI * 0.5);
      context.stroke();
      context.beginPath();
      context.arc(rx + ox, PITCH.y + oy, r, Math.PI * 0.5, Math.PI);
      context.stroke();
      context.beginPath();
      context.arc(rx + ox, by + oy, r, Math.PI, Math.PI * 1.5);
      context.stroke();
      context.beginPath();
      context.arc(PITCH.x + ox, by + oy, r, Math.PI * 1.5, TAU);
      context.stroke();
    };

    paintLines('rgba(10, 24, 14, 0.22)', 4.5, 1.2, 1.4);
    paintLines('rgba(255, 249, 236, 0.90)', 2.8, 0, 0);

    // Centre spot & penalty spots.
    context.fillStyle = 'rgba(255, 249, 236, 0.92)';
    for (const sx of [CENTRE.x, PITCH.x + 108, PITCH.x + PITCH.width - 108]) {
      context.beginPath();
      context.arc(sx, CENTRE.y, sx === CENTRE.x ? 4.2 : 3.2, 0, TAU);
      context.fill();
    }

    drawGoal(0, state, animTime);
    drawGoal(1, state, animTime);
  }

  /** Goal frame, long sunset post shadows, and reactive rippling net. */
  function drawGoal(side, state, animTime) {
    const x0 = side === 0 ? PITCH.x : PITCH.x + PITCH.width;
    const dir = side === 0 ? -1 : 1;
    const top = CENTRE.y - GOAL.mouth / 2;
    const bot = top + GOAL.mouth;
    const backX = x0 + dir * GOAL.depth;

    // Detect if this specific goal was just scored on for net ripple juice!
    // Home (team 0) attacks right (side 1); Away (team 1) attacks left (side 0).
    const scoredHere = state.phase === 'goal' &&
      ((side === 1 && state.lastScorer === 0) || (side === 0 && state.lastScorer === 1));
    const goalElapsed = scoredHere
      ? clamp(GOAL_CELEBRATION - (state.phaseT ?? 0), 0, GOAL_CELEBRATION)
      : 0;
    const rippleAmp = scoredHere ? Math.exp(-goalElapsed * 3.4) * 7.5 : 0;
    const impactY = scoredHere ? clamp(state.ball.y, top + 12, bot - 12) : CENTRE.y;

    // Long sunset shadows cast by the goalposts onto the pitch/terrace.
    const sdir = shadowDirAt(x0);
    context.strokeStyle = 'rgba(12, 16, 26, 0.28)';
    context.lineWidth = 6;
    context.lineCap = 'round';
    for (const py of [top, bot]) {
      context.beginPath();
      context.moveTo(x0, py);
      context.lineTo(x0 + sdir.x * 34, py + sdir.y * 34);
      context.stroke();
    }
    context.lineCap = 'butt';

    // Dark recessed net floor + subtle translucent pocket.
    context.fillStyle = 'rgba(12, 18, 22, 0.42)';
    context.fillRect(Math.min(x0, backX), top, GOAL.depth, GOAL.mouth);
    context.fillStyle = scoredHere
      ? `rgba(255, 224, 130, ${0.12 + 0.16 * Math.exp(-goalElapsed * 3.5)})`
      : 'rgba(255, 248, 232, 0.08)';
    context.fillRect(Math.min(x0, backX), top, GOAL.depth, GOAL.mouth);

    // Net mesh with dynamic ripple when a goal hits the back of the net.
    context.strokeStyle = 'rgba(255, 250, 240, 0.56)';
    context.lineWidth = 1;
    for (let gx = 6; gx <= GOAL.depth; gx += 7.5) {
      const depthFrac = gx / GOAL.depth;
      context.beginPath();
      for (let gy = 0; gy <= GOAL.mouth; gy += 11) {
        const y = top + gy;
        const distWeight = Math.exp(-Math.pow((y - impactY) / 42, 2));
        const wave = rippleAmp * depthFrac * distWeight * Math.sin(goalElapsed * 24 - gy * 0.12);
        const px = x0 + dir * (gx + Math.max(0, wave));
        if (gy === 0) context.moveTo(px, y);
        else context.lineTo(px, y);
      }
      context.stroke();
    }
    for (let gy = 0; gy <= GOAL.mouth; gy += 8.25) {
      const y = top + gy;
      const distWeight = Math.exp(-Math.pow((y - impactY) / 42, 2));
      const wave = rippleAmp * distWeight * Math.sin(goalElapsed * 24 - gy * 0.12);
      context.beginPath();
      context.moveTo(x0, y);
      context.quadraticCurveTo(
        x0 + dir * (GOAL.depth * 0.55 + Math.max(0, wave)),
        y + wave * 0.25,
        backX + dir * Math.max(0, wave * 0.6),
        y
      );
      context.stroke();
    }

    // Back frame stanchions.
    context.strokeStyle = 'rgba(225, 220, 215, 0.78)';
    context.lineWidth = 2.5;
    context.beginPath();
    context.moveTo(x0, top);
    context.lineTo(backX, top + 2);
    context.lineTo(backX, bot - 2);
    context.lineTo(x0, bot);
    context.stroke();

    // Crossbar & goal line posts.
    context.strokeStyle = '#fff9ee';
    context.lineWidth = GOAL.post;
    context.beginPath();
    context.moveTo(x0, top);
    context.lineTo(x0, bot);
    context.stroke();

    // Warm sunlit metallic post caps at both corners.
    for (const py of [top, bot]) {
      context.fillStyle = '#242933';
      context.beginPath();
      context.arc(x0, py, GOAL.post * 0.78, 0, TAU);
      context.fill();
      context.fillStyle = '#fffaf0';
      context.beginPath();
      context.arc(x0 - 0.6, py - 0.6, GOAL.post * 0.56, 0, TAU);
      context.fill();
    }

    // Brief golden goal-mouth impact shockwave right after scoring.
    if (scoredHere && goalElapsed < 0.6) {
      const u = goalElapsed / 0.6;
      const r = 14 + u * 115;
      const teamCol = TEAMS[state.lastScorer]?.colour ?? PALETTE.gold;
      context.save();
      context.strokeStyle = teamCol;
      context.globalAlpha = (1 - u) * 0.75;
      context.lineWidth = 6 * (1 - u) + 1.5;
      context.beginPath();
      context.arc(x0, impactY, r, 0, TAU);
      context.stroke();

      context.strokeStyle = '#fff2b2';
      context.globalAlpha = (1 - u) * 0.85;
      context.lineWidth = 3 * (1 - u) + 1;
      context.beginPath();
      context.arc(x0, impactY, r * 0.74, 0, TAU);
      context.stroke();
      context.restore();
    }
    void animTime;
  }

  /** Ground indicators: pass lead target ring, shot-charge telegraphs, and save rings. */
  function drawGroundEffects(state, ui, animTime) {
    const ball = state.ball;

    // 1. Lead / through-ball destination marker on the turf.
    if (!ball.owner && (ball.passT ?? 0) > 0 &&
        (ball.passType === 'through' || ball.passType === 'lead')) {
      const tx = ball.passTargetX;
      const ty = ball.passTargetY;
      if (typeof tx === 'number' && typeof ty === 'number') {
        const team = TEAMS[ball.lastTouch] ?? TEAMS[0];
        const pulse = 0.5 + 0.5 * Math.sin(animTime * 14);
        const isThrough = ball.passType === 'through';
        const r = (isThrough ? 18 : 14) + pulse * 4;

        context.save();
        // Faint dashed line from ball to arrival pocket.
        context.strokeStyle = isThrough ? 'rgba(255, 224, 122, 0.35)' : 'rgba(255, 255, 255, 0.22)';
        context.lineWidth = isThrough ? 2 : 1.5;
        context.setLineDash([6, 6]);
        context.beginPath();
        context.moveTo(ball.x, ball.y);
        context.lineTo(tx, ty);
        context.stroke();
        context.setLineDash([]);

        // Glowing target ring.
        context.strokeStyle = isThrough ? '#ffe07a' : team.light;
        context.globalAlpha = 0.55 + pulse * 0.25;
        context.lineWidth = isThrough ? 2.4 : 1.8;
        context.beginPath();
        context.arc(tx, ty, r, 0, TAU);
        context.stroke();

        // Inner dot.
        context.fillStyle = isThrough ? '#ffe07a' : team.light;
        context.globalAlpha = 0.45;
        context.beginPath();
        context.arc(tx, ty, 3.5, 0, TAU);
        context.fill();
        context.restore();
      }
    }

    // 2. Shot-charge telegraph rings & curved aim previews for any charging player.
    for (const p of state.players) {
      const worldCharge = p.charging ? clamp(p.shotCharge ?? 0, 0, 1) : 0;
      const humanCharge = (p.controlled && ui.charge > 0) ? clamp(ui.charge, 0, 1) : 0;
      const charge = Math.max(worldCharge, humanCharge);
      if (charge <= 0.01) continue;

      const col = chargeColour(charge);
      const buzz = charge > 0.85 ? Math.sin(animTime * 54) * 1.4 : 0;
      const ringR = PLAYER.radius + 8 + charge * 14 + buzz;

      context.save();

      // Aim wedge & curved trajectory preview.
      const hasAim = p.charging && typeof p.chargeAimX === 'number' && typeof p.chargeAimY === 'number' &&
        (p.chargeAimX !== 0 || p.chargeAimY !== 0);
      const aimAngle = hasAim
        ? Math.atan2(p.chargeAimY - p.y, p.chargeAimX - p.x)
        : p.facing;
      const curve = p.charging ? (p.chargeCurve ?? 0) : 0;
      const previewLen = 38 + charge * 64;

      const startX = p.x + Math.cos(aimAngle) * (PLAYER.radius + 6);
      const startY = p.y + Math.sin(aimAngle) * (PLAYER.radius + 6);
      const endX = p.x + Math.cos(aimAngle) * (PLAYER.radius + previewLen);
      const endY = p.y + Math.sin(aimAngle) * (PLAYER.radius + previewLen);
      const midX = (startX + endX) * 0.5 - Math.sin(aimAngle) * curve * 20;
      const midY = (startY + endY) * 0.5 + Math.cos(aimAngle) * curve * 20;

      context.strokeStyle = col;
      context.globalAlpha = 0.35 + charge * 0.45;
      context.lineWidth = 2.2 + charge * 1.6;
      context.setLineDash([7, 5]);
      context.beginPath();
      context.moveTo(startX, startY);
      context.quadraticCurveTo(midX, midY, endX, endY);
      context.stroke();
      context.setLineDash([]);

      // Arrowhead tip on the aim line.
      const tipAng = Math.atan2(endY - midY, endX - midX);
      context.fillStyle = col;
      context.globalAlpha = 0.55 + charge * 0.40;
      context.beginPath();
      context.moveTo(endX + Math.cos(tipAng) * 7, endY + Math.sin(tipAng) * 7);
      context.lineTo(endX + Math.cos(tipAng + 2.4) * 7, endY + Math.sin(tipAng + 2.4) * 7);
      context.lineTo(endX + Math.cos(tipAng - 2.4) * 7, endY + Math.sin(tipAng - 2.4) * 7);
      context.closePath();
      context.fill();

      // Growing glowing fill disk under the shooter.
      const glow = context.createRadialGradient(p.x, p.y, PLAYER.radius * 0.5, p.x, p.y, ringR + 8);
      glow.addColorStop(0, 'rgba(255, 220, 110, 0.05)');
      glow.addColorStop(0.75, charge > 0.85 ? 'rgba(255, 66, 51, 0.28)' : 'rgba(255, 198, 72, 0.22)');
      glow.addColorStop(1, 'rgba(255, 198, 72, 0)');
      context.fillStyle = glow;
      context.globalAlpha = 1;
      context.beginPath();
      context.arc(p.x, p.y, ringR + 8, 0, TAU);
      context.fill();

      // Subtle track ring.
      context.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      context.lineWidth = 4.5;
      context.beginPath();
      context.arc(p.x, p.y, ringR, 0, TAU);
      context.stroke();

      // Sweeping charge progress ring.
      context.strokeStyle = col;
      context.lineWidth = 3.2 + charge * 1.4;
      context.lineCap = 'round';
      context.beginPath();
      context.arc(p.x, p.y, ringR, -Math.PI * 0.5, -Math.PI * 0.5 + TAU * charge);
      context.stroke();

      // Outer pulse halo at high power.
      if (charge > 0.72) {
        context.strokeStyle = '#fff5cc';
        context.globalAlpha = (charge - 0.72) / 0.28 * 0.7;
        context.lineWidth = 1.6;
        context.beginPath();
        context.arc(p.x, p.y, ringR + 4.5, 0, TAU);
        context.stroke();
      }
      context.restore();
    }

    // 3. First-touch settle cushion rings.
    for (const p of state.players) {
      if ((p.settleT ?? 0) > 0.02) {
        const u = clamp(p.settleT / 0.16, 0, 1);
        context.save();
        context.strokeStyle = 'rgba(255, 245, 214, 0.45)';
        context.globalAlpha = u * 0.65;
        context.lineWidth = 1.8;
        context.beginPath();
        context.arc(ball.x, ball.y, BALL.radius + (1 - u) * 14, 0, TAU);
        context.stroke();
        context.restore();
      }
    }

    // 4. Goalkeeper save spark rings.
    for (const sr of saveRings) {
      const u = sr.age / sr.dur;
      context.save();
      context.strokeStyle = sr.colour;
      context.globalAlpha = (1 - u) * 0.85;
      context.lineWidth = 4 * (1 - u) + 1;
      context.beginPath();
      context.arc(sr.x, sr.y, 12 + u * 44, 0, TAU);
      context.stroke();
      context.restore();
    }
  }

  /** Long golden-hour player & ball shadows drawn together before entities. */
  function drawLongShadows(state, animTime) {
    // Player shadows.
    for (const p of state.players) {
      const bounce = p.celebrate > 0
        ? Math.abs(Math.sin(animTime * 10 + p.id * 1.3)) * 11
        : 0;
      const sdir = shadowDirAt(p.x);
      const isDiving = p.gk && (p.diveT ?? 0) > 0;
      const len = (isDiving ? 26 : 34) + bounce * 0.7;
      const tipX = p.x + sdir.x * len;
      const tipY = p.y + sdir.y * len;

      // Long soft tapered sunset shadow.
      const grad = context.createLinearGradient(p.x, p.y, tipX, tipY);
      grad.addColorStop(0.0, 'rgba(12, 16, 28, 0.34)');
      grad.addColorStop(0.65, 'rgba(12, 16, 28, 0.18)');
      grad.addColorStop(1.0, 'rgba(12, 16, 28, 0.0)');

      const perpX = -sdir.y;
      const perpY = sdir.x;
      const baseHalf = isDiving ? 13 : 14.5;
      const tipHalf = 8.5;

      context.fillStyle = grad;
      context.beginPath();
      context.moveTo(p.x + perpX * baseHalf, p.y + perpY * baseHalf);
      context.lineTo(tipX + perpX * tipHalf, tipY + perpY * tipHalf);
      context.arc(tipX, tipY, tipHalf, Math.atan2(perpY, perpX), Math.atan2(-perpY, -perpX), true);
      context.lineTo(p.x - perpX * baseHalf, p.y - perpY * baseHalf);
      context.closePath();
      context.fill();

      // Grounded contact ambient-occlusion shadow directly beneath feet.
      const contactScale = clamp(1 - bounce / 28, 0.62, 1);
      context.fillStyle = `rgba(8, 12, 20, ${0.34 * contactScale})`;
      context.beginPath();
      if (isDiving) {
        const diveAng = Math.atan2(p.diveVy ?? 0, p.diveVx ?? 1);
        context.ellipse(p.x + 2, p.y + 7, 22, 9, diveAng, 0, TAU);
      } else {
        context.ellipse(p.x + 2, p.y + 9, 15 * contactScale, 7 * contactScale, 0, 0, TAU);
      }
      context.fill();
    }

    // Ball shadow (long sunset shadow + subtle flight loft offset on rockets).
    const b = state.ball;
    const bSpeed = Math.hypot(b.vx, b.vy);
    const loft = (!b.owner && bSpeed > 320) ? clamp((bSpeed - 320) / 620, 0, 1) * 5.5 : 0;
    const bsdir = shadowDirAt(b.x);
    const bLen = 21 + loft * 1.4;
    const bTipX = b.x + bsdir.x * bLen;
    const bTipY = b.y + bsdir.y * bLen;

    const bGrad = context.createLinearGradient(b.x, b.y, bTipX, bTipY);
    bGrad.addColorStop(0.0, 'rgba(10, 14, 24, 0.34)');
    bGrad.addColorStop(1.0, 'rgba(10, 14, 24, 0.0)');

    context.fillStyle = bGrad;
    context.beginPath();
    context.ellipse(
      b.x + bsdir.x * (9 + loft * 0.6),
      b.y + bsdir.y * (9 + loft * 0.6) + 2,
      14 + loft * 0.5,
      6.5,
      Math.atan2(bsdir.y, bsdir.x),
      0,
      TAU
    );
    context.fill();

    context.fillStyle = 'rgba(8, 12, 20, 0.34)';
    context.beginPath();
    context.ellipse(b.x + 2 + loft * 0.6, b.y + 5 + loft * 0.7, 10 - loft * 0.2, 4.8, 0, 0, TAU);
    context.fill();
  }

  /** Build curved trail points (real history in play, or back-projected curve for staged shots). */
  function getBallTrailPoints(ball) {
    if (trail.length >= 2) return trail;
    const speed = Math.hypot(ball.vx, ball.vy);
    if (ball.owner || speed < 110) return null;

    // Analytically back-project the curved Magnus flight path so staged shots
    // show an accurate curving trail even on their very first rendered frame.
    const pts = [];
    let x = ball.x;
    let y = ball.y;
    let vx = ball.vx;
    let vy = ball.vy;
    let spin = ball.spin ?? 0;
    const stepDt = 0.013;
    const steps = clamp(Math.floor(speed / 55), 6, 15);

    pts.push({ x, y, spin, speed, shotPower: ball.shotPower ?? 0, passType: ball.passType ?? 'none' });
    for (let i = 0; i < steps; i += 1) {
      const spd = Math.hypot(vx, vy);
      if (Math.abs(spin) > 0.01 && spd > 12) {
        const speedFactor = clamp(spd / 540, 0, 1.35);
        const dTheta = -spin * speedFactor * stepDt;
        const c = Math.cos(dTheta);
        const s = Math.sin(dTheta);
        const nvx = vx * c - vy * s;
        const nvy = vx * s + vy * c;
        vx = nvx;
        vy = nvy;
        spin *= Math.exp(1.75 * stepDt);
      }
      // Slight inverse drag backwards in time.
      const invDrag = Math.exp(1.25 * stepDt);
      vx = clamp(vx * invDrag, -BALL.maxSpeed, BALL.maxSpeed);
      vy = clamp(vy * invDrag, -BALL.maxSpeed, BALL.maxSpeed);
      x -= vx * stepDt;
      y -= vy * stepDt;
      if (x < PITCH.x - 10 || x > PITCH.x + PITCH.width + 10 ||
          y < PITCH.y - 10 || y > PITCH.y + PITCH.height + 10) break;
      pts.unshift({
        x, y, spin, speed: spd,
        shotPower: ball.shotPower ?? 0,
        passType: ball.passType ?? 'none',
      });
    }
    return pts.length >= 2 ? pts : null;
  }

  /** Ball motion ribbon that curves with spin, plus lateral Magnus wake wisps. */
  function drawBallTrail(state, animTime) {
    const ball = state.ball;
    const pts = getBallTrailPoints(ball);
    if (!pts || pts.length < 2) return;

    const latest = pts[pts.length - 1];
    const speed = Math.hypot(ball.vx, ball.vy) || latest.speed;
    const intensity = clamp((speed - 95) / 560, 0, 1);
    if (intensity <= 0.03) return;

    const power = Math.max(ball.shotPower ?? 0, latest.shotPower ?? 0);
    const spin = ball.spin ?? latest.spin ?? 0;
    const absSpin = Math.abs(spin);
    const isThrough = ball.passType === 'through' || latest.passType === 'through';
    const isHotShot = power > 0.62 || speed > 580;

    // Colour theme: blazing sunset gold-orange on hot shots, crisp cyan-gold on through-balls, warm cream on passes.
    const outerRgb = isHotShot
      ? '255, 118, 52'
      : isThrough
        ? '110, 214, 255'
        : '255, 214, 128';
    const coreRgb = isHotShot
      ? '255, 240, 170'
      : isThrough
        ? '230, 250, 255'
        : '255, 250, 232';

    context.save();
    context.lineCap = 'round';
    context.lineJoin = 'round';

    // Segmented tapered glow + bright inner core.
    const n = pts.length;
    for (let i = 1; i < n; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      const frac = i / (n - 1);
      const ease = frac * frac;

      // Outer sunset glow ribbon.
      context.strokeStyle = `rgba(${outerRgb}, ${(0.44 * intensity * ease).toFixed(3)})`;
      context.lineWidth = (BALL.radius * 1.75) * frac * (0.72 + 0.35 * intensity);
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();

      // Bright core streak.
      context.strokeStyle = `rgba(${coreRgb}, ${(0.62 * intensity * ease).toFixed(3)})`;
      context.lineWidth = (BALL.radius * 0.85) * frac;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
    }

    // Lateral Magnus spin wisps curving along the outside of the bend.
    if (absSpin > 0.14 && speed > 140) {
      const spinStrength = clamp(absSpin / 1.1, 0, 1);
      const side = Math.sign(spin);
      for (const strand of [-1, 1]) {
        context.beginPath();
        let started = false;
        for (let i = Math.max(0, n - 12); i < n; i += 1) {
          const p = pts[i];
          const prev = pts[Math.max(0, i - 1)];
          const next = pts[Math.min(n - 1, i + 1)];
          const dx = next.x - prev.x;
          const dy = next.y - prev.y;
          const dl = Math.hypot(dx, dy) || 1;
          const nx = -dy / dl;
          const ny = dx / dl;
          const frac = i / (n - 1);
          const offset = (strand * 6.5 + side * (1 - frac) * 6) * (0.55 + 0.45 * spinStrength) +
            Math.sin(animTime * 22 + i * 0.9) * 1.2;
          const wx = p.x + nx * offset;
          const wy = p.y + ny * offset;
          if (!started) { context.moveTo(wx, wy); started = true; }
          else context.lineTo(wx, wy);
        }
        context.strokeStyle = strand === side
          ? `rgba(255, 232, 146, ${(0.52 * spinStrength * intensity).toFixed(3)})`
          : `rgba(255, 160, 96, ${(0.34 * spinStrength * intensity).toFixed(3)})`;
        context.lineWidth = 1.8 + spinStrength * 1.1;
        context.stroke();
      }
    }
    context.restore();
  }

  /** Rolling/spinning soccer ball with sunlit specular highlight. */
  function drawBall(ball, animTime) {
    const r = BALL.radius;
    const speed = Math.hypot(ball.vx, ball.vy);
    const spin = ball.spin ?? 0;
    const angle = ball.spinAngle ?? 0;

    // Subtle fiery/golden halo around rockets or spinning curlers.
    if (!ball.owner && (speed > 470 || Math.abs(spin) > 0.35)) {
      const heat = clamp(Math.max((speed - 470) / 420, Math.abs(spin) / 1.1), 0, 1);
      const aura = context.createRadialGradient(ball.x, ball.y, r * 0.6, ball.x, ball.y, r + 10);
      aura.addColorStop(0, `rgba(255, 212, 110, ${(0.42 * heat).toFixed(3)})`);
      aura.addColorStop(1, 'rgba(255, 120, 48, 0)');
      context.fillStyle = aura;
      context.beginPath();
      context.arc(ball.x, ball.y, r + 10, 0, TAU);
      context.fill();
    }

    // Subtle spinning motion arcs hugging the ball on heavy spin.
    if (!ball.owner && Math.abs(spin) > 0.22 && speed > 130) {
      const spinAmt = clamp(Math.abs(spin) / 1.1, 0, 1);
      const rot = animTime * spin * 9;
      context.save();
      context.strokeStyle = `rgba(255, 236, 168, ${(0.55 * spinAmt).toFixed(3)})`;
      context.lineWidth = 1.7;
      context.beginPath();
      context.arc(ball.x, ball.y, r + 3.2, rot, rot + 1.35);
      context.stroke();
      context.beginPath();
      context.arc(ball.x, ball.y, r + 3.2, rot + Math.PI, rot + Math.PI + 1.35);
      context.stroke();
      context.restore();
    }

    // Ball body with warm sunlit shading.
    const ballGrad = context.createRadialGradient(
      ball.x - 3.5, ball.y - 3.5, 1.5,
      ball.x + 1, ball.y + 1, r + 1
    );
    ballGrad.addColorStop(0.0, '#fffdf5');
    ballGrad.addColorStop(0.68, '#f1ede4');
    ballGrad.addColorStop(1.0, '#bfc4cc');

    context.fillStyle = ballGrad;
    context.beginPath();
    context.arc(ball.x, ball.y, r, 0, TAU);
    context.fill();

    // Rotating pentagon panels clipped to the ball sphere.
    context.save();
    context.beginPath();
    context.arc(ball.x, ball.y, r - 0.5, 0, TAU);
    context.clip();

    context.translate(ball.x, ball.y);
    context.rotate(angle);
    context.fillStyle = PALETTE.ballPatch;
    context.beginPath();
    context.arc(0, 0, 3.6, 0, TAU);
    context.fill();

    for (let k = 0; k < 5; k += 1) {
      const a = (k * TAU) / 5;
      context.beginPath();
      context.arc(Math.cos(a) * 9.3, Math.sin(a) * 9.3, 2.7, 0, TAU);
      context.fill();
    }
    context.restore();

    // Crisp rim outline + tiny sunlit glint.
    context.strokeStyle = 'rgba(40, 44, 54, 0.55)';
    context.lineWidth = 1.25;
    context.beginPath();
    context.arc(ball.x, ball.y, r, 0, TAU);
    context.stroke();

    context.fillStyle = 'rgba(255, 252, 232, 0.72)';
    context.beginPath();
    context.ellipse(ball.x - 3.6, ball.y - 3.8, 3.1, 1.8, -0.6, 0, TAU);
    context.fill();
  }

  /** Players with kit detail, goalkeeper dives, lunges, through-ball calls & celebrations. */
  function drawPlayers(state, animTime) {
    // Draw non-controlled players first so controlled player always reads cleanly on top.
    const ordered = [...state.players].sort((a, b) => (a.controlled ? 1 : 0) - (b.controlled ? 1 : 0));

    for (const p of ordered) {
      const team = TEAMS[p.team];
      const celebrating = p.celebrate > 0;
      const bounce = celebrating ? Math.abs(Math.sin(animTime * 10 + p.id * 1.3)) * -11 : 0;
      const y = p.y + bounce;
      const isDiving = p.gk && (p.diveT ?? 0) > 0;
      const isLunging = !p.gk && (p.lungeT ?? 0) > 0;

      // 1. Controlled player halo + YOU pill badge.
      if (p.controlled) {
        const pulse = 2.5 + Math.sin(animTime * 5.2) * 1.6;
        context.save();
        context.strokeStyle = 'rgba(255, 246, 214, 0.94)';
        context.lineWidth = 2.6;
        context.beginPath();
        context.arc(p.x, y, PLAYER.radius + 5.5 + pulse, 0, TAU);
        context.stroke();

        // Small directional triangle on the halo rim.
        const rimR = PLAYER.radius + 7 + pulse;
        const fx = p.x + Math.cos(p.facing) * rimR;
        const fy = y + Math.sin(p.facing) * rimR;
        context.fillStyle = '#fff5cc';
        context.beginPath();
        context.moveTo(fx + Math.cos(p.facing) * 6, fy + Math.sin(p.facing) * 6);
        context.lineTo(fx + Math.cos(p.facing + 2.3) * 4.5, fy + Math.sin(p.facing + 2.3) * 4.5);
        context.lineTo(fx + Math.cos(p.facing - 2.3) * 4.5, fy + Math.sin(p.facing - 2.3) * 4.5);
        context.closePath();
        context.fill();

        // Crisp dark-backed YOU label above player.
        const tagY = y - PLAYER.radius - 17;
        context.fillStyle = 'rgba(14, 10, 22, 0.78)';
        roundRect(context, p.x - 19, tagY - 9, 38, 16, 6);
        context.fill();
        context.strokeStyle = 'rgba(255, 232, 152, 0.65)';
        context.lineWidth = 1;
        context.stroke();
        context.textBaseline = 'middle';
        text('YOU', p.x, tagY - 0.5, 11, '#fff8de', 'center', '800');
        context.textBaseline = 'alphabetic';
        context.restore();
      }

      // 2. Teammate calling for a through-ball: subtle golden forward-run chevrons.
      if (p.callingForBall && !p.controlled && state.phase === 'play') {
        const callPulse = 0.5 + 0.5 * Math.sin(animTime * 12 + p.id);
        const runAng = (typeof p.runTargetX === 'number' && typeof p.runTargetY === 'number' &&
          Math.hypot(p.runTargetX - p.x, p.runTargetY - p.y) > 8)
          ? Math.atan2(p.runTargetY - p.y, p.runTargetX - p.x)
          : p.facing;
        context.save();
        context.strokeStyle = '#ffe173';
        context.globalAlpha = 0.45 + callPulse * 0.4;
        context.lineWidth = 2.2;
        context.lineCap = 'round';
        for (let k = 0; k < 2; k += 1) {
          const distAhead = PLAYER.radius + 9 + k * 7 + callPulse * 3;
          const cx = p.x + Math.cos(runAng) * distAhead;
          const cy = y + Math.sin(runAng) * distAhead;
          context.beginPath();
          context.moveTo(cx + Math.cos(runAng + 2.35) * 6, cy + Math.sin(runAng + 2.35) * 6);
          context.lineTo(cx, cy);
          context.lineTo(cx + Math.cos(runAng - 2.35) * 6, cy + Math.sin(runAng - 2.35) * 6);
          context.stroke();
        }
        context.restore();
      }

      // 3. Goal celebration aura ring under celebrating teammates.
      if (celebrating) {
        const ringPulse = 0.5 + 0.5 * Math.sin(animTime * 11 + p.id);
        context.save();
        context.strokeStyle = PALETTE.gold;
        context.globalAlpha = 0.35 + ringPulse * 0.45;
        context.lineWidth = 2.4;
        context.beginPath();
        context.arc(p.x, y, PLAYER.radius + 4 + ringPulse * 5, 0, TAU);
        context.stroke();
        context.restore();
      }

      // 4. Lunge tackle motion streaks.
      if (isLunging) {
        const lx = p.lungeDirX ?? Math.cos(p.facing);
        const ly = p.lungeDirY ?? Math.sin(p.facing);
        context.save();
        context.strokeStyle = 'rgba(255, 245, 214, 0.55)';
        context.lineWidth = 2;
        context.lineCap = 'round';
        for (const off of [-7, 0, 7]) {
          const px = p.x - lx * 12 - ly * off;
          const py = y - ly * 12 + lx * off;
          context.beginPath();
          context.moveTo(px, py);
          context.lineTo(px - lx * 16, py - ly * 16);
          context.stroke();
        }
        context.restore();
      }

      // 5. Player body (distinct outstretched dive pose for diving GKs!).
      const kitMain = p.gk ? (p.team === 0 ? '#f2be35' : '#9c4fd6') : team.colour;
      const kitDark = p.gk ? (p.team === 0 ? '#9c6e12' : '#562180') : team.dark;
      const kitLight = p.gk ? (p.team === 0 ? '#ffe799' : '#d6a6f7') : team.light;

      if (isDiving) {
        const diveAng = Math.atan2(p.diveVy ?? (p.diveDirY || 1), p.diveVx ?? (p.team === 0 ? 1 : -1));
        context.save();
        context.translate(p.x, y);
        context.rotate(diveAng);

        // Motion smear streaks behind the diving keeper.
        context.strokeStyle = 'rgba(255, 245, 210, 0.52)';
        context.lineWidth = 2.2;
        context.lineCap = 'round';
        for (const sy of [-8, 0, 8]) {
          context.beginPath();
          context.moveTo(-18, sy);
          context.lineTo(-34, sy);
          context.stroke();
        }

        // Stretched diving torso capsule.
        context.fillStyle = kitMain;
        context.beginPath();
        context.ellipse(0, 0, PLAYER.radius + 7, PLAYER.radius * 0.72, 0, 0, TAU);
        context.fill();
        context.strokeStyle = kitDark;
        context.lineWidth = 2.4;
        context.stroke();

        // Outstretched padded goalkeeper gloves reaching toward the ball!
        for (const gy of [-6.5, 6.5]) {
          context.fillStyle = '#fff9ec';
          context.strokeStyle = kitDark;
          context.lineWidth = 1.5;
          context.beginPath();
          context.ellipse(PLAYER.radius + 9, gy, 5.5, 3.8, 0, 0, TAU);
          context.fill();
          context.stroke();
        }

        // Shirt number upright on torso.
        context.rotate(-diveAng);
        context.textBaseline = 'middle';
        strokedText(String(p.num), 0, 0.5, 14, '#ffffff', 'rgba(12, 10, 20, 0.65)', 2.5, 'center', '800');
        context.textBaseline = 'alphabetic';
        context.restore();
      } else {
        context.save();
        context.translate(p.x, y);

        // Subtle lunge stretch along tackle vector.
        if (isLunging) {
          const lang = Math.atan2(p.lungeDirY ?? 0, p.lungeDirX ?? 1);
          context.rotate(lang);
          context.scale(1.16, 0.90);
          context.rotate(-lang);
        }

        // Raised celebration arms!
        if (celebrating) {
          const wave = Math.sin(animTime * 16 + p.id) * 0.25;
          context.strokeStyle = kitLight;
          context.lineWidth = 4.2;
          context.lineCap = 'round';
          for (const side of [-1, 1]) {
            const ang = -Math.PI * 0.5 + side * (0.72 + wave);
            context.beginPath();
            context.moveTo(Math.cos(ang) * (PLAYER.radius - 3), Math.sin(ang) * (PLAYER.radius - 3));
            context.lineTo(Math.cos(ang) * (PLAYER.radius + 8), Math.sin(ang) * (PLAYER.radius + 8));
            context.stroke();
          }
        }

        // Goalkeeper gloves (even while set on their line).
        if (p.gk) {
          const fa = p.facing;
          for (const side of [-0.55, 0.55]) {
            const gx = Math.cos(fa + side) * (PLAYER.radius + 1.5);
            const gy = Math.sin(fa + side) * (PLAYER.radius + 1.5);
            context.fillStyle = '#fff9ec';
            context.strokeStyle = kitDark;
            context.lineWidth = 1.4;
            context.beginPath();
            context.arc(gx, gy, 4.2, 0, TAU);
            context.fill();
            context.stroke();
          }
        }

        // Shaded jersey sphere (sunlit from upper-left).
        const bodyGrad = context.createRadialGradient(-5, -5, 2, 1, 2, PLAYER.radius + 2);
        bodyGrad.addColorStop(0.0, kitLight);
        bodyGrad.addColorStop(0.32, kitMain);
        bodyGrad.addColorStop(1.0, kitDark);

        context.fillStyle = bodyGrad;
        context.beginPath();
        context.arc(0, 0, PLAYER.radius, 0, TAU);
        context.fill();

        // Kit shoulder stripe accent oriented along facing direction.
        context.save();
        context.beginPath();
        context.arc(0, 0, PLAYER.radius - 1.2, 0, TAU);
        context.clip();
        context.rotate(p.facing);
        context.fillStyle = 'rgba(255, 255, 255, 0.22)';
        context.fillRect(-4, -PLAYER.radius, 8, 5.5);
        context.fillRect(-4, PLAYER.radius - 5.5, 8, 5.5);
        context.restore();

        // Crisp jersey outline.
        context.strokeStyle = kitDark;
        context.lineWidth = 2.4;
        context.beginPath();
        context.arc(0, 0, PLAYER.radius, 0, TAU);
        context.stroke();

        // Subtle warm golden-hour sunlit rim arc on upper-left edge.
        context.strokeStyle = 'rgba(255, 232, 175, 0.45)';
        context.lineWidth = 1.5;
        context.beginPath();
        context.arc(0, 0, PLAYER.radius - 1.2, Math.PI * 0.92, Math.PI * 1.62);
        context.stroke();

        // Clean directional facing chevron.
        context.strokeStyle = 'rgba(255, 252, 240, 0.94)';
        context.lineWidth = 2.8;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(Math.cos(p.facing) * (PLAYER.radius - 3.5), Math.sin(p.facing) * (PLAYER.radius - 3.5));
        context.lineTo(Math.cos(p.facing) * (PLAYER.radius + 4.5), Math.sin(p.facing) * (PLAYER.radius + 4.5));
        context.stroke();

        // Shirt number.
        context.textBaseline = 'middle';
        strokedText(String(p.num), 0, 0.8, 14.5, '#ffffff', 'rgba(10, 12, 20, 0.62)', 2.6, 'center', '800');
        context.textBaseline = 'alphabetic';

        context.restore();
      }

      // 6. Orbiting stumble stars (deterministic via animTime).
      if (p.stumble > 0) {
        context.save();
        for (let k = 0; k < 3; k += 1) {
          const sa = animTime * 8.5 + (k * TAU) / 3;
          const sx = p.x + Math.cos(sa) * 15;
          const sy = y - PLAYER.radius - 3 + Math.sin(sa) * 4.5;
          drawStar(sx, sy, 4.4, 2.0, '#ffd859');
        }
        context.restore();
      }
    }
  }

  function drawStar(x, y, outerR, innerR, colour) {
    context.fillStyle = colour;
    context.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i * Math.PI) / 5 - Math.PI * 0.5;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.closePath();
    context.fill();
  }

  /** Deterministic analytical goal-celebration bursts + external confetti fallback. */
  function drawGoalCelebration(state, animTime) {
    // 1. Goal-phase bursts (evaluated purely from goalElapsed so ?shot=goal is identical!).
    if (state.phase === 'goal' && state.lastScorer >= 0) {
      const elapsed = clamp(GOAL_CELEBRATION - (state.phaseT ?? 0), 0, GOAL_CELEBRATION);
      const team = TEAMS[state.lastScorer] ?? TEAMS[0];
      const primary = goalBurstColour || team.colour;
      const palette = [primary, PALETTE.gold, '#fff7d6', team.light, '#ff8e53'];

      // Brief warm golden-white flash & radial flare on goal impact (0..0.30s).
      if (elapsed < 0.30) {
        const u = 1 - elapsed / 0.30;
        const flashX = state.lastScorer === 0 ? PITCH.x + PITCH.width : PITCH.x;
        const flashY = clamp(state.ball.y, CENTRE.y - GOAL.mouth * 0.5, CENTRE.y + GOAL.mouth * 0.5);
        const flash = context.createRadialGradient(flashX, flashY, 10, flashX, flashY, 520);
        flash.addColorStop(0.0, `rgba(255, 248, 210, ${(0.52 * u * u).toFixed(3)})`);
        flash.addColorStop(0.45, `rgba(255, 198, 96, ${(0.24 * u * u).toFixed(3)})`);
        flash.addColorStop(1.0, 'rgba(255, 160, 72, 0)');
        context.fillStyle = flash;
        context.fillRect(0, 0, FIELD.width, FIELD.height);
      }

      // Origin at the scored goal mouth.
      const netX = state.lastScorer === 0 ? PITCH.x + PITCH.width - 4 : PITCH.x + 4;
      const netY = clamp(state.ball.y, CENTRE.y - GOAL.mouth * 0.45, CENTRE.y + GOAL.mouth * 0.45);
      const outDir = state.lastScorer === 0 ? Math.PI : 0;

      // Erupting goal-mouth sparks & golden stars.
      for (const sp of goalSparks) {
        if (elapsed > sp.life) continue;
        const u = elapsed / sp.life;
        const drag = (1 - Math.exp(-2.1 * elapsed)) / 2.1;
        const ang = outDir + sp.angle;
        const x = netX + Math.cos(ang) * sp.speed * drag;
        const y = netY + Math.sin(ang) * sp.speed * drag + sp.upBias * drag + 145 * elapsed * elapsed;
        const alpha = clamp((1 - u) * 1.4, 0, 1);

        context.save();
        context.globalAlpha = alpha;
        context.translate(x, y);
        context.rotate(sp.rot0 + sp.vr * elapsed);
        const col = palette[sp.colourSlot % palette.length];
        if (sp.kind === 'star') {
          drawStar(0, 0, sp.size * (1 - u * 0.35), sp.size * 0.45, col);
        } else {
          context.fillStyle = col;
          context.fillRect(-sp.size, -sp.size * 0.42, sp.size * 2, sp.size * 0.84);
        }
        context.restore();
      }

      // Flanking stadium cannon confetti (launched from left & right sides to frame the banner).
      for (const c of goalConfetti) {
        if (elapsed > c.life) continue;
        const u = elapsed / c.life;
        const startX = c.side < 0 ? PITCH.x + 28 : PITCH.x + PITCH.width - 28;
        const startY = 300 + c.yOff;
        const dragFactor = (1 - Math.exp(-c.drag * elapsed)) / c.drag;
        const x = startX + c.vx * dragFactor + Math.sin(elapsed * c.swayFreq + c.swayPhase) * c.swayAmp * u;
        const y = startY + c.vy * dragFactor + 0.5 * c.gravity * elapsed * elapsed;
        const alpha = clamp((1 - u) * 2.1, 0, 1);
        const tumbleScale = Math.cos(c.rot0 + c.vr * elapsed * 0.7);

        context.save();
        context.globalAlpha = alpha;
        context.translate(x, y);
        context.rotate(c.rot0 + c.vr * elapsed);
        context.scale(1, 0.25 + 0.75 * Math.abs(tumbleScale));
        context.fillStyle = palette[c.colourSlot % palette.length];
        context.fillRect(-c.w * 0.5, -c.h * 0.5, c.w, c.h);
        context.restore();
      }
      context.globalAlpha = 1;
    }

    // 2. External confetti particles (if confettiBurst is invoked outside PHASE_GOAL).
    if (externalConfetti.length > 0 && state.phase !== 'goal') {
      for (const c of externalConfetti) {
        context.save();
        context.translate(c.x, c.y);
        context.rotate(c.rot);
        context.globalAlpha = Math.min(1, c.life * 2);
        context.fillStyle = c.colour;
        context.fillRect(-4, -3, 8, 6);
        context.restore();
      }
      context.globalAlpha = 1;
    }
    void animTime;
  }

  /** Scoreboard, clock, mute indicator, human charge bar, and bottom controls strip. */
  function drawHud(state, ui) {
    const s = state.score;
    const homeLabel = TEAMS[0].short;
    const awayLabel = TEAMS[1].short;
    const scoreText = `${s[0]} – ${s[1]}`;
    const timeText = clockText(state.clock);

    // Measure compact, balanced broadcast scoreboard pill.
    setFont(22, '800');
    const homeW = context.measureText(homeLabel).width;
    const awayW = context.measureText(awayLabel).width;
    setFont(25, '900');
    const scoreW = context.measureText(scoreText).width;
    setFont(21, '800');
    const timeW = context.measureText(timeText).width;

    const padX = 20;
    const gap = 14;
    const totalW = padX * 2 + 8 + homeW + gap + scoreW + gap + awayW + 8 + 20 + timeW;
    const barH = 38;
    const barX = (FIELD.width - totalW) * 0.5;
    const barY = 4;

    // Scoreboard glass panel (sits cleanly above the top boards).
    context.save();
    context.fillStyle = 'rgba(15, 11, 24, 0.88)';
    roundRect(context, barX, barY, totalW, barH, 11);
    context.fill();
    context.strokeStyle = 'rgba(255, 204, 118, 0.45)';
    context.lineWidth = 1.5;
    context.stroke();

    // Team accent colour tabs.
    context.fillStyle = TEAMS[0].colour;
    roundRect(context, barX + 6, barY + 7, 5, barH - 14, 2.5);
    context.fill();

    let cx = barX + padX + 4;
    context.textBaseline = 'middle';
    const midY = barY + barH * 0.5 + 0.5;

    text(homeLabel, cx, midY, 21, '#f4f7f2', 'left', '800');
    cx += homeW + gap;
    text(scoreText, cx + scoreW * 0.5, midY, 25, '#ffd86b', 'center', '900');
    cx += scoreW + gap;
    text(awayLabel, cx, midY, 21, '#f4f7f2', 'left', '800');
    cx += awayW + 10;

    context.fillStyle = TEAMS[1].colour;
    roundRect(context, cx, barY + 7, 5, barH - 14, 2.5);
    context.fill();
    cx += 14;

    // Subtle divider before clock.
    context.fillStyle = 'rgba(255, 224, 160, 0.28)';
    context.fillRect(cx, barY + 9, 1.5, barH - 18);
    cx += 10;

    const lowClock = state.clock <= 15 && state.phase === 'play';
    text(timeText, cx, midY, 21, lowClock ? '#ff7961' : '#f7ede2', 'left', '800');

    // Mute state pill, top right (cleanly above top boards).
    const muteLabel = ui.muted ? 'SOUND OFF · M' : 'SOUND ON · M';
    setFont(13.5, '700');
    const mw = context.measureText(muteLabel).width + 22;
    const mx = FIELD.width - 14 - mw;
    context.fillStyle = 'rgba(15, 11, 24, 0.78)';
    roundRect(context, mx, 9, mw, 26, 8);
    context.fill();
    context.strokeStyle = 'rgba(255, 210, 140, 0.25)';
    context.lineWidth = 1;
    context.stroke();
    text(muteLabel, mx + mw * 0.5, 22.5, 13.5, '#e8dac8', 'center', '700');
    context.textBaseline = 'alphabetic';
    context.restore();

    // Compact overhead power bar for human hold-to-charge (complements ground ring).
    if (ui.charge > 0) {
      const p = state.players[state.controlledId];
      if (p) {
        const bw = 64;
        const bx = p.x - bw * 0.5;
        const by = p.y - PLAYER.radius - 36;
        context.fillStyle = 'rgba(12, 10, 20, 0.78)';
        roundRect(context, bx, by, bw, 9, 4.5);
        context.fill();
        context.fillStyle = chargeColour(ui.charge);
        roundRect(context, bx + 2, by + 2, Math.max(4, (bw - 4) * clamp(ui.charge, 0, 1)), 5, 2.5);
        context.fill();
      }
    }

    // Legible bottom controls hint pill (clean dark backdrop, zero crowd overlap).
    const hint = 'Move WASD / ←↑→↓ · Hold Space to shoot, release to fire · X pass · Shift sprint · Click to shoot at the cursor · P pause';
    setFont(13.5, '600');
    const hw = Math.min(FIELD.width - 36, context.measureText(hint).width + 32);
    const hx = (FIELD.width - hw) * 0.5;
    context.fillStyle = 'rgba(12, 9, 20, 0.80)';
    roundRect(context, hx, FIELD.height - 32, hw, 24, 8);
    context.fill();
    context.strokeStyle = 'rgba(255, 206, 138, 0.18)';
    context.lineWidth = 1;
    context.stroke();
    context.textBaseline = 'middle';
    text(hint, FIELD.width * 0.5, FIELD.height - 19.5, 13.5, '#e6d8c8', 'center', '600');
    context.textBaseline = 'alphabetic';
  }

  /** High-contrast stylized GOAL! celebration banner. */
  function drawBanner(state, banner) {
    const pop = clamp(banner.age / 0.18, 0, 1);
    const overshoot = pop < 1 ? 0.65 + 0.42 * smoothstep(0, 1, pop) : 1.0;
    const teamCol = banner.colour ?? PALETTE.banner;
    const tagText = state.scorerName ? state.scorerName.toUpperCase() : '';

    context.save();
    context.translate(FIELD.width * 0.5, 214);
    context.scale(overshoot, overshoot);

    // Sleek dark twilight banner ribbon so text is effortlessly legible over pitch & confetti.
    const w = 520;
    const h = tagText ? 168 : 142;
    const x = -w * 0.5;
    const y = -62;

    context.fillStyle = 'rgba(14, 10, 24, 0.86)';
    roundRect(context, x, y, w, h, 18);
    context.fill();

    // Glowing team + sunset gold border.
    const borderGrad = context.createLinearGradient(x, y, x + w, y + h);
    borderGrad.addColorStop(0.0, teamCol);
    borderGrad.addColorStop(0.5, '#ffd966');
    borderGrad.addColorStop(1.0, teamCol);
    context.strokeStyle = borderGrad;
    context.lineWidth = 3;
    context.stroke();

    // Top sunset accent bar inside card.
    context.fillStyle = borderGrad;
    roundRect(context, x + 24, y + 8, w - 48, 4, 2);
    context.fill();

    context.textBaseline = 'middle';

    // Crisp bright GOAL! headline with team-coloured outline glow + golden-white fill.
    const titleGrad = context.createLinearGradient(0, -34, 0, 24);
    titleGrad.addColorStop(0.0, '#fff9db');
    titleGrad.addColorStop(0.55, '#ffd85e');
    titleGrad.addColorStop(1.0, '#ff9a42');
    strokedText(banner.text, 0, -4, 78, titleGrad, teamCol, 7, 'center', '900');

    // Scoreline subtitle.
    strokedText(banner.sub, 0, 50, 24, '#f7f3eb', 'rgba(8, 6, 16, 0.85)', 4, 'center', '700');

    // Optional finish style tag from revised world.js (e.g. CURLED BEAUTY, TOP-CORNER ROCKET).
    if (tagText) {
      setFont(13, '800');
      const tw = context.measureText(tagText).width + 28;
      context.fillStyle = 'rgba(255, 212, 92, 0.16)';
      roundRect(context, -tw * 0.5, 72, tw, 24, 12);
      context.fill();
      context.strokeStyle = 'rgba(255, 212, 92, 0.55)';
      context.lineWidth = 1.2;
      context.stroke();
      text(tagText, 0, 84.5, 13, '#ffe082', 'center', '800');
    }

    context.restore();
    context.textBaseline = 'alphabetic';
  }

  /** Modal overlay card for Title, Paused, and End screens. */
  function drawPanel(title, lines, prompt, accent, extra = null) {
    const width = 660;
    const extraH = extra?.possessionPct !== undefined ? 40 : 0;
    const height = 162 + lines.length * 32 + extraH;
    const x = (FIELD.width - width) * 0.5;
    const y = (FIELD.height - height) * 0.5;

    // Warm sunset-dusk scrim.
    context.fillStyle = 'rgba(14, 9, 22, 0.58)';
    context.fillRect(0, 0, FIELD.width, FIELD.height);

    // Card backdrop.
    context.save();
    context.fillStyle = 'rgba(16, 12, 26, 0.92)';
    roundRect(context, x, y, width, height, 18);
    context.fill();

    // Warm sunset gradient border blending accent & gold.
    const borderGrad = context.createLinearGradient(x, y, x + width, y + height);
    borderGrad.addColorStop(0.0, accent ?? '#ffd56b');
    borderGrad.addColorStop(0.5, '#ffad5a');
    borderGrad.addColorStop(1.0, accent ?? '#ffd56b');
    context.strokeStyle = borderGrad;
    context.lineWidth = 2.4;
    context.stroke();

    // Top sunset accent stripe inside the panel.
    const topBar = context.createLinearGradient(x + 28, y, x + width - 28, y);
    topBar.addColorStop(0.0, TEAMS[0].colour);
    topBar.addColorStop(0.5, '#ffbe55');
    topBar.addColorStop(1.0, TEAMS[1].colour);
    context.fillStyle = topBar;
    roundRect(context, x + 28, y + 10, width - 56, 4.5, 2.2);
    context.fill();

    // Title with warm sunset gradient fill.
    const titleGrad = context.createLinearGradient(0, y + 30, 0, y + 78);
    titleGrad.addColorStop(0.0, '#fff9eb');
    titleGrad.addColorStop(1.0, '#ffdfa0');
    strokedText(title, FIELD.width * 0.5, y + 68, 46, titleGrad, 'rgba(8, 6, 16, 0.85)', 5, 'center', '900');

    lines.forEach((line, i) => {
      text(line, FIELD.width * 0.5, y + 112 + i * 32, 20, '#e3d8cc', 'center', i === 0 && extra ? '700' : '500');
    });

    // Optional possession split bar on full-time summary screen.
    if (extra?.possessionPct !== undefined) {
      const pct = clamp(extra.possessionPct, 0, 100);
      const barW = 360;
      const barH = 10;
      const bx = (FIELD.width - barW) * 0.5;
      const by = y + 110 + lines.length * 32;
      const splitW = (barW * pct) / 100;

      context.fillStyle = TEAMS[1].colour;
      roundRect(context, bx, by, barW, barH, 5);
      context.fill();
      if (splitW > 2) {
        context.fillStyle = TEAMS[0].colour;
        roundRect(context, bx, by, Math.max(8, splitW), barH, 5);
        context.fill();
      }
      context.fillStyle = '#fff5d6';
      context.fillRect(bx + splitW - 1, by - 2, 2, barH + 4);
    }

    // Highlighted prompt pill.
    const py = y + height - 30;
    setFont(21, '800');
    const pw = context.measureText(prompt).width + 44;
    context.fillStyle = 'rgba(255, 205, 86, 0.14)';
    roundRect(context, FIELD.width * 0.5 - pw * 0.5, py - 21, pw, 34, 17);
    context.fill();
    context.strokeStyle = 'rgba(255, 205, 86, 0.48)';
    context.lineWidth = 1.2;
    context.stroke();
    text(prompt, FIELD.width * 0.5, py + 3, 21, '#ffd866', 'center', '800');
    context.restore();
  }

  /** Paint one frame. `ui` carries the HUD extras the world does not own. */
  function draw(state, screen, ui, dt, now) {
    void dt;
    void now;
    const animTime = getAnimTime(state);
    syncVisualTrackers(state, animTime);
    const cam = computeCamera(state, animTime);

    // Clear full canvas with twilight letterbox backdrop.
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = '#140f20';
    context.fillRect(0, 0, canvas.width, canvas.height);

    // Clip to the 1280x720 playfield viewport so shake/zoom never bleeds into letterbox bars.
    context.save();
    context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    context.beginPath();
    context.rect(0, 0, FIELD.width, FIELD.height);
    context.clip();

    // World layer with decaying camera shake & subtle slow-mo goal zoom.
    context.save();
    if (cam.zoom !== 1 || cam.sx !== 0 || cam.sy !== 0) {
      context.translate(CENTRE.x + cam.sx, CENTRE.y + cam.sy);
      context.scale(cam.zoom, cam.zoom);
      context.translate(-CENTRE.x, -CENTRE.y);
    }

    drawSunsetSky(animTime);
    drawStands(state, animTime);
    drawPitch(state, animTime);
    drawGroundEffects(state, ui, animTime);
    drawLongShadows(state, animTime);
    drawBallTrail(state, animTime);
    drawPlayers(state, animTime);
    drawBall(state.ball, animTime);
    drawGoalCelebration(state, animTime);
    context.restore();

    // Subtle warm sunset vignette (deepens gently during goal celebrations for slow-mo feel).
    context.fillStyle = vignetteGrad;
    context.globalAlpha = state.phase === 'goal' ? 1.0 : 0.62;
    context.fillRect(0, 0, FIELD.width, FIELD.height);
    context.globalAlpha = 1;

    // UI & modal screens (drawn unshaken so typography is always razor-sharp).
    if (screen === SCREEN_TITLE) {
      drawPanel('SUNSET STRIKERS', [
        '2-minute street soccer: Sunset Strikers vs Harbour Foxes.',
        'You control the ringed player — the game auto-switches to the',
        'team-mate nearest the ball. Dribble, pass, shoot, win.',
        ui.best > 0
          ? `Best result: ${ui.best} goal${ui.best === 1 ? '' : 's'} for Sunset`
          : 'No wins yet — make this the first.',
      ], 'Press Enter or click to kick off', TEAMS[0].colour);
      context.restore();
      return;
    }

    drawHud(state, ui);

    if (ui.banner) {
      drawBanner(state, ui.banner);
    }

    if (screen === SCREEN_PAUSED) {
      drawPanel('Paused', ['The ball waits for no one — except now.', ''], 'Press P to resume', PALETTE.gold);
    } else if (screen === SCREEN_OVER) {
      const home = state.score[0];
      const away = state.score[1];
      const result = home > away ? 'SUNSET WIN!' : home < away ? 'FOXES WIN' : 'DRAW';
      const accent = home > away ? TEAMS[0].colour : home < away ? TEAMS[1].colour : PALETTE.gold;
      const total = state.possession[0] + state.possession[1];
      const poss = total > 0 ? Math.round((state.possession[0] / total) * 100) : 50;
      drawPanel(result, [
        `${TEAMS[0].name} ${home} – ${away} ${TEAMS[1].name}`,
        `Shots ${state.stats[0].shots} – ${state.stats[1].shots}   ·   Saves ${state.stats[0].saves} – ${state.stats[1].saves}`,
        `Possession ${poss}% – ${100 - poss}%   ·   Full time after 2 minutes`,
      ], 'Press Enter to play again', accent, { possessionPct: poss });
    }

    context.restore();
  }

  resize();
  window.addEventListener('resize', resize);

  return {
    draw,
    confettiBurst(x, y, colour) {
      // Remember the scorer accent colour for the deterministic goal burst.
      if (colour) goalBurstColour = colour;
      burstCounter += 1;
      const seed = (Math.round(x) * 73856093 ^ Math.round(y) * 19349663 ^ hashString(String(colour)) ^ burstCounter * 83492791) >>> 0;
      const rng = createRandom(seed || 1);
      for (let i = 0; i < 90; i += 1) {
        const a = rng() * TAU;
        const sp = 110 + rng() * 300;
        externalConfetti.push({
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 150,
          rot: rng() * Math.PI,
          vr: (rng() - 0.5) * 11,
          colour: [colour, PALETTE.gold, '#fff7d6', '#7dd87d'][i % 4],
          life: 1.1 + rng() * 0.85,
        });
      }
    },
  };
}

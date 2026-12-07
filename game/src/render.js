// Sunset Strikers — the sunset renderer.
//
// Everything the player sees is drawn here on a 2D canvas in logical
// 960x600 units: a layered sunset sky over a harbour skyline, floodlit
// street court, long golden-hour shadows, the players and ball, and all
// the celebration juice (confetti, shockwaves, screen shake, banners).
//
// The renderer is pure presentation: it reads the world and draws it. It
// never changes the world, and every animation it draws is driven by
// world.time (never the wall clock), so a frozen world renders the same
// frame every time — which is what makes the staged screenshots stable.

import { CONFIG, GOALS, PITCH_CENTRE } from './config.js';

// A tiny seeded generator for the decorative layout (skyline buildings
// and clouds). It is separate from the world's generator and uses a fixed
// seed, so the skyline is identical on every load.
function makeDecorRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Rounded rectangle path helper, used for HUD pills and panels.
function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const W = CONFIG.canvas.width;
  const H = CONFIG.canvas.height;
  const pitch = CONFIG.pitch;
  const pitchCentre = PITCH_CENTRE;

  // ------------------------------------------------------- decorative layout
  // The skyline is a row of dark buildings rising from the top edge of the
  // pitch, with a few lit windows. It is generated once from a fixed seed.
  const skyline = buildSkyline();
  const clouds = buildClouds();

  function buildSkyline() {
    const rng = makeDecorRng(20261207);
    const buildings = [];
    let x = -10;
    while (x < W + 10) {
      const w = 34 + rng() * 62;
      const h = 18 + rng() * 52;
      const windows = [];
      const cols = Math.floor(w / 14);
      const rows = Math.floor(h / 16);
      for (let c = 0; c < cols; c += 1) {
        for (let r = 0; r < rows; r += 1) {
          if (rng() < 0.34) {
            windows.push({
              x: x + 6 + c * 14,
              y: pitch.y - h + 7 + r * 16,
              lit: rng() < 0.75,
            });
          }
        }
      }
      // A couple of buildings get a little antenna or a water tower.
      const antenna = rng() < 0.22 ? 8 + rng() * 14 : 0;
      buildings.push({ x, w, h, windows, antenna });
      x += w + 2 + rng() * 8;
    }
    return buildings;
  }

  function buildClouds() {
    const rng = makeDecorRng(77003);
    const list = [];
    for (let i = 0; i < 6; i += 1) {
      list.push({
        baseX: rng() * (W + 320) - 160,
        y: 14 + rng() * 58,
        scale: 0.7 + rng() * 1.1,
        speed: 3 + rng() * 7,
        alpha: 0.14 + rng() * 0.16,
      });
    }
    return list;
  }

  // --------------------------------------------------------------------- sky
  function drawSky(world) {
    // Layered sunset: deep violet at the top, magenta, orange, gold at
    // the horizon line (the top edge of the pitch).
    const sky = ctx.createLinearGradient(0, 0, 0, pitch.y + 30);
    sky.addColorStop(0, '#241536');
    sky.addColorStop(0.42, '#57204e');
    sky.addColorStop(0.72, '#c65a3c');
    sky.addColorStop(1, '#ff9e57');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, pitch.y + 30);

    // The low sun, half-sunk behind the skyline, with a warm halo.
    const sun = CONFIG.render;
    const glow = ctx.createRadialGradient(sun.sunX, sun.sunY, 4, sun.sunX, sun.sunY, 130);
    glow.addColorStop(0, 'rgba(255, 214, 130, 0.85)');
    glow.addColorStop(0.35, 'rgba(255, 150, 80, 0.35)');
    glow.addColorStop(1, 'rgba(255, 150, 80, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sun.sunX - 140, sun.sunY - 140, 280, 280);
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath();
    ctx.arc(sun.sunX, sun.sunY, sun.sunRadius, 0, Math.PI * 2);
    ctx.fill();
    // A warm core so the disc reads as a sun, not a flat circle.
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath();
    ctx.arc(sun.sunX, sun.sunY, sun.sunRadius * 0.62, 0, Math.PI * 2);
    ctx.fill();

    // Drifting clouds, tinted pink by the sunset. Their positions come
    // from world.time, so a frozen world shows frozen clouds.
    for (const cloud of clouds) {
      const span = W + 320;
      const cx = (((cloud.baseX + world.time * cloud.speed) % span) + span) % span - 160;
      drawCloud(cx, cloud.y, cloud.scale, cloud.alpha);
    }

    // Harbour skyline silhouette, rising from the top edge of the pitch.
    ctx.fillStyle = '#2a1740';
    for (const b of skyline) {
      ctx.fillRect(b.x, pitch.y - b.h, b.w, b.h);
      if (b.antenna > 0) {
        ctx.fillRect(b.x + b.w / 2 - 1, pitch.y - b.h - b.antenna, 2, b.antenna);
        ctx.fillStyle = '#ff6b5e';
        ctx.beginPath();
        ctx.arc(b.x + b.w / 2, pitch.y - b.h - b.antenna, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2a1740';
      }
      for (const win of b.windows) {
        ctx.fillStyle = win.lit ? 'rgba(255, 205, 110, 0.75)' : 'rgba(255, 220, 160, 0.28)';
        ctx.fillRect(win.x, win.y, 5, 7);
      }
    }
    ctx.fillStyle = '#2a1740';

    // Floodlight poles at the corners of the court, with a soft cone of
    // light falling onto the pitch and a bright head.
    for (const light of CONFIG.render.floodlights) {
      const headX = light.x;
      const headY = light.y - light.height;
      // Light cone: a wide, faint, warm triangle onto the pitch.
      const cone = ctx.createLinearGradient(headX, headY, headX, light.y + 130);
      cone.addColorStop(0, 'rgba(255, 226, 160, 0.20)');
      cone.addColorStop(1, 'rgba(255, 226, 160, 0)');
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(headX - 6, headY);
      ctx.lineTo(headX + 6, headY);
      ctx.lineTo(headX + 95, light.y + 130);
      ctx.lineTo(headX - 95, light.y + 130);
      ctx.closePath();
      ctx.fill();
      // The pole itself.
      ctx.strokeStyle = '#1c1230';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(headX, light.y + 6);
      ctx.lineTo(headX, headY);
      ctx.stroke();
      // The head: a small bright bar with a glow.
      const headGlow = ctx.createRadialGradient(headX, headY, 2, headX, headY, 26);
      headGlow.addColorStop(0, 'rgba(255, 244, 200, 0.95)');
      headGlow.addColorStop(1, 'rgba(255, 244, 200, 0)');
      ctx.fillStyle = headGlow;
      ctx.fillRect(headX - 26, headY - 26, 52, 52);
      ctx.fillStyle = '#fff6d8';
      ctx.fillRect(headX - 12, headY - 4, 24, 8);
    }
  }

  function drawCloud(x, y, scale, alpha) {
    ctx.fillStyle = 'rgba(255, 214, 190, ' + alpha.toFixed(3) + ')';
    ctx.beginPath();
    ctx.ellipse(x, y, 52 * scale, 13 * scale, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 34 * scale, y + 5 * scale, 34 * scale, 10 * scale, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 36 * scale, y + 5 * scale, 36 * scale, 11 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // ------------------------------------------------------------------- pitch
  function drawPitch(world) {
    // The court: a warm dark green with a sunset wash from the top, so it
    // reads as a pitch lit by the low sun rather than a flat slab.
    const base = ctx.createLinearGradient(0, pitch.y, 0, pitch.y + pitch.height);
    base.addColorStop(0, '#3d6b4a');
    base.addColorStop(0.5, '#33593e');
    base.addColorStop(1, '#2a4a35');
    ctx.fillStyle = base;
    ctx.fillRect(pitch.x, pitch.y, pitch.width, pitch.height);

    // Sunset wash: a warm translucent gradient from the top edge.
    const wash = ctx.createLinearGradient(0, pitch.y, 0, pitch.y + pitch.height);
    wash.addColorStop(0, 'rgba(255, 158, 87, 0.20)');
    wash.addColorStop(0.55, 'rgba(255, 158, 87, 0.05)');
    wash.addColorStop(1, 'rgba(40, 20, 60, 0.12)');
    ctx.fillStyle = wash;
    ctx.fillRect(pitch.x, pitch.y, pitch.width, pitch.height);

    // Mowing stripes: alternating faint horizontal bands.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    const stripeH = pitch.height / 8;
    for (let i = 0; i < 8; i += 2) {
      ctx.fillRect(pitch.x, pitch.y + i * stripeH, pitch.width, stripeH);
    }

    // Court lines.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = pitch.lineWidth;
    ctx.strokeRect(pitch.x, pitch.y, pitch.width, pitch.height);
    // Halfway line and centre circle.
    ctx.beginPath();
    ctx.moveTo(pitchCentre.x, pitch.y);
    ctx.lineTo(pitchCentre.x, pitch.y + pitch.height);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pitchCentre.x, pitchCentre.y, 68, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(pitchCentre.x, pitchCentre.y, 4, 0, Math.PI * 2);
    ctx.fill();
    // Goal boxes: shallow rectangles in front of each goal.
    ctx.strokeRect(pitch.x, GOALS.home.mouthTop - 52, 92, GOALS.home.mouthBottom - GOALS.home.mouthTop + 104);
    ctx.strokeRect(pitch.x + pitch.width - 92, GOALS.away.mouthTop - 52, 92, GOALS.away.mouthBottom - GOALS.away.mouthTop + 104);

    drawGoal(world, GOALS.home, -1);
    drawGoal(world, GOALS.away, 1);
  }

  // One goal: posts, a net that ripples when a goal has just been scored
  // in it, and a crossbar shadow. side is -1 for the left goal, +1 right.
  function drawGoal(world, goal, side) {
    const depth = CONFIG.pitch.goalDepth;
    const netX = side < 0 ? goal.lineX - depth : goal.lineX;
    // Net ripple: while a goal is being celebrated in this goal, the net
    // bulges as if the ball just hit it.
    let bulge = 0;
    if (world.phase === 'goal' && world.goalInfo) {
      const scoredHere = (world.goalInfo.team === 'home') === (side > 0);
      if (scoredHere) {
        bulge = Math.sin(world.phaseT * 14) * 7 * Math.exp(-world.phaseT * 1.6);
      }
    }
    // Net box, drawn behind the line (outside the pitch).
    ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.fillRect(netX, goal.mouthTop, depth, goal.mouthBottom - goal.mouthTop);
    // Net mesh.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    for (let y = goal.mouthTop + 9; y < goal.mouthBottom; y += 11) {
      ctx.beginPath();
      ctx.moveTo(netX, y);
      ctx.lineTo(netX + depth + bulge, y);
      ctx.stroke();
    }
    for (let x = netX + 8; x < netX + depth; x += 10) {
      ctx.beginPath();
      ctx.moveTo(x, goal.mouthTop);
      ctx.lineTo(x, goal.mouthBottom);
      ctx.stroke();
    }
    // Posts and crossbar: thick white, with a warm highlight.
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(goal.lineX, goal.mouthTop);
    ctx.lineTo(goal.lineX, goal.mouthBottom);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(goal.lineX, goal.mouthTop);
    ctx.lineTo(goal.lineX + side * depth, goal.mouthTop);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(goal.lineX, goal.mouthBottom);
    ctx.lineTo(goal.lineX + side * depth, goal.mouthBottom);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  // ---------------------------------------------------------------- players
  // Long golden-hour shadows stretch down and to the right, away from the
  // low sun. Every player gets one, drawn before the player itself.
  function drawShadow(x, y, z, radius) {
    const lift = clamp(1 - z / 220, 0.25, 1);
    const skew = CONFIG.render.shadowSkewX;
    const len = CONFIG.render.shadowLength * lift;
    ctx.fillStyle = 'rgba(20, 8, 30, 0.28)';
    ctx.beginPath();
    ctx.ellipse(x + len * skew, y + len * 0.55, radius * 1.15, radius * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawPlayers(world) {
    // The ball carrier is drawn last so it is never hidden under a
    // team-mate; everyone else draws in team order.
    const ordered = world.players.slice().sort((a, b) => {
      const aBall = world.ball.owner === a ? 1 : 0;
      const bBall = world.ball.owner === b ? 1 : 0;
      return aBall - bBall;
    });
    for (const p of ordered) {
      drawPlayer(world, p);
    }
  }

  function drawPlayer(world, p) {
    const team = CONFIG.teams[p.team];
    const isKeeper = p.role === 'GK';
    const isControlled = !world.auto && world.players[world.controlled] === p;
    const hasBall = world.ball.owner === p;

    // Celebration jump: the scorer bounces while the goal is celebrated.
    let jump = 0;
    if (p.celebrateT > 0) {
      jump = -Math.abs(Math.sin(world.phaseT * 9)) * 12;
    }
    // Title-screen idle bob: a gentle breathing motion driven by time.
    let bob = 0;
    if (world.phase === 'title') {
      const idx = world.players.indexOf(p);
      bob = Math.sin(world.time * 2.1 + idx * 1.3) * 2.5;
    }

    const x = p.x;
    const y = p.y + bob + jump;
    const speed = Math.hypot(p.vx, p.vy);
    const running = speed > 30;

    drawShadow(x, y, 0, CONFIG.player.radius + 2);

    // Controlled-player ring: a pulsing white circle under the player,
    // plus a small marker above, so the human always knows who they are.
    if (isControlled) {
      const pulse = 1 + Math.sin(world.time * 5) * 0.08;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x, y, (CONFIG.player.radius + 6) * pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(x - 6, y - CONFIG.player.radius - 14);
      ctx.lineTo(x + 6, y - CONFIG.player.radius - 14);
      ctx.lineTo(x, y - CONFIG.player.radius - 6);
      ctx.closePath();
      ctx.fill();
    }

    // Legs: two small dark feet that alternate with the run cycle.
    const stride = running ? Math.sin(p.runPhase) * 6 : 0;
    const perpX = -Math.sin(p.faceAngle);
    const perpY = Math.cos(p.faceAngle);
    ctx.fillStyle = '#1d1626';
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(p.faceAngle) * 4 + perpX * 5 + Math.cos(p.faceAngle) * stride, y + 9 + Math.sin(p.faceAngle) * stride * 0.4, 4.5, 3, 0, 0, Math.PI * 2);
    ctx.ellipse(x + Math.cos(p.faceAngle) * 4 - perpX * 5 - Math.cos(p.faceAngle) * stride, y + 9 - Math.sin(p.faceAngle) * stride * 0.4, 4.5, 3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Body: a jersey circle with a darker trim ring. Keepers wear a
    // bright yellow (home) or green (away) shirt so they stand out.
    const jersey = isKeeper ? (p.team === 'home' ? '#ffd23e' : '#7ee081') : team.jersey;
    const jerseyDark = isKeeper ? '#c9a227' : team.jerseyDark;
    // A diving keeper tilts sideways.
    ctx.save();
    if (p.diveT > 0) {
      ctx.translate(x, y);
      ctx.rotate(p.diveY >= 0 ? 0.9 : -0.9);
      ctx.translate(-x, -y);
    }
    ctx.fillStyle = jerseyDark;
    ctx.beginPath();
    ctx.arc(x, y, CONFIG.player.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = jersey;
    ctx.beginPath();
    ctx.arc(x, y - 1.5, CONFIG.player.radius - 2, 0, Math.PI * 2);
    ctx.fill();
    // Trim stripe across the chest.
    ctx.strokeStyle = team.trim;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y - 1.5, CONFIG.player.radius - 4, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
    // Head: skin tone with a dark hair cap on the facing side.
    const skinTones = ['#f2c79b', '#e8b07e', '#c98d5f', '#8a5a3b'];
    const skin = skinTones[world.players.indexOf(p) % skinTones.length];
    const headX = x + Math.cos(p.faceAngle) * 5;
    const headY = y - 7 + Math.sin(p.faceAngle) * 2;
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(headX, headY, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#241a20';
    ctx.beginPath();
    ctx.arc(headX, headY - 2, 6, Math.PI, Math.PI * 2);
    ctx.fill();
    // Shirt number, in white, on the body.
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(p.num), x, y + 3);
    ctx.restore();

    // A lunging tackler gets a speed-line blur behind them.
    if (p.lungeT > 0) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - p.lungeX * 22, y - p.lungeY * 22);
      ctx.lineTo(x - p.lungeX * 8, y - p.lungeY * 8);
      ctx.stroke();
    }

    // Off-ball support call: a team-mate calling for a through ball
    // shows a small pulsing dot above their head.
    if (!hasBall && world.ball.owner && world.ball.owner.team === p.team &&
      world.ball.passTarget === p) {
      const pulse = 0.6 + Math.sin(world.time * 8) * 0.4;
      ctx.fillStyle = 'rgba(255, 209, 102, ' + pulse.toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(x, y - CONFIG.player.radius - 12, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // -------------------------------------------------------------------- ball
  function drawBall(world) {
    const ball = world.ball;
    const trail = ball.trail;

    // Motion trail: a fading polyline through the last positions.
    if (trail.length > 1) {
      for (let i = 1; i < trail.length; i += 1) {
        const a = trail[i - 1];
        const b = trail[i];
        const fade = i / trail.length;
        ctx.strokeStyle = 'rgba(255, 255, 255, ' + (fade * 0.45).toFixed(3) + ')';
        ctx.lineWidth = 1 + fade * 4;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    const lift = ball.z;
    const x = ball.x;
    const y = ball.y - lift;

    // Ground shadow, shrinking as the ball rises.
    drawShadow(ball.x, ball.y, lift, CONFIG.ball.radius + 1);

    // The ball itself: a white sphere with dark patches that rotate as
    // it rolls, so spin and curve are visible.
    const rollAngle = ball.x * 0.045 + ball.y * 0.03 + ball.spin * 0.004 * world.time;
    const grad = ctx.createRadialGradient(x - 2, y - 3, 1, x, y, CONFIG.ball.radius + 1);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.7, '#f2ede2');
    grad.addColorStop(1, '#cfc8b8');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, CONFIG.ball.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b2233';
    for (let i = 0; i < 3; i += 1) {
      const a = rollAngle + (i * Math.PI * 2) / 3;
      const px = x + Math.cos(a) * 3.4;
      const py = y + Math.sin(a) * 3.4;
      ctx.beginPath();
      ctx.arc(px, py, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(43, 34, 51, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, CONFIG.ball.radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // ------------------------------------------------------- charge and aiming
  // While the human charges a shot: a power ring around the shooter that
  // fills from gold to red, and a dotted aim preview that bends with the
  // shot's curve towards the chosen corner.
  function drawChargeAndAim(world) {
    if (!world.charging) return;
    const controlled = world.players[world.controlled];
    const ball = world.ball;
    if (!controlled || ball.owner !== controlled) return;

    const cx = controlled.x;
    const cy = controlled.y;
    const charge = world.charge;

    // Power ring.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, CONFIG.player.radius + 10, 0, Math.PI * 2);
    ctx.stroke();
    const hue = charge < 0.5 ? '#ffd166' : charge < 0.8 ? '#ff9e57' : '#ff5a3c';
    ctx.strokeStyle = hue;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, CONFIG.player.radius + 10, -Math.PI / 2, -Math.PI / 2 + charge * Math.PI * 2);
    ctx.stroke();

    // Aim preview: dots along the aim direction, bending sideways with
    // the curve (a Magnus arc, exaggerated a little so it reads clearly).
    const aim = world.aim;
    const curve = world.aimCurve * 26;
    const px = -aim.y;
    const py = aim.x;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    for (let i = 1; i <= 7; i += 1) {
      const t = i * 20;
      const bend = curve * (i / 7) * (i / 7);
      const dx = ball.x + aim.x * t + px * bend;
      const dy = ball.y + aim.y * t + py * bend;
      ctx.globalAlpha = 0.9 - (i / 7) * 0.55;
      ctx.beginPath();
      ctx.arc(dx, dy, 3.2 - i * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ effects
  // Goal confetti: seeded pieces that fall and spin while the goal is
  // being celebrated. Their positions live in the world, so the renderer
  // only draws them.
  function drawConfetti(world) {
    const celebration = world.celebration;
    if (!celebration) return;
    for (const piece of celebration.pieces) {
      if (piece.life <= 0) continue;
      ctx.save();
      ctx.translate(piece.x, piece.y);
      ctx.rotate(piece.rot);
      ctx.globalAlpha = clamp(piece.life / 1.2, 0, 1);
      ctx.fillStyle = piece.colour;
      ctx.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // Shockwave rings expanding from the goal mouth that was scored on.
  function drawShockwaves(world) {
    if (world.phase !== 'goal' || !world.goalInfo) return;
    const goal = world.goalInfo.team === 'home' ? GOALS.away : GOALS.home;
    for (let ring = 0; ring < CONFIG.fx.shockwaveRings; ring += 1) {
      const delay = ring * 0.16;
      const t = world.phaseT - delay;
      if (t < 0) continue;
      const radius = 20 + t * 300;
      const alpha = Math.max(0, 0.55 - t * 0.5);
      ctx.strokeStyle = 'rgba(255, 209, 102, ' + alpha.toFixed(3) + ')';
      ctx.lineWidth = 4 - ring;
      ctx.beginPath();
      ctx.arc(goal.lineX, goal.centreY, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // --------------------------------------------------------------------- HUD
  function formatClock(seconds) {
    const total = Math.max(0, Math.ceil(seconds));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function formatEventTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return m + ':' + String(s).padStart(2, '0');
  }

  // Top-centre score pill: team shorts, score, and the match clock.
  // Hidden on the title and result screens, which have their own panels.
  function drawHUD(world) {
    if (world.phase === 'title' || world.phase === 'fulltime') return;
    const home = CONFIG.teams.home;
    const away = CONFIG.teams.away;
    const cx = W / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(18, 10, 34, 0.72)';
    roundRect(ctx, cx - 190, 10, 380, 46, 23);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.5)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, cx - 190, 10, 380, 46, 23);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 17px system-ui, sans-serif';
    ctx.fillStyle = home.jersey;
    ctx.fillText(home.short, cx - 148, 34);
    ctx.fillStyle = away.jersey;
    ctx.fillText(away.short, cx + 148, 34);
    // Score left of centre, clock right of centre, team shorts at the
    // ends of the pill.
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillText(world.score.home + '  —  ' + world.score.away, cx - 52, 34);
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillText(formatClock(world.clock), cx + 62, 34);

    // Charge bar: shows while the human charges a shot.
    if (world.charging) {
      const bw = 150;
      const bx = cx - bw / 2;
      const by = 64;
      ctx.fillStyle = 'rgba(18, 10, 34, 0.72)';
      roundRect(ctx, bx - 6, by - 6, bw + 12, 18, 9);
      ctx.fill();
      const grad = ctx.createLinearGradient(bx, by, bx + bw, by);
      grad.addColorStop(0, '#ffd166');
      grad.addColorStop(0.6, '#ff9e57');
      grad.addColorStop(1, '#ff5a3c');
      ctx.fillStyle = grad;
      roundRect(ctx, bx, by, Math.max(4, bw * world.charge), 6, 3);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('POWER', bx + bw + 12, by + 3);
      ctx.textAlign = 'center';
    }

    // Controls hint, faint at the bottom of the screen.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('WASD / Arrows — move      SPACE — hold to charge, release to shoot      X — pass / tackle', cx, H - 14);
    ctx.restore();
  }

  // ------------------------------------------------------------------ banner
  // Centre-screen banners for goals and kickoffs. The text pops in big
  // and settles, driven by the banner's own timer.
  function drawBanner(world) {
    const banner = world.banner;
    if (!banner || world.phase === 'fulltime') return;
    const t = banner.t;
    const pop = 1 + 0.45 * Math.exp(-t * 3.2);
    const alpha = banner.kind === 'kickoff' ? Math.max(0, 1 - t / banner.dur) : 1;
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.translate(W / 2, 240);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (banner.kind === 'goal') {
      ctx.font = 'bold 84px system-ui, sans-serif';
      const grad = ctx.createLinearGradient(0, -44, 0, 44);
      grad.addColorStop(0, '#fff3c4');
      grad.addColorStop(0.5, '#ffd166');
      grad.addColorStop(1, '#ff7a3c');
      ctx.fillStyle = grad;
      ctx.shadowColor = 'rgba(255, 122, 60, 0.7)';
      ctx.shadowBlur = 26;
      ctx.fillText(banner.text, 0, 0);
      ctx.shadowBlur = 0;
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(banner.sub, 0, 62);
    } else {
      ctx.font = 'bold 44px system-ui, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 12;
      ctx.fillText(banner.text, 0, 0);
      ctx.shadowBlur = 0;
      if (banner.sub) {
        ctx.font = '18px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillText(banner.sub, 0, 36);
      }
    }
    ctx.restore();
  }

  // ------------------------------------------------------------ title screen
  function drawTitle(world) {
    ctx.fillStyle = 'rgba(16, 8, 32, 0.58)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const grad = ctx.createLinearGradient(0, 150, 0, 235);
    grad.addColorStop(0, '#fff3c4');
    grad.addColorStop(0.5, '#ffd166');
    grad.addColorStop(1, '#ff7a3c');
    ctx.fillStyle = grad;
    ctx.font = 'bold 66px system-ui, sans-serif';
    ctx.shadowColor = 'rgba(255, 122, 60, 0.55)';
    ctx.shadowBlur = 24;
    ctx.fillText('SUNSET STRIKERS', W / 2, 196);
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#ffffff';
    ctx.font = '22px system-ui, sans-serif';
    ctx.fillText('2-minute 4v4 street soccer at golden hour', W / 2, 248);
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText('Sunset Strikers  vs  Harbour Foxes', W / 2, 292);

    const blink = 0.55 + Math.sin(world.time * 4) * 0.45;
    ctx.fillStyle = 'rgba(255, 255, 255, ' + blink.toFixed(2) + ')';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillText('Press ENTER to kick off', W / 2, 352);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillText('WASD / Arrow keys — move your player', W / 2, 412);
    ctx.fillText('SPACE — hold to charge a shot, release to shoot (aim with movement keys)', W / 2, 438);
    ctx.fillText('X — pass while attacking, tackle while defending', W / 2, 464);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText('Seed ' + world.seed + '  •  First to the final whistle', W / 2, 540);
  }

  // ----------------------------------------------------------- result screen
  function drawResult(world) {
    ctx.fillStyle = 'rgba(16, 8, 32, 0.66)';
    ctx.fillRect(0, 0, W, H);

    const pw = 520;
    // The panel grows with the scorers list, capped at five rows plus a
    // "+N more" line, so the stats and the restart hint always fit inside.
    const allGoals = world.events.filter((e) => e.type === 'goal');
    const shownGoals = allGoals.slice(0, 5);
    const extraGoals = allGoals.length - shownGoals.length;
    const ph = 258 + Math.max(shownGoals.length, 1) * 24 + (extraGoals > 0 ? 24 : 0) + 118;
    const px = (W - pw) / 2;
    const py = (H - ph) / 2;
    ctx.fillStyle = 'rgba(24, 14, 44, 0.94)';
    roundRect(ctx, px, py, pw, ph, 18);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.6)';
    ctx.lineWidth = 2;
    roundRect(ctx, px, py, pw, ph, 18);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.fillText('FULL TIME', W / 2, py + 40);

    const home = CONFIG.teams.home;
    const away = CONFIG.teams.away;
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillStyle = home.jersey;
    ctx.fillText(home.name, W / 2 - 130, py + 86);
    ctx.fillStyle = away.jersey;
    ctx.fillText(away.name, W / 2 + 130, py + 86);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 54px system-ui, sans-serif';
    ctx.fillText(world.score.home + ' — ' + world.score.away, W / 2, py + 132);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.font = '16px system-ui, sans-serif';
    const verdict = world.result && world.result.winner !== 'draw'
      ? CONFIG.teams[world.result.winner].name + ' take the sunset derby'
      : 'Honours even at the harbour';
    ctx.fillText(verdict, W / 2, py + 172);

    // Goal scorers, in order, with the minute and the finish style.
    const goals = shownGoals;
    ctx.textAlign = 'left';
    ctx.font = '15px system-ui, sans-serif';
    let gy = py + 208;
    if (goals.length === 0) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.fillText('No goals — a goalless sunset.', px + 36, gy);
      gy += 24;
    } else {
      for (const g of goals) {
        const mark = g.team === 'home' ? '●' : '○';
        ctx.fillStyle = g.team === 'home' ? home.jersey : away.jersey;
        ctx.fillText(mark, px + 36, gy);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(formatEventTime(g.t) + '  ' + g.scorer, px + 58, gy);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.fillText(g.style, px + 300, gy);
        gy += 24;
      }
      if (extraGoals > 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
        ctx.fillText('…and ' + extraGoals + ' more goal' + (extraGoals === 1 ? '' : 's'), px + 58, gy);
        gy += 24;
      }
    }

    // Match stats: shots, on target, saves, possession.
    const stats = world.stats;
    const possTotal = world.possession.home + world.possession.away;
    const homePoss = possTotal > 0 ? Math.round((world.possession.home / possTotal) * 100) : 50;
    const rows = [
      ['Shots', stats.shots.home, stats.shots.away],
      ['On target', stats.onTarget.home, stats.onTarget.away],
      ['Saves', stats.saves.home, stats.saves.away],
      ['Possession %', homePoss, 100 - homePoss],
    ];
    let sy = gy + 14;
    ctx.fillStyle = 'rgba(255, 209, 102, 0.9)';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText('MATCH STATS', px + 36, sy);
    sy += 22;
    ctx.font = '15px system-ui, sans-serif';
    for (const row of rows) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.fillText(row[0], px + 36, sy);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'right';
      ctx.fillText(String(row[1]), W / 2 - 24, sy);
      ctx.fillText(String(row[2]), W / 2 + 130, sy);
      ctx.textAlign = 'left';
      sy += 22;
    }

    const blink = 0.55 + Math.sin(world.time * 4) * 0.45;
    ctx.fillStyle = 'rgba(255, 255, 255, ' + blink.toFixed(2) + ')';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Press ENTER to play again', W / 2, py + ph - 30);
  }

  // --------------------------------------------------------------------- draw
  // Draw one frame. Screen shake is deterministic: it is a function of
  // world.time and world.shake, never of Math.random.
  function draw(world) {
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    const sh = world.shake;
    if (sh > 0.1) {
      const ox = sh * (Math.sin(world.time * 127.1) * 0.6 + Math.sin(world.time * 311.7) * 0.4);
      const oy = sh * (Math.cos(world.time * 141.3) * 0.6 + Math.sin(world.time * 271.9) * 0.4);
      ctx.translate(ox, oy);
    }
    drawSky(world);
    drawPitch(world);
    drawPlayers(world);
    drawBall(world);
    drawChargeAndAim(world);
    drawConfetti(world);
    drawShockwaves(world);
    ctx.restore();
    drawHUD(world);
    drawBanner(world);
    if (world.phase === 'title') drawTitle(world);
    if (world.phase === 'fulltime') drawResult(world);
  }

  return { draw };
}

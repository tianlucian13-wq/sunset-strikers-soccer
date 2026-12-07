// Drawing only: the world's state and the current screen in, pixels out.
// The 1280x720 playfield is scaled to fit the window and centred. Canvas
// shapes and text only — no images, no network. The crowd is a fixed set of
// seeded dots; confetti is spawned by the caller when a goal goes in.

import { CENTRE, FIELD, FONT, GOAL, PALETTE, PITCH, PLAYER, TEAMS } from './config.js';
import { createRandom } from './random.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_GOAL = 'goal';
export const SCREEN_OVER = 'over';

const CROWD_COLOURS = ['#f2c94c', '#e14b32', '#2f7de1', '#f4f7f2', '#ff8fa3', '#7dd87d', '#c9a7f5'];
const BOARDS = ['SUNSET STRIKERS', 'MAKE.FUN CUP', 'HARBOUR FOXES', 'STREET SOCCER', 'SUNSET STRIKERS', 'MAKE.FUN CUP'];

function cachedLabel(prefix) {
  let value = -1;
  let text = '';
  return function label(next) {
    if (next !== value) { value = next; text = prefix + next; }
    return text;
  };
}

function clockText(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function createRenderer(canvas) {
  const context = canvas.getContext('2d');
  const view = { scale: 1, x: 0, y: 0 };
  const scoreLabel = cachedLabel('');
  const confetti = [];

  // The crowd never changes: one seeded scatter of dots in the stands.
  const crowd = [];
  {
    const rng = createRandom(7);
    for (let i = 0; i < 900; i += 1) {
      const side = Math.floor(rng() * 4);
      let x; let y;
      if (side === 0) { x = 8 + rng() * (FIELD.width - 16); y = 6 + rng() * 26; }
      else if (side === 1) { x = 8 + rng() * (FIELD.width - 16); y = FIELD.height - 32 + rng() * 26; }
      else if (side === 2) { x = 6 + rng() * 26; y = PITCH.y + rng() * PITCH.height; }
      else { x = FIELD.width - 32 + rng() * 26; y = PITCH.y + rng() * PITCH.height; }
      crowd.push({ x, y, c: CROWD_COLOURS[Math.floor(rng() * CROWD_COLOURS.length)], r: 2 + rng() * 2.4 });
    }
  }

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
  function text(value, x, y, size, color, align = 'left', weight = '') {
    const key = `${weight}${size}`;
    if (!fonts.has(key)) fonts.set(key, `${weight} ${size}px ${FONT}`.trim());
    context.font = fonts.get(key);
    context.fillStyle = color;
    context.textAlign = align;
    context.fillText(value, x, y);
  }

  function drawStands() {
    context.fillStyle = PALETTE.stand;
    context.fillRect(0, 0, FIELD.width, FIELD.height);
    for (const dot of crowd) {
      context.fillStyle = dot.c;
      context.globalAlpha = 0.85;
      context.beginPath();
      context.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
    // Advertising boards around the pitch.
    const boardH = 22;
    for (let i = 0; i < 6; i += 1) {
      const bx = PITCH.x + (i * PITCH.width) / 6;
      context.fillStyle = i % 2 === 0 ? PALETTE.boardA : PALETTE.boardB;
      context.fillRect(bx + 2, PITCH.y - boardH - 4, PITCH.width / 6 - 4, boardH);
      context.fillRect(bx + 2, PITCH.y + PITCH.height + 4, PITCH.width / 6 - 4, boardH);
      text(BOARDS[i], bx + PITCH.width / 12, PITCH.y - boardH + 5, 13, PALETTE.boardText, 'center', '700');
      text(BOARDS[(i + 3) % 6], bx + PITCH.width / 12, PITCH.y + PITCH.height + 9, 13, PALETTE.boardText, 'center', '700');
    }
  }

  function drawPitch() {
    // Mowing stripes.
    const stripes = 10;
    for (let i = 0; i < stripes; i += 1) {
      context.fillStyle = i % 2 === 0 ? PALETTE.grassA : PALETTE.grassB;
      context.fillRect(PITCH.x + (i * PITCH.width) / stripes, PITCH.y, PITCH.width / stripes + 1, PITCH.height);
    }
    context.strokeStyle = PALETTE.line;
    context.lineWidth = 3;
    context.strokeRect(PITCH.x, PITCH.y, PITCH.width, PITCH.height);
    // Halfway line and centre circle.
    context.beginPath();
    context.moveTo(CENTRE.x, PITCH.y);
    context.lineTo(CENTRE.x, PITCH.y + PITCH.height);
    context.stroke();
    context.beginPath();
    context.arc(CENTRE.x, CENTRE.y, 74, 0, Math.PI * 2);
    context.stroke();
    context.fillStyle = PALETTE.line;
    context.beginPath();
    context.arc(CENTRE.x, CENTRE.y, 4, 0, Math.PI * 2);
    context.fill();
    // Penalty boxes and arcs, both ends.
    for (const side of [0, 1]) {
      const x0 = side === 0 ? PITCH.x : PITCH.x + PITCH.width;
      const dir = side === 0 ? 1 : -1;
      context.strokeRect(Math.min(x0, x0 + dir * 150), CENTRE.y - 130, 150, 260);
      context.strokeRect(Math.min(x0, x0 + dir * 62), CENTRE.y - 74, 62, 148);
      context.beginPath();
      context.arc(x0 + dir * 150, CENTRE.y, 62, side === 0 ? -Math.PI / 3 : Math.PI * 2 / 3, side === 0 ? Math.PI / 3 : Math.PI * 4 / 3);
      context.stroke();
      // Corner arcs.
      for (const cy of [PITCH.y, PITCH.y + PITCH.height]) {
        context.beginPath();
        context.arc(x0, cy, 14, 0, Math.PI * 2);
        context.stroke();
      }
    }
    drawGoal(0);
    drawGoal(1);
  }

  function drawGoal(side) {
    const x0 = side === 0 ? PITCH.x : PITCH.x + PITCH.width;
    const dir = side === 0 ? -1 : 1;
    const top = CENTRE.y - GOAL.mouth / 2;
    // Net box.
    context.fillStyle = 'rgba(255,255,255,0.10)';
    context.fillRect(Math.min(x0, x0 + dir * GOAL.depth), top, GOAL.depth, GOAL.mouth);
    context.strokeStyle = PALETTE.net;
    context.lineWidth = 1;
    for (let gx = 0; gx <= GOAL.depth; gx += 8) {
      context.beginPath();
      context.moveTo(x0 + dir * gx, top);
      context.lineTo(x0 + dir * gx, top + GOAL.mouth);
      context.stroke();
    }
    for (let gy = 0; gy <= GOAL.mouth; gy += 8) {
      context.beginPath();
      context.moveTo(x0, top + gy);
      context.lineTo(x0 + dir * GOAL.depth, top + gy);
      context.stroke();
    }
    // Posts and crossbar.
    context.strokeStyle = PALETTE.post;
    context.lineWidth = GOAL.post;
    context.beginPath();
    context.moveTo(x0, top);
    context.lineTo(x0, top + GOAL.mouth);
    context.stroke();
  }

  function drawBall(ball) {
    context.fillStyle = PALETTE.shadow;
    context.beginPath();
    context.ellipse(ball.x + 3, ball.y + 5, 11, 5, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = PALETTE.ball;
    context.beginPath();
    context.arc(ball.x, ball.y, 11, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = '#c8ccd2';
    context.lineWidth = 1.5;
    context.stroke();
    context.fillStyle = PALETTE.ballPatch;
    context.beginPath();
    context.arc(ball.x, ball.y, 3.6, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.arc(ball.x - 6, ball.y - 5, 2, 0, Math.PI * 2);
    context.arc(ball.x + 6, ball.y + 4, 2, 0, Math.PI * 2);
    context.fill();
  }

  function drawPlayers(state, now) {
    for (const p of state.players) {
      const team = TEAMS[p.team];
      const bounce = p.celebrate > 0 ? Math.abs(Math.sin(now / 130)) * -10 : 0;
      const y = p.y + bounce;
      context.fillStyle = PALETTE.shadow;
      context.beginPath();
      context.ellipse(p.x + 2, p.y + 13, 15, 6, 0, 0, Math.PI * 2);
      context.fill();
      // Controlled player: pulsing ring and YOU tag.
      if (p.controlled) {
        const pulse = 3 + Math.sin(now / 240) * 1.5;
        context.strokeStyle = 'rgba(255,255,255,0.95)';
        context.lineWidth = 2.5;
        context.beginPath();
        context.arc(p.x, y, PLAYER.radius + 6 + pulse, 0, Math.PI * 2);
        context.stroke();
        text('YOU', p.x, y - PLAYER.radius - 12, 13, '#ffffff', 'center', '800');
      }
      const kit = p.gk ? (p.team === 0 ? '#f2c94c' : '#9b59d0') : team.colour;
      context.fillStyle = kit;
      context.beginPath();
      context.arc(p.x, y, PLAYER.radius, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = team.dark;
      context.lineWidth = 2.5;
      context.stroke();
      // Facing tick.
      context.strokeStyle = 'rgba(255,255,255,0.9)';
      context.lineWidth = 3;
      context.beginPath();
      context.moveTo(p.x + Math.cos(p.facing) * (PLAYER.radius - 4), y + Math.sin(p.facing) * (PLAYER.radius - 4));
      context.lineTo(p.x + Math.cos(p.facing) * (PLAYER.radius + 5), y + Math.sin(p.facing) * (PLAYER.radius + 5));
      context.stroke();
      // Shirt number.
      context.textBaseline = 'middle';
      text(String(p.num), p.x, y + 1, 15, '#ffffff', 'center', '800');
      context.textBaseline = 'alphabetic';
      // Stumble stars.
      if (p.stumble > 0) {
        text('*', p.x + 14, y - 14, 18, PALETTE.gold, 'center', '800');
      }
    }
  }

  function drawHud(state, ui) {
    const s = state.score;
    const label = `${TEAMS[0].short}  ${s[0]} – ${s[1]}  ${TEAMS[1].short}   ${clockText(state.clock)}`;
    context.font = `800 26px ${FONT}`;
    const w = context.measureText(label).width + 44;
    const x = (FIELD.width - w) / 2;
    context.fillStyle = PALETTE.panel;
    roundRect(context, x, 8, w, 42, 12);
    context.fill();
    context.strokeStyle = 'rgba(255,255,255,0.25)';
    context.lineWidth = 1.5;
    context.stroke();
    text(label, FIELD.width / 2, 38, 26, PALETTE.text, 'center', '800');
    // Mute state, top right.
    text(ui.muted ? 'SOUND OFF · M' : 'SOUND ON · M', FIELD.width - 18, 38, 16, PALETTE.muted, 'right');
    // Shot-charge bar above the controlled player.
    if (ui.charge > 0) {
      const p = state.players[state.controlledId];
      if (p) {
        const bw = 64;
        context.fillStyle = 'rgba(0,0,0,0.55)';
        roundRect(context, p.x - bw / 2, p.y - 52, bw, 10, 5);
        context.fill();
        context.fillStyle = ui.charge > 0.66 ? '#ff5a3c' : PALETTE.gold;
        roundRect(context, p.x - bw / 2 + 2, p.y - 50, (bw - 4) * ui.charge, 6, 3);
        context.fill();
      }
    }
    // Controls hint, bottom centre.
    context.textBaseline = 'alphabetic';
    text('Move WASD / ←↑→↓ · Hold Space to shoot, release to fire · X pass · Shift sprint · Click to shoot at the cursor · P pause', FIELD.width / 2, FIELD.height - 8, 14, PALETTE.muted, 'center');
  }

  function drawPanel(title, lines, prompt, accent) {
    const width = 640;
    const height = 150 + lines.length * 32;
    const x = (FIELD.width - width) / 2;
    const y = (FIELD.height - height) / 2;
    context.fillStyle = 'rgba(6,14,9,0.55)';
    context.fillRect(0, 0, FIELD.width, FIELD.height);
    context.fillStyle = PALETTE.panel;
    roundRect(context, x, y, width, height, 16);
    context.fill();
    context.strokeStyle = accent ?? 'rgba(255,255,255,0.3)';
    context.lineWidth = 2;
    context.stroke();
    text(title, FIELD.width / 2, y + 64, 46, PALETTE.text, 'center', '900');
    lines.forEach((line, i) => {
      text(line, FIELD.width / 2, y + 108 + i * 32, 20, PALETTE.muted, 'center');
    });
    text(prompt, FIELD.width / 2, y + height - 26, 22, PALETTE.gold, 'center', '700');
  }

  function drawConfetti(dt) {
    for (let i = confetti.length - 1; i >= 0; i -= 1) {
      const c = confetti[i];
      c.life -= dt;
      if (c.life <= 0) { confetti.splice(i, 1); continue; }
      c.vy += 320 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.vr * dt;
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

  /** Paint one frame. `ui` carries the HUD extras the world does not own. */
  function draw(state, screen, ui, dt, now) {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = PALETTE.backdrop;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    drawStands();
    drawPitch();
    drawPlayers(state, now);
    drawBall(state.ball);
    drawConfetti(dt);
    if (screen === SCREEN_TITLE) {
      drawPanel('SUNSET STRIKERS', [
        '2-minute street soccer: Sunset Strikers vs Harbour Foxes.',
        'You control the ringed player — the game auto-switches to the',
        'team-mate nearest the ball. Dribble, pass, shoot, win.',
        ui.best > 0 ? `Best result: ${ui.best} goal${ui.best === 1 ? '' : 's'} for Sunset` : 'No wins yet — make this the first.',
      ], 'Press Enter or click to kick off', TEAMS[0].colour);
      return;
    }
    drawHud(state, ui);
    if (ui.banner) {
      const pop = Math.min(1, ui.banner.age / 0.18);
      const scale = 0.6 + 0.4 * pop;
      context.save();
      context.translate(FIELD.width / 2, 210);
      context.scale(scale, scale);
      context.textBaseline = 'middle';
      text(ui.banner.text, 0, 0, 84, ui.banner.colour ?? PALETTE.banner, 'center', '900');
      text(ui.banner.sub, 0, 56, 26, PALETTE.text, 'center', '700');
      context.restore();
      context.textBaseline = 'alphabetic';
    }
    if (screen === SCREEN_PAUSED) {
      drawPanel('Paused', ['The ball waits for no one — except now.', ''], 'Press P to resume', PALETTE.gold);
    } else if (screen === SCREEN_OVER) {
      const home = state.score[0]; const away = state.score[1];
      const result = home > away ? 'SUNSET WIN!' : home < away ? 'FOXES WIN' : 'DRAW';
      const accent = home > away ? TEAMS[0].colour : home < away ? TEAMS[1].colour : PALETTE.gold;
      const total = state.possession[0] + state.possession[1];
      const poss = total > 0 ? Math.round((state.possession[0] / total) * 100) : 50;
      drawPanel(result, [
        `${TEAMS[0].name} ${home} – ${away} ${TEAMS[1].name}`,
        `Shots ${state.stats[0].shots} – ${state.stats[1].shots}   ·   Saves ${state.stats[0].saves} – ${state.stats[1].saves}`,
        `Possession ${poss}% – ${100 - poss}%   ·   Full time after 2 minutes`,
      ], 'Press Enter to play again', accent);
    }
  }

  resize();
  window.addEventListener('resize', resize);
  return {
    draw,
    confettiBurst(x, y, colour) {
      for (let i = 0; i < 130; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const sp = 120 + Math.random() * 320;
        confetti.push({
          x, y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 160,
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 12,
          colour: [colour, PALETTE.gold, '#ffffff', '#7dd87d'][i % 4],
          life: 1.2 + Math.random() * 0.9,
        });
      }
    },
  };
}

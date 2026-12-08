// Canvas renderer: a floodlit night stadium drawn from scratch every frame.
// Deep blue sky, four light pylons with haze cones, crowd dots in the stands,
// striped grass, neon kits and a big centred scoreboard. Everything is
// procedural; the only precomputed data is the crowd and star field, both
// from a fixed seed so screenshots are stable. All text is drawn with
// centre alignment and middle baseline inside its container.

import { PITCH, TEAMS } from './config.js';
import { clamp, makeRng } from './rng.js';
import { formatClock, playerOfMatch } from './model.js';

const FONT = '"Avenir Next", "Segoe UI", system-ui, -apple-system, sans-serif';
const SKIN = ['#f2c79b', '#d99e6a', '#a96b3f', '#7c4a26', '#f7d7b5'];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 1280;
    this.height = 800;
    this.regions = [];
    this.particles = [];
    this.time = 0;
    const rng = makeRng(20261208);
    this.stars = Array.from({ length: 150 }, () => ({
      x: rng.next(), y: rng.next() * 0.3, r: rng.range(0.6, 1.9), tw: rng.range(0, 6.28),
    }));
    this.crowd = [];
    for (let i = 0; i < 2600; i++) {
      this.crowd.push({
        u: rng.next(),
        v: rng.next(),
        side: rng.next() < 0.62 ? 0 : 1,
        hue: rng.pick(['#8fb7ff', '#ffd9ec', '#c9ffe9', '#ffe9b8', '#aab6ff', '#ffffff']),
        phase: rng.range(0, 6.28),
        size: rng.range(1.1, 2.3),
      });
    }
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  layout() {
    // Fill the landscape frame: reserve room for the scoreboard above and
    // the crowd/hint strip below, then stretch the pitch to the remaining
    // width. Rendering uses separate x/y scales (a mild broadcast squash);
    // physics coordinates are untouched, and toWorld inverts the same
    // scales so mouse clicks still land where they are drawn.
    const top = Math.max(104, Math.min(136, this.height * 0.165));
    const availH = Math.max(240, this.height - top - 56);
    const pitchW = Math.min(this.width * 0.905, availH * 2.0);
    const pitchH = Math.min(availH, pitchW / (PITCH.halfLength / PITCH.halfWidth));
    const scaleX = pitchW / (PITCH.halfLength * 2);
    const scaleY = pitchH / (PITCH.halfWidth * 2);
    return {
      cx: this.width / 2,
      cy: top + pitchH / 2,
      top,
      scale: (scaleX + scaleY) / 2,
      scaleX,
      scaleY,
      pitchW,
      pitchH,
    };
  }

  toScreen(layout, x, y) {
    return { x: layout.cx + x * layout.scaleX, y: layout.cy + y * layout.scaleY };
  }

  toWorld(layout, sx, sy) {
    return { x: (sx - layout.cx) / layout.scaleX, y: (sy - layout.cy) / layout.scaleY };
  }

  // Advance celebration particles without drawing, so a frozen screenshot
  // frame shows the burst already spread out instead of a single dot.
  ageParticles(seconds) {
    const steps = Math.max(1, Math.round(seconds * 60));
    const dt = seconds / steps;
    for (let i = 0; i < steps; i++) {
      for (const pt of this.particles) {
        pt.age += dt;
        pt.vy += 7 * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
      }
    }
    this.particles = this.particles.filter((pt) => pt.age < pt.life);
  }

  burst(x, y, colours, count, speed) {
    const rng = makeRng((x * 977 + y * 131 + this.time * 1000) | 0);
    for (let i = 0; i < count; i++) {
      const ang = rng.range(0, Math.PI * 2);
      const v = rng.range(speed * 0.3, speed);
      this.particles.push({
        x, y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v - 2,
        life: rng.range(0.5, 1.4), age: 0,
        colour: rng.pick(colours), size: rng.range(0.08, 0.22),
      });
    }
  }

  handleEvent(state, event) {
    if (event.type === 'goal') {
      const colour = TEAMS[event.team].colour;
      this.burst(event.x, event.y, [colour, '#ffffff', '#ffe95e'], 130, 11);
      this.burst(0, 0, [colour, '#ffffff'], 60, 8);
    } else if (event.type === 'tackle') {
      this.burst(event.x, event.y, ['#bff3ff', '#ffffff'], 16, 4);
    } else if (event.type === 'save') {
      this.burst(event.x, event.y, ['#ffe95e', '#ffffff'], 26, 5);
    } else if (event.type === 'kick' && event.power > 0.55) {
      this.burst(event.x, event.y, ['rgba(255,255,255,0.8)'], 10, 2.6);
    } else if (event.type === 'post') {
      this.burst(event.x, event.y, ['#ffe95e'], 18, 4);
    }
  }

  draw(state, ui) {
    const ctx = this.ctx;
    const layout = this.layout();
    this.regions = [];
    this.drawSky(ctx);
    this.drawStands(ctx, layout, state);
    this.drawFloodlights(ctx, layout);
    this.drawPitch(ctx, layout);
    this.drawGoals(ctx, layout);
    // Title screen: no players or ball behind the menu, so buttons and
    // instructions are never obscured.
    if (state.phase !== 'title') {
      this.drawPlayers(ctx, layout, state, ui);
      this.drawBall(ctx, layout, state);
    }
    this.drawParticles(ctx, layout, ui.frozen ? 0 : ui.dt);
    if (state.banner && state.phase !== 'title') this.drawBanner(ctx, state);
    if (state.phase === 'title') this.drawTitle(ctx, layout, state, ui);
    if (state.phase === 'fulltime') this.drawFullTime(ctx, state);
    // Scoreboard last: menu/full-time veils must never dim it.
    this.drawScoreboard(ctx, state, ui);
    if (state.phase === 'play' && !ui.demo) this.drawHint(ctx, ui);
    if (!ui.frozen) this.time += ui.dt;
  }

  drawSky(ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, this.height);
    grad.addColorStop(0, '#050914');
    grad.addColorStop(0.42, '#0a1730');
    grad.addColorStop(0.75, '#0d2138');
    grad.addColorStop(1, '#071120');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);
    for (const star of this.stars) {
      const alpha = 0.35 + 0.4 * Math.abs(Math.sin(this.time * 0.8 + star.tw));
      ctx.fillStyle = 'rgba(210,230,255,' + alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(star.x * this.width, star.y * this.height, star.r, 0, Math.PI * 2);
      ctx.fill();
    }
    const moonX = this.width * 0.885;
    const moonY = this.height * 0.085;
    const halo = ctx.createRadialGradient(moonX, moonY, 4, moonX, moonY, 74);
    halo.addColorStop(0, 'rgba(220,238,255,0.5)');
    halo.addColorStop(1, 'rgba(220,238,255,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(moonX - 80, moonY - 80, 160, 160);
    ctx.fillStyle = '#e9f4ff';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0a1730';
    ctx.beginPath();
    ctx.arc(moonX + 8, moonY - 4, 14, 0, Math.PI * 2);
    ctx.fill();
  }

  drawStands(ctx, layout, state) {
    const topY = layout.cy - layout.pitchH / 2;
    const bottomY = layout.cy + layout.pitchH / 2;
    // Crowd strips above the hoardings and below the pitch, both fully
    // inside the frame.
    for (const band of [
      { y: topY - 34, h: 30 },
      { y: bottomY + 6, h: Math.max(24, this.height - bottomY - 12) },
    ]) {
      const grad = ctx.createLinearGradient(0, band.y, 0, band.y + band.h);
      grad.addColorStop(0, '#101d38');
      grad.addColorStop(1, '#0a1428');
      ctx.fillStyle = grad;
      ctx.fillRect(0, band.y, this.width, band.h);
      ctx.fillStyle = 'rgba(120,180,255,0.16)';
      ctx.fillRect(0, band.y, this.width, 2);
    }
    // Advertising hoardings with the cup name, inset from both edges so
    // nothing is clipped.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 13px ' + FONT;
    const boards = ['MIDNIGHT CUP', 'NEON DOLPHINS', 'MIDNIGHT FOXES', 'FLOODLIGHT FINAL'];
    const inset = 12;
    const boardW = (this.width - inset * 2) / boards.length;
    boards.forEach((text, i) => {
      const x = inset + boardW * i;
      ctx.fillStyle = i % 2 ? 'rgba(255,46,154,0.22)' : 'rgba(25,227,255,0.2)';
      roundRect(ctx, x + 3, topY - 30, boardW - 6, 24, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(235,248,255,0.95)';
      ctx.fillText(text, x + boardW / 2, topY - 17.5);
    });
    const bounce = 0.6 + state.excitement * 2.6;
    for (const fan of this.crowd) {
      const yBase = bottomY + 9;
      const ySpan = Math.max(8, this.height - bottomY - 20);
      const x = fan.u * this.width;
      const y = yBase + fan.v * ySpan + Math.sin(this.time * 5 + fan.phase) * bounce * fan.v * 0.4;
      ctx.globalAlpha = 0.5 + fan.v * 0.5;
      ctx.fillStyle = fan.hue;
      ctx.fillRect(x, Math.min(y, this.height - 4), fan.size, fan.size);
    }
    ctx.globalAlpha = 1;
  }

  drawFloodlights(ctx, layout) {
    const x0 = layout.cx - layout.pitchW / 2;
    const x1 = layout.cx + layout.pitchW / 2;
    const y0 = layout.cy - layout.pitchH / 2;
    const y1 = layout.cy + layout.pitchH / 2;
    const leftX = Math.max(22, x0 - 46);
    const rightX = Math.min(this.width - 22, x1 + 46);
    const corners = [
      { x: leftX, y: y0 + 34, tx: layout.cx - layout.pitchW * 0.22, ty: layout.cy, pole: -1 },
      { x: rightX, y: y0 + 34, tx: layout.cx + layout.pitchW * 0.22, ty: layout.cy, pole: -1 },
      { x: leftX, y: y1 - 34, tx: layout.cx - layout.pitchW * 0.22, ty: layout.cy, pole: 1 },
      { x: rightX, y: y1 - 34, tx: layout.cx + layout.pitchW * 0.22, ty: layout.cy, pole: 1 },
    ];
    for (const lamp of corners) {
      const cone = ctx.createLinearGradient(lamp.x, lamp.y, lamp.tx, lamp.ty);
      cone.addColorStop(0, 'rgba(190,230,255,0.13)');
      cone.addColorStop(1, 'rgba(190,230,255,0)');
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(lamp.x, lamp.y);
      ctx.lineTo(lamp.tx - layout.pitchW * 0.16, lamp.ty - layout.pitchH * 0.3);
      ctx.lineTo(lamp.tx + layout.pitchW * 0.16, lamp.ty + layout.pitchH * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,190,230,0.6)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(lamp.x, lamp.y + lamp.pole * 8);
      ctx.lineTo(lamp.x, lamp.y + lamp.pole * 30);
      ctx.stroke();
      const glow = ctx.createRadialGradient(lamp.x, lamp.y, 2, lamp.x, lamp.y, 46);
      glow.addColorStop(0, 'rgba(255,255,240,0.95)');
      glow.addColorStop(0.25, 'rgba(200,235,255,0.45)');
      glow.addColorStop(1, 'rgba(200,235,255,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(lamp.x - 48, lamp.y - 48, 96, 96);
      ctx.fillStyle = '#f4fbff';
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 3; c++) {
          ctx.beginPath();
          ctx.arc(lamp.x - 9 + c * 9, lamp.y - 5 + r * 10, 3.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  drawPitch(ctx, layout) {
    const x0 = layout.cx - layout.pitchW / 2;
    const y0 = layout.cy - layout.pitchH / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(25,227,255,0.35)';
    ctx.shadowBlur = 26;
    ctx.fillStyle = '#0a4d2c';
    roundRect(ctx, x0 - 10, y0 - 10, layout.pitchW + 20, layout.pitchH + 20, 14);
    ctx.fill();
    ctx.restore();
    const stripes = 12;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 ? '#0c5a33' : '#0a4f2d';
      ctx.fillRect(x0 + (layout.pitchW / stripes) * i, y0, layout.pitchW / stripes + 1, layout.pitchH);
    }
    const light = ctx.createRadialGradient(layout.cx, layout.cy, 40, layout.cx, layout.cy, layout.pitchW * 0.62);
    light.addColorStop(0, 'rgba(255,255,220,0.13)');
    light.addColorStop(0.7, 'rgba(255,255,220,0.02)');
    light.addColorStop(1, 'rgba(0,0,20,0.28)');
    ctx.fillStyle = light;
    ctx.fillRect(x0, y0, layout.pitchW, layout.pitchH);

    const s = layout.scale;
    const sx = layout.scaleX;
    const sy = layout.scaleY;
    ctx.strokeStyle = 'rgba(245,252,255,0.92)';
    ctx.lineWidth = Math.max(2, s * 0.14);
    ctx.strokeRect(x0, y0, layout.pitchW, layout.pitchH);
    ctx.beginPath();
    ctx.moveTo(layout.cx, y0);
    ctx.lineTo(layout.cx, y0 + layout.pitchH);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(layout.cx, layout.cy, PITCH.centreRadius * sx, PITCH.centreRadius * sy, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(245,252,255,0.95)';
    ctx.beginPath();
    ctx.arc(layout.cx, layout.cy, 3.4, 0, Math.PI * 2);
    ctx.fill();
    for (const dir of [-1, 1]) {
      const lineX = layout.cx + dir * PITCH.halfLength * sx;
      const boxX = dir < 0 ? lineX : lineX - PITCH.boxDepth * sx;
      ctx.strokeRect(boxX, layout.cy - PITCH.boxHalfWidth * sy, PITCH.boxDepth * sx, PITCH.boxHalfWidth * 2 * sy);
      const smallDepth = 4.5;
      const smallX = dir < 0 ? lineX : lineX - smallDepth * sx;
      ctx.strokeRect(smallX, layout.cy - 6 * sy, smallDepth * sx, 12 * sy);
      const spot = this.toScreen(layout, dir * (PITCH.halfLength - PITCH.spotDistance), 0);
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(spot.x, spot.y, 5.2 * sx, 5.2 * sy, 0, dir < 0 ? -0.95 : Math.PI - 0.95, dir < 0 ? 0.95 : Math.PI + 0.95);
      ctx.stroke();
    }
    // Corner arcs: quarter ellipses drawn inside the pitch only.
    for (const [cxSign, cySign] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      const start = Math.atan2(-cySign, -cxSign) - Math.PI / 4;
      ctx.beginPath();
      ctx.ellipse(
        layout.cx + cxSign * PITCH.halfLength * sx,
        layout.cy + cySign * PITCH.halfWidth * sy,
        1.4 * sx, 1.4 * sy, 0, start, start + Math.PI / 2,
      );
      ctx.stroke();
    }
  }

  drawGoals(ctx, layout) {
    const s = layout.scale;
    for (const dir of [-1, 1]) {
      const lineX = layout.cx + dir * PITCH.halfLength * layout.scaleX;
      const backX = lineX + dir * PITCH.goalDepth * layout.scaleX;
      const topY = layout.cy - PITCH.goalHalf * layout.scaleY;
      const botY = layout.cy + PITCH.goalHalf * layout.scaleY;
      ctx.fillStyle = dir < 0 ? 'rgba(25,227,255,0.13)' : 'rgba(255,46,154,0.13)';
      ctx.fillRect(Math.min(lineX, backX), topY, Math.abs(backX - lineX), botY - topY);
      ctx.strokeStyle = 'rgba(230,245,255,0.4)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        const gx = lineX + (backX - lineX) * (i / 4);
        ctx.beginPath();
        ctx.moveTo(gx, topY);
        ctx.lineTo(gx, botY);
        ctx.stroke();
      }
      for (let i = 1; i < 6; i++) {
        const gy = topY + ((botY - topY) / 6) * i;
        ctx.beginPath();
        ctx.moveTo(lineX, gy);
        ctx.lineTo(backX, gy);
        ctx.stroke();
      }
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2.5, s * 0.2);
      ctx.beginPath();
      ctx.moveTo(lineX, topY);
      ctx.lineTo(backX, topY);
      ctx.lineTo(backX, botY);
      ctx.lineTo(lineX, botY);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      for (const py of [topY, botY]) {
        ctx.beginPath();
        ctx.arc(lineX, py, Math.max(3, s * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  drawParticles(ctx, layout, dt) {
    this.particles = this.particles.filter((pt) => (pt.age += dt) < pt.life);
    for (const pt of this.particles) {
      pt.vy += 7 * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      const pos = this.toScreen(layout, pt.x, pt.y);
      ctx.globalAlpha = clamp(1 - pt.age / pt.life, 0, 1);
      ctx.fillStyle = pt.colour;
      const size = Math.max(4.5, pt.size * layout.scale * 2.0);
      ctx.fillRect(pos.x - size / 2, pos.y - size / 2, size, size * 0.62);
    }
    ctx.globalAlpha = 1;
  }

  drawPlayers(ctx, layout, state, ui) {
    const s = layout.scale;
    const sorted = [...state.players].sort((a, b) => a.y - b.y);
    for (const p of sorted) {
      const pos = this.toScreen(layout, p.x, p.y);
      const team = TEAMS[p.team];
      const hop = (p.celebrateHop || 0) * s;
      const r = Math.max(13, s * 0.92);
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.beginPath();
      ctx.ellipse(pos.x + 3, pos.y + r * 0.72, r * 0.95, r * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();

      if (p.id === state.controlledId && state.phase === 'play') {
        const pulse = 1 + Math.sin(this.time * 6) * 0.07;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(pos.x, pos.y + r * 0.66, r * 1.18 * pulse, r * 0.44 * pulse, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y - r * 1.72);
        ctx.lineTo(pos.x - 7, pos.y - r * 1.72 - 10);
        ctx.lineTo(pos.x + 7, pos.y - r * 1.72 - 10);
        ctx.closePath();
        ctx.fill();
        // Stamina arc around the controlled player.
        ctx.strokeStyle = p.stamina > 0.3 ? '#7dff9a' : '#ffb84d';
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y - hop, r * 1.28, -Math.PI / 2, -Math.PI / 2 + p.stamina * Math.PI * 2);
        ctx.stroke();
      }

      const kit = p.role === 'GK' ? (p.team === 0 ? '#c6ff3d' : '#9a5cff') : team.colour;
      const kitDark = p.role === 'GK' ? '#5d7a12' : team.dark;
      ctx.save();
      ctx.translate(pos.x, pos.y - hop);
      if (p.dive > 0) {
        ctx.rotate((p.diveDir || 1) * 0.9);
        ctx.scale(1.45, 0.72);
      }
      const bodyGrad = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.2, 0, 0, r * 1.15);
      bodyGrad.addColorStop(0, '#ffffff');
      bodyGrad.addColorStop(0.28, kit);
      bodyGrad.addColorStop(1, kitDark);
      ctx.fillStyle = bodyGrad;
      ctx.shadowColor = kit;
      ctx.shadowBlur = 13;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      // Shorts band and facing tick.
      ctx.fillStyle = 'rgba(8,12,28,0.55)';
      ctx.beginPath();
      ctx.arc(0, r * 0.52, r * 0.72, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(Math.cos(p.facing) * r * 0.55, Math.sin(p.facing) * r * 0.55);
      ctx.lineTo(Math.cos(p.facing) * r * 1.06, Math.sin(p.facing) * r * 1.06);
      ctx.stroke();
      // Head.
      ctx.fillStyle = SKIN[p.id % SKIN.length];
      ctx.beginPath();
      ctx.arc(0, -r * 0.08, r * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(20,16,12,0.85)';
      ctx.beginPath();
      ctx.arc(0, -r * 0.2, r * 0.4, Math.PI * 1.02, Math.PI * 1.98);
      ctx.fill();
      // Shirt number, centred on the body.
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 ' + Math.round(r * 0.72) + 'px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(p.num), 0, r * 0.34);
      ctx.restore();

      const isCarrier = state.ball.owner === p.id;
      if (isCarrier || p.id === state.controlledId) {
        ctx.font = '800 11px ' + FONT;
        const label = p.name;
        const w = ctx.measureText(label).width + 14;
        const ly = pos.y - r * 2.05;
        ctx.fillStyle = 'rgba(5,10,24,0.78)';
        roundRect(ctx, pos.x - w / 2, ly - 9, w, 18, 9);
        ctx.fill();
        ctx.fillStyle = team.colour;
        ctx.fillText(label, pos.x, ly + 0.5);
      }
    }
    if (ui.charge !== null && ui.charge !== undefined && state.controlledId !== null) {
      const p = state.players[state.controlledId];
      const pos = this.toScreen(layout, p.x, p.y);
      const w = 64;
      ctx.fillStyle = 'rgba(5,10,24,0.8)';
      roundRect(ctx, pos.x - w / 2, pos.y + 26, w, 10, 5);
      ctx.fill();
      ctx.fillStyle = ui.charge > 0.85 ? '#ff5252' : '#ffe95e';
      roundRect(ctx, pos.x - w / 2 + 2, pos.y + 28, (w - 4) * clamp(ui.charge, 0, 1), 6, 3);
      ctx.fill();
    }
  }

  drawBall(ctx, layout, state) {
    const ball = state.ball;
    const pos = this.toScreen(layout, ball.x, ball.y);
    const s = layout.scale;
    const lift = ball.z * s * 0.55;
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.ellipse(pos.x + lift * 0.35, pos.y + 4, Math.max(5, s * 0.3), Math.max(2.4, s * 0.13), 0, 0, Math.PI * 2);
    ctx.fill();
    const r = Math.max(10, s * (0.52 + ball.z * 0.05));
    const grad = ctx.createRadialGradient(pos.x - r * 0.35, pos.y - lift - r * 0.4, r * 0.2, pos.x, pos.y - lift, r * 1.2);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.75, '#e8eef7');
    grad.addColorStop(1, '#9fb2c8');
    ctx.fillStyle = grad;
    ctx.shadowColor = 'rgba(255,255,255,0.75)';
    ctx.shadowBlur = 9;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y - lift, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#16233c';
    for (let i = 0; i < 5; i++) {
      const ang = ball.spin * 2 + (i / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(pos.x + Math.cos(ang) * r * 0.55, pos.y - lift + Math.sin(ang) * r * 0.55, r * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(pos.x, pos.y - lift, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
  }

  drawScoreboard(ctx, state, ui) {
    const cells = [
      { text: TEAMS[0].short, colour: TEAMS[0].colour, w: 74, font: 800, size: 19 },
      { text: String(state.score[0]), colour: '#ffffff', w: 44, font: 900, size: 30 },
      { text: '-', colour: '#9fb6d8', w: 22, font: 900, size: 24 },
      { text: String(state.score[1]), colour: '#ffffff', w: 44, font: 900, size: 30 },
      { text: TEAMS[1].short, colour: TEAMS[1].colour, w: 74, font: 800, size: 19 },
      { text: formatClock(Math.min(state.clock, 120)), colour: '#ffe95e', w: 92, font: 900, size: 27 },
    ];
    const totalW = cells.reduce((sum, c) => sum + c.w, 0) + 28;
    const h = 56;
    const x = this.width / 2 - totalW / 2;
    const y = 16;
    ctx.fillStyle = 'rgba(4,9,22,0.86)';
    ctx.strokeStyle = 'rgba(140,200,255,0.4)';
    ctx.lineWidth = 1.4;
    roundRect(ctx, x, y, totalW, h, 16);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = TEAMS[0].colour;
    roundRect(ctx, x + 8, y + h - 7, totalW / 2 - 12, 3.4, 2);
    ctx.fill();
    ctx.fillStyle = TEAMS[1].colour;
    roundRect(ctx, x + totalW / 2 + 4, y + h - 7, totalW / 2 - 12, 3.4, 2);
    ctx.fill();
    let cursor = x + 14;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const cell of cells) {
      ctx.font = cell.font + ' ' + cell.size + 'px ' + FONT;
      ctx.fillStyle = cell.colour;
      ctx.fillText(cell.text, cursor + cell.w / 2, y + h / 2 - 2);
      cursor += cell.w;
    }
    const tag = ui.demo && !ui.shot ? 'DEMO' : 'DIFFICULTY · ' + state.difficulty.toUpperCase();
    ctx.font = '800 13px ' + FONT;
    const tagW = ctx.measureText(tag).width + 24;
    ctx.fillStyle = 'rgba(4,9,22,0.86)';
    roundRect(ctx, this.width / 2 - tagW / 2, y + h + 6, tagW, 24, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(140,200,255,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#bfe3ff';
    ctx.fillText(tag, this.width / 2, y + h + 18.5);
  }

  drawBanner(ctx, state) {
    const banner = state.banner;
    const isGoal = banner.kind === 'goal';
    const colour = isGoal ? TEAMS[banner.team].colour : '#eaf6ff';
    const cy = this.height * 0.4;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (isGoal) {
      const grad = ctx.createLinearGradient(0, cy - 74, 0, cy + 74);
      grad.addColorStop(0, 'rgba(4,9,22,0)');
      grad.addColorStop(0.5, 'rgba(4,9,22,0.66)');
      grad.addColorStop(1, 'rgba(4,9,22,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, cy - 78, this.width, 156);
    }
    ctx.font = '900 ' + (isGoal ? 96 : 44) + 'px ' + FONT;
    ctx.shadowColor = colour;
    ctx.shadowBlur = isGoal ? 34 : 16;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(banner.text, this.width / 2, cy - (banner.sub ? 18 : 0));
    ctx.shadowBlur = 0;
    if (banner.sub) {
      ctx.font = '800 ' + (isGoal ? 24 : 17) + 'px ' + FONT;
      const w = ctx.measureText(banner.sub).width + 44;
      const pillY = cy + (isGoal ? 52 : 34);
      ctx.fillStyle = 'rgba(4,9,22,0.85)';
      roundRect(ctx, this.width / 2 - w / 2, pillY - 19, w, 38, 19);
      ctx.fill();
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(banner.sub, this.width / 2, pillY + 1);
    }
    ctx.restore();
  }

  drawTitle(ctx, layout, state, ui) {
    const veil = ctx.createLinearGradient(0, 0, 0, this.height);
    veil.addColorStop(0, 'rgba(3,6,16,0.8)');
    veil.addColorStop(0.62, 'rgba(3,6,16,0.58)');
    veil.addColorStop(1, 'rgba(3,6,16,0.5)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = this.width / 2;
    ctx.font = '900 92px ' + FONT;
    ctx.shadowColor = '#19e3ff';
    ctx.shadowBlur = 30;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('MIDNIGHT CUP', cx, this.height * 0.212);
    ctx.shadowBlur = 0;
    ctx.font = '800 21px ' + FONT;
    ctx.fillStyle = '#bfe3ff';
    ctx.fillText('5 v 5  NEON FOOTBALL UNDER THE FLOODLIGHTS', cx, this.height * 0.212 + 62);

    ctx.font = '900 27px ' + FONT;
    const left = TEAMS[0].name;
    const right = TEAMS[1].name;
    const vsY = this.height * 0.212 + 112;
    ctx.fillStyle = TEAMS[0].colour;
    ctx.fillText(left, cx - ctx.measureText(left).width / 2 - 52, vsY);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 22px ' + FONT;
    ctx.fillText('VS', cx, vsY);
    ctx.font = '900 27px ' + FONT;
    ctx.fillStyle = TEAMS[1].colour;
    ctx.fillText(right, cx + ctx.measureText(right).width / 2 + 52, vsY);

    // Difficulty pills, centred as a row.
    const levels = ['amateur', 'pro', 'legend'];
    const pillW = 158;
    const gap = 16;
    const rowW = pillW * 3 + gap * 2;
    const rowY = this.height * 0.565;
    levels.forEach((level, i) => {
      const x = cx - rowW / 2 + i * (pillW + gap);
      const active = state.difficulty === level;
      ctx.fillStyle = active ? 'rgba(25,227,255,0.9)' : 'rgba(6,13,30,0.82)';
      roundRect(ctx, x, rowY - 24, pillW, 48, 24);
      ctx.fill();
      ctx.strokeStyle = active ? '#ffffff' : 'rgba(140,200,255,0.55)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.font = '900 19px ' + FONT;
      ctx.fillStyle = active ? '#04222e' : '#dceeff';
      ctx.fillText(level.toUpperCase(), x + pillW / 2, rowY + 1);
      this.regions.push({ kind: 'difficulty', value: level, x, y: rowY - 24, w: pillW, h: 48 });
    });

    const startY = rowY + 74;
    const startW = 300;
    ctx.fillStyle = '#ff2e9a';
    ctx.shadowColor = '#ff2e9a';
    ctx.shadowBlur = 22;
    roundRect(ctx, cx - startW / 2, startY - 30, startW, 60, 30);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.font = '900 26px ' + FONT;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('KICK OFF', cx, startY + 1);
    this.regions.push({ kind: 'start', x: cx - startW / 2, y: startY - 30, w: startW, h: 60 });

    ctx.font = '700 16.5px ' + FONT;
    const help = 'WASD / Arrows move   ·   Hold SPACE to shoot   ·   X pass / tackle   ·   SHIFT sprint   ·   Click a team-mate to pass';
    const helpW = Math.min(this.width - 48, ctx.measureText(help).width + 44);
    ctx.fillStyle = 'rgba(4,9,22,0.88)';
    roundRect(ctx, cx - helpW / 2, startY + 44, helpW, 36, 18);
    ctx.fill();
    ctx.fillStyle = 'rgba(220,238,255,0.97)';
    ctx.fillText(help, cx, startY + 62.5);
    if (ui.demo && !ui.shot) {
      ctx.font = '800 15px ' + FONT;
      ctx.fillStyle = '#ffe95e';
      ctx.fillText('DEMO MATCH RUNNING — PRESS ANY KEY TO PLAY', cx, startY + 92);
    }
    void layout;
  }

  drawFullTime(ctx, state) {
    ctx.fillStyle = 'rgba(3,6,16,0.55)';
    ctx.fillRect(0, 0, this.width, this.height);
    const cardW = Math.min(680, this.width * 0.88);
    const cardH = 472;
    const x = this.width / 2 - cardW / 2;
    const y = Math.max(116, this.height / 2 - cardH / 2 + 18);
    ctx.fillStyle = 'rgba(6,13,30,0.96)';
    roundRect(ctx, x, y, cardW, cardH, 26);
    ctx.fill();
    ctx.strokeStyle = 'rgba(140,200,255,0.5)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    const cx = this.width / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 54px ' + FONT;
    ctx.shadowColor = '#ffe95e';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('FULL TIME', cx, y + 52);
    ctx.shadowBlur = 0;
    drawTrophy(ctx, cx, y + 112, 30);
    // Team names fitted into their half of the card, centred in it.
    const colW = cardW / 2 - 40;
    for (const team of TEAMS) {
      let size = 30;
      ctx.font = '900 ' + size + 'px ' + FONT;
      while (ctx.measureText(team.name).width > colW && size > 16) {
        size -= 1;
        ctx.font = '900 ' + size + 'px ' + FONT;
      }
      ctx.fillStyle = team.colour;
      ctx.fillText(team.name, cx + (team.id === 0 ? -cardW / 4 : cardW / 4), y + 162);
    }
    ctx.font = '900 76px ' + FONT;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(state.score[0] + ' - ' + state.score[1], cx, y + 218);
    const winner = state.score[0] === state.score[1]
      ? 'HONOURS EVEN UNDER THE LIGHTS'
      : (state.score[0] > state.score[1] ? TEAMS[0].name : TEAMS[1].name) + ' LIFT THE MIDNIGHT CUP';
    ctx.font = '800 18px ' + FONT;
    ctx.fillStyle = '#ffe95e';
    ctx.fillText(winner, cx, y + 264);
    // Scorers centred under the score.
    ctx.font = '700 17px ' + FONT;
    if (state.scorers.length === 0) {
      ctx.fillStyle = '#bfe3ff';
      ctx.fillText('A goalless classic — the keepers take the plaudits', cx, y + 298);
    } else {
      state.scorers.forEach((goal, i) => {
        ctx.fillStyle = TEAMS[goal.team].colour;
        ctx.fillText(goal.name + '  ' + goal.minute + (goal.ownGoal ? ' OG' : ''), cx, y + 298 + i * 24);
      });
    }
    const star = playerOfMatch(state);
    ctx.font = '800 17px ' + FONT;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('PLAYER OF THE MATCH:  ' + star.name + ' (' + TEAMS[star.team].short + ')  ' + star.rating.toFixed(1), cx, y + 348);
    const possTotal = Math.max(1, state.stats.possession[0] + state.stats.possession[1]);
    const poss = Math.round((state.stats.possession[0] / possTotal) * 100);
    ctx.font = '700 15px ' + FONT;
    ctx.fillStyle = '#9fc4e8';
    ctx.fillText('Shots ' + state.stats.shots[0] + ' - ' + state.stats.shots[1] + '    ·    Possession ' + poss + '% - ' + (100 - poss) + '%    ·    Saves ' + state.stats.saves[0] + ' - ' + state.stats.saves[1], cx, y + 380);
    const btnW = 270;
    const btnY = y + 428;
    ctx.fillStyle = '#19e3ff';
    roundRect(ctx, cx - btnW / 2, btnY - 26, btnW, 52, 26);
    ctx.fill();
    ctx.font = '900 20px ' + FONT;
    ctx.fillStyle = '#04222e';
    ctx.fillText('PLAY AGAIN', cx, btnY + 1);
    this.regions.push({ kind: 'restart', x: cx - btnW / 2, y: btnY - 26, w: btnW, h: 52 });
  }

  drawHint(ctx, ui) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 14.5px ' + FONT;
    const text = ui.hasBall
      ? 'SPACE shoot (hold to charge)  ·  X pass  ·  SHIFT sprint  ·  Click team-mate to pass'
      : 'WASD move  ·  X tackle  ·  SHIFT sprint  ·  Click pitch to run there';
    const w = ctx.measureText(text).width + 36;
    ctx.fillStyle = 'rgba(4,9,22,0.72)';
    roundRect(ctx, this.width / 2 - w / 2, this.height - 40, w, 28, 14);
    ctx.fill();
    ctx.fillStyle = 'rgba(220,238,255,0.92)';
    ctx.fillText(text, this.width / 2, this.height - 25.5);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawTrophy(ctx, cx, cy, size) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#ffd94d';
  ctx.shadowColor = '#ffd94d';
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.moveTo(-size * 0.62, -size * 0.8);
  ctx.lineTo(size * 0.62, -size * 0.8);
  ctx.quadraticCurveTo(size * 0.58, size * 0.25, 0, size * 0.38);
  ctx.quadraticCurveTo(-size * 0.58, size * 0.25, -size * 0.62, -size * 0.8);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#ffd94d';
  ctx.lineWidth = size * 0.14;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(side * size * 0.72, -size * 0.42, size * 0.3, side < 0 ? Math.PI * 0.55 : -Math.PI * 0.45, side < 0 ? Math.PI * 1.5 : Math.PI * 0.5);
    ctx.stroke();
  }
  ctx.fillStyle = '#e8b93a';
  ctx.fillRect(-size * 0.14, size * 0.38, size * 0.28, size * 0.34);
  ctx.fillRect(-size * 0.46, size * 0.72, size * 0.92, size * 0.18);
  ctx.restore();
}

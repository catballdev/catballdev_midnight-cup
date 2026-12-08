// Midnight Cup entry point: wires keyboard and mouse into the simulation,
// runs it at a fixed 60 steps per second whatever the display refresh is,
// and handles the title screen, attract-mode demo and screenshot URLs.
//
// Screenshot and demo parameters (all optional):
//   ?shot=start|play|goal|end&seed=2   deterministic staged frames
//   ?seed=2&demo=1&t=75                AI vs AI fast-forwarded to 01:15
//   &live=1                            keep playing after the fast-forward

import { STEP } from './config.js';
import { createMatch, drainEvents, startMatch } from './model.js';
import { stepMatch } from './physics.js';
import { Renderer } from './render.js';
import { StadiumAudio } from './audio.js';

const params = new URLSearchParams(window.location.search);
const seed = Number(params.get('seed') || 2) || 2;
const shot = params.get('shot');
const demoParam = params.get('demo') === '1';
const targetTime = params.get('t') !== null ? Number(params.get('t')) : null;
const keepLive = params.get('live') === '1';

const canvas = document.getElementById('game');
const statusLine = document.getElementById('status');
const renderer = new Renderer(canvas);
const audio = new StadiumAudio();
renderer.resize();
window.addEventListener('resize', () => renderer.resize());

const state = createMatch(seed, params.get('difficulty') || 'pro');
const ui = {
  dt: STEP,
  demo: false,
  shot: Boolean(shot),
  charge: null,
  hasBall: false,
  paused: false,
  frozen: false,
  idleSeconds: 0,
};

const keys = new Set();
let passQueued = false;
let tackleQueued = false;
let passTargetQueued = null;
let clickTarget = null;
let chargeStartedAt = null;

function fastForward(until) {
  let guard = 0;
  while (!until() && guard < 60 * 400) {
    stepMatch(state, null);
    drainEvents(state);
    guard += 1;
  }
}

function stageShot() {
  if (shot === 'start') {
    ui.frozen = !keepLive;
    return;
  }
  state.demo = true;
  ui.demo = true;
  startMatch(state);
  if (shot === 'play') {
    fastForward(() => state.clock >= 75);
    // Stage the frozen frame for composition only (score/clock untouched):
    // spread both teams across the pitch around the ball instead of the
    // natural right-third cluster at 01:15.
    const pose = {
      KAI: [-30.5, 0], REN: [-16, -8], SOL: [-13, 7.5], JUNO: [-2, -4.5],
      VEGA: [14.5, 3], NOX: [29.5, 0], RUE: [24, 7], ASH: [22, -6],
      MIRA: [8, -8.5], ORION: [2, 9],
    };
    for (const p of state.players) {
      const spot = pose[p.name];
      if (spot) { p.x = spot[0]; p.y = spot[1]; p.vx = 0; p.vy = 0; }
    }
  } else if (shot === 'goal') {
    fastForward(() => state.phase === 'goal');
    // Only a few steps: the ball stays inside the net (further steps let
    // it drift out past the far post). Spread a few players into the
    // left half so the frame is not empty there.
    for (let i = 0; i < 6; i++) stepMatch(state, null);
    drainEvents(state);
    const pose = { REN: [-10, -6], ORION: [-6, 4.5], JUNO: [10, 9], MIRA: [14, -9.5] };
    for (const p of state.players) {
      const spot = pose[p.name];
      if (spot) { p.x = spot[0]; p.y = spot[1]; }
    }
    renderer.handleEvent(state, { type: 'goal', team: state.scorers[state.scorers.length - 1].team, x: state.ball.x, y: state.ball.y });
    renderer.ageParticles(0.5);
  } else if (shot === 'end') {
    fastForward(() => state.phase === 'fulltime');
    for (let i = 0; i < 30; i++) stepMatch(state, null);
    drainEvents(state);
  } else if (targetTime !== null) {
    fastForward(() => state.clock >= targetTime || state.phase === 'fulltime');
  }
  ui.frozen = !keepLive;
}

if (shot || demoParam || targetTime !== null) {
  stageShot();
}

function beginHumanMatch() {
  state.demo = false;
  ui.demo = false;
  ui.frozen = false;
  ui.paused = false;
  ui.idleSeconds = 0;
  clickTarget = null;
  startMatch(state);
  statusLine.textContent = 'Match started. Neon Dolphins against Midnight Foxes.';
}

function backToTitle() {
  state.demo = false;
  ui.demo = false;
  ui.frozen = false;
  const fresh = createMatch(seed, state.difficulty);
  Object.assign(state, fresh);
  ui.idleSeconds = 0;
}

function noteInput() {
  ui.idleSeconds = 0;
  audio.unlock();
  if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume();
}

window.addEventListener('keydown', (event) => {
  const code = event.code;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) event.preventDefault();
  if (event.repeat) return;
  noteInput();
  keys.add(code);
  if (ui.demo && state.phase !== 'title' && !shot) {
    backToTitle();
    return;
  }
  if (state.phase === 'title') {
    if (code === 'Digit1') state.difficulty = 'amateur';
    if (code === 'Digit2') state.difficulty = 'pro';
    if (code === 'Digit3') state.difficulty = 'legend';
    if (code === 'Enter' || code === 'Space') beginHumanMatch();
    return;
  }
  if (state.phase === 'fulltime') {
    if (code === 'Enter' || code === 'Space') beginHumanMatch();
    if (code === 'Escape') backToTitle();
    return;
  }
  if (code === 'KeyP' || code === 'Escape') ui.paused = !ui.paused;
  if (code === 'KeyX') {
    passQueued = true;
    tackleQueued = true;
  }
  if (code === 'Space' && chargeStartedAt === null) {
    chargeStartedAt = performance.now();
    tackleQueued = true;
  }
});

window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  if (event.code === 'Space' && chargeStartedAt !== null) {
    const held = (performance.now() - chargeStartedAt) / 850;
    chargeStartedAt = null;
    ui.charge = null;
    if (state.phase === 'play' && !ui.demo) {
      pendingShot = Math.min(1, 0.25 + held);
    }
  }
});

let pendingShot = null;

canvas.addEventListener('pointerdown', (event) => {
  noteInput();
  const x = event.clientX;
  const y = event.clientY;
  for (const region of renderer.regions) {
    if (x >= region.x && x <= region.x + region.w && y >= region.y && y <= region.y + region.h) {
      audio.handle({ type: 'ui' });
      if (region.kind === 'difficulty') state.difficulty = region.value;
      if (region.kind === 'start' || region.kind === 'restart') beginHumanMatch();
      return;
    }
  }
  if (ui.demo && !shot) {
    backToTitle();
    return;
  }
  if (state.phase === 'title') {
    beginHumanMatch();
    return;
  }
  if (state.phase === 'fulltime') return;
  const world = renderer.toWorld(renderer.layout(), x, y);
  let clickedMate = null;
  let best = 2.1;
  for (const p of state.players) {
    if (p.team !== 0 || p.role === 'GK' || p.id === state.controlledId) continue;
    const d = Math.hypot(p.x - world.x, p.y - world.y);
    if (d < best) { best = d; clickedMate = p; }
  }
  if (clickedMate && state.ball.owner === state.controlledId) {
    passTargetQueued = clickedMate.id;
  } else {
    clickTarget = {
      x: Math.max(-32, Math.min(32, world.x)),
      y: Math.max(-20, Math.min(20, world.y)),
    };
  }
});

function buildInput() {
  let moveX = 0;
  let moveY = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) moveX -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) moveX += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) moveY -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) moveY += 1;
  const mag = Math.hypot(moveX, moveY);
  if (mag > 1) { moveX /= mag; moveY /= mag; }
  if (mag > 0.1) clickTarget = null;
  const input = {
    moveX,
    moveY,
    sprint: keys.has('ShiftLeft') || keys.has('ShiftRight'),
    passPressed: passQueued,
    tacklePressed: tackleQueued,
    passTargetId: passTargetQueued,
    shootReleased: pendingShot,
    clickTarget,
  };
  passQueued = false;
  tackleQueued = false;
  passTargetQueued = null;
  pendingShot = null;
  return input;
}

let lastFrame = performance.now();
let accumulator = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  ui.dt = elapsed;

  if (chargeStartedAt !== null && state.phase === 'play') {
    ui.charge = Math.min(1, 0.25 + (now - chargeStartedAt) / 850);
  }

  // Attract mode: twenty idle seconds on the title screen starts a demo.
  if (state.phase === 'title' && !ui.frozen) {
    ui.idleSeconds += elapsed;
    if (ui.idleSeconds > 20) {
      state.demo = true;
      ui.demo = true;
      startMatch(state);
    }
  }

  if (!ui.paused && !ui.frozen) {
    accumulator += elapsed;
    let steps = 0;
    while (accumulator >= STEP && steps < 5) {
      stepMatch(state, ui.demo ? null : buildInput());
      accumulator -= STEP;
      steps += 1;
    }
    if (steps === 5) accumulator = 0;
  }

  for (const event of drainEvents(state)) {
    audio.handle(event);
    renderer.handleEvent(state, event);
    if (event.type === 'goal') {
      statusLine.textContent = 'Goal. Score ' + state.score[0] + ' to ' + state.score[1] + '.';
    }
    if (event.type === 'fulltime') {
      statusLine.textContent = 'Full time. Final score ' + state.score[0] + ' to ' + state.score[1] + '.';
    }
  }
  audio.setExcitement(state.excitement);
  ui.hasBall = state.ball.owner !== null && state.ball.owner === state.controlledId;
  renderer.draw(state, ui);
  if (ui.paused) {
    const ctx = renderer.ctx;
    ctx.fillStyle = 'rgba(3,6,16,0.55)';
    ctx.fillRect(0, 0, renderer.width, renderer.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 54px "Avenir Next", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('PAUSED', renderer.width / 2, renderer.height / 2);
  }
}

requestAnimationFrame(frame);

// A small handle for automated checks and screenshot tooling.
window.__game = {
  get phase() { return state.phase; },
  get score() { return [...state.score]; },
  get clock() { return state.clock; },
  get demo() { return ui.demo; },
  state,
  step(count) {
    for (let i = 0; i < count; i++) stepMatch(state, ui.demo ? null : buildInput());
    drainEvents(state);
  },
};

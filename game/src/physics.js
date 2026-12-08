// Fixed-step simulation: movement, ball flight, collisions, possession,
// tackles, saves, restarts and the phase machine. stepMatch advances the
// world by exactly 1/60s; the renderer may run at any refresh rate, the
// match underneath never changes speed. AI intent comes from ai.js, human
// intent arrives as a plain input object, both end up as target velocities
// and kick actions executed here so the rules live in one place.

import { BALL, MATCH_SECONDS, PITCH, PLAYER, STEP, TEAMS } from './config.js';
import { clamp, dist } from './rng.js';
import {
  finishMatch, goalCentre, lineUpForKickoff, ownGoalCentre, pushEvent, registerGoal,
} from './model.js';
import { assignJobs, carrierAction, keeperTarget, offBallTarget } from './ai.js';

export function stepMatch(state, input) {
  state.phaseTime += STEP;
  if (state.banner) {
    state.banner.ttl = (state.banner.ttl ?? state.banner.until) - STEP;
    if (state.banner.ttl <= 0) state.banner = null;
  }
  state.excitement = Math.max(0.22, state.excitement - STEP * 0.16);

  if (state.phase === 'title') {
    idleSway(state);
    return;
  }
  if (state.phase === 'kickoff') {
    movePlayers(state, input, true);
    glueBallToOwner(state);
    if (state.phaseTime > 1.15) {
      state.phase = 'play';
      state.phaseTime = 0;
      pushEvent(state, 'whistle', {});
    }
    return;
  }
  if (state.phase === 'goal') {
    celebrate(state);
    stepBall(state, true);
    if (state.phaseTime > 2.6) {
      if (state.clock >= MATCH_SECONDS) {
        finishMatch(state);
      } else {
        lineUpForKickoff(state, 1 - state.scorers[state.scorers.length - 1].team);
        state.phase = 'kickoff';
        state.phaseTime = 0;
      }
    }
    return;
  }
  if (state.phase === 'fulltime') {
    idleSway(state);
    stepBall(state, true);
    return;
  }

  // phase === 'play'
  state.clock += STEP;
  state.kickoffGrace = Math.max(0, (state.kickoffGrace || 0) - STEP);
  if (state.throwIn) {
    stepThrowIn(state);
    movePlayers(state, input, true);
    return;
  }
  assignJobs(state);
  decideActions(state, input);
  movePlayers(state, input, false);
  stepBall(state, false);
  resolvePossession(state);
  if (state.ball.owner !== null) {
    state.stats.possession[state.players[state.ball.owner].team] += STEP;
  }
  if (state.clock >= MATCH_SECONDS && state.phase === 'play') finishMatch(state);
}

function idleSway(state) {
  for (const p of state.players) {
    const sway = Math.sin(state.phaseTime * 1.4 + p.id * 1.7) * 0.35;
    p.x += (p.home.x + sway - p.x) * STEP * 2;
    p.y += (p.home.y - p.y) * STEP * 2;
  }
  if (state.ball.owner !== null) glueBallToOwner(state);
}

function celebrate(state) {
  const scoringTeam = state.scorers[state.scorers.length - 1].team;
  for (const p of state.players) {
    if (p.team === scoringTeam && p.role !== 'GK') {
      const hop = Math.abs(Math.sin(state.phaseTime * 7 + p.id)) * 0.4;
      p.x += Math.cos(p.facing) * STEP * 1.6;
      p.y += Math.sin(p.facing) * STEP * 1.6;
      p.celebrateHop = hop;
    } else {
      p.celebrateHop = 0;
    }
  }
}

function stepThrowIn(state) {
  const restart = state.throwIn;
  restart.timer -= STEP;
  state.ball.x = restart.x;
  state.ball.y = restart.y;
  state.ball.z = restart.label === 'THROW-IN' ? 1.4 : 0;
  state.ball.vx = 0;
  state.ball.vy = 0;
  state.ball.vz = 0;
  if (restart.timer <= 0) {
    const thrower = state.players[restart.playerId];
    thrower.x = restart.x - TEAMS[restart.team].attackDir * 0.4;
    thrower.y = restart.y;
    state.ball.owner = thrower.id;
    state.ball.z = 0;
    state.lastTouch = restart.team;
    state.throwIn = null;
    pushEvent(state, 'restart', { label: restart.label });
  }
}

function startRestart(state, teamId, x, y, label) {
  let nearest = null;
  let best = Infinity;
  for (const p of state.players) {
    if (p.team !== teamId || p.role === 'GK') continue;
    const d = dist(p.x, p.y, x, y);
    if (d < best) { best = d; nearest = p; }
  }
  if (label === 'GOAL KICK') nearest = state.players[teamId * 5];
  state.ball.owner = null;
  state.throwIn = { team: teamId, x, y, label, timer: 0.65, playerId: nearest.id };
  state.banner = { text: label, sub: TEAMS[teamId].name + ' ball', ttl: 1.1, kind: 'info' };
}

// --- decisions -----------------------------------------------------------

function decideActions(state, input) {
  const owner = state.ball.owner !== null ? state.players[state.ball.owner] : null;
  for (const p of state.players) {
    p.kickCooldown = Math.max(0, p.kickCooldown - STEP);
    p.tackleCooldown = Math.max(0, p.tackleCooldown - STEP);
    p.stun = Math.max(0, p.stun - STEP);
    if (p.stun > 0) continue;
    const isHuman = !state.demo && p.id === state.controlledId;
    if (owner && p.id === owner.id) {
      if (isHuman) humanCarrier(state, p, input);
      else if (state.clock >= p.brain.thinkAt) {
        const action = carrierAction(state, p);
        if (action) executeKick(state, p, action);
      }
    } else if (!isHuman && owner && owner.team !== p.team && p.role !== 'GK') {
      maybeTackle(state, p, owner);
    }
  }
  if (!state.demo && input) {
    const controlled = state.players[state.controlledId];
    if (controlled && (!owner || owner.id !== controlled.id)) {
      if (input.tacklePressed && owner && owner.team !== controlled.team) {
        attemptTackle(state, controlled, owner, 0.62);
      }
    }
  }
}

function humanCarrier(state, p, input) {
  if (!input) return;
  if (input.passTargetId !== null && input.passTargetId !== undefined) {
    const target = state.players[input.passTargetId];
    if (target && target.team === p.team && target.id !== p.id) {
      executeKick(state, p, { kind: 'pass', targetId: target.id });
      return;
    }
  }
  if (input.passPressed) {
    const target = bestPassTarget(state, p, input);
    if (target) executeKick(state, p, { kind: 'pass', targetId: target.id });
    return;
  }
  if (input.shootReleased !== null && input.shootReleased !== undefined) {
    const goal = goalCentre(p.team);
    let aimX = goal.x;
    let aimY = clamp(input.moveY * 6, -PITCH.goalHalf + 0.5, PITCH.goalHalf - 0.5);
    if (Math.abs(input.moveX) > 0.2 || Math.abs(input.moveY) > 0.2) {
      aimY = clamp(p.y + input.moveY * 14, -PITCH.goalHalf + 0.4, PITCH.goalHalf - 0.4);
    }
    executeKick(state, p, { kind: 'shoot', aimX, aimY, power: input.shootReleased });
  }
}

export function bestPassTarget(state, p, input) {
  let best = null;
  let bestScore = -Infinity;
  for (const mate of state.players) {
    if (mate.team !== p.team || mate.id === p.id || mate.role === 'GK') continue;
    const d = dist(p.x, p.y, mate.x, mate.y);
    if (d < 3 || d > 34) continue;
    let score = (mate.x - p.x) * TEAMS[p.team].attackDir * 0.12 - d * 0.04;
    if (input && (Math.abs(input.moveX) > 0.2 || Math.abs(input.moveY) > 0.2)) {
      const dot = ((mate.x - p.x) * input.moveX + (mate.y - p.y) * input.moveY) / (d || 1);
      score += dot * 2.4;
    }
    if (score > bestScore) { bestScore = score; best = mate; }
  }
  return best;
}

function maybeTackle(state, p, owner) {
  if (p.tackleCooldown > 0) return;
  const d = dist(p.x, p.y, owner.x, owner.y);
  if (d > PLAYER.tackleRadius) return;
  const brain = p.team === 1 && !state.demo ? state.brainParams : null;
  const skill = brain ? brain.tackleSkill : 0.55;
  attemptTackle(state, p, owner, skill);
}

export function attemptTackle(state, p, owner, skill) {
  if (p.tackleCooldown > 0 || p.stun > 0) return;
  p.tackleCooldown = 1.25;
  state.stats.tackles[p.team] += 1;
  const facingDot = Math.cos(owner.facing - Math.atan2(p.y - owner.y, p.x - owner.x));
  const chance = clamp(skill + facingDot * 0.12 - owner.stamina * 0.08, 0.12, 0.9);
  if (state.rng.next() < chance) {
    p.rating += 0.22;
    state.ball.owner = null;
    state.ball.lastKicker = p.id;
    state.lastTouch = p.team;
    const poke = Math.atan2(state.ball.y - owner.y, state.ball.x - owner.x) + state.rng.gauss() * 0.5;
    state.ball.vx = Math.cos(poke) * 5.5 + p.vx * 0.4;
    state.ball.vy = Math.sin(poke) * 5.5 + p.vy * 0.4;
    state.ball.vz = 0.8;
    state.ball.looseTimer = 0.25;
    owner.stun = Math.max(owner.stun, 0.35);
    pushEvent(state, 'tackle', { x: p.x, y: p.y, team: p.team });
  } else {
    p.stun = 0.75;
    owner.rating += 0.12;
    pushEvent(state, 'tackleMiss', { x: p.x, y: p.y });
  }
}

// --- kicking -------------------------------------------------------------

export function executeKick(state, p, action) {
  const ball = state.ball;
  if (ball.owner !== p.id) return;
  ball.owner = null;
  ball.lastKicker = p.id;
  state.lastTouch = p.team;
  p.kickCooldown = 0.45;
  if (action.kind === 'pass') {
    const target = state.players[action.targetId];
    const lead = 0.55;
    const tx = target.x + target.vx * lead;
    const ty = target.y + target.vy * lead;
    const d = dist(ball.x, ball.y, tx, ty);
    const speed = clamp(7.5 + d * 1.0, 9, BALL.passSpeed + 5);
    const err = (action.aimError || 0) * state.rng.gauss();
    const ang = Math.atan2(ty - ball.y, tx - ball.x) + err;
    ball.vx = Math.cos(ang) * speed;
    ball.vy = Math.sin(ang) * speed;
    ball.vz = d > 18 ? 2.6 : 0.4;
    ball.looseTimer = 0.3;
    state.stats.passes[p.team] += 1;
    p.rating += 0.03;
    pushEvent(state, 'kick', { power: 0.35, x: ball.x, y: ball.y });
  } else if (action.kind === 'shoot') {
    const power = clamp(action.power ?? 0.65, 0.15, 1);
    const err = (action.aimError || 0) * state.rng.gauss();
    const ang = Math.atan2(action.aimY - ball.y, action.aimX - ball.x) + err;
    const speed = 13 + power * (BALL.maxShotSpeed - 13);
    ball.vx = Math.cos(ang) * speed;
    ball.vy = Math.sin(ang) * speed;
    ball.vz = 1.2 + power * power * 6.4;
    ball.looseTimer = 0.35;
    state.stats.shots[p.team] += 1;
    state.excitement = Math.min(1, state.excitement + 0.35);
    pushEvent(state, 'kick', { power, x: ball.x, y: ball.y });
  } else if (action.kind === 'clear') {
    const dir = TEAMS[p.team].attackDir;
    const ang = Math.atan2(action.aimY - ball.y, action.aimX - ball.x);
    ball.vx = Math.cos(ang) * 19;
    ball.vy = Math.sin(ang) * 19;
    ball.vz = 5.2;
    ball.looseTimer = 0.4;
    pushEvent(state, 'kick', { power: 0.7, x: ball.x, y: ball.y });
    void dir;
  }
  p.facing = Math.atan2(ball.vy, ball.vx);
}

// --- movement ------------------------------------------------------------

function movePlayers(state, input, gentle) {
  updateControlled(state);
  for (const p of state.players) {
    let tx;
    let ty;
    let wantSprint = false;
    let speedCap = PLAYER.runSpeed;
    const isHuman = !state.demo && p.id === state.controlledId && state.phase === 'play';
    if (p.role === 'GK') {
      const spot = keeperTarget(state, p);
      tx = spot.x;
      ty = spot.y;
      wantSprint = spot.urgent;
      speedCap = spot.urgent ? PLAYER.sprintSpeed : PLAYER.runSpeed;
    } else if (isHuman && input) {
      const mag = Math.hypot(input.moveX, input.moveY);
      if (mag > 0.12) {
        tx = p.x + (input.moveX / mag) * 6;
        ty = p.y + (input.moveY / mag) * 6;
        wantSprint = input.sprint;
        speedCap = input.sprint ? PLAYER.sprintSpeed : PLAYER.runSpeed;
        if (mag < 0.55) speedCap = PLAYER.walkSpeed + mag * 3;
      } else if (input.clickTarget) {
        tx = input.clickTarget.x;
        ty = input.clickTarget.y;
        wantSprint = dist(p.x, p.y, tx, ty) > 9;
        speedCap = wantSprint ? PLAYER.sprintSpeed : PLAYER.runSpeed;
      } else {
        tx = p.x;
        ty = p.y;
        speedCap = 0;
      }
    } else {
      const spot = offBallTarget(state, p);
      tx = spot.x;
      ty = spot.y;
      wantSprint = spot.sprint;
      speedCap = spot.sprint ? PLAYER.sprintSpeed : PLAYER.runSpeed;
      if (gentle) speedCap = Math.min(speedCap, PLAYER.walkSpeed + 1.4);
    }
    if (p.stun > 0) speedCap = Math.min(speedCap, 1.2);
    if (state.ball.owner === p.id) speedCap *= 0.94;
    if (p.stamina < 0.14) speedCap = Math.min(speedCap, PLAYER.runSpeed);

    const dx = tx - p.x;
    const dy = ty - p.y;
    const d = Math.hypot(dx, dy);
    let desiredX = 0;
    let desiredY = 0;
    if (d > 0.25 && speedCap > 0) {
      const arrive = clamp(d / 2.2, 0.25, 1);
      desiredX = (dx / d) * speedCap * arrive;
      desiredY = (dy / d) * speedCap * arrive;
    }
    const dvx = desiredX - p.vx;
    const dvy = desiredY - p.vy;
    const dv = Math.hypot(dvx, dvy);
    const maxDelta = (dv > 0 && (desiredX * p.vx + desiredY * p.vy) < 0 ? PLAYER.brake : PLAYER.accel) * STEP;
    if (dv > maxDelta) {
      p.vx += (dvx / dv) * maxDelta;
      p.vy += (dvy / dv) * maxDelta;
    } else {
      p.vx = desiredX;
      p.vy = desiredY;
    }
    p.x += p.vx * STEP;
    p.y += p.vy * STEP;
    p.x = clamp(p.x, -PITCH.halfLength - 1.2, PITCH.halfLength + 1.2);
    p.y = clamp(p.y, -PITCH.halfWidth - 1.2, PITCH.halfWidth + 1.2);

    const speed = Math.hypot(p.vx, p.vy);
    p.sprinting = wantSprint && speed > PLAYER.runSpeed + 0.4;
    if (p.sprinting) p.stamina = clamp(p.stamina - PLAYER.staminaDrain * STEP, 0, 1);
    else p.stamina = clamp(p.stamina + PLAYER.staminaRegen * STEP, 0, 1);
    if (speed > 0.7) {
      const targetFacing = Math.atan2(p.vy, p.vx);
      let turn = targetFacing - p.facing;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      p.facing += clamp(turn, -9 * STEP, 9 * STEP);
    }
  }
  separatePlayers(state);
  if (state.ball.owner !== null) glueBallToOwner(state);
}

function separatePlayers(state) {
  const min = PLAYER.radius * 2;
  for (let i = 0; i < state.players.length; i++) {
    for (let j = i + 1; j < state.players.length; j++) {
      const a = state.players[i];
      const b = state.players[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.001 && d < min) {
        const push = ((min - d) / 2) * 0.8;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
  }
}

function glueBallToOwner(state) {
  const owner = state.players[state.ball.owner];
  if (!owner) return;
  const ahead = 0.78;
  state.ball.x = owner.x + Math.cos(owner.facing) * ahead;
  state.ball.y = owner.y + Math.sin(owner.facing) * ahead;
  state.ball.z = 0;
  state.ball.vx = owner.vx;
  state.ball.vy = owner.vy;
  state.ball.vz = 0;
}

export function updateControlled(state) {
  if (state.demo) {
    state.controlledId = null;
    return;
  }
  const owner = state.ball.owner !== null ? state.players[state.ball.owner] : null;
  if (owner && owner.team === 0 && owner.role !== 'GK') {
    state.controlledId = owner.id;
    return;
  }
  let nearest = null;
  let best = Infinity;
  for (const p of state.players) {
    if (p.team !== 0 || p.role === 'GK') continue;
    const d = dist(p.x, p.y, state.ball.x, state.ball.y);
    if (d < best) { best = d; nearest = p; }
  }
  const current = state.controlledId !== null ? state.players[state.controlledId] : null;
  if (!current || current.team !== 0 || current.role === 'GK') {
    state.controlledId = nearest.id;
    return;
  }
  const currentDist = dist(current.x, current.y, state.ball.x, state.ball.y);
  if (nearest.id !== current.id && best < currentDist - 2.4) state.controlledId = nearest.id;
}

// --- ball ----------------------------------------------------------------

function stepBall(state, settled) {
  const ball = state.ball;
  if (ball.owner !== null) return;
  ball.looseTimer = Math.max(0, ball.looseTimer - STEP);
  const speed = Math.hypot(ball.vx, ball.vy);
  const drag = ball.z > 0.05 ? BALL.airDrag : BALL.groundFriction;
  const decay = Math.exp(-drag * STEP * (ball.z > 0.05 ? 1 : 1 + speed * 0.05));
  ball.vx *= decay;
  ball.vy *= decay;
  if (ball.z > 0 || ball.vz > 0) {
    ball.vz -= BALL.gravity * STEP;
    ball.z += ball.vz * STEP;
    if (ball.z <= 0) {
      ball.z = 0;
      if (Math.abs(ball.vz) > 1.6) {
        ball.vz = -ball.vz * BALL.bounce;
        pushEvent(state, 'bounce', { x: ball.x, y: ball.y });
      } else ball.vz = 0;
    }
  }
  ball.x += ball.vx * STEP;
  ball.y += ball.vy * STEP;
  ball.spin += speed * STEP;

  // Goal posts are solid circles; a shot can clang off and stay alive.
  for (const gx of [-PITCH.halfLength, PITCH.halfLength]) {
    for (const gy of [-PITCH.goalHalf, PITCH.goalHalf]) {
      const d = dist(ball.x, ball.y, gx, gy);
      const min = BALL.radius + 0.16;
      if (d < min && ball.z < 2.7) {
        const nx = (ball.x - gx) / (d || 1);
        const ny = (ball.y - gy) / (d || 1);
        ball.x = gx + nx * min;
        ball.y = gy + ny * min;
        const dot = ball.vx * nx + ball.vy * ny;
        if (dot < 0) {
          ball.vx -= (1 + BALL.postBounce) * dot * nx;
          ball.vy -= (1 + BALL.postBounce) * dot * ny;
          state.excitement = Math.min(1, state.excitement + 0.3);
          pushEvent(state, 'post', { x: gx, y: gy });
        }
      }
    }
  }

  if (settled) {
    ball.x = clamp(ball.x, -PITCH.halfLength - PITCH.goalDepth, PITCH.halfLength + PITCH.goalDepth);
    ball.y = clamp(ball.y, -PITCH.halfWidth - 2, PITCH.halfWidth + 2);
    return;
  }

  // Goals first, then the rest of the boundary.
  if (Math.abs(ball.x) > PITCH.halfLength + 0.1 && Math.abs(ball.y) < PITCH.goalHalf && ball.z < 2.6) {
    const scoringTeam = ball.x > 0 ? 0 : 1;
    ball.vx *= 0.25;
    ball.vy *= 0.25;
    registerGoal(state, scoringTeam);
    return;
  }
  if (Math.abs(ball.y) > PITCH.halfWidth + 0.4) {
    const team = state.lastTouch === 0 ? 1 : 0;
    startRestart(state, team, clamp(ball.x, -PITCH.halfLength + 2, PITCH.halfLength - 2), Math.sign(ball.y) * (PITCH.halfWidth - 0.4), 'THROW-IN');
    return;
  }
  if (Math.abs(ball.x) > PITCH.halfLength + 0.4) {
    const defendingTeam = ball.x > 0 ? 1 : 0;
    if (state.lastTouch === defendingTeam) {
      const team = 1 - defendingTeam;
      startRestart(state, team, Math.sign(ball.x) * (PITCH.halfLength - 1.2), Math.sign(ball.y || 1) * (PITCH.halfWidth - 1.2), 'CORNER');
    } else {
      startRestart(state, defendingTeam, Math.sign(ball.x) * (PITCH.halfLength - PITCH.boxDepth + 2), 0, 'GOAL KICK');
    }
  }
}

function resolvePossession(state) {
  const ball = state.ball;
  if (ball.owner !== null || state.phase !== 'play') return;
  const speed = Math.hypot(ball.vx, ball.vy);
  // Nearest player wins the loose ball, so list order never favours a team.
  const contenders = [...state.players].sort(
    (a, b) => dist(a.x, a.y, ball.x, ball.y) - dist(b.x, b.y, ball.x, ball.y),
  );
  for (const p of contenders) {
    if (p.stun > 0.4) continue;
    const d = dist(p.x, p.y, ball.x, ball.y);
    const reach = p.role === 'GK' ? 1.55 + p.dive * 1.1 : PLAYER.controlRadius;
    if (d > reach || ball.z > (p.role === 'GK' ? 2.4 : 1.25)) continue;
    if (ball.lastKicker === p.id && ball.looseTimer > 0) continue;

    if (p.role === 'GK' && speed > 9) {
      saveBall(state, p);
      return;
    }
    if (speed > 15.5) {
      // Too hot to trap: it ricochets off the body and stays loose.
      const nx = (ball.x - p.x) / (d || 1);
      const ny = (ball.y - p.y) / (d || 1);
      const dot = ball.vx * nx + ball.vy * ny;
      if (dot < 0) {
        ball.vx -= 1.45 * dot * nx;
        ball.vy -= 1.45 * dot * ny;
        ball.vx *= 0.55;
        ball.vy *= 0.55;
        ball.vz = Math.max(ball.vz, 1.4);
        state.lastTouch = p.team;
        ball.lastKicker = p.id;
        ball.looseTimer = 0.3;
        pushEvent(state, 'block', { x: ball.x, y: ball.y });
      }
      return;
    }
    ball.owner = p.id;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.z = 0;
    state.lastTouch = p.team;
    p.facing = Math.atan2(ball.y - p.y, ball.x - p.x);
    p.brain.thinkAt = state.clock + 0.22;
    pushEvent(state, 'trap', { x: ball.x, y: ball.y });
    return;
  }
}

function saveBall(state, keeper) {
  const ball = state.ball;
  const own = ownGoalCentre(keeper.team);
  const away = Math.sign(ball.x - own.x) || TEAMS[keeper.team].attackDir;
  const side = ball.y >= keeper.y ? 1 : -1;
  if (Math.hypot(ball.vx, ball.vy) < 17 && state.rng.next() < 0.45) {
    ball.owner = keeper.id;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.z = 0;
    keeper.brain.thinkAt = state.clock + 0.5;
  } else {
    ball.vx = away * state.rng.range(4, 8);
    ball.vy = side * state.rng.range(5, 10);
    ball.vz = state.rng.range(1.5, 3.5);
    ball.looseTimer = 0.35;
  }
  ball.lastKicker = keeper.id;
  state.lastTouch = keeper.team;
  state.stats.saves[keeper.team] += 1;
  keeper.rating += 0.45;
  keeper.dive = Math.max(keeper.dive, 0.55);
  state.excitement = Math.min(1, state.excitement + 0.4);
  state.banner = { text: 'SAVED!', sub: keeper.name + ' keeps it out', ttl: 1.2, kind: 'info' };
  pushEvent(state, 'save', { x: ball.x, y: ball.y, team: keeper.team });
}

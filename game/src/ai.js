// Team brains. The player on the ball scores every option it has (shoot,
// pass to each team-mate, dribble into each lane, hold, clear) and takes the
// best; everyone else is handed a job each tick (press, cover, mark,
// support, run beyond, hold shape) so the team moves as a shape instead of
// ten players chasing the ball. Difficulty only widens the noise, slows the
// thinking and bends the aim: legs and physics never change.

import { DIFFICULTIES, PITCH, TEAMMATE_BRAIN, TEAMS } from './config.js';
import { clamp, dist } from './rng.js';
import { goalCentre, ownGoalCentre } from './model.js';

export function brainParams(state, teamId) {
  if (state.demo) return DIFFICULTIES.pro;
  return teamId === 1 ? DIFFICULTIES[state.difficulty] : TEAMMATE_BRAIN;
}

function nearestOpponent(state, p) {
  let best = null;
  let bestDist = Infinity;
  for (const other of state.players) {
    if (other.team === p.team || other.role === 'GK') continue;
    const d = dist(p.x, p.y, other.x, other.y);
    if (d < bestDist) { bestDist = d; best = other; }
  }
  return { player: best, distance: bestDist };
}

function segmentClearance(state, teamId, ax, ay, bx, by) {
  // Distance from the nearest opponent to the passing lane.
  let min = Infinity;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy || 1;
  for (const other of state.players) {
    if (other.team === teamId) continue;
    const t = clamp(((other.x - ax) * dx + (other.y - ay) * dy) / lengthSq, 0, 1);
    const px = ax + dx * t;
    const py = ay + dy * t;
    min = Math.min(min, dist(other.x, other.y, px, py));
  }
  return min;
}

// --- jobs for everyone off the ball --------------------------------------

export function assignJobs(state) {
  const owner = state.ball.owner !== null ? state.players[state.ball.owner] : null;
  for (const teamId of [0, 1]) {
    const outfield = state.players.filter((p) => p.team === teamId && p.role !== 'GK');
    const byBall = [...outfield].sort((a, b) => dist(a.x, a.y, state.ball.x, state.ball.y) - dist(b.x, b.y, state.ball.x, state.ball.y));
    for (const p of outfield) p.brain.job = 'shape';
    if (!owner) {
      // Loose ball: the closest two hunt it, the rest keep the shape.
      if (byBall[0]) byBall[0].brain.job = 'chase';
      if (byBall[1] && dist(byBall[1].x, byBall[1].y, state.ball.x, state.ball.y) < 14) byBall[1].brain.job = 'chase';
    } else if (owner.team === teamId) {
      for (const p of outfield) {
        if (p.id === owner.id) p.brain.job = 'carrier';
        else if (p.role === 'FW') p.brain.job = 'runBeyond';
        else p.brain.job = 'support';
      }
    } else {
      const pressRange = brainParams(state, teamId).pressRange;
      if (byBall[0] && state.kickoffGrace <= 0 && dist(byBall[0].x, byBall[0].y, owner.x, owner.y) < pressRange) byBall[0].brain.job = 'press';
      if (byBall[1]) byBall[1].brain.job = 'cover';
      const danger = state.players[owner.team * 5 + 4];
      let marker = null;
      let markerDist = Infinity;
      for (const p of outfield) {
        if (p.brain.job !== 'shape') continue;
        const d = dist(p.x, p.y, danger.x, danger.y);
        if (d < markerDist) { markerDist = d; marker = p; }
      }
      if (marker) marker.brain.job = 'mark';
    }
  }
}

function shapeSpot(state, p) {
  const dir = TEAMS[p.team].attackDir;
  const owner = state.ball.owner !== null ? state.players[state.ball.owner] : null;
  const attacking = owner && owner.team === p.team;
  const shift = clamp(state.ball.x * 0.34, -11, 11) + (attacking ? dir * 3.5 : -dir * 2);
  return {
    x: clamp(p.home.x + shift, -PITCH.halfLength + 2, PITCH.halfLength - 2),
    y: clamp(p.home.y * 0.82 + state.ball.y * 0.18, -PITCH.halfWidth + 2, PITCH.halfWidth - 2),
  };
}

export function offBallTarget(state, p) {
  const ball = state.ball;
  const owner = ball.owner !== null ? state.players[ball.owner] : null;
  const dir = TEAMS[p.team].attackDir;
  const job = p.brain.job;
  let spot = shapeSpot(state, p);
  let sprint = false;

  if (job === 'carrier') {
    spot = { x: p.brain.dribbleX ?? p.x + dir * 8, y: p.brain.dribbleY ?? p.y };
    sprint = Boolean(p.brain.sprint);
  } else if (job === 'chase') {
    const lead = 0.35;
    spot = { x: ball.x + ball.vx * lead, y: ball.y + ball.vy * lead };
    sprint = dist(p.x, p.y, spot.x, spot.y) > 4;
  } else if (job === 'press' && owner) {
    // Close down goal-side so the carrier is shown away from goal.
    const own = ownGoalCentre(p.team);
    const gx = own.x - owner.x;
    const gy = own.y - owner.y;
    const gl = Math.hypot(gx, gy) || 1;
    spot = { x: owner.x + (gx / gl) * 1.5, y: owner.y + (gy / gl) * 1.5 };
    sprint = dist(p.x, p.y, owner.x, owner.y) > 3.2;
  } else if (job === 'cover') {
    const own = ownGoalCentre(p.team);
    spot = { x: (ball.x + own.x) / 2 + dir * -2, y: ball.y * 0.55 };
    sprint = dist(p.x, p.y, spot.x, spot.y) > 8;
  } else if (job === 'mark') {
    const danger = state.players[(1 - p.team) * 5 + 4];
    const own = ownGoalCentre(p.team);
    spot = { x: danger.x + Math.sign(own.x - danger.x) * 1.8, y: danger.y * 0.92 };
    sprint = dist(p.x, p.y, spot.x, spot.y) > 6;
  } else if (job === 'support') {
    // Offer an angle: ahead of the ball, wide of the carrier, in space.
    const side = p.home.y >= 0 ? 1 : -1;
    spot = {
      x: clamp(ball.x + dir * (p.role === 'MF' ? 7 : 2) + (p.home.x - ball.x) * 0.25, -PITCH.halfLength + 2.5, PITCH.halfLength - 2.5),
      y: clamp(side * 10.5 + ball.y * 0.25, -PITCH.halfWidth + 2.5, PITCH.halfWidth - 2.5),
    };
    sprint = dist(p.x, p.y, spot.x, spot.y) > 9;
  } else if (job === 'runBeyond') {
    const lineX = dir * (PITCH.halfLength - PITCH.boxDepth - 1.5);
    const channel = ball.y > 0 ? -8.5 : 8.5;
    spot = {
      x: owner && Math.abs(ball.x) > 12 ? clamp(ball.x + dir * 13, -PITCH.halfLength + 3, PITCH.halfLength - 3) : lineX,
      y: channel,
    };
    sprint = Boolean(owner) && Math.abs(ball.x) > 4;
  }
  p.brain.targetX = spot.x;
  p.brain.targetY = spot.y;
  return { x: spot.x, y: spot.y, sprint };
}

// --- goalkeeper ----------------------------------------------------------

export function keeperTarget(state, keeper) {
  const ball = state.ball;
  const own = ownGoalCentre(keeper.team);
  const dir = TEAMS[keeper.team].attackDir;
  const params = brainParams(state, keeper.team);
  keeper.dive = Math.max(0, (keeper.dive || 0) - 1 / 60);

  const ballSpeed = Math.hypot(ball.vx, ball.vy);
  const towardGoal = ball.owner === null && Math.sign(ball.vx) === Math.sign(own.x) && Math.abs(ball.vx) > 6;
  if (towardGoal) {
    const t = (own.x - ball.x) / ball.vx;
    if (t > 0 && t < 1.1) {
      const yAtLine = ball.y + ball.vy * t;
      if (Math.abs(yAtLine) < PITCH.goalHalf + 1.6 && ball.z + ball.vz * t < 3) {
        if (keeper.brain.diveAt === undefined) keeper.brain.diveAt = state.clock + params.keeperReact;
        if (state.clock >= keeper.brain.diveAt) {
          keeper.dive = 0.6;
          keeper.diveDir = Math.sign(yAtLine - keeper.y) || 1;
          return { x: own.x - dir * -0.6, y: clamp(yAtLine, -PITCH.goalHalf - 0.6, PITCH.goalHalf + 0.6), urgent: true };
        }
        return { x: keeper.x, y: keeper.y, urgent: false };
      }
    }
  } else {
    keeper.brain.diveAt = undefined;
  }

  // Claim a slow loose ball rolling into the box.
  const looseClose = ball.owner === null && ballSpeed < 5 && dist(keeper.x, keeper.y, ball.x, ball.y) < 9
    && Math.abs(ball.x - own.x) < PITCH.boxDepth;
  if (looseClose) return { x: ball.x, y: ball.y, urgent: true };

  // Arc positioning: step out as the ball gets closer, shade toward its side.
  const ballDist = dist(ball.x, ball.y, own.x, own.y);
  const depth = clamp(5.2 - ballDist * 0.09, 1.1, 4.6);
  const shade = clamp(ball.y * clamp(9 / (ballDist + 4), 0.18, 0.62), -PITCH.goalHalf - 0.4, PITCH.goalHalf + 0.4);
  return { x: own.x + dir * depth, y: shade, urgent: false };
}

// --- the player on the ball ----------------------------------------------

function shotQuality(state, p) {
  const goal = goalCentre(p.team);
  const d = dist(p.x, p.y, goal.x, goal.y);
  if (d > 30) return { score: 0, aimY: 0, power: 0.6 };
  const angle = Math.abs(Math.atan2(PITCH.goalHalf - p.y, goal.x - p.x) - Math.atan2(-PITCH.goalHalf - p.y, goal.x - p.x));
  const keeper = state.players[(1 - p.team) * 5];
  const aimY = keeper.y > 0 ? -PITCH.goalHalf + 0.55 : PITCH.goalHalf - 0.55;
  const lane = segmentClearance(state, p.team, p.x, p.y, goal.x, aimY);
  const blockFactor = clamp(lane / 2.6, 0.15, 1);
  const distFactor = clamp(1 - (d - 6) / 26, 0.08, 1);
  const angleFactor = clamp(Math.pow(angle / 0.62, 0.7), 0, 1);
  const keeperFactor = clamp(Math.abs(aimY - keeper.y) / 5, 0.25, 1);
  return {
    score: angleFactor * distFactor * blockFactor * (0.55 + keeperFactor * 0.45),
    aimY,
    power: clamp(0.42 + d / 34, 0.45, 0.95),
  };
}

function passQuality(state, p, mate) {
  const d = dist(p.x, p.y, mate.x, mate.y);
  if (d < 3.5 || d > 36) return -1;
  const lane = segmentClearance(state, p.team, p.x, p.y, mate.x, mate.y);
  const success = clamp(lane / 4.2, 0.05, 1);
  const dir = TEAMS[p.team].attackDir;
  const gain = ((mate.x - p.x) * dir) / PITCH.halfLength;
  const openness = clamp(nearestOpponent(state, mate).distance / 9, 0, 1);
  const value = 0.34 + gain * 0.55 + openness * 0.3;
  const lossCost = p.x * dir < -14 ? 0.55 : 0.3;
  return success * success * value - (1 - success) * lossCost;
}

function dribbleLane(state, p) {
  const dir = TEAMS[p.team].attackDir;
  const baseAngle = dir > 0 ? 0 : Math.PI;
  let best = null;
  for (const offset of [-1.15, -0.75, -0.4, -0.15, 0, 0.15, 0.4, 0.75, 1.15]) {
    const ang = baseAngle + offset;
    const px = p.x + Math.cos(ang) * 6;
    const py = p.y + Math.sin(ang) * 6;
    if (Math.abs(px) > PITCH.halfLength - 1.5 || Math.abs(py) > PITCH.halfWidth - 1.5) continue;
    let space = Infinity;
    for (const other of state.players) {
      if (other.team === p.team || other.role === 'GK') continue;
      space = Math.min(space, dist(px, py, other.x, other.y));
    }
    const advance = Math.cos(offset);
    const score = advance * 0.5 + clamp(space / 10, 0, 1) * 0.55 - Math.abs(py) / PITCH.halfWidth * 0.12;
    if (!best || score > best.score) best = { score, x: px, y: py, space };
  }
  return best || { score: 0, x: p.x + dir * 5, y: p.y, space: 4 };
}

export function carrierAction(state, p) {
  const params = brainParams(state, p.team);
  p.brain.thinkAt = state.clock + params.thinkInterval * state.rng.range(0.8, 1.25);
  const noise = () => state.rng.gauss() * params.choiceNoise;
  const dir = TEAMS[p.team].attackDir;
  const pressure = nearestOpponent(state, p).distance;

  if (p.role === 'GK') {
    let bestMate = null;
    let bestScore = -Infinity;
    for (const mate of state.players) {
      if (mate.team !== p.team || mate.id === p.id) continue;
      const score = passQuality(state, p, mate) + (mate.role === 'MF' ? 0.12 : 0);
      if (score > bestScore) { bestScore = score; bestMate = mate; }
    }
    if (bestMate && pressure > 3) {
      return { kind: 'pass', targetId: bestMate.id, aimError: params.aimError * 0.7 };
    }
    return { kind: 'clear', aimX: dir * PITCH.halfLength, aimY: state.rng.range(-12, 12) };
  }

  const shot = shotQuality(state, p);
  const lane = dribbleLane(state, p);
  const options = [
    { kind: 'dribble', score: 0.27 + lane.score * 0.45 + noise() },
    { kind: 'shoot', score: shot.score * 1.14 + noise(), aimY: shot.aimY, power: shot.power },
  ];
  for (const mate of state.players) {
    if (mate.team !== p.team || mate.id === p.id || mate.role === 'GK') continue;
    options.push({ kind: 'pass', targetId: mate.id, score: passQuality(state, p, mate) + 0.22 + noise() });
  }
  const deepAndPressed = p.x * dir < -20 && pressure < 4.5;
  if (deepAndPressed) {
    options.push({ kind: 'clear', score: 0.85 + noise(), aimX: dir * 20, aimY: Math.sign(p.y || 1) * 15 });
  }
  if (pressure < 2.6) {
    // A defender is on top of the carrier: passing or clearing beats
    // running into them, so dribble loses its shine.
    options[0].score -= 0.34;
  }
  options.sort((a, b) => b.score - a.score);
  const chosen = options[0];

  if (chosen.kind === 'dribble') {
    p.brain.dribbleX = lane.x;
    p.brain.dribbleY = lane.y;
    p.brain.sprint = lane.space > 5.5 && pressure > 4;
    return null;
  }
  if (chosen.kind === 'shoot') {
    const goal = goalCentre(p.team);
    return { kind: 'shoot', aimX: goal.x, aimY: chosen.aimY, power: chosen.power, aimError: params.aimError };
  }
  if (chosen.kind === 'pass') {
    return { kind: 'pass', targetId: chosen.targetId, aimError: params.aimError * 0.8 };
  }
  return { kind: 'clear', aimX: chosen.aimX, aimY: chosen.aimY };
}

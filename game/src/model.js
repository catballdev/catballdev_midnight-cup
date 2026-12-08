// Match state for Midnight Cup: two squads of five, a ball with a height
// component, a 120 second clock and a small phase machine
// (title -> kickoff -> play -> goal -> play ... -> fulltime).
// This module is pure data plus bookkeeping; physics.js moves things and
// ai.js decides where they want to go. Nothing here touches the DOM, so the
// same code fast-forwards a seeded demo for screenshots and runs headless
// in the verification script.

import { MATCH_SECONDS, PITCH, TEAMS } from './config.js';
import { makeRng } from './rng.js';

export function createMatch(seed, difficulty) {
  const state = {
    seed,
    rng: makeRng(seed),
    difficulty: difficulty || 'pro',
    phase: 'title',
    phaseTime: 0,
    clock: 0,
    score: [0, 0],
    scorers: [],
    players: [],
    ball: freshBall(),
    kickoffTeam: 0,
    lastTouch: null,
    controlledId: null,
    excitement: 0.25,
    banner: null,
    events: [],
    stats: { shots: [0, 0], passes: [0, 0], tackles: [0, 0], saves: [0, 0], possession: [0, 0] },
    demo: false,
    throwIn: null,
    kickoffGrace: 0,
  };
  for (const team of TEAMS) {
    team.squad.forEach((member, index) => {
      state.players.push({
        id: team.id * 5 + index,
        team: team.id,
        num: member.num,
        name: member.name,
        role: member.role,
        home: { x: member.home[0], y: member.home[1] },
        x: member.home[0],
        y: member.home[1],
        vx: 0,
        vy: 0,
        facing: team.attackDir > 0 ? 0 : Math.PI,
        stamina: 1,
        sprinting: false,
        kickCooldown: 0,
        tackleCooldown: 0,
        stun: 0,
        dive: 0,
        diveDir: 0,
        rating: 6,
        goals: 0,
        brain: { thinkAt: 0, targetX: member.home[0], targetY: member.home[1], job: 'shape', sprint: false },
      });
    });
  }
  lineUpForKickoff(state, 0);
  return state;
}

export function freshBall() {
  return {
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    owner: null,
    lastKicker: null,
    looseTimer: 0,
    spin: 0,
  };
}

export function teamPlayers(state, teamId) {
  return state.players.filter((p) => p.team === teamId);
}

export function playerById(state, id) {
  return state.players[id] || null;
}

export function goalCentre(teamId) {
  // The goal a team attacks.
  return { x: TEAMS[teamId].attackDir * PITCH.halfLength, y: 0 };
}

export function ownGoalCentre(teamId) {
  return { x: -TEAMS[teamId].attackDir * PITCH.halfLength, y: 0 };
}

// Everyone back to their shape, the kicking-off team's forward on the spot
// with the ball at their feet. Used at the start and after every goal.
export function lineUpForKickoff(state, teamId) {
  state.kickoffTeam = teamId;
  for (const p of state.players) {
    p.x = p.home.x;
    p.y = p.home.y;
    p.vx = 0;
    p.vy = 0;
    p.stun = 0;
    p.dive = 0;
    p.facing = TEAMS[p.team].attackDir > 0 ? 0 : Math.PI;
    p.brain.targetX = p.home.x;
    p.brain.targetY = p.home.y;
    p.brain.job = 'shape';
  }
  const taker = state.players[teamId * 5 + 4];
  taker.x = -TEAMS[teamId].attackDir * 0.9;
  taker.y = 0;
  const partner = state.players[teamId * 5 + 3];
  partner.x = -TEAMS[teamId].attackDir * 4.5;
  partner.y = 2.5;
  state.ball = freshBall();
  state.ball.owner = taker.id;
  state.ball.x = taker.x + TEAMS[teamId].attackDir * 0.8;
  state.ball.y = 0;
  state.lastTouch = teamId;
  state.throwIn = null;
  state.kickoffGrace = 2.4;
}

export function startMatch(state) {
  state.score = [0, 0];
  state.scorers = [];
  state.clock = 0;
  state.stats = { shots: [0, 0], passes: [0, 0], tackles: [0, 0], saves: [0, 0], possession: [0, 0] };
  for (const p of state.players) {
    p.stamina = 1;
    p.rating = 6;
    p.goals = 0;
  }
  lineUpForKickoff(state, 0);
  state.phase = 'kickoff';
  state.phaseTime = 0;
  state.banner = { text: 'KICK OFF', sub: TEAMS[0].name + '  vs  ' + TEAMS[1].name, until: 1.6, kind: 'info' };
  pushEvent(state, 'whistle', {});
}

export function registerGoal(state, scoringTeam) {
  state.score[scoringTeam] += 1;
  const scorerId = state.ball.lastKicker;
  const scorer = scorerId !== null ? state.players[scorerId] : null;
  const ownGoal = scorer !== null && scorer.team !== scoringTeam;
  const entry = {
    team: scoringTeam,
    name: scorer ? scorer.name : 'UNKNOWN',
    minute: formatClock(state.clock),
    ownGoal,
  };
  state.scorers.push(entry);
  if (scorer && !ownGoal) {
    scorer.goals += 1;
    scorer.rating += 1.6;
  }
  state.phase = 'goal';
  state.phaseTime = 0;
  state.excitement = 1;
  state.banner = {
    text: 'GOAL!',
    sub: entry.name + '  ' + entry.minute + (ownGoal ? '  (OG)' : '') + '   ' + TEAMS[0].short + ' ' + state.score[0] + ' - ' + state.score[1] + ' ' + TEAMS[1].short,
    until: 2.6,
    kind: 'goal',
    team: scoringTeam,
  };
  pushEvent(state, 'goal', { team: scoringTeam, x: state.ball.x, y: state.ball.y });
}

export function finishMatch(state) {
  state.phase = 'fulltime';
  state.phaseTime = 0;
  state.ball.owner = null;
  state.banner = null;
  pushEvent(state, 'fulltime', {});
}

export function playerOfMatch(state) {
  let best = state.players[0];
  for (const p of state.players) {
    if (p.rating > best.rating) best = p;
  }
  return best;
}

export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return mm + ':' + ss;
}

export function pushEvent(state, type, data) {
  if (state.events.length < 64) state.events.push({ type, ...data });
}

export function drainEvents(state) {
  const out = state.events;
  state.events = [];
  return out;
}

export function matchOver(state) {
  return state.clock >= MATCH_SECONDS;
}

// Midnight Cup tuning constants. The pitch is measured in metres, origin at
// the centre spot, +x toward the goal the cyan team attacks. A 66x42 pitch
// with a 7 metre goal keeps 5v5 games open without turning into a sprint
// contest: the far goal is about eleven seconds of running away.

export const PITCH = {
  halfLength: 33,
  halfWidth: 21,
  goalHalf: 3.5,
  goalDepth: 2.2,
  boxDepth: 11,
  boxHalfWidth: 12,
  centreRadius: 6,
  spotDistance: 8,
};

export const MATCH_SECONDS = 120;
export const STEP = 1 / 60;

export const PLAYER = {
  radius: 0.46,
  walkSpeed: 3.1,
  runSpeed: 6.3,
  sprintSpeed: 8.2,
  accel: 26,
  brake: 34,
  controlRadius: 1.22,
  tackleRadius: 1.35,
  staminaDrain: 0.16,
  staminaRegen: 0.07,
};

export const BALL = {
  radius: 0.24,
  groundFriction: 0.62,
  airDrag: 0.16,
  gravity: 14.5,
  bounce: 0.52,
  postBounce: 0.68,
  maxShotSpeed: 27,
  passSpeed: 13.5,
};

// Difficulty changes perception and execution only: how often the AI thinks,
// how noisy its choices are, how straight it kicks, how fast the keeper
// reacts. Top speed and physics are identical at every level, so losing
// never feels like the other team was handed faster legs.
export const DIFFICULTIES = {
  amateur: {
    label: 'AMATEUR',
    thinkInterval: 0.46,
    choiceNoise: 0.34,
    aimError: 0.115,
    pressRange: 13,
    keeperReact: 0.4,
    tackleSkill: 0.42,
  },
  pro: {
    label: 'PRO',
    thinkInterval: 0.3,
    choiceNoise: 0.18,
    aimError: 0.062,
    pressRange: 18,
    keeperReact: 0.21,
    tackleSkill: 0.66,
  },
  legend: {
    label: 'LEGEND',
    thinkInterval: 0.18,
    choiceNoise: 0.08,
    aimError: 0.03,
    pressRange: 24,
    keeperReact: 0.19,
    tackleSkill: 0.72,
  },
};

// The human's team-mates always think at pro level so the shape around the
// player stays readable whatever difficulty was picked for the opposition.
export const TEAMMATE_BRAIN = DIFFICULTIES.pro;

export const TEAMS = [
  {
    id: 0,
    name: 'NEON DOLPHINS',
    short: 'DOL',
    colour: '#19e3ff',
    dark: '#0a5d78',
    trim: '#e8fbff',
    attackDir: 1,
    squad: [
      { num: 1, name: 'KAI', role: 'GK', home: [-31.4, 0] },
      { num: 4, name: 'REN', role: 'DF', home: [-19, -7.5] },
      { num: 5, name: 'SOL', role: 'DF', home: [-19, 7.5] },
      { num: 8, name: 'JUNO', role: 'MF', home: [-7, 0] },
      { num: 9, name: 'VEGA', role: 'FW', home: [6, -3] },
    ],
  },
  {
    id: 1,
    name: 'MIDNIGHT FOXES',
    short: 'FOX',
    colour: '#ff2e9a',
    dark: '#7c1149',
    trim: '#ffe9f5',
    attackDir: -1,
    squad: [
      { num: 1, name: 'NOX', role: 'GK', home: [31.4, 0] },
      { num: 4, name: 'RUE', role: 'DF', home: [19, 7.5] },
      { num: 5, name: 'ASH', role: 'DF', home: [19, -7.5] },
      { num: 8, name: 'MIRA', role: 'MF', home: [7, 0] },
      { num: 9, name: 'ORION', role: 'FW', home: [-6, 3] },
    ],
  },
];

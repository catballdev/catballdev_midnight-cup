// Seeded pseudo-random generator (mulberry32). Every random choice in the
// simulation flows through one of these so a seed plus an input script
// replays a match exactly, which the screenshot URLs rely on.

export function makeRng(seed) {
  let state = (seed >>> 0) || 1;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(lo, hi) {
      return lo + (hi - lo) * this.next();
    },
    pick(list) {
      return list[Math.min(list.length - 1, Math.floor(this.next() * list.length))];
    },
    // Roughly normal noise in [-1, 1], used for aim error and AI indecision.
    gauss() {
      return (this.next() + this.next() + this.next()) / 1.5 - 1;
    },
  };
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function dist(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return Math.sqrt(dx * dx + dy * dy);
}

export function angleTo(ax, ay, bx, by) {
  return Math.atan2(by - ay, bx - ax);
}

// Smallest signed turn from one heading to another, in radians.
export function angleDiff(from, to) {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

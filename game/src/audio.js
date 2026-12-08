// All sound is synthesised with WebAudio: a filtered-noise crowd that swells
// with the match, thumps for kicks, a two-tone whistle and a goal roar.
// No audio files, nothing to download. The context is created on the first
// user gesture, as browsers require, and stays silent in demo screenshots.

import { makeRng } from './rng.js';

export class StadiumAudio {
  constructor() {
    this.ctx = null;
    this.crowdGain = null;
    this.enabled = true;
    this.noise = makeRng(987654321);
  }

  unlock() {
    if (this.ctx || !this.enabled) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const ctx = this.ctx;
    // Crowd bed: looped brown-ish noise through a lowpass, gain follows play.
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = this.noise.next() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 720;
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0.035;
    source.connect(filter).connect(this.crowdGain).connect(ctx.destination);
    source.start();
  }

  setExcitement(level) {
    if (!this.ctx || !this.crowdGain) return;
    const target = 0.03 + level * 0.11;
    this.crowdGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.4);
  }

  tone(freq, dur, type, gain, slideTo) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
    amp.gain.setValueAtTime(gain, ctx.currentTime);
    amp.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    osc.connect(amp).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + dur + 0.02);
  }

  noiseBurst(dur, gain, freq) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (this.noise.next() * 2 - 1) * (1 - i / length);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    const amp = ctx.createGain();
    amp.gain.value = gain;
    source.connect(filter).connect(amp).connect(ctx.destination);
    source.start();
  }

  handle(event) {
    if (!this.ctx) return;
    switch (event.type) {
      case 'kick':
        this.tone(95 + (event.power || 0.4) * 60, 0.12, 'sine', 0.16 + (event.power || 0.4) * 0.14, 48);
        this.noiseBurst(0.05, 0.05, 900);
        break;
      case 'bounce':
        this.tone(150, 0.07, 'sine', 0.05, 90);
        break;
      case 'post':
        this.tone(1240, 0.5, 'triangle', 0.12, 1180);
        this.tone(1860, 0.34, 'sine', 0.06, 1790);
        break;
      case 'tackle':
        this.noiseBurst(0.14, 0.1, 420);
        break;
      case 'save':
        this.noiseBurst(0.3, 0.14, 1100);
        this.tone(520, 0.22, 'triangle', 0.05, 760);
        break;
      case 'whistle':
        this.tone(2350, 0.34, 'square', 0.028);
        this.tone(2350, 0.34, 'square', 0.02);
        break;
      case 'goal':
        this.noiseBurst(1.5, 0.24, 1300);
        this.tone(392, 0.5, 'triangle', 0.09);
        setTimeout(() => this.tone(523, 0.5, 'triangle', 0.09), 130);
        setTimeout(() => this.tone(659, 0.8, 'triangle', 0.1), 260);
        break;
      case 'fulltime':
        this.tone(2350, 0.25, 'square', 0.028);
        setTimeout(() => this.tone(2350, 0.25, 'square', 0.028), 320);
        setTimeout(() => this.tone(2350, 0.7, 'square', 0.032), 640);
        break;
      case 'ui':
        this.tone(880, 0.07, 'sine', 0.05, 1180);
        break;
      default:
        break;
    }
  }
}

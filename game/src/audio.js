// LUMEN — tiny WebAudio synth: no audio files, every sound is generated.
// Created lazily on the first user gesture so browsers never block it.

let ctx = null;
let master = null;
let muted = false;
let ambientNodes = null;

export function ensureAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);
  return ctx;
}

export function setMuted(value) {
  muted = value;
  if (master) master.gain.value = muted ? 0 : 0.5;
}

export function isMuted() {
  return muted;
}

function tone(freq, { type = 'sine', gain = 0.15, attack = 0.01, decay = 0.25, delay = 0, slideTo = null } = {}) {
  if (!ensureAudio()) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + decay);
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  osc.connect(env).connect(master);
  osc.start(t0);
  osc.stop(t0 + attack + decay + 0.05);
}

export const sfx = {
  step() {
    tone(180 + Math.random() * 40, { type: 'triangle', gain: 0.03, decay: 0.07 });
  },
  bump() {
    tone(90, { type: 'square', gain: 0.04, decay: 0.09 });
  },
  shard() {
    tone(880, { gain: 0.12, decay: 0.35 });
    tone(1318, { gain: 0.1, decay: 0.45, delay: 0.07 });
    tone(1760, { gain: 0.07, decay: 0.55, delay: 0.14 });
  },
  unlock() {
    [523, 659, 784, 1046].forEach((f, i) => tone(f, { type: 'triangle', gain: 0.13, decay: 0.5, delay: i * 0.11 }));
  },
  locked() {
    tone(220, { type: 'square', gain: 0.06, decay: 0.16 });
    tone(185, { type: 'square', gain: 0.06, decay: 0.22, delay: 0.12 });
  },
  wisp() {
    tone(620, { type: 'sawtooth', gain: 0.07, decay: 0.4, slideTo: 140 });
  },
  hint() {
    tone(1174, { gain: 0.08, decay: 0.3 });
    tone(1568, { gain: 0.06, decay: 0.4, delay: 0.09 });
  },
  click() {
    tone(660, { type: 'triangle', gain: 0.06, decay: 0.09 });
  },
  win() {
    [523, 659, 784, 1046, 784, 1046, 1318].forEach((f, i) =>
      tone(f, { type: 'triangle', gain: 0.14, decay: 0.6, delay: i * 0.13 }));
    tone(261, { gain: 0.08, decay: 1.6, delay: 0.1 });
  },
};

/** A slow, quiet two-oscillator pad under the run; start/stop with play. */
export function startAmbient() {
  if (!ensureAudio() || ambientNodes) return;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.gain.linearRampToValueAtTime(0.035, ctx.currentTime + 2);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 420;
  const a = ctx.createOscillator();
  const b = ctx.createOscillator();
  a.type = 'sine';
  b.type = 'triangle';
  a.frequency.value = 130.81; // C3
  b.frequency.value = 196.0; // G3
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.frequency.value = 0.07;
  lfoGain.gain.value = 90;
  lfo.connect(lfoGain).connect(filter.frequency);
  a.connect(filter);
  b.connect(filter);
  filter.connect(gain).connect(master);
  a.start();
  b.start();
  lfo.start();
  ambientNodes = { gain, a, b, lfo };
}

export function stopAmbient() {
  if (!ambientNodes || !ctx) return;
  const { gain, a, b, lfo } = ambientNodes;
  gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6);
  const stopAt = ctx.currentTime + 0.7;
  a.stop(stopAt);
  b.stop(stopAt);
  lfo.stop(stopAt);
  ambientNodes = null;
}

// All sound is synthesised with WebAudio — no asset files.
let ctx = null, master = null, engine = null, noiseBuf = null;

export function initAudio() {
  if (ctx) { ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  startEngine();
}

function noise() {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf; s.loop = true;
  return s;
}

// Low engine hum + road/tyre rumble, driven by speed.
function startEngine() {
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
  o1.type = 'sawtooth'; o2.type = 'triangle';
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
  const g = ctx.createGain(); g.gain.value = 0;
  o1.connect(lp); o2.connect(lp); lp.connect(g).connect(master);
  const n = noise();
  const bp = ctx.createBiquadFilter(); bp.type = 'lowpass'; bp.frequency.value = 500;
  const ng = ctx.createGain(); ng.gain.value = 0;
  n.connect(bp).connect(ng).connect(master);
  o1.start(); o2.start(); n.start();
  engine = { o1, o2, g, ng, lp };
}

export function updateEngine(speedMs, throttle) {
  if (!ctx || !engine) return;
  const t = ctx.currentTime;
  const s = Math.min(Math.abs(speedMs) / 14, 1);
  const rpm = 38 + s * 70 + throttle * 14;
  engine.o1.frequency.setTargetAtTime(rpm, t, 0.12);
  engine.o2.frequency.setTargetAtTime(rpm * 0.5, t, 0.12);
  engine.lp.frequency.setTargetAtTime(260 + throttle * 300 + s * 200, t, 0.1);
  engine.g.gain.setTargetAtTime(0.035 + throttle * 0.03 + s * 0.02, t, 0.15);
  engine.ng.gain.setTargetAtTime(s * 0.06, t, 0.2);
}

// Dutch bike bell: inharmonic partials struck twice by a fast clapper ("tring-tring").
export function bell(delay = 0) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const partials = [[2850, 1], [4220, 0.55], [6100, 0.3], [7400, 0.18]];
  const strikes = [];
  for (let r = 0; r < 2; r++) for (let k = 0; k < 5; k++) strikes.push(t0 + r * 0.26 + k * 0.034);
  for (const ts of strikes) {
    for (const [f, a] of partials) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.004);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, ts);
      g.gain.linearRampToValueAtTime(0.11 * a, ts + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, ts + 0.55);
      o.connect(g).connect(master);
      o.start(ts); o.stop(ts + 0.6);
    }
  }
}

// Tyre screech: squealing band-passed noise + wobbling tone.
export function screech(duration = 1.1, intensity = 1) {
  if (!ctx) return;
  const t0 = ctx.currentTime;
  const n = noise();
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 9;
  bp.frequency.setValueAtTime(1500, t0);
  bp.frequency.linearRampToValueAtTime(1100, t0 + duration);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(0.5 * intensity, t0 + 0.05);
  g.gain.setValueAtTime(0.45 * intensity, t0 + duration * 0.7);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
  n.connect(bp).connect(g).connect(master);
  n.start(t0); n.stop(t0 + duration + 0.05);

  const o = ctx.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(980, t0);
  o.frequency.linearRampToValueAtTime(820, t0 + duration);
  const lfo = ctx.createOscillator(); lfo.frequency.value = 23;
  const lg = ctx.createGain(); lg.gain.value = 40;
  lfo.connect(lg).connect(o.frequency);
  const of = ctx.createBiquadFilter(); of.type = 'bandpass'; of.frequency.value = 1000; of.Q.value = 4;
  const og = ctx.createGain();
  og.gain.setValueAtTime(0, t0);
  og.gain.linearRampToValueAtTime(0.06 * intensity, t0 + 0.06);
  og.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
  o.connect(of).connect(og).connect(master);
  o.start(t0); lfo.start(t0); o.stop(t0 + duration + 0.05); lfo.stop(t0 + duration + 0.05);
}

// Short UI chimes.
export function chime(kind = 'start') {
  if (!ctx) return;
  const seq = {
    start: [[660, 0], [990, 0.09]],
    stop: [[880, 0], [660, 0.09]],
    sent: [[784, 0], [988, 0.1], [1319, 0.2]],
    notify: [[1046, 0], [1318, 0.12]],
  }[kind] || [[880, 0]];
  const t0 = ctx.currentTime;
  for (const [f, dt] of seq) {
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0 + dt);
    g.gain.linearRampToValueAtTime(0.12, t0 + dt + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.5);
    o.connect(g).connect(master);
    o.start(t0 + dt); o.stop(t0 + dt + 0.55);
  }
}

// A soft thump for driving over the raised crossing.
export function thump() {
  if (!ctx) return;
  const t0 = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(70, t0); o.frequency.exponentialRampToValueAtTime(35, t0 + 0.25);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.25, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.3);
  o.connect(g).connect(master); o.start(t0); o.stop(t0 + 0.32);
}

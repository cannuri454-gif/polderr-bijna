// Input: calibrated USB wheel → standard gamepad → keyboard.
// Produces steer (-1 left … +1 right), throttle 0…1, brake 0…1 and a REPORT edge.

const LS_MAPS = 'bijna.wheelMaps.v1';
const LS_SENS = 'bijna.steerSensitivity.v1';

export function loadMaps() {
  try { return JSON.parse(localStorage.getItem(LS_MAPS)) || {}; } catch { return {}; }
}
export function saveMap(id, map) {
  const maps = loadMaps();
  maps[id] = map;
  try { localStorage.setItem(LS_MAPS, JSON.stringify(maps)); } catch {}
}

// Read one source ({kind:'axis'|'button', index}) from a gamepad as a number.
export function readSource(pad, src) {
  if (!pad || !src) return 0;
  if (src.kind === 'axis') return pad.axes[src.index] ?? 0;
  const b = pad.buttons[src.index];
  return b ? (typeof b === 'object' ? b.value : b) : 0;
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smoothTo = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

export class Input {
  constructor() {
    this.keys = new Set();
    this.steer = 0;          // smoothed, -1..1
    this.steerRaw = 0;
    this.throttle = 0;
    this.brake = 0;
    this.reportEdge = false; // true for one frame when the wheel/pad REPORT button goes down
    this.device = 'keyboard';
    this.deviceId = '';
    this.maps = loadMaps();
    this.touched = {};       // pedal axes that report 0 until first moved (Chrome quirk)
    this.prevReportDown = false;
    this.kbSteer = 0;
    this.sensitivity = Number(localStorage.getItem(LS_SENS)) || 1;
    this.enabled = true;     // false while calibrating
    this.lastPad = null;
    this.uncalibratedPad = null;

    addEventListener('keydown', (e) => { this.keys.add(e.code); });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); });
    addEventListener('blur', () => this.keys.clear());
  }

  setSensitivity(s) {
    this.sensitivity = clamp(s, 0.4, 2.5);
    try { localStorage.setItem(LS_SENS, String(this.sensitivity)); } catch {}
  }

  reloadMaps() { this.maps = loadMaps(); this.touched = {}; }

  pads() { return [...(navigator.getGamepads?.() || [])].filter(Boolean); }

  // Choose the active device: a calibrated wheel first, then a standard pad.
  pickPad() {
    const pads = this.pads();
    this.uncalibratedPad = null;
    for (const p of pads) if (this.maps[p.id]) return { pad: p, kind: 'wheel' };
    for (const p of pads) if (p.mapping === 'standard') return { pad: p, kind: 'gamepad' };
    if (pads.length) this.uncalibratedPad = pads[0];
    return { pad: null, kind: 'keyboard' };
  }

  update(dt) {
    this.reportEdge = false;
    const { pad, kind } = this.pickPad();
    this.lastPad = pad;
    let steer = 0, throttle = 0, brake = 0, reportDown = false;
    let usedPad = false;

    if (pad && kind === 'wheel') {
      const m = this.maps[pad.id];
      const v = readSource(pad, m.steer);
      const { left, center, right } = m.steer;
      steer = (v - center) * (right - center) >= 0
        ? (v - center) / ((right - center) || 1)
        : -(v - center) / ((left - center) || 1);
      steer = clamp(steer, -1, 1);
      if (Math.abs(steer) < 0.015) steer = 0;
      throttle = this.pedal(pad, m.throttle);
      brake = this.pedal(pad, m.brake);
      reportDown = readSource(pad, m.report) > 0.5;
      usedPad = true;
    } else if (pad && kind === 'gamepad') {
      const x = pad.axes[0] || 0;
      steer = Math.abs(x) < 0.12 ? 0 : Math.sign(x) * (Math.abs(x) - 0.12) / 0.88;
      throttle = pad.buttons[7]?.value || 0;
      brake = pad.buttons[6]?.value || 0;
      reportDown = !!pad.buttons[0]?.pressed;
      usedPad = Math.abs(steer) > 0 || throttle > 0.02 || brake > 0.02 || reportDown;
    }

    // Keyboard always works and overrides an idle pad.
    const k = this.keys;
    const kl = k.has('ArrowLeft') || k.has('KeyA');
    const kr = k.has('ArrowRight') || k.has('KeyD');
    const ku = k.has('ArrowUp') || k.has('KeyW');
    const kd = k.has('ArrowDown') || k.has('KeyS') || k.has('Space');
    const kbTarget = (kr ? 1 : 0) - (kl ? 1 : 0);
    const rate = kbTarget === 0 ? 5 : (Math.sign(kbTarget) !== Math.sign(this.kbSteer) ? 6 : 2.2);
    this.kbSteer += clamp(kbTarget - this.kbSteer, -rate * dt, rate * dt);
    const kbActive = kl || kr || ku || kd || Math.abs(this.kbSteer) > 0.01;

    if (kbActive || !pad) {
      if (kbActive || !usedPad) {
        steer = kbActive ? this.kbSteer : steer;
        throttle = Math.max(throttle, ku ? 1 : 0);
        brake = Math.max(brake, kd ? 1 : 0);
      }
    }
    this.device = pad ? `${kind}: ${pad.id}` : 'keyboard';
    this.deviceKind = kbActive && !usedPad ? 'keyboard' : (pad ? kind : 'keyboard');

    if (!this.enabled) { steer = 0; throttle = 0; brake = 0; reportDown = false; }

    // Mild expo for fine control around the centre, then smoothing.
    const expo = 0.35;
    const shaped = steer * (1 - expo) + steer * steer * steer * expo;
    this.steerRaw = steer;
    const smoothRate = this.deviceKind === 'wheel' ? 20 : 11;
    this.steer = smoothTo(this.steer, shaped, smoothRate, dt);
    this.throttle = clamp(throttle, 0, 1);
    this.brake = clamp(brake, 0, 1);

    if (reportDown && !this.prevReportDown) this.reportEdge = true;
    this.prevReportDown = reportDown;
  }

  pedal(pad, m) {
    if (!m) return 0;
    const v = readSource(pad, m);
    const key = `${pad.index}:${m.kind}:${m.index}`;
    if (!this.touched[key]) {
      if (v === 0 && m.rest !== 0) return 0; // axis not yet reporting real values
      this.touched[key] = true;
    }
    const range = (m.pressed - m.rest) || 1;
    const t = clamp((v - m.rest) / range, 0, 1);
    return t < 0.04 ? 0 : (t - 0.04) / 0.96;
  }

  debugInfo() {
    const pad = this.lastPad || this.uncalibratedPad;
    const lines = [
      `device: ${this.device}${this.uncalibratedPad && !this.lastPad ? `  (uncalibrated: ${this.uncalibratedPad.id} — press C)` : ''}`,
      `steer raw ${this.steerRaw.toFixed(3)}  smoothed ${this.steer.toFixed(3)}  sensitivity ${this.sensitivity.toFixed(2)} ([ / ])`,
      `throttle ${this.throttle.toFixed(2)}  brake ${this.brake.toFixed(2)}`,
    ];
    if (pad) {
      lines.push('axes: ' + pad.axes.map((a, i) => `${i}:${a.toFixed(2)}`).join(' '));
      const pressed = pad.buttons.map((b, i) => (b.pressed || b.value > 0.05 ? `${i}:${b.value.toFixed(2)}` : null)).filter(Boolean);
      lines.push('buttons: ' + (pressed.join(' ') || '–'));
    }
    return lines.join('\n');
  }
}

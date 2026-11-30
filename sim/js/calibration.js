// Calibration screen: detects which axis/button the wheel, pedals and REPORT button use.
// Steps: rest → full left → full right → throttle → brake → REPORT button. Saved per gamepad id.
import { saveMap, readSource } from './input.js';

const STEPS = [
  { key: 'rest', title: 'Hands off', text: 'Let go of the wheel and both pedals.' },
  { key: 'left', title: 'Turn fully LEFT', text: 'Turn the wheel all the way to the left and hold it.' },
  { key: 'right', title: 'Turn fully RIGHT', text: 'Now all the way to the right and hold it.' },
  { key: 'throttle', title: 'Throttle', text: 'Press the THROTTLE fully, then let go.' },
  { key: 'brake', title: 'Brake', text: 'Press the BRAKE fully, then let go.' },
  { key: 'report', title: 'REPORT button', text: 'Press the button you want to use for REPORT.' },
];

function snapshot(pad) {
  return {
    axes: pad.axes.map(Number),
    buttons: pad.buttons.map((b) => (typeof b === 'object' ? b.value : b)),
  };
}
function sources(pad) {
  const out = [];
  pad.axes.forEach((_, i) => out.push({ kind: 'axis', index: i }));
  pad.buttons.forEach((_, i) => out.push({ kind: 'button', index: i }));
  return out;
}
const baseOf = (base, s) => (s.kind === 'axis' ? base.axes[s.index] : base.buttons[s.index]) ?? 0;
const same = (a, b) => a && b && a.kind === b.kind && a.index === b.index;

export class Calibration {
  constructor(input, el, onDone) {
    this.input = input;
    this.el = el;
    this.onDone = onDone;
    this.active = false;
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (e.code === 'Escape') { e.preventDefault(); this.close(false); }
      if (e.code === 'Enter') { e.preventDefault(); this.skip(); }
      if (e.code === 'Backspace') { e.preventDefault(); this.open(); }
      e.stopImmediatePropagation();
    }, true);
  }

  open() {
    this.active = true;
    this.input.enabled = false;
    this.step = 0;
    this.map = {};
    this.padId = null;
    this.reset();
    this.el.classList.remove('hidden');
    this.render('');
  }

  close(saved) {
    this.active = false;
    this.input.enabled = true;
    this.el.classList.add('hidden');
    if (saved) this.input.reloadMaps();
    this.onDone?.(saved);
  }

  reset() {
    this.t = 0; this.peak = null; this.peakVal = 0; this.heldFor = 0; this.lastVal = null; this.released = 0;
  }

  skip() {
    this.next();
  }

  next() {
    this.step++;
    this.reset();
    if (this.step >= STEPS.length) this.finish();
    else this.render('');
  }

  finish() {
    const m = this.map;
    if (!this.padId || !m.steer) {
      this.render('No wheel axis detected — nothing saved. Esc to close, Backspace to retry.', true);
      this.step = STEPS.length - 1;
      return;
    }
    saveMap(this.padId, {
      steer: m.steer,
      throttle: m.throttle || null,
      brake: m.brake || null,
      report: m.report || null,
      savedAt: new Date().toISOString(),
    });
    this.render('Saved ✓', true);
    setTimeout(() => this.close(true), 900);
  }

  pad() {
    const pads = [...(navigator.getGamepads?.() || [])].filter(Boolean);
    if (this.padId) return pads.find((p) => p.id === this.padId) || null;
    // Prefer a non-standard device (wheels rarely report the 'standard' mapping).
    return pads.find((p) => p.mapping !== 'standard') || pads[0] || null;
  }

  update(dt) {
    if (!this.active || this.step >= STEPS.length) return;
    const pad = this.pad();
    if (!pad) { this.render('Waiting for a wheel or gamepad… (press any wheel button so Chrome sees it)'); return; }
    if (!this.padId) this.padId = pad.id;
    const step = STEPS[this.step];
    this.t += dt;

    if (step.key === 'rest') {
      if (this.t > 1.2) { this.base = snapshot(pad); this.next(); }
      else this.render(`Detected: ${pad.id}`);
      return;
    }

    const base = this.base;
    if (step.key === 'left' || step.key === 'right') {
      // Biggest moving axis; the right step must use the same axis, opposite side.
      let best = null, bestD = 0;
      pad.axes.forEach((v, i) => {
        if (step.key === 'right' && this.map.steer && i !== this.map.steer.axisIndex) return;
        const d = Math.abs(v - base.axes[i]);
        if (d > bestD) { bestD = d; best = i; }
      });
      if (best === null) return;
      const v = pad.axes[best];
      if (step.key === 'right' && this.map.steer) {
        const leftSide = Math.sign(this.map.steer.left - this.map.steer.center);
        if (Math.sign(v - this.map.steer.center) === leftSide) { this.heldFor = 0; this.render(`axis ${best}: ${v.toFixed(2)} — other way!`); return; }
      }
      this.trackHold(v, bestD, dt);
      this.render(`axis ${best}: ${v.toFixed(2)}  ${bar(bestD)}`);
      if (bestD > 0.3 && this.heldFor > 0.5) {
        if (step.key === 'left') {
          this.map.steer = { kind: 'axis', index: best, axisIndex: best, center: base.axes[best], left: v, right: base.axes[best] - (v - base.axes[best]) };
        } else {
          this.map.steer.right = v;
        }
        this.next();
      }
      return;
    }

    if (step.key === 'throttle' || step.key === 'brake') {
      // Biggest moving source (axis or analog button), excluding the steering axis and
      // the throttle on the same side (a combined pedal axis is allowed in the other direction).
      let best = null, bestD = 0;
      for (const s of sources(pad)) {
        if (s.kind === 'axis' && this.map.steer && s.index === this.map.steer.axisIndex) continue;
        const v = readSource(pad, s), b = baseOf(base, s), d = Math.abs(v - b);
        if (step.key === 'brake' && same(s, this.map.throttle) && Math.sign(v - this.map.throttle.rest) === Math.sign(this.map.throttle.pressed - this.map.throttle.rest)) continue;
        if (d > bestD) { bestD = d; best = s; }
      }
      if (!this.peak && best && bestD > 0.4) { this.peak = best; this.peakVal = readSource(pad, best); }
      if (this.peak) {
        const v = readSource(pad, this.peak), b = baseOf(base, this.peak);
        if (Math.abs(v - b) > Math.abs(this.peakVal - b)) this.peakVal = v;
        const travelled = Math.abs(this.peakVal - b);
        const back = Math.abs(v - this.peakVal);
        this.render(`${this.peak.kind} ${this.peak.index}: ${v.toFixed(2)}  ${bar(Math.abs(v - this.peakVal) / (travelled || 1))}  ${back > travelled * 0.7 ? 'released' : 'pressed — now let go'}`);
        if (back > travelled * 0.7) this.released += dt; else this.released = 0;
        this.heldFor += dt;
        // Released (rest = where it settles) or held for long (rest = baseline).
        if (this.released > 0.35 || this.heldFor > 5) {
          const rest = this.released > 0.35 ? v : b;
          this.map[step.key] = { kind: this.peak.kind, index: this.peak.index, rest, pressed: this.peakVal };
          this.next();
        }
      } else {
        this.render(best ? `${best.kind} ${best.index}: ${bar(bestD)}` : '…');
      }
      return;
    }

    if (step.key === 'report') {
      const pedals = [this.map.throttle, this.map.brake];
      for (let i = 0; i < pad.buttons.length; i++) {
        const b = pad.buttons[i];
        if (pedals.some((p) => p && p.kind === 'button' && p.index === i)) continue;
        if (b.pressed && !(base.buttons[i] > 0.5)) {
          this.map.report = { kind: 'button', index: i };
          this.render(`button ${i} ✓`);
          this.next();
          return;
        }
      }
      this.render('…');
    }
  }

  trackHold(v, d, dt) {
    if (this.lastVal !== null && Math.abs(v - this.lastVal) < 0.02 && d > 0.3) this.heldFor += dt;
    else this.heldFor = 0;
    this.lastVal = v;
  }

  render(live, final = false) {
    const step = STEPS[Math.min(this.step, STEPS.length - 1)];
    const dots = STEPS.map((s, i) => `<span class="dot ${i < this.step ? 'done' : i === this.step ? 'cur' : ''}"></span>`).join('');
    this.el.innerHTML = `
      <div class="calib-card">
        <div class="calib-kicker">Wheel calibration ${dots}</div>
        <h2>${final ? 'Calibration' : step.title}</h2>
        <p>${final ? '' : step.text}</p>
        <pre class="calib-live">${live}</pre>
        <div class="calib-keys">Enter = skip step · Backspace = restart · Esc = close</div>
      </div>`;
  }
}

function bar(x) {
  const n = Math.round(Math.max(0, Math.min(1, x)) * 20);
  return '▮'.repeat(n) + '▯'.repeat(20 - n);
}

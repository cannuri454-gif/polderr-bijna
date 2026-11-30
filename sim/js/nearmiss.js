// The near-miss: a cyclist shoots out from behind the parked van onto the crossing.
// Timed from the car's speed so it always ends up right in front of the bumper — and never a crash:
// the cyclist speeds up (or waits at the kerb), and as a last resort the car is quietly slowed.
import { cyclist } from './props.js';
import { pointAt, polyLength } from './osm.js';
import { SCENE } from './config.js';
import * as audio from './audio.js';

const FRONT = 2.1;        // car position (driver's eye) → front bumper, metres
const CAR_HALF = 0.95;
const MARGIN = 0.55;      // extra clearance around the bike
const NM = SCENE.nearMiss;

export class NearMiss {
  constructor(scene, world, car, hud) {
    this.scene = scene; this.world = world; this.car = car; this.hud = hud;
    this.rider = cyclist();
    this.rider.visible = false;
    scene.add(this.rider);
    this.onNearMiss = null;   // ({ speedKmh }) when the cyclist passes in front
    this.onDone = null;       // after the cyclist has gone
    this.reset();
  }

  reset() {
    this.state = 'armed';
    this.mode = 'danger';
    this.rider.visible = false;
    this.slowmo = 0; this.slowmoUsed = false;
    this.flashed = false; this.belled = false;
    this.closestSpeed = 0;
    this.frame = null;
    this.t = 0;
  }

  setCalm(calm) { this.reset(); this.mode = calm ? 'calm' : 'danger'; }

  // Scripted frame at the real crossing.
  crossingFrame() {
    const c = this.world.crossing;
    if (!c) return null;
    return this.makeFrame(c.route, (x, z) => c.toRoad([x, z]), c.laneCenter, c.routeC);
  }

  // Ad-hoc frame (key N away from the crossing): a straight path across the road ahead.
  adHocFrame(dist) {
    const car = this.car, f = [Math.cos(car.heading), -Math.sin(car.heading)], r = [-f[1], f[0]];
    const O = [car.pos.x + f[0] * dist, car.pos.z + f[1] * dist];
    const route = [[O[0] + r[0] * 30, O[1] + r[1] * 30], O, [O[0] - r[0] * 40, O[1] - r[1] * 40]];
    const toFrame = (x, z) => [-(x - O[0]) * f[0] - (z - O[1]) * f[1], (x - O[0]) * r[0] + (z - O[1]) * r[1]];
    return this.makeFrame(route, toFrame, 0, 30);
  }

  makeFrame(route, toFrame, laneCenter, sC) {
    const L = polyLength(route);
    const latAt = (s) => { const p = pointAt(route, s).p; return toFrame(p[0], p[1])[1]; };
    const find = (target, from) => {
      for (let s = from; s < L; s += 0.05) if (latAt(s) <= target) return s;
      return sC;
    };
    const from = Math.max(0, sC - 25);
    const sEnter = find(laneCenter + CAR_HALF + MARGIN, from);
    const sLane = find(laneCenter, from);
    const sExit = find(laneCenter - CAR_HALF - MARGIN, from);
    return { route, L, toFrame, laneCenter, sEnter, sLane, sExit };
  }

  // Distance from the front bumper to the cyclist's crossing line (along our travel).
  carGap(fr) {
    const [s] = fr.toFrame(this.car.pos.x, this.car.pos.z);
    return s - FRONT;
  }

  trigger(force = false) {
    if (this.state !== 'armed' && !force) return false;
    let fr = null;
    const s = this.world.approachS ? this.world.approachS(this.car.pos.x, this.car.pos.z) : null;
    if (this.world.crossing && s !== null && s > FRONT + 6 && s < 160) fr = this.crossingFrame();
    else fr = this.adHocFrame(Math.max(14, this.car.speed * 2.3));
    this.frame = fr;
    const v = Math.max(this.car.speed, 4);
    const gap = this.carGap(fr);
    const vc = this.mode === 'calm' ? 4.2 : NM.cyclistSpeed;
    // Arrive at the far edge of our lane when the bumper is `clearGap` from the line.
    const tClear = Math.max(0.6, (gap - NM.clearGap) / v);
    const s0 = this.mode === 'calm' ? Math.max(0, fr.sEnter - 14) : Math.max(0, fr.sExit - vc * tClear);
    this.s = s0;
    this.v = this.mode === 'calm' ? vc : Math.min(11, (fr.sExit - s0) / tClear);
    this.state = 'approach';
    this.t = 0;
    this.rider.visible = true;
    this.placeRider();
    return true;
  }

  placeRider() {
    const { p, t } = pointAt(this.frame.route, this.s);
    const y = this.world.heightAt ? this.world.heightAt(p[0], p[1]) : 0;
    this.rider.position.set(p[0], y, p[1]);
    this.rider.rotation.y = Math.atan2(-t[1], t[0]);
  }

  // Returns the time scale for this frame (slow motion at the closest point).
  timeScale(dtReal) {
    if (this.slowmo > 0) {
      this.slowmo -= dtReal;
      return this.slowmo > 0.35 ? 0.28 : 0.28 + (0.35 - this.slowmo) / 0.35 * 0.72;
    }
    return 1;
  }

  update(dt) {
    const car = this.car;
    if (this.state === 'armed') {
      if (!this.world.crossing || !this.world.approachS) return;
      const s = this.world.approachS(car.pos.x, car.pos.z);
      if (s === null || car.speed < 1.5) return;
      const triggerAt = this.mode === 'calm' ? 75 : NM.triggerDistance;
      if (s > FRONT && s <= triggerAt) this.trigger();
      return;
    }
    if (this.state === 'gone' || !this.frame) return;
    this.t += dt;
    const fr = this.frame;
    const gap = this.carGap(fr);
    const vCar = Math.max(car.speed, 0.01);
    const tc = gap > 0 ? gap / vCar : Infinity;          // time until our bumper reaches the line

    const danger = this.mode === 'danger';
    if (this.state === 'approach') {
      // Danger: aim to clear our lane `clearGap` before the bumper arrives. Calm: ride steadily.
      const tWant = gap > 0 ? (gap - (danger ? NM.clearGap : 8)) / vCar : Infinity;
      const need = gap <= 0 ? 0 : tWant > 0.05 ? (fr.sExit - this.s) / tWant : Infinity;
      const tooFast = danger ? need > 12.5 : need > 6;
      if (gap > 0 && tooFast && this.s < fr.sEnter - 0.6) {
        this.state = 'yield';                               // can't make it: brake at the kerb
      } else if (danger && gap > 0) {
        const target = Math.min(12.5, Math.max(NM.cyclistSpeed * 0.9, need));
        this.v += Math.max(-6, Math.min(8, target - this.v)) * Math.min(1, dt * 4);
      }
      if (this.s >= fr.sEnter) this.state = 'crossing';
    }
    if (this.state === 'crossing') {
      const tExit = (fr.sExit - this.s) / Math.max(this.v, 0.1);
      if (gap > 0 && tExit > tc - 0.12) this.v = Math.min(14, (fr.sExit - this.s) / Math.max(0.12, tc - 0.12));
      // Last resort: quietly slow the car so it can never reach the cyclist.
      if (gap > 0 && tc < tExit + 0.1) car.speed = Math.min(car.speed, Math.max(0, gap - 0.4) / Math.max(0.15, tExit + 0.1));
      if (this.s >= fr.sExit) this.state = 'after';
    }
    if (this.state === 'yield') {
      const rem = Math.max(0, fr.sEnter - 0.8 - this.s);
      this.v = Math.min(this.v, Math.sqrt(2 * 9 * rem));
      if (gap < -2.5 || car.speed < 0.3) this.state = 'approach-after-yield';
    }
    if (this.state === 'approach-after-yield') {
      this.v = Math.min(5, this.v + dt * 3);
      if (this.s >= fr.sEnter) this.state = 'crossing';
    }
    if (this.state === 'after') this.v += ((danger ? 6 : 4.2) - this.v) * Math.min(1, dt * 1.5);

    this.s += this.v * dt;
    this.placeRider();
    this.rider.userData.update(dt, this.v);

    // Effects: bell as the cyclist appears, flash + shake as they pass in front of us.
    if (this.mode === 'danger') {
      if (!this.belled && (this.s > fr.sEnter - 6 || this.state === 'yield')) { this.belled = true; audio.bell(); }
      const lat = fr.toFrame(this.rider.position.x, this.rider.position.z)[1];
      if (!this.flashed && gap < 16 && gap > -1 && (lat <= fr.laneCenter + 0.3 || (this.state === 'yield' && this.v < 0.5))) {
        this.flashed = true;
        this.closestSpeed = car.speedKmh;
        car.shake(0.85);
        this.hud.flash(1);
        if (!this.slowmoUsed && gap < 12) { this.slowmo = 0.85; this.slowmoUsed = true; }
        this.onNearMiss?.({ speedKmh: this.closestSpeed });
      }
    }
    // Done once the cyclist is well past and away from us.
    const far = Math.hypot(this.rider.position.x - car.pos.x, this.rider.position.z - car.pos.z);
    if (this.state === 'after' && (this.s > fr.L - 1 || (far > 45 && this.s > fr.sExit + 10))) {
      this.state = 'gone';
      this.rider.visible = false;
      this.onDone?.();
    }
  }
}

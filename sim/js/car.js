// Arcade car + first-person cockpit. Local frame: x = east, z = south (three.js), heading h is the
// math angle in the east/north plane, so forward = (cos h, 0, -sin h).
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

export const CAR = {
  wheelbase: 2.7,
  maxSpeed: 50 / 3.6,      // m/s
  accel: 3.0,              // m/s² at low speed
  brakeDecel: 9.0,
  coastDecel: 0.3,
  reverseMax: 10 / 3.6,
  eyeHeight: 1.22,
  seatOffset: -0.36,       // driver sits left (NL)
};

export class Car {
  constructor(scene) {
    this.pos = new THREE.Vector3();
    this.heading = 0;
    this.speed = 0;        // m/s, negative = reverse
    this.steerAngle = 0;
    this.accel = 0;
    this.autoStop = false; // roll to a stop (used while reporting)
    this.speedLimit = CAR.maxSpeed;
    this.reverseTimer = 0;
    this.trauma = 0;       // camera shake 0..1
    this.bumpY = 0;
    this.time = 0;

    this.rig = new THREE.Group();          // follows the car, yaw only
    this.camera = new THREE.PerspectiveCamera(64, 16 / 9, 0.08, 1500);
    this.head = new THREE.Group();         // eye position (shake/pitch live here)
    this.head.position.set(CAR.seatOffset, CAR.eyeHeight, 0.15);
    this.head.add(this.camera);
    this.rig.add(this.head);
    this.cockpit = buildCockpit();
    this.rig.add(this.cockpit.group);
    scene.add(this.rig);
  }

  get forward() { return new THREE.Vector3(Math.cos(this.heading), 0, -Math.sin(this.heading)); }
  get speedKmh() { return Math.abs(this.speed) * 3.6; }

  place(x, z, heading) {
    this.pos.set(x, 0, z);
    this.heading = heading;
    this.speed = 0;
    this.steerAngle = 0;
    this.trauma = 0;
    this.autoStop = false;
  }

  shake(amount) { this.trauma = Math.min(1, this.trauma + amount); }

  update(dt, input) {
    this.time += dt;
    let throttle = input.throttle, brake = input.brake;
    if (this.autoStop) { throttle = 0; brake = Math.max(brake, this.speed > 3 ? 0.28 : 0.5); }

    const v = this.speed;
    let a = 0;
    if (v >= -0.05) {
      const headroom = clamp(1 - (v / this.speedLimit) ** 2, 0, 1);
      a += throttle * CAR.accel * (0.35 + 0.65 * headroom) * (v < this.speedLimit ? 1 : 0);
      if (v > 0.05) a -= brake * CAR.brakeDecel;
      if (v > this.speedLimit) a -= 2.5;
    } else {
      a += throttle * CAR.brakeDecel;      // throttle stops a reversing car
    }
    // Reverse: hold the brake while standing still.
    if (Math.abs(v) < 0.15 && brake > 0.5 && throttle < 0.05) this.reverseTimer += dt; else if (brake < 0.1) this.reverseTimer = 0;
    if (this.reverseTimer > 0.9 && !this.autoStop && v > -CAR.reverseMax) a -= 1.4;

    a -= Math.sign(v) * (Math.abs(v) > 0.05 ? CAR.coastDecel + 0.0035 * v * v : 0);
    let nv = v + a * dt;
    if (v > 0 && nv < 0 && this.reverseTimer <= 0.9) nv = 0;  // brakes don't push into reverse
    if (v < 0 && nv > 0 && throttle < 0.05) nv = 0;
    if (Math.abs(nv) < 0.02 && throttle < 0.02) nv = 0;
    this.accel = (nv - v) / Math.max(dt, 1e-4);
    this.speed = nv;

    // Speed-sensitive steering: big lock when parking, gentle at 50 km/h.
    const s = Math.abs(this.speed);
    const maxAngle = lerp(0.6, 0.13, clamp(s / 13, 0, 1)) * input.sensitivity;
    this.steerAngle = input.steer * maxAngle;
    const yawRate = this.speed * Math.tan(this.steerAngle) / CAR.wheelbase;
    this.heading -= yawRate * dt;
    this.pos.addScaledVector(this.forward, this.speed * dt);
  }

  updateCamera(dt, input) {
    this.rig.position.set(this.pos.x, this.bumpY, this.pos.z);
    this.rig.rotation.y = this.heading - Math.PI / 2;

    // Pitch with braking/acceleration, roll into corners, tiny road buzz, shake.
    const s = Math.abs(this.speed);
    const pitch = clamp(-this.accel * 0.0045, -0.04, 0.05);
    const yawRate = this.speed * Math.tan(this.steerAngle) / CAR.wheelbase;
    const roll = clamp(yawRate * s * 0.006, -0.035, 0.035);
    this.trauma = Math.max(0, this.trauma - dt * 0.9);
    const sh = this.trauma * this.trauma;
    const t = this.time;
    const n = (f, o) => Math.sin(t * f + o) * 0.5 + Math.sin(t * f * 2.13 + o * 1.7) * 0.5;
    const buzz = Math.min(s / 14, 1) * 0.0018;
    this.head.position.y = CAR.eyeHeight + n(23, 1) * buzz + n(31, 4) * sh * 0.05;
    this.head.position.x = CAR.seatOffset + n(27, 2) * sh * 0.05;
    this.pitchS = lerp(this.pitchS || 0, pitch, 1 - Math.exp(-6 * dt));
    this.rollS = lerp(this.rollS || 0, roll, 1 - Math.exp(-5 * dt));
    this.lookS = lerp(this.lookS || 0, -this.steerAngle * 0.25, 1 - Math.exp(-4 * dt));
    this.head.rotation.x = this.pitchS + n(29, 3) * sh * 0.04;
    this.head.rotation.z = this.rollS + n(25, 5) * sh * 0.05;
    this.head.rotation.y = this.lookS + n(21, 6) * sh * 0.03;

    this.cockpit.wheel.rotation.z = -input.steer * 2.4;
  }
}

function buildCockpit() {
  const group = new THREE.Group();
  const dark = new THREE.MeshLambertMaterial({ color: 0x1d2128 });
  const darker = new THREE.MeshLambertMaterial({ color: 0x121418 });
  const body = new THREE.MeshLambertMaterial({ color: 0x2f6fb5 });

  // Hood: a gently sloping slab in front of the windscreen.
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.08, 1.8), body);
  hood.position.set(0, 0.86, -1.75);
  hood.rotation.x = 0.05;
  group.add(hood);
  // Dashboard (kept low so the road stays visible on a projector)
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.24, 0.5), dark);
  dash.position.set(0, 0.8, -0.85);
  group.add(dash);
  const dashTop = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.03, 0.3), darker);
  dashTop.position.set(0, 0.93, -0.92);
  group.add(dashTop);
  // A-pillars, thin and out wide
  for (const sx of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.0, 0.05), darker);
    p.position.set(sx * 0.86, 1.4, -0.82);
    p.rotation.x = -0.6;
    group.add(p);
  }
  // Roof edge
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.05, 0.4), darker);
  roof.position.set(0, 1.82, -0.25);
  group.add(roof);
  // Steering wheel
  const wheel = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.02, 8, 28), darker);
  wheel.add(rim);
  const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.035, 0.02), darker);
  wheel.add(spoke);
  const spoke2 = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.02), darker);
  spoke2.position.y = -0.09;
  wheel.add(spoke2);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 12), dark);
  hub.rotation.x = Math.PI / 2;
  wheel.add(hub);
  const wheelMount = new THREE.Group();
  wheelMount.position.set(CAR.seatOffset, 0.9, -0.5);
  wheelMount.rotation.x = -0.35;
  wheelMount.add(wheel);
  group.add(wheelMount);
  // Mirror
  const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.03), darker);
  mirror.position.set(0.05, 1.66, -0.78);
  group.add(mirror);
  group.traverse((o) => { if (o.isMesh) o.renderOrder = 10; });
  return { group, wheel };
}

// Bijna driving simulator — bootstrap, main loop, story beats and director keys.
import * as THREE from 'three';
import { send, on } from '/shared/bus.js';
import { Input, loadMaps } from './input.js';
import { Calibration } from './calibration.js';
import { Car } from './car.js';
import { Hud } from './hud.js';
import * as audio from './audio.js';
import { buildTestWorld } from './world-test.js';
import { buildOSMWorld } from './world-osm.js';
import { loadOSM } from './osm.js';
import { NearMiss } from './nearmiss.js';
import { ReportFlow } from './report.js';
import { Stage } from './stage.js';

const params = new URLSearchParams(location.search);
const STAGE = params.has('stage');
const DEBUG = params.has('debug');
document.body.classList.toggle('stage', STAGE);
document.body.classList.toggle('debug', DEBUG);

// ── Renderer & scene ────────────────────────────────────────────────────────
const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbcd7ee);
scene.fog = new THREE.Fog(0xcadff0, 140, 560);
scene.add(new THREE.HemisphereLight(0xe6f1ff, 0x7d8a63, 1.5));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
sun.position.set(-60, 120, 80);
scene.add(sun);

// ── Systems ─────────────────────────────────────────────────────────────────
const input = new Input();
const hud = new Hud();
const car = new Car(scene);
let loc = null;

async function loadWorld() {
  loc = await (await fetch('/shared/location.json', { cache: 'no-store' })).json();
  if (params.get('world') === 'test') return buildTestWorld(scene);
  try {
    const osm = await loadOSM('./data/osm-junction.json', { lat: loc.lat, lng: loc.lng });
    return buildOSMWorld(scene, osm, loc);
  } catch (err) {
    console.error('OSM world failed, using the test road', err);
    return buildTestWorld(scene);
  }
}
const world = await loadWorld();

const stage = new Stage({ debug: DEBUG, demo: params.has('demo'), onDirectorKey: (code) => runAction(code) });
stage.load();

const nearMiss = new NearMiss(scene, world, car, hud);
let lastNearMiss = null;   // { speedKmh, at }
nearMiss.onNearMiss = ({ speedKmh }) => {
  lastNearMiss = { speedKmh, at: performance.now() };
  if (DEBUG) console.log('[sim] near-miss at', speedKmh.toFixed(1), 'km/h');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { if (report.state === 'idle' || report.state === 'done') hud.hint('Press REPORT on the wheel'); }, 1600);
  setTimeout(() => hud.hint(''), 22000);
};
let hintTimer = null;

const report = new ReportFlow({
  loc, car, hud, stage, debug: DEBUG,
  getNearMissSpeed: () => (lastNearMiss && performance.now() - lastNearMiss.at < 120000 ? lastNearMiss.speedKmh : null),
});

const calib = new Calibration(input, document.getElementById('calib'), (saved) => {
  if (saved) hud.toast('✓ Wheel calibrated', 2500);
});

document.getElementById('start').classList.add('ready');

// ── Story state ─────────────────────────────────────────────────────────────
const story = {
  measure: null,          // from CASE_STATUS_UPDATE
  pendingNote: null,      // notification for the next drive (measure planned)
  pendingFixed: false,    // run "A few months later" when the dashboard closes
  later: false,           // we are in the fixed world
  fixedNoteShown: false,
  busy: false,
  gen: 0,                 // bumps on reset so a running title card can't undo it
};
let mockCase = null;
fetch('./data/mock-case.json').then((r) => r.json()).then((d) => { mockCase = d; }).catch(() => {});

function resetCar() {
  car.place(world.start.x, world.start.z, world.start.heading);
  car.speedLimit = 50 / 3.6;
}

function resetDemo(broadcast = true) {
  if (broadcast) send('RESET_DEMO', {}, 'sim');
  hud.clearAll();
  clearTimeout(hintTimer);
  report.reset();
  stage.hidePanel();
  if (stage.dashOpen) { stage.onDashboardClosed = null; stage.hideDashboard(); stage.onDashboardClosed = onDashboardClosed; }
  Object.assign(story, { measure: null, pendingNote: null, pendingFixed: false, later: false, fixedNoteShown: false, busy: false, gen: story.gen + 1 });
  world.setFixed?.(false);
  nearMiss.setCalm(false);
  lastNearMiss = null;
  resetCar();
}

async function aFewMonthsLater() {
  if (story.busy) return;
  story.busy = true;
  const gen = story.gen;
  story.pendingFixed = false;
  if (stage.dashOpen) { stage.onDashboardClosed = null; stage.hideDashboard(); stage.onDashboardClosed = onDashboardClosed; }
  hud.clearAll();
  report.reset();
  const card = hud.titleCard('A few months later…', 2900);
  await new Promise((r) => setTimeout(r, 900));   // swap the world while the card is black
  if (gen !== story.gen) return;
  world.setFixed?.(true);
  nearMiss.setCalm(true);
  story.later = true;
  story.fixedNoteShown = false;
  resetCar();
  car.speedLimit = 40 / 3.6;
  await card;
  if (gen === story.gen) story.busy = false;
}

function showFixedNote() {
  story.fixedNoteShown = true;
  const measure = story.measure || mockCase?.defaultMeasure || 'measure in place';
  const total = report.lastCreated?.caseStats?.total ?? mockCase?.caseStats?.total;
  audio.chime('notify');
  hud.notify(`Your report: fixed — ${measure}`, Number.isFinite(total) ? `${total} people made this visible.` : 'Thank you for making this visible.', 11000);
}

function onDashboardClosed() {
  if (story.pendingFixed) { aFewMonthsLater(); return; }
  if (story.pendingNote) {
    const note = story.pendingNote;
    story.pendingNote = null;
    setTimeout(() => { audio.chime('notify'); hud.notify(note.title, note.body, 8000); }, 1200);
  }
}
stage.onDashboardClosed = onDashboardClosed;

// ── Bus ─────────────────────────────────────────────────────────────────────
on('CASE_STATUS_UPDATE', (p, msg) => {
  if (msg.from === 'sim') return;
  if (p.measure) story.measure = p.measure;
  if (p.status === 'measure_planned') {
    story.pendingNote = { title: `Your report: measure planned — ${p.measure || ''}`.trim(), body: p.message || 'The municipality has planned a change at this junction.' };
    if (!stage.dashOpen) onDashboardClosed();
  } else if (p.status === 'assigned' && !story.pendingNote) {
    story.pendingNote = { title: 'Your report: assigned', body: p.message || 'A traffic officer is looking at this junction.' };
  } else if (p.status === 'fixed') {
    story.pendingNote = null;
    story.pendingFixed = true;
    if (!stage.dashOpen) aFewMonthsLater();
  }
});
on('UI', (p, msg) => {
  if (msg.from === 'sim') return;
  ({ show_panel: () => stage.showPanel(), hide_panel: () => stage.hidePanel(),
    show_dashboard: () => stage.showDashboard(), hide_dashboard: () => stage.hideDashboard() })[p.action]?.();
});
on('RESET_DEMO', (p, msg) => { if (msg.from !== 'sim') resetDemo(false); });

resetCar();

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  car.camera.aspect = w / h;
  // Keep roughly the same horizontal view on narrow/wide screens.
  car.camera.fov = THREE.MathUtils.clamp(64 * (16 / 9) / (w / h), 55, 78);
  car.camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ── Start screen (unlocks audio + full screen) ─────────────────────────────
let started = false;
const startEl = document.getElementById('start');
function start() {
  if (started) return;
  started = true;
  audio.initAudio();
  startEl.classList.add('gone');
  if (STAGE && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  maybeAutoCalibrate();
}
startEl.addEventListener('click', start);

// First run: an unknown, non-standard device (a wheel) gets the calibration screen.
function maybeAutoCalibrate() {
  if (!started || calib.active) return;
  const maps = loadMaps();
  const pads = [...(navigator.getGamepads?.() || [])].filter(Boolean);
  const unknown = pads.find((p) => !maps[p.id] && p.mapping !== 'standard');
  if (unknown && !sessionStorage.getItem('bijna.calibOffered')) {
    sessionStorage.setItem('bijna.calibOffered', '1');
    calib.open();
  }
}
addEventListener('gamepadconnected', (e) => {
  if (DEBUG || !STAGE) hud.toast(`🎮 ${e.gamepad.id.slice(0, 48)} connected`, 2500, 'info');
  maybeAutoCalibrate();
});

// ── Director keys ───────────────────────────────────────────────────────────
const actions = {
  KeyR: () => report.press(),
  KeyN: () => { nearMiss.reset(); if (story.later) nearMiss.setCalm(true); nearMiss.trigger(true); },
  KeyP: () => stage.togglePanel(),
  KeyM: () => stage.toggleDashboard(),
  Escape: () => stage.hideDashboard(),
  Digit3: () => { if (stage.dashOpen) { story.pendingFixed = true; stage.hideDashboard(); } else aFewMonthsLater(); },
  Digit0: () => resetDemo(true),
  KeyC: () => calib.open(),
  KeyH: () => hud.toggle(),
  BracketLeft: () => { input.setSensitivity(input.sensitivity - 0.1); hud.toast(`Steering ${input.sensitivity.toFixed(1)}×`, 1200, 'info'); },
  BracketRight: () => { input.setSensitivity(input.sensitivity + 0.1); hud.toast(`Steering ${input.sensitivity.toFixed(1)}×`, 1200, 'info'); },
  Backquote: () => { resetCar(); nearMiss.setCalm(story.later); },
};
function runAction(code) {
  if (!started) return;
  actions[code]?.();
}
addEventListener('keydown', (e) => {
  if (!started) { if (e.code === 'Enter' || e.code === 'Space') start(); return; }
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  if (e.repeat || calib.active) return;
  if (actions[e.code]) { e.preventDefault(); runAction(e.code); }
});

// ── Main loop ───────────────────────────────────────────────────────────────
let last = performance.now(), fpsAcc = 0, fpsN = 0, fps = 60;
let screeching = false, prevBump = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dtReal = Math.min(0.05, (now - last) / 1000);
  last = now;
  fpsAcc += dtReal; fpsN++;
  if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }

  input.update(dtReal);
  calib.update(dtReal);
  if (input.reportEdge && started && !calib.active && !story.busy) report.press();

  const dt = window.bijna?.paused ? 0 : dtReal * nearMiss.timeScale(dtReal);
  if (started) {
    car.update(dt, input);
    world.constrain(car, dt);
    car.bumpY = world.heightAt(car.pos.x, car.pos.z);
    if (car.bumpY > 0.06 && prevBump <= 0.06 && car.speed > 2) { audio.thump(); car.shake(0.12); }
    prevBump = car.bumpY;
    nearMiss.update(dt);
    world.update(dt, car);
    audio.updateEngine(car.speed, input.throttle);

    // Tyre screech on a hard stop.
    if (input.brake > 0.6 && car.speed > 6 && !screeching) { screeching = true; audio.screech(Math.min(1.5, 0.5 + car.speed / 12), 1); car.shake(0.25); }
    if (input.brake < 0.2) screeching = false;

    // "A few months later": the notification as we approach the fixed junction.
    if (story.later && !story.fixedNoteShown && !story.busy && world.approachS) {
      const s = world.approachS(car.pos.x, car.pos.z);
      if (s !== null && s < 120 && car.speed > 1) showFixedNote();
    }
  }
  car.updateCamera(dt, input);
  hud.speed(car.speedKmh);
  hud.street(world.streetAt(car.pos.x, car.pos.z));
  hud.update(dtReal);
  if (DEBUG) {
    hud.debug(`${fps.toFixed(0)} fps · ${renderer.info.render.calls} draws · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tris\n`
      + `car x ${car.pos.x.toFixed(1)} z ${car.pos.z.toFixed(1)} heading ${(car.heading * 180 / Math.PI).toFixed(0)}° · ${car.speedKmh.toFixed(1)} km/h`
      + ` · to crossing ${world.approachS?.(car.pos.x, car.pos.z)?.toFixed(1) ?? '–'} m\n`
      + `near-miss: ${nearMiss.state}/${nearMiss.mode} · report: ${report.state} · world: ${world.fixed ? 'fixed' : 'dangerous'}\n`
      + input.debugInfo());
  }
  renderer.render(scene, car.camera);
}
requestAnimationFrame(frame);

window.bijna = { scene, car, input, hud, world, nearMiss, report, stage, story, paused: false }; // console access while debugging

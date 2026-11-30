// Low-poly props and canvas textures: van, cyclist, parked bike, bus shelter, signs.
import * as THREE from 'three';

const lam = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });

export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Facade tile: one window bay (u = 2.6 m, v = 3.2 m). White so vertex colours tint it.
export function windowTexture(style = 'office') {
  const t = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    if (style === 'glass') {
      g.fillStyle = '#5d7389'; g.fillRect(4, 10, w - 8, h - 22);
      g.fillStyle = '#7d95ab'; g.fillRect(4, 10, w - 8, 18);
      g.fillStyle = '#e9eef2'; g.fillRect(w / 2 - 2, 10, 4, h - 22);
    } else {
      g.fillStyle = '#4e6175'; g.fillRect(22, 30, w - 44, h - 58);
      g.fillStyle = '#6f879d'; g.fillRect(22, 30, w - 44, 14);
      g.fillStyle = '#d9d4cb'; g.fillRect(18, h - 30, w - 36, 6);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function brickTexture() {
  const t = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#7e3a2b'; g.fillRect(0, 0, w, h);
    const bw = 32, bh = 16;
    for (let y = 0; y < h; y += bh) {
      for (let x = -(y / bh % 2) * bw / 2; x < w; x += bw) {
        const v = 0.85 + Math.random() * 0.3;
        g.fillStyle = `rgb(${172 * v | 0},${70 * v | 0},${52 * v | 0})`;
        g.fillRect(x + 1, y + 1, bw - 2, bh - 2);
      }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Dutch street-name sign: blue plate, white border, white text.
export function streetSign(text) {
  const len = Math.max(6, text.length);
  const tex = canvasTexture(64 * len, 128, (g, w, h) => {
    g.fillStyle = '#20479e'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = '#ffffff';
    g.font = '600 70px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 4);
  });
  const width = 0.17 * len;
  const m = new THREE.MeshBasicMaterial({ map: tex });
  const plate = new THREE.Group();
  const front = new THREE.Mesh(new THREE.PlaneGeometry(width, 0.34), m);
  const back = front.clone(); back.rotation.y = Math.PI; // readable from both sides
  plate.add(front, back);
  return plate;
}

export function signPost(names) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.9, 8), lam(0x8a8f96));
  pole.position.y = 1.45;
  g.add(pole);
  // First plate faces the approaching driver, the second runs along the road.
  names.slice(0, 2).forEach((name, i) => {
    const p = streetSign(name);
    p.position.set(0, 2.62 - i * 0.4, 0);
    p.rotation.y = i === 0 ? -Math.PI / 2 : 0;
    g.add(p);
  });
  return g;
}

// Triangular warning sign (cyclists), red border.
export function warningSign(label = '') {
  const g = new THREE.Group();
  const tex = canvasTexture(256, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.beginPath(); c.moveTo(w / 2, 10); c.lineTo(w - 10, h - 30); c.lineTo(10, h - 30); c.closePath();
    c.fillStyle = '#d42020'; c.fill();
    c.beginPath(); c.moveTo(w / 2, 52); c.lineTo(w - 46, h - 52); c.lineTo(46, h - 52); c.closePath();
    c.fillStyle = '#ffffff'; c.fill();
    // bicycle pictogram
    c.strokeStyle = '#111'; c.lineWidth = 7; c.lineCap = 'round';
    c.beginPath(); c.arc(98, 168, 20, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(158, 168, 20, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(98, 168); c.lineTo(122, 138); c.lineTo(150, 138); c.lineTo(158, 168); c.moveTo(122, 138); c.lineTo(132, 168); c.lineTo(150, 138); c.stroke();
    c.beginPath(); c.arc(130, 112, 9, 0, Math.PI * 2); c.fillStyle = '#111'; c.fill();
    if (label) { c.font = 'bold 22px Arial'; c.fillStyle = '#111'; c.textAlign = 'center'; c.fillText(label, w / 2, h - 6); }
  });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.95), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide }));
  plate.position.y = 2.4;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 8), lam(0x8a8f96));
  pole.position.y = 1.2;
  g.add(pole, plate);
  return g;
}

// Big building sign ("Gorlaeus · LIACS").
export function buildingSign(text, sub = '') {
  const tex = canvasTexture(1024, 256, (g, w, h) => {
    g.fillStyle = '#0d2a5c'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; g.font = '700 118px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, sub ? h / 2 - 22 : h / 2);
    if (sub) { g.font = '400 46px "Helvetica Neue", Arial, sans-serif'; g.globalAlpha = 0.8; g.fillText(sub, w / 2, h / 2 + 70); }
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(4, 1), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
}

// Delivery van (white, high roof). Faces +x, origin at ground centre.
export function van() {
  const g = new THREE.Group();
  const white = lam(0xeef0f2), dark = lam(0x22262c), glass = lam(0x34414f);
  const body = new THREE.Mesh(new THREE.BoxGeometry(4.3, 2.05, 2.0), white);
  body.position.set(-0.55, 1.33, 0);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.35, 1.96), white);
  cab.position.set(2.05, 0.98, 0);
  const shield = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.75, 1.75), glass);
  shield.position.set(2.62, 1.45, 0); shield.rotation.z = -0.35;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.32, 0.25, 2.02), lam(0xe8732a));
  stripe.position.set(-0.55, 1.0, 0);
  g.add(body, cab, shield, stripe);
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 14);
  wheelGeo.rotateX(Math.PI / 2);
  for (const [x, z] of [[1.9, 0.9], [1.9, -0.9], [-1.8, 0.9], [-1.8, -0.9]]) {
    const w = new THREE.Mesh(wheelGeo, dark); w.position.set(x, 0.36, z); g.add(w);
  }
  return g;
}

// Bicycle geometry (merged-ready group), faces +x, ~1.75 m long.
function bikeParts(frameColor) {
  const g = new THREE.Group();
  const dark = lam(0x1a1c20), frame = lam(frameColor);
  const wheelGeo = new THREE.TorusGeometry(0.34, 0.035, 6, 18);
  const w1 = new THREE.Mesh(wheelGeo, dark); w1.position.set(0.55, 0.36, 0);
  const w2 = new THREE.Mesh(wheelGeo, dark); w2.position.set(-0.55, 0.36, 0);
  const bar = (len, x, y, rz) => { const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.045, 0.045), frame); m.position.set(x, y, 0); m.rotation.z = rz; return m; };
  g.add(w1, w2,
    bar(0.75, 0.0, 0.66, -0.12),          // top tube
    bar(0.72, -0.02, 0.5, 0.75),          // down tube
    bar(0.5, -0.28, 0.55, -1.25),         // seat tube
    bar(0.6, -0.4, 0.4, 0.15),            // chain stay
    bar(0.42, 0.5, 0.58, 1.2));           // fork
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.56), dark); handle.position.set(0.42, 0.96, 0);
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, 0.12), dark); saddle.position.set(-0.36, 0.82, 0);
  g.add(handle, saddle);
  return { g, w1, w2 };
}

export function parkedBike(color = 0x2b2f36) { return bikeParts(color).g; }

// Cyclist with pedalling legs. Faces +x. update(dt, speed) animates.
export function cyclist() {
  const root = new THREE.Group();
  const { g: bike, w1, w2 } = bikeParts(0x1f6fd1);
  root.add(bike);
  const jacket = lam(0xf2c230), jeans = lam(0x2a3d66), skin = lam(0xd9a47c), hair = lam(0x3a2a20), bag = lam(0x222831);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.6, 0.38), jacket);
  torso.position.set(-0.2, 1.17, 0); torso.rotation.z = -0.35;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), skin); head.position.set(-0.04, 1.58, 0);
  const hairM = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), hair); hairM.position.copy(head.position);
  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.36, 0.3), bag); backpack.position.set(-0.38, 1.22, 0); backpack.rotation.z = -0.35;
  const armGeo = new THREE.BoxGeometry(0.5, 0.08, 0.08);
  for (const z of [0.17, -0.17]) { const a = new THREE.Mesh(armGeo, jacket); a.position.set(0.15, 1.18, z); a.rotation.z = -0.55; root.add(a); }
  root.add(torso, head, hairM, backpack);
  const legs = [];
  for (const side of [1, -1]) {
    const hip = new THREE.Group(); hip.position.set(-0.3, 0.9, side * 0.1);
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.11), jeans); thigh.position.y = -0.2;
    const knee = new THREE.Group(); knee.position.y = -0.4;
    const shin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.42, 0.1), jeans); shin.position.y = -0.2;
    knee.add(shin); hip.add(thigh, knee); root.add(hip);
    legs.push({ hip, knee, side });
  }
  let phase = 0;
  root.userData.update = (dt, speed) => {
    phase += dt * speed * 2.2;
    w1.rotation.z -= dt * speed / 0.34;
    w2.rotation.z -= dt * speed / 0.34;
    for (const l of legs) {
      const p = phase + (l.side > 0 ? 0 : Math.PI);
      l.hip.rotation.z = 0.35 + Math.sin(p) * 0.45;
      l.knee.rotation.z = -0.9 + Math.cos(p) * 0.45;
    }
  };
  return root;
}

// Glass bus shelter + stop sign. Faces +z (open side), length along x.
export function busShelter(name) {
  const g = new THREE.Group();
  const frame = lam(0x3a3f46);
  const glass = new THREE.MeshLambertMaterial({ color: 0xbfd7e6, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  const roof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.12, 1.7), frame); roof.position.set(0, 2.5, 0);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 2.2), glass); back.position.set(0, 1.25, -0.75);
  const side1 = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 2.2), glass); side1.position.set(-2.0, 1.25, 0); side1.rotation.y = Math.PI / 2;
  const side2 = side1.clone(); side2.position.x = 2.0;
  const bench = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.08, 0.4), lam(0x6b4f3a)); bench.position.set(0, 0.48, -0.5);
  g.add(roof, back, side1, side2, bench);
  for (const x of [-2.05, 2.05]) for (const z of [-0.78, 0.78]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.07, 2.5, 0.07), frame); p.position.set(x, 1.25, z); g.add(p);
  }
  // stop pole with blue/yellow plate
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.8, 8), frame); pole.position.set(3.0, 1.4, 0.6);
  const tex = canvasTexture(256, 320, (c, w, h) => {
    c.fillStyle = '#ffd400'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#0d2a5c'; c.fillRect(10, 10, w - 20, 190);
    c.fillStyle = '#fff'; c.font = 'bold 110px Arial'; c.textAlign = 'center'; c.fillText('H', w / 2, 150);
    c.fillStyle = '#0d2a5c'; c.font = 'bold 30px Arial'; c.fillText((name || '').slice(0, 16), w / 2, 250);
  });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.52), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  plate.position.set(3.0, 2.55, 0.6);
  g.add(pole, plate);
  return g;
}

// Construction crane (tower + jib), for the building site south of Einsteinweg.
export function crane() {
  const g = new THREE.Group();
  const yellow = lam(0xf2b705), grey = lam(0x555a60);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(1.6, 52, 1.6), yellow); tower.position.y = 26;
  const jib = new THREE.Mesh(new THREE.BoxGeometry(48, 1.2, 1.2), yellow); jib.position.set(12, 52.5, 0);
  const counter = new THREE.Mesh(new THREE.BoxGeometry(5, 2.2, 2.4), grey); counter.position.set(-11, 51.8, 0);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2, 2.2), grey); cab.position.set(1.2, 50.5, 1.6);
  const cable = new THREE.Mesh(new THREE.BoxGeometry(0.06, 22, 0.06), grey); cable.position.set(28, 41.5, 0);
  g.add(tower, jib, counter, cab, cable);
  return g;
}

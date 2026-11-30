// The real junction, built from the saved OpenStreetMap extract (sim/data/osm-junction.json).
// Static geometry is merged into a handful of meshes so the projector laptop keeps 60 fps.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { project, pointAt, polyLength, pointInPoly, polyArea, centroid, rand, dist } from './osm.js';
import * as P from './props.js';
import { SCENE } from './config.js';

const CAR_W = { primary: 8, secondary: 7.5, tertiary: 6.4, unclassified: 5.6, residential: 5.2, living_street: 4.5,
  service: 3.6, secondary_link: 4, tertiary_link: 4, primary_link: 4, motorway: 11, motorway_link: 4.5, busway: 3.6 };
const isCarRoad = (t) => t.highway in CAR_W && t.area !== 'yes';
function carWidth(t) {
  const n = Number(t.lanes);
  if (n) return Math.max(3.4, n * 3.2);
  if (t.service === 'parking_aisle') return 5;
  return CAR_W[t.highway];
}
function slowWidth(t) {
  if (t.highway === 'cycleway') return t.oneway === 'yes' ? 2.2 : 3.0;
  if (t.highway === 'pedestrian') return 4;
  return 1.8; // footway, path, steps
}

const Y = { area: 0.012, foot: 0.02, road: 0.03, cycle: 0.04, mark: 0.052, plateau: 0.12 };
const COLORS = {
  ground: 0x8fae68, grass: 0x84a95c, forest: 0x5e8a45, water: 0x4f86b8, sand: 0xbca582, parking: 0x8d9095,
  road: 0x64676d, cycle: 0xb3473b, foot: 0xcfcbc3, platform: 0xbdb8ad, mark: 0xf3f3ee,
};
const BUILDING_COLORS = [0xc0705a, 0xd8d3c8, 0xcbb89a, 0xeceae4, 0x9a9ea4, 0xb5654a, 0xa9b6c2, 0xd9c7a8];

// ── Geometry batch: flat arrays merged into one BufferGeometry per material ───
class Batch {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.uv = []; this.idx = []; }
  get n() { return this.pos.length / 3; }
  v(x, y, z, nx = 0, ny = 1, nz = 0, c = null, u = 0, w = 0) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, w);
    if (c) this.col.push(c.r, c.g, c.b); else this.col.push(1, 1, 1);
    return this.n - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  // Flat triangle, wound so its face points up (+y).
  triUp(a, b, c) {
    const P = this.pos;
    const ax = P[a * 3], az = P[a * 3 + 2];
    const cy = (P[b * 3 + 2] - az) * (P[c * 3] - ax) - (P[b * 3] - ax) * (P[c * 3 + 2] - az);
    if (cy >= 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

// Flat ribbon along a polyline with mitred joins and round-ish end caps.
function ribbon(b, pts, width, y, caps = true) {
  const h = width / 2, n = pts.length;
  let base = -1;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], c = pts[Math.min(n - 1, i + 1)];
    let tx = c[0] - a[0], tz = c[1] - a[1];
    const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    let scale = 1;
    if (i > 0 && i < n - 1) {
      const sx = pts[i + 1][0] - pts[i][0], sz = pts[i + 1][1] - pts[i][1], sl = Math.hypot(sx, sz) || 1;
      scale = 1 / Math.max(0.4, tx * sx / sl + tz * sz / sl);
    }
    const nx = -tz * h * scale, nz = tx * h * scale;
    const p = pts[i];
    const l = b.v(p[0] + nx, y, p[1] + nz), r = b.v(p[0] - nx, y, p[1] - nz);
    if (i === 0) base = l;
    if (i > 0) { b.triUp(l - 2, l, r - 2); b.triUp(r - 2, l, r); }
  }
  if (caps) for (const p of [pts[0], pts[n - 1]]) disc(b, p, h, y);
  return base;
}
function disc(b, p, r, y, seg = 10) {
  const c = b.v(p[0], y, p[1]);
  for (let k = 0; k <= seg; k++) {
    const a = (k / seg) * Math.PI * 2;
    b.v(p[0] + Math.cos(a) * r, y, p[1] + Math.sin(a) * r);
    if (k > 0) b.triUp(c, c + k, c + k + 1);
  }
}
function fill(b, poly, y, color = null) {
  const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
  if (contour.length > 3 && contour[0].equals(contour[contour.length - 1])) contour.pop();
  if (contour.length < 3) return;
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const base = b.n;
  for (const v of contour) b.v(v.x, y, v.y, 0, 1, 0, color);
  for (const t of tris) b.triUp(base + t[0], base + t[1], base + t[2]);
}
// Rectangle on the ground: centre c, unit direction d (length axis), size len × wid.
function rect(b, c, d, len, wid, y) {
  const nx = -d[1], nz = d[0];
  const hl = len / 2, hw = wid / 2;
  const p = (s, l) => b.v(c[0] + d[0] * s + nx * l, y, c[1] + d[1] * s + nz * l);
  const a = p(-hl, -hw), bb = p(hl, -hw), cc = p(hl, hw), dd = p(-hl, hw);
  b.triUp(a, bb, cc); b.triUp(a, cc, dd);
}
function triangle(b, p1, p2, p3, y) {
  const a = b.v(p1[0], y, p1[1]), c = b.v(p2[0], y, p2[1]), d = b.v(p3[0], y, p3[1]);
  b.triUp(a, c, d);
}

const mat = (color, order, extra = {}) => new THREE.MeshLambertMaterial({
  color, side: THREE.DoubleSide, polygonOffset: order !== 0, polygonOffsetFactor: -order, polygonOffsetUnits: -order * 2, ...extra,
});

export function buildOSMWorld(scene, osm, loc) {
  const group = new THREE.Group();
  const dynamic = new THREE.Group(); // things that change with the fix
  group.add(dynamic);
  const ways = osm.ways;

  // ── Ground & areas ───────────────────────────────────────────────────────
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.MeshLambertMaterial({ color: COLORS.ground }));
  ground.rotation.x = -Math.PI / 2;
  group.add(ground);

  const areas = new Batch();
  const tint = (hex) => new THREE.Color(hex);
  for (const w of ways) {
    if (!w.closed) continue;
    const t = w.tags;
    let c = null;
    if (t.natural === 'water') c = COLORS.water;
    else if (t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub' || t.natural === 'shrubbery') c = COLORS.forest;
    else if (['grass', 'flowerbed', 'meadow', 'greenfield', 'village_green'].includes(t.landuse) || ['park', 'garden', 'pitch'].includes(t.leisure)) c = COLORS.grass;
    else if (t.landuse === 'construction') c = COLORS.sand;
    else if (t.amenity === 'parking' && !t.building) c = COLORS.parking;
    else if (t.highway === 'platform' || t.public_transport === 'platform') c = COLORS.platform;
    else if (t.highway === 'pedestrian' && t.area === 'yes') c = COLORS.foot;
    if (c === null) continue;
    const order = c === COLORS.water ? 0.004 : c === COLORS.parking || c === COLORS.platform ? 0.008 : 0;
    fill(areas, w.pts, Y.area + order, tint(c));
  }
  // Ditches as thin water strips
  for (const w of ways) if (w.tags.waterway === 'ditch' || w.tags.waterway === 'drain') {
    const s = areas.n; ribbon(areas, w.pts, 1.6, Y.area + 0.002, false);
    const c = tint(COLORS.water); for (let i = s; i < areas.n; i++) areas.col.splice(i * 3, 3, c.r, c.g, c.b);
  }
  const areaMesh = new THREE.Mesh(areas.geometry(), mat(0xffffff, 1, { vertexColors: true }));
  group.add(areaMesh);

  // ── Roads, cycle paths, footways ─────────────────────────────────────────
  const roadB = new Batch(), cycleB = new Batch(), footB = new Batch(), markB = new Batch();
  const carRoads = [];
  for (const w of ways) {
    const t = w.tags;
    if (!t.highway || w.tags.area === 'yes') continue;
    if (t.highway === 'platform' || t.highway === 'construction' || t.highway === 'proposed') continue;
    if (isCarRoad(t)) {
      const width = carWidth(t);
      ribbon(roadB, w.pts, width, Y.road);
      carRoads.push({ way: w, pts: w.pts, half: width / 2, name: t.name || '' });
    } else if (t.highway === 'cycleway') {
      ribbon(cycleB, w.pts, slowWidth(t), Y.cycle);
    } else if (['footway', 'path', 'steps', 'pedestrian', 'track', 'bridleway'].includes(t.highway)) {
      ribbon(footB, w.pts, slowWidth(t), Y.foot);
    }
  }

  // ── The approach: walk Einsteinweg outward from the crossing ─────────────
  const C = [0, 0];
  const approach = walkStreet(osm, carRoads, SCENE.approach.street || loc.street, SCENE.approach.from, SCENE.approach.length + 60);
  const t0 = pointAt(approach, 0).t;                    // unit, pointing away from the crossing (towards the start)
  const right = (f) => [-f[1], f[0]];                     // driver's right for a forward vector f
  const nC = right([-t0[0], -t0[1]]);                     // right side for a driver heading to the crossing
  const crossRoad = carRoads.reduce((best, r) => { const p = project(r.pts, C); return p.d < best.d ? { d: p.d, r } : best; }, { d: Infinity, r: null }).r;
  const half = crossRoad ? crossRoad.half : 3.2;
  const laneCenter = half / 2;
  // Road-frame point: s metres from the crossing towards the start, l metres to the driver's right.
  function local(s, l) {
    if (s >= 0) {
      const { p, t } = pointAt(approach, s);
      const n = right([-t[0], -t[1]]);
      return [p[0] + n[0] * l, p[1] + n[1] * l];
    }
    return [C[0] + t0[0] * s + nC[0] * l, C[1] + t0[1] * s + nC[1] * l];
  }
  const toRoad = (q) => [(q[0] - C[0]) * t0[0] + (q[1] - C[1]) * t0[1], (q[0] - C[0]) * nC[0] + (q[1] - C[1]) * nC[1]];

  // Cyclist route through the crossing, from the driver's right to the left.
  let route = joinWays(osm, SCENE.cyclistRoute);
  if (!route || project(route, C).d > 3) route = [local(2, 40), local(0, 8), C, local(0, -8), local(-2, -60)];
  const rC = project(route, C);
  const sideOf = (s) => toRoad(pointAt(route, s).p)[1];
  if (sideOf(Math.max(0, rC.s - 6)) < 0) route = route.slice().reverse(); // must start on the driver's right
  const routeC = project(route, C);
  const routeDir = routeC.t;

  // Markings: centre dashes on two-way car roads (kept clear of the crossing).
  for (const r of carRoads) {
    const t = r.way.tags;
    if (t.oneway === 'yes' || r.half < 2.7) continue;
    const L = polyLength(r.pts);
    for (let s = 1.5; s < L - 1.5; s += 9) {
      const { p, t: d } = pointAt(r.pts, s);
      if (dist(p, C) < 9) continue;
      rect(markB, p, d, 3, 0.12, Y.mark);
    }
  }
  // Cycle-path centre dashes (two-way paths)
  for (const w of ways) if (w.tags.highway === 'cycleway' && w.tags.oneway !== 'yes') {
    const L = polyLength(w.pts);
    for (let s = 1; s < L - 1; s += 3) {
      const { p, t: d } = pointAt(w.pts, s);
      if (dist(p, C) < half + 1) continue;
      rect(markB, p, d, 1, 0.08, Y.cycle + 0.006);
    }
  }

  // The crossing itself: block markings, zebra and shark teeth (haaientanden).
  const rd = toRoad([C[0] + routeDir[0], C[1] + routeDir[1]]);  // route direction in road frame (s, l)
  const skew = Math.abs(rd[1]) > 0.2 ? rd[0] / rd[1] : 0;
  const cw = 3.0 / 2;
  for (const side of [-1, 1]) {
    for (let l = -half + 0.3; l <= half - 0.3; l += 1.0) {
      const s = l * skew + side * (cw + 0.25);
      rect(markB, local(s, l), t0, 0.5, 0.5, Y.mark);
    }
  }
  const zebraFrom = cw + 0.8, zebraLen = 2.6;
  for (let l = -half + 0.55; l <= half - 0.4; l += 1.0) {
    rect(markB, local(zebraFrom + zebraLen / 2 + l * skew, l), t0, zebraLen, 0.5, Y.mark);
  }
  const teeth = (sRow, lFrom, lTo, dir) => {
    for (let l = lFrom; l + 0.5 <= lTo + 0.01; l += 0.75) {
      const a = local(sRow, l), b2 = local(sRow, l + 0.5), tip = local(sRow + dir * 0.6, l + 0.25);
      triangle(markB, a, b2, tip, Y.mark);
    }
  };
  teeth(zebraFrom + zebraLen + 0.9 + half * Math.abs(skew), 0.15, half - 0.2, 1);   // our lane: tips point at us
  teeth(-(cw + 0.9 + half * Math.abs(skew)), -half + 0.2, -0.15, -1);               // opposite lane

  group.add(new THREE.Mesh(footB.geometry(), mat(COLORS.foot, 2)));
  group.add(new THREE.Mesh(roadB.geometry(), mat(COLORS.road, 3)));
  group.add(new THREE.Mesh(cycleB.geometry(), mat(COLORS.cycle, 4)));
  group.add(new THREE.Mesh(markB.geometry(), mat(COLORS.mark, 6)));

  // ── Buildings ────────────────────────────────────────────────────────────
  const wallsB = new Batch(), glassB = new Batch(), roofB = new Batch();
  let gorlaeus = null;
  for (const w of ways) {
    const t = w.tags;
    if (!t.building || !w.closed) continue;
    const poly = w.pts.slice(0, -1);
    if (poly.length < 3) continue;
    const c = centroid(poly);
    if (Math.hypot(c[0], c[1]) > 520) continue;
    const r = rand(w.id % 100000);
    let h = Number(t.height) || (Number(t['building:levels']) ? Number(t['building:levels']) * 3.2 + 0.8 : 10 + r * 4);
    let minH = Number(t.min_height) || 0;
    if (t.building === 'roof') { minH = Math.max(3.2, h - 0.6); }
    if (t.building === 'construction') h = Math.min(h, 20);
    const isGorlaeus = /gorlaeus/i.test(t.name || '') && t.building === 'university';
    let color = new THREE.Color(BUILDING_COLORS[Math.floor(r * BUILDING_COLORS.length)]);
    if (t['building:colour'] === 'white' || isGorlaeus) color = new THREE.Color(0xf1f0ec);
    if (t.building === 'construction') color = new THREE.Color(0xb9b6ae);
    const glassy = isGorlaeus || t.building === 'university' || r > 0.72;
    addBuilding(glassy ? glassB : wallsB, roofB, poly, minH, h, color);
    if (isGorlaeus && (!gorlaeus || polyArea(poly) > gorlaeus.area)) gorlaeus = { poly, h, area: polyArea(poly) };
    if (t.building === 'construction' && !group.userData.crane) {
      const cr = P.crane(); cr.position.set(c[0] + 6, 0, c[1]); cr.rotation.y = 0.7; group.add(cr); group.userData.crane = cr;
    }
  }
  const wallTex = P.windowTexture('office'), glassTex = P.windowTexture('glass');
  for (const tx of [wallTex, glassTex]) tx.repeat.set(1, 1);
  group.add(new THREE.Mesh(wallsB.geometry(), new THREE.MeshLambertMaterial({ map: wallTex, vertexColors: true })));
  group.add(new THREE.Mesh(glassB.geometry(), new THREE.MeshLambertMaterial({ map: glassTex, vertexColors: true })));
  group.add(new THREE.Mesh(roofB.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true })));

  // Gorlaeus · LIACS: sign on the facade that faces the road, plus a totem by the road.
  if (gorlaeus) {
    let best = null;
    const poly = gorlaeus.poly;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], L = dist(a, b);
      if (L < 12) continue;
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const dRoad = project(approach, m).d;
      if (!best || dRoad < best.d) best = { a, b, m, L, d: dRoad };
    }
    if (best) {
      const sign = P.buildingSign('Gorlaeus · LIACS', 'Leiden Institute of Advanced Computer Science');
      const dx = (best.b[0] - best.a[0]) / best.L, dz = (best.b[1] - best.a[1]) / best.L;
      let nx = -dz, nz = dx;
      if (pointInPoly([best.m[0] + nx * 0.5, best.m[1] + nz * 0.5], poly)) { nx = -nx; nz = -nz; }
      const w = Math.min(18, best.L * 0.6);
      sign.scale.set(w / 4, w / 4, 1);
      sign.position.set(best.m[0] + nx * 0.15, gorlaeus.h - w / 8 - 1.2, best.m[1] + nz * 0.15);
      sign.rotation.y = Math.atan2(nx, nz);
      group.add(sign);
    }
  }
  {
    const totem = new THREE.Group();
    const s = P.buildingSign('Gorlaeus · LIACS', 'Einsteinweg 55  →');
    s.scale.set(0.9, 0.9, 1); s.position.y = 1.9;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.5, 0.12), new THREE.MeshLambertMaterial({ color: 0x0d2a5c }));
    legs.position.y = 0.75;
    totem.add(s, legs);
    const p = local(SCENE.gorlaeusTotemS, half + 3.2);
    totem.position.set(p[0], 0, p[1]);
    totem.rotation.y = Math.atan2(t0[0], t0[1]);
    group.add(totem);
  }

  // ── Trees (instanced) ────────────────────────────────────────────────────
  const treePts = [];
  for (const n of osm.nodes) if (n.tags.natural === 'tree') treePts.push([n.x, n.z, n.id]);
  for (const w of ways) {
    if (w.tags.natural === 'tree_row') {
      const L = polyLength(w.pts);
      for (let s = 0; s <= L; s += 7) { const { p } = pointAt(w.pts, s); treePts.push([p[0], p[1], w.id + s]); }
    }
    if (w.closed && (w.tags.landuse === 'forest' || w.tags.natural === 'wood' || w.tags.natural === 'scrub')) {
      const poly = w.pts, A = polyArea(poly), n = Math.min(80, Math.floor(A / 70));
      let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
      for (const p of poly) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]); }
      for (let k = 0, tries = 0; k < n && tries < n * 6; tries++) {
        const q = [minx + rand(w.id + tries) * (maxx - minx), minz + rand(w.id * 3 + tries) * (maxz - minz)];
        if (pointInPoly(q, poly)) { treePts.push([q[0], q[1], w.id + tries]); k++; }
      }
    }
  }
  // Verge trees along the approach where OSM has none mapped
  for (let s = 40; s < SCENE.approach.length + 40; s += 13) {
    const p = local(s, -(half + 3.5)), q = local(s + 6, half + 4.2);
    treePts.push([p[0], p[1], s * 7]); if (s > 30) treePts.push([q[0], q[1], s * 11]);
  }
  const keep = treePts.filter(([x, z]) => Math.hypot(x, z) < 480 && !carRoads.some((r) => project(r.pts, [x, z]).d < r.half + 0.8));
  group.add(trees(keep));

  // ── Street furniture ─────────────────────────────────────────────────────
  // Lamps: OSM + every ~32 m along the approach.
  const lamps = osm.nodes.filter((n) => n.tags.highway === 'street_lamp').map((n) => [n.x, n.z]);
  for (let s = 12; s < SCENE.approach.length + 20; s += 32) lamps.push(local(s, half + 1.4));
  group.add(lampPosts(lamps));

  // Bus shelters at bus stops near the drive
  for (const n of osm.nodes) {
    if (n.tags.highway !== 'bus_stop') continue;
    const pr = project(approach, [n.x, n.z]);
    if (pr.d > 25 || pr.s > SCENE.approach.length + 40) continue;
    const toR = [pr.p[0] - n.x, pr.p[1] - n.z], L = Math.hypot(...toR) || 1;
    const sh = P.busShelter(n.tags.name || 'Bus');
    sh.position.set(n.x - toR[0] / L * 1.2, 0, n.z - toR[1] / L * 1.2);
    sh.rotation.y = Math.atan2(toR[0] / L, toR[1] / L);
    group.add(sh);
  }

  // Parked bikes: a rack near the bus stop and by the Gorlaeus path.
  const bikeSpots = [];
  for (const [s0, l0, count] of SCENE.bikeRacks) {
    for (let k = 0; k < count; k++) bikeSpots.push({ p: local(s0 + k * 0.75, half + l0), seed: s0 * 31 + k });
  }
  for (const n of osm.nodes) if (n.tags.amenity === 'bicycle_parking' && Math.hypot(n.x, n.z) < 300)
    for (let k = 0; k < 6; k++) bikeSpots.push({ p: [n.x + k * 0.75, n.z], seed: n.id + k, rot: 0 });
  group.add(bikes(bikeSpots, t0));

  // Bollards: OSM + the crossing corners
  const bollardPts = osm.nodes.filter((n) => n.tags.barrier === 'bollard').map((n) => [n.x, n.z]);
  for (const s of [-2.6, 2.4]) for (const l of [-(half + 0.5), half + 0.5]) bollardPts.push(local(s + l * skew, l));
  group.add(bollards(bollardPts));

  // Street-name signs at the corner (blue plates).
  const cross = carRoads.filter((r) => r.name && r.name !== (SCENE.approach.street || loc.street) && project(r.pts, C).d < 32)
    .sort((a, b) => project(a.pts, C).d - project(b.pts, C).d)[0];
  const post = P.signPost([cross ? cross.name : '', SCENE.approach.street || loc.street].filter(Boolean));
  {
    const p = local(-4.5, half + 1.6);
    post.position.set(p[0], 0, p[1]);
    post.rotation.y = Math.atan2(t0[0], t0[1]) + Math.PI / 2;
    group.add(post);
  }
  const post2 = P.signPost([SCENE.approach.street || loc.street]);
  { const p = local(SCENE.approach.length - 20, half + 1.5); post2.position.set(p[0], 0, p[1]); post2.rotation.y = Math.atan2(t0[0], t0[1]) + Math.PI / 2; group.add(post2); }

  // ── The dangerous version: parked van + dense shrubs blocking the view ───
  const danger = new THREE.Group();
  const vanM = P.van();
  { const p = local(SCENE.van.s, half + SCENE.van.l); vanM.position.set(p[0], 0, p[1]); vanM.rotation.y = Math.atan2(t0[1], -t0[0]); }
  danger.add(vanM);
  const shrubPts = [];
  for (let s = SCENE.shrubs.from; s <= SCENE.shrubs.to; s += 1.1) shrubPts.push(local(s, half + SCENE.shrubs.l + (rand(s * 13) - 0.5) * 0.6));
  danger.add(shrubs(shrubPts, 1.0));
  dynamic.add(danger);

  // ── The fixed version: raised red-brick crossing, warning signs, bollards, low planting ──
  const fixed = new THREE.Group();
  const plateau = { from: -(cw + 1.4), to: zebraFrom + zebraLen + 0.6, ramp: 1.6, h: Y.plateau, half: half + 0.4 };
  fixed.add(raisedCrossing(local, plateau, t0, skew));
  for (const [s, l] of SCENE.warningSigns) {
    const ws = P.warningSign();
    const p = local(s, half + l);
    ws.position.set(p[0], 0, p[1]);
    ws.rotation.y = Math.atan2(t0[0], t0[1]);
    fixed.add(ws);
  }
  const lowPts = shrubPts.filter((_, i) => i % 2 === 0);
  fixed.add(shrubs(lowPts, 0.35));
  const noParkBollards = [];
  for (let s = 3; s < 14; s += 1.6) noParkBollards.push(local(s, half + 0.45));
  fixed.add(bollards(noParkBollards));
  fixed.visible = false;
  dynamic.add(fixed);

  scene.add(group);

  // ── Start pose: SCENE.approach.length metres before the crossing, right lane ─
  const st = pointAt(approach, SCENE.approach.length);
  const f = [-st.t[0], -st.t[1]], rr = right(f);
  const start = { x: st.p[0] + rr[0] * laneCenter, z: st.p[1] + rr[1] * laneCenter, heading: Math.atan2(-f[1], f[0]) };

  // Pre-split car roads into segments for the soft "stay on the road" constraint.
  const segs = [];
  for (const r of carRoads) for (let i = 1; i < r.pts.length; i++) segs.push({ a: r.pts[i - 1], b: r.pts[i], half: r.half, name: r.name });
  function nearestRoad(q) {
    let best = null;
    for (const sg of segs) {
      const dx = sg.b[0] - sg.a[0], dz = sg.b[1] - sg.a[1], L2 = dx * dx + dz * dz || 1e-9;
      const u = Math.max(0, Math.min(1, ((q[0] - sg.a[0]) * dx + (q[1] - sg.a[1]) * dz) / L2));
      const px = sg.a[0] + dx * u, pz = sg.a[1] + dz * u;
      const d = Math.hypot(q[0] - px, q[1] - pz);
      const excess = d - sg.half;
      if (!best || excess < best.excess) best = { excess, d, px, pz, name: sg.name, half: sg.half };
    }
    return best;
  }

  let isFixed = false;
  return {
    group,
    name: loc.name,
    start,
    crossing: { C, t0, nC, half, laneCenter, local, toRoad, route, routeC: routeC.s, skew },
    van: vanM,
    setFixed(v) { isFixed = v; danger.visible = !v; fixed.visible = v; },
    get fixed() { return isFixed; },
    constrain(car, dt) {
      const q = [car.pos.x, car.pos.z];
      const nr = nearestRoad(q);
      if (!nr) return;
      const allowed = nr.half + 2.2;
      if (nr.d > allowed) {
        const k = (nr.d - allowed) * (1 - Math.exp(-10 * dt));
        car.pos.x += (nr.px - q[0]) / nr.d * k;
        car.pos.z += (nr.pz - q[1]) / nr.d * k;
        car.speed *= Math.exp(-1.2 * dt);
      }
    },
    heightAt(x, z) {
      if (!isFixed) return 0;
      const [s, l] = toRoad([x, z]);
      if (Math.abs(l) > plateau.half) return 0;
      const sAdj = s - l * skew;
      const { from, to, ramp, h } = plateau;
      if (sAdj < from - ramp || sAdj > to + ramp) return 0;
      if (sAdj < from) return h * (sAdj - (from - ramp)) / ramp;
      if (sAdj > to) return h * ((to + ramp) - sAdj) / ramp;
      return h;
    },
    streetAt(x, z) {
      const nr = nearestRoad([x, z]);
      return nr && nr.excess < 3 && nr.name ? nr.name : '';
    },
    // Distance along the approach (positive = still before the crossing), or null if off it.
    approachS(x, z) {
      const pr = project(approach, [x, z]);
      if (pr.d > 12) {
        const [s, l] = toRoad([x, z]);
        return s < 0 && s > -40 && Math.abs(l) < 12 ? s : null;
      }
      return pr.s;
    },
    update() {},
  };
}

// Walk a named street outward from the crossing in the direction closest to `from`.
function walkStreet(osm, carRoads, street, from, length) {
  const adj = new Map();
  const link = (a, b) => { if (!adj.has(a)) adj.set(a, new Set()); adj.get(a).add(b); };
  for (const r of carRoads) {
    if (r.name !== street) continue;
    const ids = r.way.nodeIds;
    for (let i = 1; i < ids.length; i++) { link(ids[i - 1], ids[i]); link(ids[i], ids[i - 1]); }
  }
  const P = (id) => { const n = osm.nodeMap.get(id); return [n.x, n.z]; };
  let startId = null, bestD = Infinity;
  for (const id of adj.keys()) { const d = Math.hypot(...P(id)); if (d < bestD) { bestD = d; startId = id; } }
  if (startId === null) return [[0, 0], [from[0] * length, from[1] * length]];
  const pts = [[0, 0]];
  if (bestD > 0.5) pts.push(P(startId));
  let cur = startId, prev = null, dir = from, L = bestD;
  const seen = new Set([cur]);
  while (L < length) {
    let best = null, bestScore = -Infinity;
    for (const nb of adj.get(cur) || []) {
      if (nb === prev || seen.has(nb)) continue;
      const a = P(cur), b = P(nb), d = dist(a, b) || 1;
      const score = ((b[0] - a[0]) * dir[0] + (b[1] - a[1]) * dir[1]) / d;
      if (score > bestScore) { bestScore = score; best = nb; }
    }
    if (best === null || bestScore < -0.2) break;
    const a = P(cur), b = P(best), d = dist(a, b);
    dir = [(b[0] - a[0]) / (d || 1), (b[1] - a[1]) / (d || 1)];
    pts.push(b); L += d; prev = cur; cur = best; seen.add(cur);
  }
  if (L < length) { const e = pts[pts.length - 1]; pts.push([e[0] + dir[0] * (length - L), e[1] + dir[1] * (length - L)]); }
  return pts;
}

// Join OSM ways (by id) into one polyline, orienting each to connect to the last.
function joinWays(osm, ids) {
  if (!ids?.length) return null;
  const ws = ids.map((id) => osm.ways.find((w) => w.id === id));
  if (ws.some((w) => !w)) return null;
  let pts = ws[0].pts.slice();
  for (let i = 1; i < ws.length; i++) {
    const nxt = ws[i].pts.slice();
    const combos = [[pts, nxt], [pts.slice().reverse(), nxt], [pts, nxt.slice().reverse()], [pts.slice().reverse(), nxt.slice().reverse()]];
    let best = combos[0], bd = Infinity;
    for (const [a, b] of combos) { const d = dist(a[a.length - 1], b[0]); if (d < bd) { bd = d; best = [a, b]; } }
    pts = best[0].concat(best[1].slice(1));
  }
  return pts;
}

function addBuilding(wb, rb, poly, y0, y1, color) {
  // Outward normals: test a point just off each edge's midpoint.
  let u = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
    if (L < 0.05) continue;
    let nx = -dz / L, nz = dx / L;
    const m = [(a[0] + b[0]) / 2 + nx * 0.05, (a[1] + b[1]) / 2 + nz * 0.05];
    if (pointInPoly(m, poly)) { nx = -nx; nz = -nz; }
    const u0 = u / 2.6, u1 = (u + L) / 2.6, v0 = y0 / 3.2, v1 = y1 / 3.2;
    const p0 = wb.v(a[0], y0, a[1], nx, 0, nz, color, u0, v0);
    const p1 = wb.v(b[0], y0, b[1], nx, 0, nz, color, u1, v0);
    const p2 = wb.v(b[0], y1, b[1], nx, 0, nz, color, u1, v1);
    const p3 = wb.v(a[0], y1, a[1], nx, 0, nz, color, u0, v1);
    // Winding so the face normal matches the outward normal.
    if (-dz * nx + dx * nz > 0) { wb.tri(p0, p1, p2); wb.tri(p0, p2, p3); }
    else { wb.tri(p0, p2, p1); wb.tri(p0, p3, p2); }
    u += L;
  }
  const roofC = color.clone().multiplyScalar(0.82);
  const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const base = rb.n;
  for (const v of contour) rb.v(v.x, y1, v.y, 0, 1, 0, roofC);
  for (const t of tris) rb.triUp(base + t[0], base + t[1], base + t[2]);
}

function trees(pts) {
  const g = new THREE.Group();
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 3, 6); trunkGeo.translate(0, 1.5, 0);
  const crownGeo = new THREE.IcosahedronGeometry(2.4, 1); crownGeo.translate(0, 4.6, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x6b5140 }), pts.length);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), pts.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  pts.forEach(([x, z, seed], i) => {
    const r1 = rand(seed), r2 = rand(seed * 1.7 + 3);
    const k = 0.75 + r1 * 0.6;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r2 * 6.28);
    m.compose(p.set(x, 0, z), q, s.set(k, k * (0.9 + r2 * 0.3), k));
    trunks.setMatrixAt(i, m);
    crowns.setMatrixAt(i, m);
    c.setHSL(0.24 + r2 * 0.07, 0.42 + r1 * 0.15, 0.3 + r1 * 0.1);
    crowns.setColorAt(i, c);
  });
  g.add(trunks, crowns);
  return g;
}

function shrubs(pts, height) {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), pts.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  pts.forEach(([x, z], i) => {
    const r = rand(x * 7 + z * 13);
    m.compose(p.set(x, height * 0.75, z), q, s.set(1.1 + r * 0.4, height * (0.95 + r * 0.25), 1.0 + r * 0.3));
    im.setMatrixAt(i, m);
    c.setHSL(0.27 + r * 0.05, 0.45, 0.24 + r * 0.06);
    im.setColorAt(i, c);
  });
  return im;
}

function lampPosts(pts) {
  const pole = new THREE.CylinderGeometry(0.07, 0.1, 7, 6); pole.translate(0, 3.5, 0);
  const arm = new THREE.BoxGeometry(1.2, 0.08, 0.08); arm.translate(0.55, 6.95, 0);
  const head = new THREE.BoxGeometry(0.5, 0.12, 0.25); head.translate(1.1, 6.88, 0);
  const geo = mergeSimple([pole, arm, head]);
  const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0x7a7f86 }), pts.length);
  const m = new THREE.Matrix4();
  pts.forEach(([x, z], i) => { m.makeRotationY(rand(x + z) * 6.28); m.setPosition(x, 0, z); im.setMatrixAt(i, m); });
  return im;
}

function bollards(pts) {
  const geo = new THREE.CylinderGeometry(0.07, 0.08, 0.95, 8); geo.translate(0, 0.475, 0);
  const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0x5b2a22 }), Math.max(1, pts.length));
  const m = new THREE.Matrix4();
  pts.forEach(([x, z], i) => { m.makeTranslation(x, 0, z); im.setMatrixAt(i, m); });
  im.count = pts.length;
  return im;
}

// Parked bikes merged into one mesh (one draw call instead of ~10 per bike).
function bikes(spots, t0) {
  const colors = [0x22262c, 0x2b2f36, 0x7a1f1f, 0x1f4f7a, 0x2f5e3a, 0xd8d8d8, 0x111111];
  const geos = [];
  const c = new THREE.Color();
  for (const sp of spots) {
    const b = P.parkedBike(colors[Math.floor(rand(sp.seed) * colors.length)]);
    b.position.set(sp.p[0], 0, sp.p[1]);
    b.rotation.y = sp.rot ?? (Math.atan2(t0[1], -t0[0]) + Math.PI / 2);
    b.rotation.x = 0.06;
    b.updateMatrixWorld(true);
    b.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      g.deleteAttribute('uv');
      c.copy(o.material.color);
      const n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geos.push(g.index ? g.toNonIndexed() : g);
    });
  }
  if (!geos.length) return new THREE.Group();
  return new THREE.Mesh(mergeGeometries(geos), new THREE.MeshLambertMaterial({ vertexColors: true }));
}

function raisedCrossing(local, pl, t0, skew) {
  const tex = P.brickTexture();
  tex.repeat.set(2, 2);
  const g = new THREE.Group();
  const b = new Batch();
  const from = pl.from - pl.ramp, to = pl.to + pl.ramp;
  const steps = [from, pl.from, pl.to, to];
  const hAt = (s) => (s <= pl.from ? pl.h * (s - from) / pl.ramp : s >= pl.to ? pl.h * (to - s) / pl.ramp : pl.h);
  const lStep = 1.0;
  for (let l = -pl.half; l < pl.half - 1e-6; l += lStep) {
    const l2 = Math.min(pl.half, l + lStep);
    for (let k = 0; k < 3; k++) {
      const s0 = steps[k], s1 = steps[k + 1];
      const q = (s, ll) => { const p = local(s + ll * skew, ll); return b.v(p[0], hAt(s) + 0.035, p[1], 0, 1, 0, null, (s + 20) / 2.2, (ll + 20) / 2.2); };
      const a = q(s0, l), c = q(s1, l), d = q(s1, l2), e = q(s0, l2);
      b.triUp(a, c, d); b.triUp(a, d, e);
    }
  }
  g.add(new THREE.Mesh(b.geometry(), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -16 })));
  // white ramp triangles (drempelmarkering)
  const mk = new Batch();
  for (const sRamp of [from + pl.ramp * 0.5, to - pl.ramp * 0.5]) {
    for (let l = -pl.half + 0.6; l < pl.half - 0.4; l += 1.4) {
      const dir = sRamp < 0 ? -1 : 1;
      const y = hAt(sRamp) + 0.05;
      const a = local(sRamp - dir * 0.35 + l * skew, l), c = local(sRamp - dir * 0.35 + (l + 0.6) * skew, l + 0.6), tip = local(sRamp + dir * 0.35 + (l + 0.3) * skew, l + 0.3);
      triangle(mk, a, c, tip, y);
    }
  }
  g.add(new THREE.Mesh(mk.geometry(), mat(0xffffff, 9)));
  return g;
}

function mergeSimple(geos) {
  const pos = [], nor = [], idx = [];
  let off = 0;
  for (const g0 of geos) {
    const g = g0.index ? g0 : g0;
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    pos.push(...p); nor.push(...n);
    const ix = g.index ? g.index.array : [...Array(p.length / 3).keys()];
    for (const i of ix) idx.push(i + off);
    off += p.length / 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}

// Load the saved Overpass JSON and project lat/lon to local metres around the junction.
// World frame: x = east, z = south (three.js convention), origin = shared/location.json lat/lng.

export async function loadOSM(url, origin) {
  const data = await (await fetch(url)).json();
  const R = 6378137, k = Math.PI / 180, cosL = Math.cos(origin.lat * k);
  const proj = (lat, lon) => [(lon - origin.lng) * k * cosL * R, -(lat - origin.lat) * k * R];
  const nodeMap = new Map();
  const nodes = [];
  for (const e of data.elements) {
    if (e.type !== 'node') continue;
    const [x, z] = proj(e.lat, e.lon);
    const n = { id: e.id, x, z, tags: e.tags || null };
    nodeMap.set(e.id, n);
    if (e.tags) nodes.push(n);
  }
  const ways = [];
  for (const e of data.elements) {
    if (e.type !== 'way') continue;
    const ns = e.nodes.map((id) => nodeMap.get(id)).filter(Boolean);
    if (ns.length < 2) continue;
    ways.push({
      id: e.id,
      tags: e.tags || {},
      pts: ns.map((n) => [n.x, n.z]),
      nodeIds: ns.map((n) => n.id),
      closed: e.nodes[0] === e.nodes[e.nodes.length - 1],
    });
  }
  return { ways, nodes, nodeMap, proj, timestamp: data.osm3s?.timestamp_osm_base };
}

// ── Small geometry helpers on [x, z] points ─────────────────────────────────
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function polyLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return L;
}

// Point and tangent at arc length s along a polyline.
export function pointAt(pts, s) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (acc + d >= s || i === pts.length - 1) {
      const t = d ? Math.min(1, Math.max(0, (s - acc) / d)) : 0;
      const a = pts[i - 1], b = pts[i];
      const tx = (b[0] - a[0]) / (d || 1), tz = (b[1] - a[1]) / (d || 1);
      return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], t: [tx, tz] };
    }
    acc += d;
  }
  return { p: pts[0], t: [1, 0] };
}

// Closest point on a polyline: { d, s, p, t }.
export function project(pts, q) {
  let best = { d: Infinity, s: 0, p: pts[0], t: [1, 0] }, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1e-9, L = Math.sqrt(L2);
    const u = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / L2));
    const p = [a[0] + dx * u, a[1] + dz * u];
    const d = dist(p, q);
    if (d < best.d) best = { d, s: acc + u * L, p, t: [dx / L, dz / L] };
    acc += L;
  }
  return best;
}

export function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > pt[1]) !== (zj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return Math.abs(a / 2);
}

export function centroid(poly) {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}

// Deterministic pseudo-random in [0,1) from an integer seed.
export function rand(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

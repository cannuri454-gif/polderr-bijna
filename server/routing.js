// Verified OpenStreetMap Einsteinweg × Ehrenfestweg junction node 4137265689.
// https://www.openstreetmap.org/node/4137265689 — shared values always take priority.
export const FALLBACK_COORDINATES = { lat: 52.1667952, lng: 4.4601703 };

export function coordinates(location) {
  return { lat: validCoordinate(location.lat, 'lat') ? location.lat : FALLBACK_COORDINATES.lat,
    lng: validCoordinate(location.lng, 'lng') ? location.lng : FALLBACK_COORDINATES.lng };
}
export function validCoordinate(value, axis) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= (axis === 'lat' ? 90 : 180);
}
export function distanceMetres(a, b) {
  if (![a, b].every(p => validCoordinate(p.lat, 'lat') && validCoordinate(p.lng, 'lng'))) return Infinity;
  const radians = n => n * Math.PI / 180;
  const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
export function routeLocation(context, location) {
  const sameStreet = context.street?.toLocaleLowerCase() === location.street?.toLocaleLowerCase();
  const sameJunction = context.intersectionId === location.intersectionId;
  if (sameStreet || sameJunction || distanceMetres(context, coordinates(location)) <= 75) {
    return { authority: location.roadManager, basis: location.roadManagerBasis || 'NWB road-manager map (open data) — demo value, to verify', isDemo: true, verified: false };
  }
  return { authority: 'Road manager to verify', basis: 'No verified road-manager entry for this location — demo routing pending', isDemo: true, verified: false };
}

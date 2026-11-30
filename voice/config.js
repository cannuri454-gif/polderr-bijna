// Verified Einsteinweg × Ehrenfestweg road junction: OpenStreetMap node 4137265689.
// https://www.openstreetmap.org/node/4137265689 — checked 2026-10-23.
// The user selected this junction; explicit shared values take priority.
export const FALLBACK_COORDINATES = Object.freeze({ lat: 52.1667952, lng: 4.4601703 });
export async function getLocation() {
  const response = await fetch('/shared/location.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Could not load the shared junction.');
  const location = await response.json();
  return { ...location,
    lat: Number.isFinite(location.lat) ? location.lat : FALLBACK_COORDINATES.lat,
    lng: Number.isFinite(location.lng) ? location.lng : FALLBACK_COORDINATES.lng,
    coordinatesAreFallback: !Number.isFinite(location.lat) || !Number.isFinite(location.lng)
  };
}
export const DEMO_TRANSCRIPT = 'A cyclist came out from behind a parked van at the crossing. I had to brake hard. This is the third time this week. The parked vans block the view, especially in the morning around 08:45 when students are cycling to university. Cyclists and pedestrians are at risk here. A raised crossing and no parking near the crossing would help us see each other in time.';

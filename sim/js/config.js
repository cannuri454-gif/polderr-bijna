// Scene staging for the demo junction. Distances in metres; s = along the approach from the
// crossing (positive = before it), l = to the driver's right, measured from the road edge.
export const SCENE = {
  approach: { street: 'Einsteinweg', from: [1, 0], length: 250 }, // drive in from the east
  // OSM ways the cyclist follows: curved two-way path from the north → crossing → Ehrenfestweg path south
  cyclistRoute: [522915477, 467666633],
  van: { s: 7.6, l: 1.3 },                  // parked on the verge right before the crossing
  shrubs: { from: 3.6, to: 21, l: 3.0 },    // dense planting under the trees on the right
  gorlaeusTotemS: 64,
  bikeRacks: [[36, 4.4, 9], [70, 5.5, 7]],
  warningSigns: [[42, 1.0]],
  nearMiss: {
    triggerDistance: 30,   // car-to-crossing distance when the cyclist sets off
    cyclistSpeed: 6.6,     // m/s (~24 km/h, e-bike)
    clearGap: 3.5,         // how far ahead of the bumper the cyclist clears our lane if we don't brake
  },
};

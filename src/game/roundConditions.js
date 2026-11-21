// A round's own conditions over the course's: the wind band (a narrower part of the course's
// wind range), with the pin set and firmness kept on the round (game/round.js). The weekly
// major and ghost races use them so everyone plays the same conditions. Pure functions.
export const WIND_BANDS = ['calm', 'moderate', 'breezy'];
export const WIND_BAND_NAMES = { calm: 'Calm', moderate: 'Moderate wind', breezy: 'Breezy' };
// A wind band as a narrower part of the course's own wind range.
export function windForBand(courseWind = {}, band) {
  const lo = courseWind.min ?? 2, hi = courseWind.max ?? 12, span = hi - lo;
  const part = band === 'calm' ? [0, 0.4] : band === 'moderate' ? [0.3, 0.7] : band === 'breezy' ? [0.6, 1] : [0, 1];
  return { ...courseWind, min: Math.round(lo + span * part[0]), max: Math.round(lo + span * part[1]) };
}

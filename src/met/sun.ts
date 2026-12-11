// Sun position from NOAA's "General Solar Position Calculations" (NOAA Global Monitoring Division,
// https://gml.noaa.gov/grad/solcalc/solareqns.PDF), coefficients checked against the PDF. UTC only (timezone = 0).
// Accuracy per NOAA: sunrise/sunset within about a minute for latitudes within ±72°.
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

function dayOfYear(d: Date): number {
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000);
}

/** Equation of time (minutes) and solar declination (radians) at an instant. */
export function solarParams(ms: number): { eqtimeMin: number; declRad: number } {
  const d = new Date(ms);
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const g = ((2 * Math.PI) / (isLeap(d.getUTCFullYear()) ? 366 : 365)) * (dayOfYear(d) - 1 + (hour - 12) / 24);
  const eqtimeMin = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const declRad = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  return { eqtimeMin, declRad };
}

/** Solar elevation above the horizon (degrees, no refraction), longitude positive east. */
export function solarElevationDeg(lat: number, lon: number, ms: number): number {
  const { eqtimeMin, declRad } = solarParams(ms);
  const d = new Date(ms);
  const utcMin = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  const tst = utcMin + eqtimeMin + 4 * lon;      // time_offset = eqtime + 4·lon − 60·tz, tz = 0
  const ha = rad(tst / 4 - 180);
  const cosZ = Math.sin(rad(lat)) * Math.sin(declRad) + Math.cos(rad(lat)) * Math.cos(declRad) * Math.cos(ha);
  return 90 - deg(Math.acos(Math.min(1, Math.max(-1, cosZ))));
}

/** Sunrise / sunset (ms UTC) for the UTC date containing `ms`, NOAA formula with zenith 90.833°. Undefined in polar day/night. */
export function sunriseSunset(lat: number, lon: number, ms: number): { sunrise?: number; sunset?: number } {
  const d = new Date(ms);
  const noonUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12);
  const { eqtimeMin, declRad } = solarParams(noonUtc);
  const c = Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(declRad)) - Math.tan(rad(lat)) * Math.tan(declRad);
  if (c < -1 || c > 1) return {};
  const ha = deg(Math.acos(c));
  const day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return { sunrise: day0 + (720 - 4 * (lon + ha) - eqtimeMin) * 60000, sunset: day0 + (720 - 4 * (lon - ha) - eqtimeMin) * 60000 };
}

export type SunPhase = 'day' | 'civil' | 'night';
/** day: sun centre above −0.833° (sunrise/sunset definition); civil twilight down to −6°; night below. */
export const sunPhase = (elevDeg: number): SunPhase => (elevDeg >= -0.833 ? 'day' : elevDeg >= -6 ? 'civil' : 'night');

// Great-circle geometry on a spherical Earth (mean radius). Distances in NM.

export interface LatLon { lat: number; lon: number }

export const EARTH_RADIUS_M = 6371008.8;
export const M_PER_NM = 1852;
export const M_PER_FT = 0.3048;
export const FT_PER_M = 1 / M_PER_FT;

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
export const norm360 = (d: number) => ((d % 360) + 360) % 360;

export function distanceNM(a: LatLon, b: LatLon): number {
  const φ1 = rad(a.lat), φ2 = rad(b.lat);
  const dφ = φ2 - φ1, dλ = rad(b.lon - a.lon);
  const h = Math.sin(dφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(dλ / 2) ** 2;
  return (2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))) / M_PER_NM;
}

/** Initial true bearing a -> b, degrees 0..360. */
export function initialBearingDeg(a: LatLon, b: LatLon): number {
  const φ1 = rad(a.lat), φ2 = rad(b.lat), dλ = rad(b.lon - a.lon);
  const y = Math.sin(dλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(dλ);
  return norm360(deg(Math.atan2(y, x)));
}

/** Point a fraction f (0..1) along the great circle a -> b. */
export function intermediatePoint(a: LatLon, b: LatLon, f: number): LatLon {
  const δ = (distanceNM(a, b) * M_PER_NM) / EARTH_RADIUS_M;
  if (δ < 1e-12) return { lat: a.lat, lon: a.lon };
  const φ1 = rad(a.lat), λ1 = rad(a.lon), φ2 = rad(b.lat), λ2 = rad(b.lon);
  const A = Math.sin((1 - f) * δ) / Math.sin(δ);
  const B = Math.sin(f * δ) / Math.sin(δ);
  const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
  const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
  const z = A * Math.sin(φ1) + B * Math.sin(φ2);
  return { lat: deg(Math.atan2(z, Math.sqrt(x * x + y * y))), lon: deg(Math.atan2(y, x)) };
}

export interface RoutePoint extends LatLon {
  /** distance from departure along the route, NM */
  d: number;
  /** true track of the leg at this point, degrees */
  trackDeg: number;
  /** index of the leg the point belongs to */
  leg: number;
  /** set when the point is a route waypoint (index into the waypoint list) */
  waypoint?: number;
}

export function cumulativeNM(wps: LatLon[]): number[] {
  const cum = [0];
  for (let i = 1; i < wps.length; i++) cum.push(cum[i - 1] + distanceNM(wps[i - 1], wps[i]));
  return cum;
}

export function pointAtDistance(wps: LatLon[], d: number, cum = cumulativeNM(wps)): RoutePoint {
  if (wps.length < 2) throw new Error('route needs at least two points');
  const total = cum[cum.length - 1];
  const dd = Math.min(Math.max(d, 0), total);
  let leg = 0;
  while (leg < wps.length - 2 && dd >= cum[leg + 1]) leg++;
  const len = cum[leg + 1] - cum[leg];
  const f = len > 0 ? (dd - cum[leg]) / len : 0;
  const p = intermediatePoint(wps[leg], wps[leg + 1], f);
  // Track: bearing from the point to the end of its leg; at the very end use the final course.
  const trackDeg = f < 1 - 1e-9
    ? initialBearingDeg(p, wps[leg + 1])
    : norm360(initialBearingDeg(wps[leg + 1], wps[leg]) + 180);
  return { ...p, d: dd, trackDeg, leg };
}

/**
 * Sample the route with at most `spacingNM` between samples. Every leg is divided into equal steps,
 * so every waypoint and the destination is a sample and no gap exceeds the spacing.
 */
export function sampleRoute(wps: LatLon[], spacingNM: number): RoutePoint[] {
  const cum = cumulativeNM(wps);
  const ds: { d: number; wp?: number }[] = [{ d: 0, wp: 0 }];
  for (let leg = 0; leg < wps.length - 1; leg++) {
    const len = cum[leg + 1] - cum[leg];
    const steps = Math.max(1, Math.ceil(len / spacingNM - 1e-9));
    for (let k = 1; k <= steps; k++) ds.push(k === steps ? { d: cum[leg + 1], wp: leg + 1 } : { d: cum[leg] + (len * k) / steps });
  }
  return ds.map(({ d, wp }) => {
    const p = pointAtDistance(wps, d, cum);
    return wp === undefined ? p : { ...p, waypoint: wp };
  });
}

/** Points at explicit distances along the route (used for the coarser model-fetch grid). */
export function pointsAtDistances(wps: LatLon[], ds: number[]): RoutePoint[] {
  const cum = cumulativeNM(wps);
  return ds.map((d) => pointAtDistance(wps, d, cum));
}

/** Point at `distNM` from `p` along the initial bearing `bearingDeg` (great circle). */
export function destinationPoint(p: LatLon, bearingDeg: number, distNM: number): LatLon {
  const δ = (distNM * M_PER_NM) / EARTH_RADIUS_M, θ = rad(bearingDeg), φ1 = rad(p.lat), λ1 = rad(p.lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: deg(φ2), lon: ((deg(λ2) + 540) % 360) - 180 };
}

/** Points to the left (−) and right (+) of the track at the given offsets (NM). */
export function corridorPoints(p: LatLon & { trackDeg: number }, offsetsNM: number[]): LatLon[] {
  return offsetsNM.map((o) => destinationPoint(p, norm360(p.trackDeg + (o >= 0 ? 90 : -90)), Math.abs(o)));
}

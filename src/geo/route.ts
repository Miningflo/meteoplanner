// Route text -> waypoints (one point = station mode: the weather evolution over that airport). Tokens: ICAO code or "lat,lon" (decimal degrees), separated by whitespace / ">" / "→".
import { findAirport } from '../data/airports';

export interface Waypoint {
  name: string; lat: number; lon: number; elevFt?: number; icao?: string;
  /** intermediate point where the aircraft lands (descends to the field, stands on the ground, climbs out again); marked with * */
  stop?: boolean;
}

export class RouteParseError extends Error {}

export function parseRoute(text: string): Waypoint[] {
  const tokens = text.split(/[\s>→;]+/).map((t) => t.trim()).filter(Boolean);
  const wps: Waypoint[] = [];
  for (const tok of tokens) {
    // a trailing * marks a stop (landing) at an intermediate point: EBBR*  or  50.5,5.1*
    const stop = tok.endsWith('*');
    const body = stop ? tok.slice(0, -1) : tok;
    const ll = /^(-?\d+(?:\.\d+)?)[,/](-?\d+(?:\.\d+)?)$/.exec(body);
    if (ll) {
      const lat = +ll[1], lon = +ll[2];
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new RouteParseError(`coordinates out of range: ${tok}`);
      wps.push({ name: `${lat.toFixed(2)},${lon.toFixed(2)}`, lat, lon, ...(stop ? { stop } : {}) });
      continue;
    }
    if (/^[A-Za-z]{4}$/.test(body)) {
      const a = findAirport(body);
      if (!a) throw new RouteParseError(`unknown ICAO code ${body.toUpperCase()} (bundled: BE, NL, LU, DE, FR, GB)`);
      wps.push({ name: a.icao, lat: a.lat, lon: a.lon, elevFt: a.elevFt ?? undefined, icao: a.icao, ...(stop ? { stop } : {}) });
      continue;
    }
    throw new RouteParseError(`cannot read "${tok}" — use an ICAO code or lat,lon (add * to land there)`);
  }
  if (wps.length < 1) throw new RouteParseError('enter an airport (one = weather over that airport) or a route (departure … destination)');
  return wps;
}

export function routeToText(wps: Waypoint[]): string {
  return wps.map((w) => (w.icao ?? `${w.lat.toFixed(4)},${w.lon.toFixed(4)}`) + (w.stop ? '*' : '')).join(' ');
}

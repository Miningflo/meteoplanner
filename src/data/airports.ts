// Airports bundled at build time (OurAirports, public domain) so ICAO codes resolve offline.
import raw from '../data-build/airports.json';
import rwyRaw from '../data-build/runways.json';

export interface Airport { icao: string; name: string; lat: number; lon: number; elevFt: number | null; type: string; country: string }

const rows = raw as unknown as [string, string, number, number, number | null, string, string][];
const byIcao = new Map<string, Airport>(rows.map((r) => [r[0], { icao: r[0], name: r[1], lat: r[2], lon: r[3], elevFt: r[4], type: r[5], country: r[6] }]));

export const findAirport = (icao: string): Airport | undefined => byIcao.get(icao.toUpperCase());

export function nearestAirports(lat: number, lon: number, n: number): Airport[] {
  const d = (a: Airport) => (a.lat - lat) ** 2 + ((a.lon - lon) * Math.cos((lat * Math.PI) / 180)) ** 2;
  return [...byIcao.values()].sort((a, b) => d(a) - d(b)).slice(0, n);
}

/** A runway end with its TRUE heading (OurAirports le/he_heading_degT). */
export interface RunwayEnd { ident: string; headingDeg: number; lengthFt: number | null; surface: string | null }

const rwy = rwyRaw as unknown as Record<string, [string, number | null, string, number | null, number | null, string | null][]>;

/** All usable runway ends of an airport (ends without a published true heading are left out). */
export function runwayEnds(icao: string): RunwayEnd[] {
  const out: RunwayEnd[] = [];
  for (const [leId, leH, heId, heH, len, surf] of rwy[icao.toUpperCase()] ?? []) {
    if (leH !== null) out.push({ ident: leId, headingDeg: leH, lengthFt: len, surface: surf });
    if (heH !== null) out.push({ ident: heId, headingDeg: heH, lengthFt: len, surface: surf });
  }
  return out;
}

// Terrain: Open-Meteo Elevation API (90 m DEM), max 100 coordinates per call.
import { cacheGet, cachePut, hashString } from './cache';
import { rateLimitFromResponse } from './openmeteo';

export async function fetchElevations(pts: { lat: number; lon: number }[]): Promise<number[]> {
  const key = `elev|${hashString(pts.map((p) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).join(';'))}`;
  const cached = await cacheGet<number[]>(key);
  if (cached) return cached;
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 100) {
    const part = pts.slice(i, i + 100);
    const q = new URLSearchParams({ latitude: part.map((p) => p.lat.toFixed(4)).join(','), longitude: part.map((p) => p.lon.toFixed(4)).join(',') });
    const r = await fetch(`https://api.open-meteo.com/v1/elevation?${q}`);
    if (r.status === 429) throw await rateLimitFromResponse(r);
    if (!r.ok) throw new Error(`Elevation API HTTP ${r.status}`);
    out.push(...((await r.json()) as { elevation: number[] }).elevation);
  }
  await cachePut(key, out);
  return out;
}

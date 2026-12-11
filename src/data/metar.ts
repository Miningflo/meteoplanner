// METAR / TAF via the proxy Worker (aviationweather.gov sends no CORS headers).
import type { AwcMetar, AwcTaf } from '../met/metar';

export class WorkerError extends Error {}

async function get<T>(base: string, kind: 'metar' | 'taf', ids: string[]): Promise<T[]> {
  const url = `${base.replace(/\/+$/, '')}/${kind}?ids=${ids.join(',')}`;
  let r = await fetch(url);
  // the upstream is occasionally unavailable for a moment (the Worker answers 502/503): retry once
  if (r.status === 502 || r.status === 503) { await new Promise((res) => setTimeout(res, 1500)); r = await fetch(url); }
  if (!r.ok) throw new WorkerError(`${kind.toUpperCase()} proxy HTTP ${r.status}`);
  const t = await r.text();
  if (!t.trim()) return []; // AWC answers an empty body when no station matches
  return JSON.parse(t) as T[];
}

export const fetchMetars = (base: string, ids: string[]) => get<AwcMetar>(base, 'metar', ids);
export const fetchTafs = (base: string, ids: string[]) => get<AwcTaf>(base, 'taf', ids);

// ---- static snapshot published by the scheduled GitHub Actions job (same origin: no CORS, no proxy) ----------------
export interface Snapshot<T> { fetchedAtMs: number; stations: string[]; data: T[] }

/** Validate and convert the JSON written by scripts/fetch-weather.mjs. */
export function parseSnapshot<T>(json: unknown): Snapshot<T> {
  const j = json as { fetchedAt?: string; stations?: unknown; data?: unknown };
  const t = typeof j?.fetchedAt === 'string' ? Date.parse(j.fetchedAt) : NaN;
  if (!Number.isFinite(t) || !Array.isArray(j.stations) || !Array.isArray(j.data)) throw new WorkerError('unexpected snapshot format');
  return { fetchedAtMs: t, stations: j.stations.map(String), data: j.data as T[] };
}

export const snapshotAgeMin = (s: { fetchedAtMs: number }, nowMs: number): number => Math.round((nowMs - s.fetchedAtMs) / 60000);

/** The snapshot of `kind`, or null if the site has none (e.g. local dev without `npm run fetch:weather`). */
export async function fetchSnapshot<T>(kind: 'metar' | 'taf'): Promise<Snapshot<T> | null> {
  try {
    const r = await fetch(`./data/${kind}.json`, { cache: 'no-cache' });
    if (!r.ok) return null;
    return parseSnapshot<T>(JSON.parse(await r.text())); // a dev server may answer an unknown path with index.html: that fails to parse -> null
  } catch { return null; }
}

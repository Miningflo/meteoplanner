// Open-Meteo client: forecast (pressure levels + single levels), run metadata, rate-limit handling.
// Free tier, non-commercial, CC BY 4.0 (attribution in the page footer).
import { HEIGHT_LEVELS_M, MODELS, type ModelDef, type ModelId } from './models';
import { cacheGet, cachePut, hashString } from './cache';
import { fmtLocal, fmtUtc } from '../time';

const API = 'https://api.open-meteo.com';
/** bump when the variable set changes so cached responses are not reused */
export const VARSET_VERSION = 'v1';
/** keep one request under the 600 units/minute free-tier limit (cost ≈ points × variables / 10) */
const MAX_COST_PER_REQUEST = 450;

export interface PointData {
  reqLat: number; reqLon: number;
  /** model grid cell actually used (for display) */
  gridLat: number; gridLon: number;
  elevation: number;
  hourly: Record<string, (number | null)[]>;
}

export interface ModelData {
  model: ModelId;
  /** run initialisation time, ms UTC */
  runInitMs: number;
  fetchedAtMs: number;
  /** hourly valid times, ms UTC */
  times: number[];
  points: PointData[];
}

export const SINGLE_VARS = [
  'temperature_2m', 'dew_point_2m', 'relative_humidity_2m', 'surface_pressure',
  'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m',
  'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'cape', 'precipitation', 'weather_code',
];
const LEVEL_VARS = ['temperature', 'relative_humidity', 'dew_point', 'cloud_cover', 'wind_speed', 'wind_direction', 'geopotential_height'];

export function hourlyVariables(m: ModelDef): string[] {
  const v: string[] = [];
  for (const l of m.levels) for (const name of LEVEL_VARS) v.push(`${name}_${l}hPa`);
  for (const h of HEIGHT_LEVELS_M) {
    v.push(`wind_speed_${h}m`, `wind_direction_${h}m`);
    if (m.hasHeightTemps) v.push(`temperature_${h}m`);
  }
  v.push(...SINGLE_VARS);
  if (m.hasFreezingLevel) v.push('freezing_level_height');
  if (m.hasConvectiveCloud) v.push('convective_cloud_base', 'convective_cloud_top');
  return v;
}

const isoHour = (ms: number) => new Date(ms).toISOString().slice(0, 16);

export type StatusFn = (msg: string) => void;

export class OpenMeteoError extends Error {}

export type LimitScope = 'minute' | 'hour' | 'day' | 'unknown';

/** HTTP 429: the free Open-Meteo allowance of this network connection is used up. */
export class RateLimitError extends OpenMeteoError {
  constructor(message: string, public scope: LimitScope, public resetMs: number | undefined, public reason: string) { super(message); }
}

/** Build a RateLimitError from a 429 response: which window (minute / hour / day) and when it resets. */
export async function rateLimitFromResponse(r: Response, nowMs = Date.now()): Promise<RateLimitError> {
  let reason = '';
  try { reason = ((await r.clone().json()) as { reason?: string }).reason ?? ''; } catch { /* no JSON body */ }
  const retryAfter = Number(r.headers.get('Retry-After'));
  const reset = Number(r.headers.get('X-RateLimit-Reset'));
  const resetMs = Number.isFinite(reset) && reset > 0 ? reset * 1000 : Number.isFinite(retryAfter) && retryAfter > 0 ? nowMs + retryAfter * 1000 : undefined;
  const window = Number(r.headers.get('X-RateLimit-Window'));
  const scope: LimitScope = /daily/i.test(reason) || window >= 86400 ? 'day' : /hourly/i.test(reason) || window === 3600 ? 'hour' : /minut/i.test(reason) || window === 60 ? 'minute' : 'unknown';
  return new RateLimitError(`Open-Meteo HTTP 429${reason ? `: ${reason}` : ''}`, scope, resetMs, reason);
}

/** Plain-language message for the status line, with the reset time in UTC and local time. */
export function rateLimitMessage(e: RateLimitError, nowMs = Date.now()): string {
  const what = e.scope === 'day' ? 'daily' : e.scope === 'hour' ? 'hourly' : e.scope === 'minute' ? 'per-minute' : '';
  let when = '';
  if (e.resetMs !== undefined) {
    const mins = Math.max(0, Math.round((e.resetMs - nowMs) / 60000));
    when = ` It resets at ${fmtUtc(e.resetMs)} (${fmtLocal(e.resetMs)} LT), in ${mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}.`;
  }
  return `Open-Meteo's free ${what} limit for your network connection is used up (a reload of a route you have already loaded costs nothing, a new route costs about 100 calls).${when}`;
}

/** Rough cost of one fetch in free-tier "calls": points × variables ÷ 10 (measured 2026-12-11), independent of the number of hours. */
export const estimateCalls = (m: ModelDef, points: number): number => Math.ceil((points * hourlyVariables(m).length) / 10);

async function getJson(url: string, status?: StatusFn, attempt = 0): Promise<{ json: unknown; headers: Headers }> {
  // 'no-cache': always revalidate. The metadata has no Cache-Control, so the browser would otherwise reuse it heuristically for
  // minutes (missing a new run, or pairing fresh data with a stale run time); offline this fails with a TypeError -> stored-run fallback.
  const r = await fetch(url, { cache: 'no-cache' });
  if (r.status === 429) {
    const e = await rateLimitFromResponse(r);
    // a per-minute limit clears within a minute: wait and retry. An hourly / daily limit does not: say so at once.
    if (e.scope !== 'minute' || attempt >= 2) throw e;
    const waitS = e.resetMs !== undefined ? Math.min(65, Math.max(5, e.resetMs / 1000 - Date.now() / 1000 + 1)) : 62;
    for (let s = Math.ceil(waitS); s > 0; s--) {
      status?.(`Open-Meteo per-minute limit reached — waiting ${s} s…`);
      await new Promise((res) => setTimeout(res, 1000));
    }
    return getJson(url, status, attempt + 1);
  }
  if (!r.ok) {
    let reason = '';
    try { reason = ((await r.json()) as { reason?: string }).reason ?? ''; } catch { /* ignore */ }
    throw new OpenMeteoError(`Open-Meteo HTTP ${r.status}${reason ? `: ${reason}` : ''}`);
  }
  return { json: await r.json(), headers: r.headers };
}

/** Initialisation time (ms UTC) of the latest run for a metadata path such as "ecmwf_ifs" or "dwd_icon_d2_native". */
export async function fetchRunInitPath(metaPath: string): Promise<number> {
  const { json } = await getJson(`${API}/data/${metaPath}/static/meta.json`);
  const t = (json as { last_run_initialisation_time?: number }).last_run_initialisation_time;
  if (typeof t !== 'number') throw new OpenMeteoError('run metadata has no last_run_initialisation_time');
  return t * 1000;
}

/** Initialisation time of the model's latest run (ms UTC), from Open-Meteo's run metadata. */
export const fetchRunInit = (model: ModelId): Promise<number> => fetchRunInitPath(MODELS[model].metaPath);

export function buildForecastUrl(m: ModelDef, pts: { lat: number; lon: number }[], startMs: number, endMs: number): string {
  const q = new URLSearchParams({
    latitude: pts.map((p) => p.lat.toFixed(4)).join(','),
    longitude: pts.map((p) => p.lon.toFixed(4)).join(','),
    models: m.id,
    hourly: hourlyVariables(m).join(','),
    wind_speed_unit: 'kn',
    timezone: 'UTC',
    start_hour: isoHour(startMs),
    end_hour: isoHour(endMs),
  });
  return `${API}/v1/forecast?${q.toString()}`;
}

function parsePoint(o: Record<string, unknown>, req: { lat: number; lon: number }): { pt: PointData; times: number[] } {
  const hourly = o.hourly as Record<string, (number | null)[] | string[]>;
  const times = (hourly.time as string[]).map((t) => Date.parse(t + 'Z'));
  const out: Record<string, (number | null)[]> = {};
  for (const [k, v] of Object.entries(hourly)) if (k !== 'time') out[k] = v as (number | null)[];
  return {
    times,
    pt: {
      reqLat: req.lat, reqLon: req.lon,
      gridLat: o.latitude as number, gridLon: o.longitude as number,
      elevation: (o.elevation as number) ?? 0, hourly: out,
    },
  };
}

export function routeKey(model: ModelId, runInitMs: number, pts: { lat: number; lon: number }[]): string {
  const h = hashString(pts.map((p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`).join(';'));
  return `om|${model}|${new Date(runInitMs).toISOString().slice(0, 13)}|${h}|${VARSET_VERSION}`;
}

/**
 * Fetch the model for `pts` for the latest run. Cached by (source, model, run, route hash).
 * The run metadata is read before and after the download; if a new run appeared in between,
 * the download is repeated so that the data and the reported run time agree.
 */
/** Pointer to the most recent data stored for this (model, route), used when the network is unreachable. */
export const lastKey = (model: ModelId, pts: { lat: number; lon: number }[]): string =>
  `om-last|${model}|${hashString(pts.map((p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`).join(';'))}|${VARSET_VERSION}`;

export async function fetchModelData(model: ModelId, pts: { lat: number; lon: number }[], status?: StatusFn): Promise<{ data: ModelData; fromCache: boolean; offline?: boolean; rateLimited?: RateLimitError }> {
  const m = MODELS[model];
  for (let round = 0; round < 3; round++) {
    let runInit: number;
    try { runInit = await fetchRunInit(model); }
    catch (e) {
      // no network (a failed fetch is a TypeError; an HTTP error is an OpenMeteoError): fall back to the last stored run
      if (e instanceof TypeError) {
        const last = await cacheGet<ModelData>(lastKey(model, pts));
        if (last) return { data: last, fromCache: true, offline: true };
      }
      throw e;
    }
    const key = routeKey(model, runInit, pts);
    const cached = await cacheGet<ModelData>(key);
    if (cached) { await cachePut(lastKey(model, pts), cached); return { data: cached, fromCache: true }; }

    const startMs = runInit, endMs = runInit + m.horizonH * 3600e3;
    const nVars = hourlyVariables(m).length;
    const chunk = Math.max(1, Math.floor((MAX_COST_PER_REQUEST * 10) / nVars));
    const points: PointData[] = [];
    let times: number[] = [];
    for (let i = 0; i < pts.length; i += chunk) {
      const part = pts.slice(i, i + chunk);
      status?.(`Fetching ${m.label}: points ${i + 1}–${i + part.length} of ${pts.length}… (about ${estimateCalls(m, pts.length)} free calls)`);
      let json: unknown;
      try { json = (await getJson(buildForecastUrl(m, part, startMs, endMs), status)).json; }
      catch (e) {
        // hourly / daily limit: use the last stored run for this route if there is one, otherwise say what happened
        if (e instanceof RateLimitError) {
          const last = await cacheGet<ModelData>(lastKey(model, pts));
          if (last) return { data: last, fromCache: true, rateLimited: e };
        }
        throw e;
      }
      const arr = (Array.isArray(json) ? json : [json]) as Record<string, unknown>[];
      if (arr.length !== part.length) throw new OpenMeteoError(`expected ${part.length} locations, got ${arr.length}`);
      arr.forEach((o, k) => {
        const { pt, times: t } = parsePoint(o, part[k]);
        points.push(pt);
        times = t;
      });
    }
    const after = await fetchRunInit(model);
    if (after !== runInit) { status?.('New model run appeared during download — refetching…'); continue; }
    const data: ModelData = { model, runInitMs: runInit, fetchedAtMs: Date.now(), times, points };
    await cachePut(key, data);
    await cachePut(lastKey(model, pts), data);
    return { data, fromCache: false };
  }
  throw new OpenMeteoError('model run kept changing during download; try again');
}

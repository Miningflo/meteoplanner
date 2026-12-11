// Single-point forecast for an airfield (meteogram): hourly + 15-minute surface data.
import { cacheGet, cachePut } from './cache';
import { MODELS, type ModelId } from './models';
import { fetchRunInit, fetchRunInitPath, OpenMeteoError, rateLimitFromResponse, type StatusFn } from './openmeteo';
import type { AirfieldForecast } from '../met/meteogram';

const API = 'https://api.open-meteo.com/v1/forecast';
const HOURLY = ['temperature_2m', 'dew_point_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'precipitation', 'weather_code', 'freezing_level_height', 'visibility', 'cape'];
/** 15-minute variables exist for ICON-D2 only (Open-Meteo: central Europe, few variables). */
const M15 = ['temperature_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const toMs = (t: string) => Date.parse(t + 'Z');

interface Raw { hourly: Record<string, unknown[]>; minutely_15?: Record<string, unknown[]> }

async function getJson(url: string): Promise<{ json: unknown; headers: Headers }> {
  const r = await fetch(url, { cache: 'no-cache' });
  if (r.status === 429) throw await rateLimitFromResponse(r);   // meteograms are secondary: no waiting, a clear message instead
  if (!r.ok) {
    let reason = '';
    try { reason = ((await r.json()) as { reason?: string }).reason ?? ''; } catch { /* ignore */ }
    throw new OpenMeteoError(`Open-Meteo HTTP ${r.status}${reason ? `: ${reason}` : ''}`);
  }
  return { json: await r.json(), headers: r.headers };
}

function url(model: string, a: { lat: number; lon: number }, vars: string[], m15: boolean, startMs: number, endMs: number): string {
  const q = new URLSearchParams({
    latitude: a.lat.toFixed(4), longitude: a.lon.toFixed(4), models: model, hourly: vars.join(','),
    wind_speed_unit: 'kn', timezone: 'UTC', start_hour: iso(startMs), end_hour: iso(endMs),
  });
  if (m15) { q.set('minutely_15', M15.join(',')); q.set('start_minutely_15', iso(startMs)); q.set('end_minutely_15', iso(endMs)); }
  return `${API}?${q}`;
}

/**
 * Forecast for one airfield for the latest run of `model`, plus (if the model has no visibility)
 * visibility from ECMWF IFS HRES 9 km as a separate, labelled series.
 */
export interface AirfieldRef { icao: string; name: string; lat: number; lon: number; elevFt: number | null }

export async function fetchAirfield(model: ModelId, ap: AirfieldRef, status?: StatusFn): Promise<AirfieldForecast> {
  const m = MODELS[model];
  for (let round = 0; round < 3; round++) {
    const runInit = await fetchRunInit(model);
    const key = `af|${model}|${new Date(runInit).toISOString().slice(0, 13)}|${ap.icao}|${ap.lat.toFixed(3)},${ap.lon.toFixed(3)}|v1`;
    const cached = await cacheGet<AirfieldForecast>(key);
    if (cached) return cached;
    status?.(`Fetching ${ap.icao} meteogram data (${m.label})…`);
    const endMs = runInit + m.horizonH * 3600e3;
    const { json } = await getJson(url(model, ap, HOURLY, model === 'icon_d2', runInit, endMs));
    const raw = json as Raw;
    const hourly: Record<string, (number | null)[]> = {};
    for (const [k, v] of Object.entries(raw.hourly)) if (k !== 'time') hourly[k] = v as (number | null)[];
    const fc: AirfieldForecast = {
      icao: ap.icao, name: ap.name, lat: ap.lat, lon: ap.lon, elevFt: ap.elevFt, model, modelLabel: m.label, runInitMs: runInit,
      hourlyTimes: (raw.hourly.time as string[]).map(toMs), hourly,
    };
    if (raw.minutely_15) {
      fc.m15Times = (raw.minutely_15.time as string[]).map(toMs);
      fc.m15 = {};
      for (const [k, v] of Object.entries(raw.minutely_15)) if (k !== 'time') fc.m15[k] = v as (number | null)[];
    }
    if (!hourly.visibility?.some((x) => x !== null)) {
      try {
        const visRun = await fetchRunInitPath('ecmwf_ifs').catch(() => undefined);
        const vr = await getJson(url('ecmwf_ifs', ap, ['visibility'], false, (visRun ?? runInit), (visRun ?? runInit) + 72 * 3600e3));
        const vj = (vr.json as Raw).hourly;
        fc.vis = { modelLabel: 'ECMWF IFS HRES 9 km', runInitMs: visRun ?? runInit, times: (vj.time as string[]).map(toMs), v: vj.visibility as (number | null)[] };
      } catch { /* visibility stays unavailable */ }
    }
    const after = await fetchRunInit(model);
    if (after !== runInit) continue;
    await cachePut(key, fc);
    return fc;
  }
  throw new OpenMeteoError('model run kept changing during download');
}

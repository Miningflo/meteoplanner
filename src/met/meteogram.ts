// Airfield meteogram data: merges hourly and 15-minute series and computes runway crosswinds.
import type { RunwayEnd } from '../data/airports';
import { FT_PER_M } from '../geo/greatcircle';

export interface Series { t: number[]; v: (number | null)[] }

export interface AirfieldForecast {
  icao: string; name: string; lat: number; lon: number; elevFt: number | null;
  model: string; modelLabel: string; runInitMs: number;
  hourlyTimes: number[];
  hourly: Record<string, (number | null)[]>;
  m15Times?: number[];
  m15?: Record<string, (number | null)[]>;
  /** visibility series from a different model (ECMWF IFS HRES), used only when the selected model has none */
  vis?: { modelLabel: string; runInitMs: number; times: number[]; v: (number | null)[] };
}

/** Signed wind components relative to a runway heading. headKt > 0 = headwind; crossKt > 0 = from the right. */
export function runwayComponents(windDirFromDeg: number, spdKt: number, headingDeg: number): { headKt: number; crossKt: number } {
  const d = ((windDirFromDeg - headingDeg) * Math.PI) / 180;
  return { headKt: spdKt * Math.cos(d), crossKt: spdKt * Math.sin(d) };
}

export interface CrossRow { rwy: string; headKt: number; crossKt: number; gustCrossKt: number }

/** The runway end with the largest headwind component (hourly choice); undefined without runways. */
export function bestRunway(ends: RunwayEnd[], dirDeg: number, spdKt: number, gustKt: number): CrossRow | undefined {
  let best: CrossRow | undefined;
  for (const e of ends) {
    const c = runwayComponents(dirDeg, spdKt, e.headingDeg);
    if (!best || c.headKt > best.headKt) best = { rwy: e.ident, headKt: c.headKt, crossKt: c.crossKt, gustCrossKt: runwayComponents(dirDeg, gustKt, e.headingDeg).crossKt };
  }
  return best;
}

export interface WindPoint { t: number; spd: number; gust: number; dir: number; res: '15 min' | 'hourly'; cross?: CrossRow }

/** Surface wind series: 15-minute values while they exist, hourly values after that. */
export function windSeries(fc: AirfieldForecast, ends: RunwayEnd[], startMs: number, endMs: number): WindPoint[] {
  const out: WindPoint[] = [];
  const take = (times: number[], d: Record<string, (number | null)[]>, res: WindPoint['res'], fromMs: number) => {
    times.forEach((t, i) => {
      if (t < Math.max(startMs, fromMs) || t > endMs) return;
      const spd = d.wind_speed_10m?.[i], dir = d.wind_direction_10m?.[i], gust = d.wind_gusts_10m?.[i];
      if (spd == null || dir == null) return;
      const g = gust ?? spd;
      out.push({ t, spd, gust: g, dir, res, cross: bestRunway(ends, dir, spd, g) });
    });
  };
  let last = -Infinity;
  if (fc.m15Times && fc.m15) {
    take(fc.m15Times, fc.m15, '15 min', -Infinity);
    last = fc.m15Times[fc.m15Times.length - 1];
  }
  take(fc.hourlyTimes, fc.hourly, 'hourly', last + 1);
  return out;
}

export function series(fc: AirfieldForecast, key: string, startMs: number, endMs: number, scale = 1): Series {
  const t: number[] = [], v: (number | null)[] = [];
  fc.hourlyTimes.forEach((tm, i) => {
    if (tm < startMs || tm > endMs) return;
    t.push(tm);
    const x = fc.hourly[key]?.[i];
    v.push(x == null ? null : x * scale);
  });
  return { t, v };
}

export interface Meteogram {
  fc: AirfieldForecast;
  startMs: number; endMs: number;
  ccLow: Series; ccMid: Series; ccHigh: Series;
  precip: Series; T: Series; Td: Series;
  fzlFt: Series;
  /** visibility in km with the model it came from, or undefined if nobody provides it */
  vis?: { series: Series; modelLabel: string; runInitMs: number; own: boolean };
  wind: WindPoint[];
  runways: RunwayEnd[];
  hasCross: boolean;
}

export function buildMeteogram(fc: AirfieldForecast, runways: RunwayEnd[], startMs: number, endMs: number): Meteogram {
  const visOwn = series(fc, 'visibility', startMs, endMs, 0.001);
  let vis: Meteogram['vis'];
  if (visOwn.v.some((x) => x !== null)) vis = { series: visOwn, modelLabel: fc.modelLabel, runInitMs: fc.runInitMs, own: true };
  else if (fc.vis && fc.vis.v.some((x) => x !== null)) {
    const t: number[] = [], v: (number | null)[] = [];
    fc.vis.times.forEach((tm, i) => { if (tm >= startMs && tm <= endMs) { t.push(tm); v.push(fc.vis!.v[i] == null ? null : (fc.vis!.v[i] as number) * 0.001); } });
    vis = { series: { t, v }, modelLabel: fc.vis.modelLabel, runInitMs: fc.vis.runInitMs, own: false };
  }
  const wind = windSeries(fc, runways, startMs, endMs);
  return {
    fc, startMs, endMs,
    ccLow: series(fc, 'cloud_cover_low', startMs, endMs), ccMid: series(fc, 'cloud_cover_mid', startMs, endMs), ccHigh: series(fc, 'cloud_cover_high', startMs, endMs),
    precip: series(fc, 'precipitation', startMs, endMs), T: series(fc, 'temperature_2m', startMs, endMs), Td: series(fc, 'dew_point_2m', startMs, endMs),
    fzlFt: series(fc, 'freezing_level_height', startMs, endMs, FT_PER_M),
    vis, wind, runways, hasCross: wind.some((w) => w.cross !== undefined),
  };
}


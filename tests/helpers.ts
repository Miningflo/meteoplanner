import { MODELS } from '../src/data/models';
import { hourlyVariables, type ModelData, type PointData } from '../src/data/openmeteo';
import { altitudeFtFromPressure } from '../src/met/isa';

/** Synthetic ICON-D2-like data: ISA temperature, uniform wind, optional wind change with time. */
export function synthData(opts: { nPoints?: number; hours?: number; windKt?: number | ((h: number) => number); windFromDeg?: number; elevation?: number } = {}): ModelData {
  const m = MODELS.icon_d2;
  const nPts = opts.nPoints ?? 3, hours = opts.hours ?? 24;
  const t0 = Date.UTC(2026, 11, 11, 12);
  const wind = (h: number) => (typeof opts.windKt === 'function' ? opts.windKt(h) : (opts.windKt ?? 0));
  const points: PointData[] = [];
  for (let j = 0; j < nPts; j++) {
    const hourly: Record<string, (number | null)[]> = {};
    for (const v of hourlyVariables(m)) hourly[v] = [];
    for (let h = 0; h < hours; h++) {
      const put = (k: string, x: number) => hourly[k]?.push(x);
      for (const l of m.levels) {
        const altM = altitudeFtFromPressure(l) * 0.3048;
        put(`geopotential_height_${l}hPa`, altM);
        put(`temperature_${l}hPa`, 15 - 0.0065 * altM);
        put(`dew_point_${l}hPa`, 15 - 0.0065 * altM - 5);
        put(`relative_humidity_${l}hPa`, 60);
        put(`cloud_cover_${l}hPa`, 0);
        put(`wind_speed_${l}hPa`, wind(h));
        put(`wind_direction_${l}hPa`, opts.windFromDeg ?? 270);
      }
      for (const hm of [80, 120, 180]) { put(`wind_speed_${hm}m`, wind(h)); put(`wind_direction_${hm}m`, opts.windFromDeg ?? 270); put(`temperature_${hm}m`, 15 - 0.0065 * hm); }
      put('temperature_2m', 15); put('dew_point_2m', 10); put('relative_humidity_2m', 70); put('surface_pressure', 1013.25);
      put('wind_speed_10m', wind(h)); put('wind_direction_10m', opts.windFromDeg ?? 270); put('wind_gusts_10m', wind(h) + 5);
      put('cloud_cover_low', 0); put('cloud_cover_mid', 0); put('cloud_cover_high', 0);
      put('cape', 0); put('precipitation', 0); put('weather_code', 0);
      put('freezing_level_height', 15 / 0.0065); put('convective_cloud_base', 0); put('convective_cloud_top', 0);
    }
    points.push({ reqLat: 50 + j * 0.1, reqLon: 5, gridLat: 50 + j * 0.1, gridLon: 5, elevation: opts.elevation ?? 0, hourly });
  }
  const times = Array.from({ length: hours }, (_, h) => t0 + h * 3600e3);
  return { model: 'icon_d2', runInitMs: t0, fetchedAtMs: t0, times, points };
}

import { cumulativeNM, sampleRoute } from '../src/geo/greatcircle';
import { parseRoute } from '../src/geo/route';
import { DEFAULT_CLOUD } from '../src/met/cloud';
import { computeCrossSection, type CrossSection } from '../src/met/crosssection';

/** Cross-section on synthetic data for a route text. */
export function makeCrossSection(route: string, data: ModelData, depOffsetH = 1, terrainM = 0, cruiseFt = 3500, convectivePct = 0, groundMin = 0): CrossSection {
  const wps = parseRoute(route);
  const total = cumulativeNM(wps).at(-1)!;
  const n = Math.max(1, Math.ceil(total / (10 / 1.852)));
  const fd = Array.from({ length: n + 1 }, (_, k) => (total * k) / n);
  const samples = sampleRoute(wps, 5 / 1.852);
  return computeCrossSection({
    waypoints: wps, samples, terrainM: samples.map(() => terrainM), fetchDistances: fd,
    data: { ...data, points: fd.map((_, k) => data.points[k % data.points.length]) },
    depMs: data.times[0] + depOffsetH * 3600e3, aircraft: { tasKt: 100, climbFpm: 650, descentFpm: 500, ceilingFt: 13000 },
    cruiseFt, cloud: DEFAULT_CLOUD, yMaxFt: 12000, rowFt: 250, convectivePct, groundMin,
  });
}

// Open-Meteo point data -> forecast column at one valid hour.
import type { Column, Node } from '../met/column';
import { uvFromSpdDir } from '../met/interp';
import { HEIGHT_LEVELS_M, type ModelDef } from './models';
import type { PointData } from './openmeteo';

const num = (x: number | null | undefined): number | undefined => (x === null || x === undefined || !Number.isFinite(x) ? undefined : x);

export function columnFromPoint(pt: PointData, model: ModelDef, h: number): Column {
  const g = (name: string): number | undefined => num(pt.hourly[name]?.[h]);
  const wind = (spdName: string, dirName: string): { u?: number; v?: number } => {
    const s = g(spdName), d = g(dirName);
    return s === undefined || d === undefined ? {} : uvFromSpdDir(s, d);
  };
  const nodes: Node[] = [];
  nodes.push({ src: '2m', kind: 'surface', z: pt.elevation, p: g('surface_pressure'), T: g('temperature_2m'), Td: g('dew_point_2m'), RH: g('relative_humidity_2m') });
  nodes.push({ src: '10m', kind: 'agl', z: NaN, aglM: 10, ...wind('wind_speed_10m', 'wind_direction_10m') });
  for (const hm of HEIGHT_LEVELS_M) {
    nodes.push({ src: `${hm}m`, kind: 'agl', z: NaN, aglM: hm, T: g(`temperature_${hm}m`), ...wind(`wind_speed_${hm}m`, `wind_direction_${hm}m`) });
  }
  for (const l of model.levels) {
    nodes.push({
      src: `${l}hPa`, kind: 'level', p: l, z: g(`geopotential_height_${l}hPa`) ?? NaN,
      T: g(`temperature_${l}hPa`), Td: g(`dew_point_${l}hPa`), RH: g(`relative_humidity_${l}hPa`), cc: g(`cloud_cover_${l}hPa`),
      native: !model.interpolatedLevels.includes(l), ...wind(`wind_speed_${l}hPa`, `wind_direction_${l}hPa`),
    });
  }
  const single: Record<string, number | undefined> = {
    T2: g('temperature_2m'), Td2: g('dew_point_2m'), ps: g('surface_pressure'),
    gust: g('wind_gusts_10m'), ccLow: g('cloud_cover_low'), ccMid: g('cloud_cover_mid'), ccHigh: g('cloud_cover_high'),
    cape: g('cape'), precip: g('precipitation'), code: g('weather_code'),
    fzl: g('freezing_level_height'), convBase: g('convective_cloud_base'), convTop: g('convective_cloud_top'),
  };
  return { nodes, single };
}

// Weather from the model's WMO weather code, and a freezing-rain risk flag from the column.
import type { Column } from './column';

export type WxKind = 'none' | 'fog' | 'drizzle' | 'rain' | 'showers' | 'snow' | 'snowshowers' | 'thunder';
export interface Wx { kind: WxKind; freezing: boolean; hail: boolean; label: string }

/** WMO weather interpretation codes as used by Open-Meteo. */
export function weatherFromCode(code: number | undefined): Wx {
  const w = (kind: WxKind, label: string, freezing = false, hail = false): Wx => ({ kind, freezing, hail, label });
  if (code === undefined || !Number.isFinite(code) || code <= 3) return w('none', '');
  if (code === 45 || code === 48) return w('fog', code === 48 ? 'rime fog' : 'fog');
  // 51/53/55, 61/63/65 and 71/73/75 go in steps of two (WMO 4677 as used by Open-Meteo)
  if (code >= 51 && code <= 55) return w('drizzle', ['light', 'moderate', 'dense'][Math.min(2, Math.round((code - 51) / 2))] + ' drizzle');
  if (code === 56 || code === 57) return w('drizzle', 'freezing drizzle', true);
  if (code >= 61 && code <= 65) return w('rain', ['slight', 'moderate', 'heavy'][Math.min(2, Math.round((code - 61) / 2))] + ' rain');
  if (code === 66 || code === 67) return w('rain', 'freezing rain', true);
  if (code >= 71 && code <= 75) return w('snow', ['slight', 'moderate', 'heavy'][Math.min(2, Math.round((code - 71) / 2))] + ' snow');
  if (code === 77) return w('snow', 'snow grains');
  if (code >= 80 && code <= 82) return w('showers', ['slight', 'moderate', 'violent'][code - 80] + ' rain showers');
  if (code === 85 || code === 86) return w('snowshowers', (code === 85 ? 'slight' : 'heavy') + ' snow showers');
  if (code === 95) return w('thunder', 'thunderstorm');
  if (code === 96 || code === 99) return w('thunder', 'thunderstorm with hail', false, true);
  return w('none', `code ${code}`);
}

/** True if a layer with T > 0 °C lies above a layer with T < 0 °C (surface and pressure levels, bottom to top). */
export function warmLayerAboveCold(col: Column): boolean {
  const t = col.nodes
    .filter((n) => (n.kind === 'level' || n.kind === 'surface') && n.T !== undefined && Number.isFinite(n.z))
    .sort((a, b) => a.z - b.z);
  let seenCold = false;
  for (const n of t) {
    if ((n.T as number) < 0) seenCold = true;
    else if (seenCold && (n.T as number) > 0) return true;
  }
  return false;
}

export type FreezingFlag = '' | 'model' | 'risk';
/**
 * 'model' when the weather code itself is freezing rain/drizzle; 'risk' when precipitation falls (≥ 0.1 mm/h) through a
 * warm layer above sub-zero air (the autorouter GRAMET page warns of this inversion pattern). Heuristic, not a forecast of FZRA.
 */
export function freezingFlag(col: Column, precipMmH: number | undefined, wx: Wx): FreezingFlag {
  if (wx.freezing) return 'model';
  if ((precipMmH ?? 0) >= 0.1 && warmLayerAboveCold(col)) return 'risk';
  return '';
}

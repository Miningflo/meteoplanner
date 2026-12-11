// GAMET section II-style low-level wind/temperature table along the route.
import { M_PER_FT } from '../geo/greatcircle';
import { sampleField } from './column';
import type { CrossSection } from './crosssection';
import { spdDirFromUV } from './interp';

export const TABLE_ALTS_FT = [1000, 2000, 5000, 10000];

export interface TableCell {
  dirDeg?: number;
  spdKt?: number;
  tC?: number;
  /** why there is no value */
  missing?: 'terrain' | 'nodata' | 'invalid';
}

export interface TableRow {
  label: string;
  /** distance from departure, NM */
  d: number;
  etaMs: number;
  lat: number; lon: number;
  cells: TableCell[];
}

/** Rows: departure, every waypoint, destination, plus the sample nearest the midpoint of the route. */
export function windTempTable(cs: CrossSection, altsFt: number[] = TABLE_ALTS_FT): TableRow[] {
  const S = cs.samples;
  const idx = new Map<number, string>();
  S.forEach((s, i) => { if (s.waypoint !== undefined) idx.set(i, cs.waypoints[s.waypoint]?.name ?? `WP${s.waypoint}`); });
  let mid = 1, best = Infinity;
  S.forEach((s, i) => { if (!idx.has(i)) { const e = Math.abs(s.d - cs.totalNM / 2); if (e < best) { best = e; mid = i; } } });
  if (best < Infinity) idx.set(mid, 'MID');
  return [...idx.entries()].sort((a, b) => a[0] - b[0]).map(([i, label]) => {
    const s = S[i];
    const cells: TableCell[] = altsFt.map((ft) => {
      if (s.invalid) return { missing: 'invalid' };
      const z = ft * M_PER_FT;
      if (z < s.terrainM) return { missing: 'terrain' };
      const u = sampleField(s.col.nodes, z, 'u', true), v = sampleField(s.col.nodes, z, 'v', true), t = sampleField(s.col.nodes, z, 'T');
      if (!u || !v || !t) return { missing: 'nodata' };
      const w = spdDirFromUV(u.value, v.value);
      return { dirDeg: w.dir, spdKt: w.spd, tC: t.value };
    });
    return { label, d: s.d, etaMs: s.etaMs, lat: s.lat, lon: s.lon, cells };
  });
}

/** "290/15 +3" style text for one cell. */
export function formatCell(c: TableCell): string {
  if (c.missing === 'terrain') return 'below terrain';
  if (c.missing) return '–';
  const dir = String(Math.round(c.dirDeg as number) % 360 || 360).padStart(3, '0');
  const t = Math.round(c.tC as number);
  return `${dir}/${String(Math.round(c.spdKt as number)).padStart(2, '0')} ${t > 0 ? '+' : t < 0 ? '−' : ''}${Math.abs(t)}`;
}

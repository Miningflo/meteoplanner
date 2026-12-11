// Skew-T helpers (pure maths; drawing is in render/skewt.ts).
import { M_PER_FT } from '../geo/greatcircle';
import { heightAtPressure, pressureAtHeight, type Column, type Node } from './column';
import { zeroCrossingFt } from './crosssection';
import { lclAglM } from './lcl';

/** Poisson constant R_d / c_p of dry air (2/7). Dry adiabats only: moist adiabats are not drawn. */
export const KAPPA = 2 / 7;

/** Temperature (°C) on the dry adiabat of potential temperature theta (K) at pressure p (hPa). */
export function dryAdiabatTempC(thetaK: number, p: number): number {
  return thetaK * Math.pow(p / 1000, KAPPA) - 273.15;
}

export interface SoundingPoint { p: number; T: number; Td?: number; src: string; native?: boolean; surface: boolean; u?: number; v?: number; zM: number }

/** Points of the T / Td curves: surface node plus every pressure level above the ground, bottom to top. */
export function soundingPoints(col: Column): SoundingPoint[] {
  return col.nodes
    .filter((n) => (n.kind === 'level' || n.kind === 'surface') && n.p !== undefined && n.T !== undefined && Number.isFinite(n.z))
    .sort((a, b) => (b.p as number) - (a.p as number))
    .map((n: Node) => ({ p: n.p as number, T: n.T as number, Td: n.Td, src: n.src, native: n.native, surface: n.kind === 'surface', u: n.u, v: n.v, zM: n.z }));
}

export interface SoundingMarks {
  /** pressure of the planned altitude, hPa */
  plannedP?: number;
  plannedFt: number;
  zeroP?: number; zeroFt?: number;
  lclP?: number; lclFtAmsl?: number;
  groundP?: number;
}

/** Pressure of the planned altitude, of the 0 °C level and of the LCL estimate in a column. */
export function soundingMarks(col: Column, groundM: number, plannedFt: number): SoundingMarks {
  const marks: SoundingMarks = { plannedFt, plannedP: pressureAtHeight(col.nodes, plannedFt * M_PER_FT) };
  const zc = zeroCrossingFt(col);
  if (zc !== undefined) { marks.zeroFt = zc; marks.zeroP = pressureAtHeight(col.nodes, zc * M_PER_FT); }
  const { T2, Td2 } = col.single;
  if (T2 !== undefined && Td2 !== undefined) {
    const z = groundM + lclAglM(T2, Td2);
    marks.lclFtAmsl = z / M_PER_FT;
    marks.lclP = pressureAtHeight(col.nodes, z);
  }
  const g = col.nodes.find((n) => n.kind === 'surface');
  marks.groundP = g?.p;
  return marks;
}

/** Height (ft AMSL) of a pressure level in this column, for axis labels. */
export function heightFtAt(col: Column, p: number): number | undefined {
  const z = heightAtPressure(col.nodes, p);
  return z === undefined ? undefined : z / M_PER_FT;
}

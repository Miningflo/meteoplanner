// Icing index as published on https://www.autorouter.aero/wiki/gramet/#Icing ("the formula was developed by Ogimet").
// The formulas and the 30 / 80 class limits are taken from that page; every input the page leaves undefined is
// listed under ASSUMPTIONS below and is a choice made here, not part of the published method.
//
//   Icing index    = (layered% · layered index + convective% · convective index) / 200
//   Layered index  = 100 · (−t) · (t + 14) / 49,  t = T(°C),  valid for −14 ≤ t ≤ 0
//   Convective idx = 200 · (ρv(cloud base) − ρv(cell)) / ρv(saturated air at 20 °C) · sqrt((T − 253.15) / 20),
//                    T in K, valid for 253.15 ≤ T ≤ 273.15
//   30 … 80 = moderate, > 80 = severe  (below 30: not classified by the source)
//
// ASSUMPTIONS (not stated on the page):
//  A1  layered%     = the model's cloud cover (%) at the cell (per pressure level, interpolated like the other fields).
//  A2  convective%  = a setting, default 0: none of the models offers a convective cloud fraction (GFS does; Open-Meteo does not).
//                     With 0 the index cannot exceed 50.
//  A3  "cloud base" = the lowest row of the contiguous in-cloud rows (active cloud mode) at and below the cell.
//  A4  ρv           = water-vapour density e/(R_v·T), e = RH/100 · es_water(T), es from Magnus (Alduchov & Eskridge 1996:
//                     6.1094 hPa, 17.625, 243.04 °C), R_v = 461.5 J/(kg·K); RH from the model (over water).
//  A5  T in the square root = air temperature of the cell in K.
//  A6  the layered index is 0 outside −14…0 °C (the page gives no value there); a cell that is not in cloud has index 0.
//  A7  a negative ρv(base) − ρv(cell) (cloud base colder than the cell) is clamped to 0.
import { clamp } from './interp';

const RV = 461.5; // J/(kg·K)

/** Saturation vapour pressure over water, hPa (Magnus, Alduchov & Eskridge 1996). */
export const esWaterHpa = (tC: number): number => 6.1094 * Math.exp((17.625 * tC) / (tC + 243.04));

/** Water-vapour density, kg/m³, from T (°C) and RH over water (%). */
export function vaporDensity(tC: number, rhPct: number): number {
  const eHpa = (clamp(rhPct, 0, 100) / 100) * esWaterHpa(tC);
  return (eHpa * 100) / (RV * (tC + 273.15));
}

/** ρv of saturated air at 20 °C (the normalisation in the convective index). */
export const RHO_SAT_20C = vaporDensity(20, 100);

export function layeredIndex(tC: number): number {
  if (!(tC >= -14 && tC <= 0)) return 0;
  return (100 * -tC * (tC + 14)) / 49;
}

/** Convective index for a cell of temperature tC with the given vapour densities (kg/m³). */
export function convectiveIndex(tC: number, rhoBase: number, rhoCell: number): number {
  const tK = tC + 273.15;
  if (!(tK >= 253.15 && tK <= 273.15)) return 0;
  const diff = Math.max(0, rhoBase - rhoCell); // A7
  return ((200 * diff) / RHO_SAT_20C) * Math.sqrt((tK - 253.15) / 20);
}

export function combinedIndex(layeredPct: number, layeredIdx: number, convPct: number, convIdx: number): number {
  return (layeredPct * layeredIdx + convPct * convIdx) / 200;
}

export type IcingClass = 'none' | 'moderate' | 'severe';
export const ICING_MODERATE = 30;
export const ICING_SEVERE = 80;
export const classifyIcing = (idx: number): IcingClass => (idx > ICING_SEVERE ? 'severe' : idx >= ICING_MODERATE ? 'moderate' : 'none');

export interface IcingCell { index: number; layered: number; convective: number; layeredPct: number; convPct: number; base?: number }

export interface IcingColumnInput {
  /** per altitude row, bottom to top (NaN = below terrain / no data) */
  T: number[]; RH: number[]; cc: number[]; inCloud: boolean[];
  /** convective cover, % (setting, A2) */
  convPct: number;
}

/** Icing index for every altitude row of one column. */
export function icingColumn(c: IcingColumnInput): IcingCell[] {
  const out: IcingCell[] = [];
  for (let k = 0; k < c.T.length; k++) {
    const T = c.T[k];
    if (!Number.isFinite(T) || !c.inCloud[k]) { out.push({ index: 0, layered: 0, convective: 0, layeredPct: 0, convPct: 0 }); continue; }
    const Lp = Number.isFinite(c.cc[k]) ? c.cc[k] : 0;   // A1
    const LI = layeredIndex(T);
    let CI = 0, base = k;
    if (c.convPct > 0) {
      while (base > 0 && c.inCloud[base - 1] && Number.isFinite(c.T[base - 1])) base--; // A3
      const rhoCell = vaporDensity(T, Number.isFinite(c.RH[k]) ? c.RH[k] : 100);
      const rhoBase = vaporDensity(c.T[base], Number.isFinite(c.RH[base]) ? c.RH[base] : 100);
      CI = convectiveIndex(T, rhoBase, rhoCell);
    }
    out.push({ index: combinedIndex(Lp, LI, c.convPct, CI), layered: LI, convective: CI, layeredPct: Lp, convPct: c.convPct, base: c.convPct > 0 ? base : undefined });
  }
  return out;
}

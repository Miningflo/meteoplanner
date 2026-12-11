// Cloud rules. Two modes: model cloud cover per level, and RH-derived cloud (our own rule).
import { clamp } from './interp';

export type CloudMode = 'model' | 'rh';

export interface CloudSettings {
  mode: CloudMode;
  /** model cloud cover threshold, % (autorouter shows from 25 %, Ogimet's original from 50 %) */
  modelThreshold: number;
  /** RH threshold, % (applied to the effective RH below) */
  rhThreshold: number;
}

export const DEFAULT_CLOUD: CloudSettings = { mode: 'model', modelThreshold: 25, rhThreshold: 90 };

// Latent heat of fusion and gas constant of water vapour (standard physical constants).
const LF = 3.34e5;   // J/kg
const RV = 461.5;    // J/(kg·K)
const T_TRIPLE = 273.15;

/**
 * es_water / es_ice at temperature T (°C): Clausius–Clapeyron with constant latent heat of fusion,
 * ln(es_w/es_i) = Lf/Rv · (1/T − 1/T0).  SIMPLIFIED VERSION: the usual Magnus-over-ice coefficients
 * could not be verified from a primary source, so this is derived from physical constants only.
 * It is within ~2 % of tabulated values down to −20 °C (see tests).
 */
export function iceWaterRatio(tC: number): number {
  if (tC >= 0) return 1;
  const T = tC + T_TRIPLE;
  return Math.exp((LF / RV) * (1 / T - 1 / T_TRIPLE));
}

/** weight of the ice reference: 0 at 0 °C, 0.5 at −10 °C, 1 at −20 °C and below (transition zone 0…−20 °C) */
export const iceWeight = (tC: number): number => clamp(-tC / 20, 0, 1);

/**
 * Effective RH used for the RH-derived cloud: RH(water) blended towards RH(ice) = RHw · es_w/es_i
 * as the temperature falls from 0 to −20 °C. May exceed 100 %.
 */
export function effectiveRH(rhWater: number, tC: number): number {
  const w = iceWeight(tC);
  return rhWater * ((1 - w) + w * iceWaterRatio(tC));
}

/** Cloud fraction 0..1 for shading; 0 below the threshold, then ramps to 1 at 100 %. */
export function cloudFraction(value: number, threshold: number): number {
  if (!(value >= threshold)) return 0;
  if (threshold >= 100) return 1;
  return clamp((value - threshold) / (100 - threshold), 0, 1);
}

export interface CloudSample { frac: number; inCloud: boolean; value?: number }

export function cloudAt(s: CloudSettings, ccModel: number | undefined, rh: number | undefined, tC: number | undefined): CloudSample {
  if (s.mode === 'model') {
    if (ccModel === undefined) return { frac: 0, inCloud: false };
    const frac = cloudFraction(ccModel, s.modelThreshold);
    return { frac, inCloud: ccModel >= s.modelThreshold, value: ccModel };
  }
  if (rh === undefined || tC === undefined) return { frac: 0, inCloud: false };
  const eff = effectiveRH(rh, tC);
  return { frac: cloudFraction(eff, s.rhThreshold), inCloud: eff >= s.rhThreshold, value: eff };
}

/** "Icing possible" mask (NOT a severity): in cloud AND −15 °C ≤ T ≤ 0 °C. */
export const icingPossible = (inCloud: boolean, tC: number | undefined): boolean =>
  inCloud && tC !== undefined && tC >= -15 && tC <= 0;

/**
 * Simple convection flag from CAPE (J/kg). HEURISTIC, not validated: thresholds are placeholders
 * kept in one place so they can be tuned after comparison with real briefings.
 */
export const CAPE_TCU = 300;
export const CAPE_CB = 1000;
export function convectionFlag(cape: number | undefined): '' | 'TCU' | 'CB' {
  if (cape === undefined || !Number.isFinite(cape)) return '';
  if (cape >= CAPE_CB) return 'CB';
  if (cape >= CAPE_TCU) return 'TCU';
  return '';
}

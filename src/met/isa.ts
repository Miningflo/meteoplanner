// International Standard Atmosphere, troposphere (valid to 11 km = 36 089 ft; FL100 is far below).
// Constants: ICAO Doc 7488 / ISO 2533.
const G0 = 9.80665;       // m/s²
const R_AIR = 287.05287;  // J/(kg·K)
const LAPSE = 0.0065;     // K/m
const T0 = 288.15;        // K
export const P0_HPA = 1013.25;
const EXP = G0 / (R_AIR * LAPSE); // ≈ 5.25588
const M_PER_FT = 0.3048;

export function pressureFromAltitudeFt(ft: number): number {
  const h = ft * M_PER_FT;
  if (h < -500 || h > 11000) throw new RangeError(`ISA troposphere only: ${ft} ft`);
  return P0_HPA * Math.pow(1 - (LAPSE * h) / T0, EXP);
}

export function altitudeFtFromPressure(hPa: number): number {
  const h = (T0 / LAPSE) * (1 - Math.pow(hPa / P0_HPA, 1 / EXP));
  return h / M_PER_FT;
}

/** ISA pressure (hPa) of a flight level, e.g. flToHpa(50) for FL050. */
export const flToHpa = (fl: number): number => pressureFromAltitudeFt(fl * 100);

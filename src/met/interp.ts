// Small interpolation helpers.

export const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

/** Fraction of p between p1 and p2 measured in ln(p). */
export function lnpFraction(p: number, p1: number, p2: number): number {
  return (Math.log(p) - Math.log(p1)) / (Math.log(p2) - Math.log(p1));
}

/** Interpolate a value defined at p1 and p2 to pressure p, linear in ln(p). */
export function interpLnP(p: number, p1: number, v1: number, p2: number, v2: number): number {
  return lerp(v1, v2, lnpFraction(p, p1, p2));
}

/** Linear interpolation in time between two bracketing forecast steps. */
export function interpTime(v0: number, v1: number, f: number): number {
  return lerp(v0, v1, f);
}

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Wind (speed, direction wind blows FROM, degrees) -> east/north components. */
export function uvFromSpdDir(spd: number, dirFromDeg: number): { u: number; v: number } {
  const r = (dirFromDeg * Math.PI) / 180;
  return { u: -spd * Math.sin(r), v: -spd * Math.cos(r) };
}

export function spdDirFromUV(u: number, v: number): { spd: number; dir: number } {
  const spd = Math.hypot(u, v);
  const dir = ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;
  return { spd, dir };
}

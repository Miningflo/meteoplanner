/** Surface-based LCL estimate above ground, metres: 125 m × (T − Td). */
export function lclAglM(t2: number, td2: number): number {
  return 125 * Math.max(0, t2 - td2);
}

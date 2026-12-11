// Wind components relative to a track.

/**
 * Along-track component (positive = tailwind) and cross-track component
 * (positive = pushing the aircraft to the right of track). u east, v north (wind TOWARD).
 */
export function trackComponents(u: number, v: number, trackDeg: number): { along: number; cross: number } {
  const t = (trackDeg * Math.PI) / 180;
  return { along: u * Math.sin(t) + v * Math.cos(t), cross: u * Math.cos(t) - v * Math.sin(t) };
}

/** Head/tailwind: positive = tailwind. */
export const tailwind = (u: number, v: number, trackDeg: number): number => trackComponents(u, v, trackDeg).along;

/** Ground speed holding the track, correcting for drift: sqrt(TAS² − cross²) + along. NaN if the wind is too strong. */
export function groundSpeed(tas: number, along: number, cross: number): number {
  if (Math.abs(cross) >= tas) return NaN;
  return Math.sqrt(tas * tas - cross * cross) + along;
}

// Planned vertical profile: climb, cruise, descent from the climb/descent rates.
export interface ProfileInput {
  /** total flight time, hours */
  totalH: number;
  depElevFt: number;
  destElevFt: number;
  cruiseFt: number;
  climbFpm: number;
  descentFpm: number;
}

export interface Profile {
  altAt: (tH: number) => number;
  tocH: number;
  todH: number;
  /** highest altitude reached (below the requested cruise if the flight is too short) */
  peakFt: number;
  reachesCruise: boolean;
}

export function flightProfile(i: ProfileInput): Profile {
  const cr = i.climbFpm * 60, dr = i.descentFpm * 60; // ft/h
  const T = Math.max(i.totalH, 1e-9);
  const tClimb = Math.max(0, (i.cruiseFt - i.depElevFt) / cr);
  const tDesc = Math.max(0, (i.cruiseFt - i.destElevFt) / dr);
  if (tClimb + tDesc <= T) {
    const toc = tClimb, tod = T - tDesc;
    return {
      tocH: toc, todH: tod, peakFt: i.cruiseFt, reachesCruise: true,
      altAt: (t) => (t <= toc ? i.depElevFt + cr * t : t >= tod ? i.destElevFt + dr * (T - t) : i.cruiseFt),
    };
  }
  // Too short to reach the cruise altitude: climb straight into descent.
  const t1 = Math.min(T, Math.max(0, (i.destElevFt - i.depElevFt + dr * T) / (cr + dr)));
  const peak = i.depElevFt + cr * t1;
  return {
    tocH: t1, todH: t1, peakFt: peak, reachesCruise: false,
    altAt: (t) => (t <= t1 ? i.depElevFt + cr * t : i.destElevFt + dr * (T - t)),
  };
}

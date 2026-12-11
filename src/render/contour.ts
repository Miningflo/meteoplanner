// Contour lines through a gridded scalar field (marching squares) and polyline stitching.

/** Marching squares: line segments of `level` through a scalar field f[i][k] (i = column, k = row). */
export function isoSegments(f: number[][], level: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const nI = f.length, nK = nI ? f[0].length : 0;
  for (let i = 0; i < nI - 1; i++) {
    for (let k = 0; k < nK - 1; k++) {
      const a = f[i][k], b = f[i + 1][k], c = f[i + 1][k + 1], d = f[i][k + 1];
      if (![a, b, c, d].every(Number.isFinite)) continue;
      const pts: [number, number][] = [];
      const cross = (v1: number, v2: number) => (v1 - level) * (v2 - level) < 0 || (v1 === level) !== (v2 === level);
      const t = (v1: number, v2: number) => (level - v1) / (v2 - v1);
      if (cross(a, b)) pts.push([i + t(a, b), k]);          // bottom
      if (cross(b, c)) pts.push([i + 1, k + t(b, c)]);      // right
      if (cross(d, c)) pts.push([i + t(d, c), k + 1]);      // top
      if (cross(a, d)) pts.push([i, k + t(a, d)]);          // left
      if (pts.length === 2) out.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]);
      else if (pts.length === 4) { out.push([pts[0][0], pts[0][1], pts[3][0], pts[3][1]]); out.push([pts[1][0], pts[1][1], pts[2][0], pts[2][1]]); }
    }
  }
  return out;
}

export type FPoint = [number, number];

/**
 * Stitch the segments of one level into polylines (continuous strokes), so dash patterns run along the line
 * instead of restarting in every grid cell. Coordinates are fractional grid indices (column, row).
 */
export function isoPolylines(f: number[][], level: number): FPoint[][] {
  const segs = isoSegments(f, level);
  const key = (x: number, y: number) => `${Math.round(x * 1e7)}:${Math.round(y * 1e7)}`;
  const ends = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (const k of [key(s[0], s[1]), key(s[2], s[3])]) { const a = ends.get(k); if (a) a.push(i); else ends.set(k, [i]); }
  });
  const used = new Array<boolean>(segs.length).fill(false);
  const lines: FPoint[][] = [];
  const follow = (start: FPoint, from: number, line: FPoint[], front: boolean) => {
    let cur = start, prev = from;
    for (;;) {
      const next = (ends.get(key(cur[0], cur[1])) ?? []).find((j) => j !== prev && !used[j]);
      if (next === undefined) return;
      used[next] = true;
      const s = segs[next];
      const other: FPoint = key(s[0], s[1]) === key(cur[0], cur[1]) ? [s[2], s[3]] : [s[0], s[1]];
      if (front) line.unshift(other); else line.push(other);
      cur = other; prev = next;
    }
  };
  segs.forEach((s, i) => {
    if (used[i]) return;
    used[i] = true;
    const line: FPoint[] = [[s[0], s[1]], [s[2], s[3]]];
    follow([s[2], s[3]], i, line, false);
    follow([s[0], s[1]], i, line, true);
    lines.push(line);
  });
  return lines;
}

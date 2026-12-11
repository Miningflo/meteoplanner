// A forecast column = a stack of nodes (surface, low height levels, pressure levels).
// Every node keeps its source label so any plotted value can be traced back.
import { lerp } from './interp';

export type Field = 'T' | 'Td' | 'RH' | 'cc' | 'u' | 'v';

export interface Node {
  /** e.g. "925hPa", "2m", "80m" */
  src: string;
  kind: 'surface' | 'agl' | 'level';
  /** height AMSL, metres (geopotential height for pressure levels) */
  z: number;
  /** height above ground, metres (agl nodes; z is resolved once the ground is known) */
  aglM?: number;
  /** pressure, hPa (surface + pressure levels) */
  p?: number;
  T?: number; Td?: number; RH?: number; cc?: number;
  /** wind components toward east / north, kt */
  u?: number; v?: number;
  /** pressure-level nodes: true if the model provides the level natively (false = interpolated by the provider) */
  native?: boolean;
}

export interface Column {
  nodes: Node[];
  /** single-level values (T2, Td2, ps, cape, precip, ...) */
  single: Record<string, number | undefined>;
}

const FIELDS: Field[] = ['T', 'Td', 'RH', 'cc', 'u', 'v'];
/** single-level keys that are category codes, not quantities */
const CATEGORICAL = new Set(['code']);
const good = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x);

function blendVal(vals: (number | undefined)[], w: number[]): number | undefined {
  let s = 0;
  for (let i = 0; i < vals.length; i++) {
    if (w[i] === 0) continue;
    const v = vals[i];
    if (!good(v)) return undefined;
    s += v * w[i];
  }
  return s;
}

/** Weighted blend of structurally identical columns (same node order). Missing values stay missing. */
export function blendColumns(cols: Column[], w: number[]): Column {
  const n = cols[0].nodes.length;
  const nodes: Node[] = [];
  for (let k = 0; k < n; k++) {
    const base = cols[0].nodes[k];
    const node: Node = { src: base.src, kind: base.kind, z: blendVal(cols.map((c) => c.nodes[k].z), w) ?? NaN };
    if (base.aglM !== undefined) node.aglM = base.aglM;
    if (base.native !== undefined) node.native = base.native;
    const p = blendVal(cols.map((c) => c.nodes[k].p), w);
    if (p !== undefined && cols[0].nodes[k].p !== undefined) node.p = p;
    for (const f of FIELDS) {
      const v = blendVal(cols.map((c) => c.nodes[k][f]), w);
      if (v !== undefined) node[f] = v;
    }
    nodes.push(node);
  }
  const single: Record<string, number | undefined> = {};
  // categorical values (the WMO weather code) must not be averaged: take the value of the dominant (largest-weight) column
  const dominant = w.indexOf(Math.max(...w));
  for (const key of Object.keys(cols[0].single)) single[key] = CATEGORICAL.has(key) ? cols[dominant].single[key] : blendVal(cols.map((c) => c.single[key]), w);
  return { nodes, single };
}

/**
 * Fix the ground: the surface node and AGL nodes get their AMSL height from the terrain,
 * pressure-level nodes whose geopotential height lies below the ground are removed (terrain masking).
 */
export function applyTerrain(col: Column, groundM: number): Column {
  const nodes: Node[] = [];
  for (const n of col.nodes) {
    if (n.kind === 'surface') nodes.push({ ...n, z: groundM });
    else if (n.kind === 'agl') nodes.push({ ...n, z: groundM + (n.aglM ?? 0) });
    else if (Number.isFinite(n.z) && n.z >= groundM) nodes.push(n);
  }
  return { nodes, single: col.single };
}

export interface FieldSample {
  value: number;
  lo: Node;
  hi: Node;
  /** interpolation fraction lo -> hi */
  f: number;
  method: 'ln p' | 'z' | 'clamp';
}

const LNP_FIELDS = new Set<Field>(['T', 'Td', 'RH']);

/**
 * Value of `field` at height z (m AMSL).
 * T, Td, RH: linear in ln(p) between the bracketing nodes, with p(z) itself taken log-linear in z
 * between those nodes (so the fraction equals the z-fraction; ln p is made explicit for the record).
 * Nodes without pressure (low height levels) and the other fields (cloud cover, u, v) use the z-fraction.
 * Below the lowest node: clamped for wind and cloud when `clampBelow` is set, otherwise undefined.
 * Above the highest node: always undefined (no extrapolation).
 */
export function sampleField(nodes: Node[], z: number, field: Field, clampBelow = false): FieldSample | undefined {
  const c = nodes.filter((n) => Number.isFinite(n.z) && good(n[field])).sort((a, b) => a.z - b.z);
  if (c.length === 0) return undefined;
  if (z < c[0].z) {
    return clampBelow ? { value: c[0][field] as number, lo: c[0], hi: c[0], f: 0, method: 'clamp' } : undefined;
  }
  if (z > c[c.length - 1].z) return undefined;
  let i = 0;
  while (i < c.length - 2 && z > c[i + 1].z) i++;
  const lo = c[i], hi = c[Math.min(i + 1, c.length - 1)];
  const dz = hi.z - lo.z;
  const fz = dz > 0 ? (z - lo.z) / dz : 0;
  const lv = lo[field] as number, hv = hi[field] as number;
  if (LNP_FIELDS.has(field) && good(lo.p) && good(hi.p) && lo.p !== hi.p) {
    const lnpz = lerp(Math.log(lo.p), Math.log(hi.p), fz);
    const f = (lnpz - Math.log(lo.p)) / (Math.log(hi.p) - Math.log(lo.p));
    return { value: lerp(lv, hv, f), lo, hi, f, method: 'ln p' };
  }
  return { value: lerp(lv, hv, fz), lo, hi, f: fz, method: 'z' };
}

/** Height (m AMSL) of pressure p: z linear in ln(p) between the bracketing nodes. Undefined outside the column. */
export function heightAtPressure(nodes: Node[], p: number): number | undefined {
  const c = nodes.filter((n) => Number.isFinite(n.z) && good(n.p)).sort((a, b) => a.z - b.z);
  if (c.length < 2) return undefined;
  if (p > (c[0].p as number) || p < (c[c.length - 1].p as number)) return undefined;
  for (let i = 0; i < c.length - 1; i++) {
    const p1 = c[i].p as number, p2 = c[i + 1].p as number;
    if (p <= p1 && p >= p2) {
      if (p1 === p2) return c[i].z;
      const f = (Math.log(p) - Math.log(p1)) / (Math.log(p2) - Math.log(p1));
      return lerp(c[i].z, c[i + 1].z, f);
    }
  }
  return undefined;
}

/** Pressure (hPa) at height z (m AMSL): ln p linear in z between the bracketing nodes (inverse of heightAtPressure). */
export function pressureAtHeight(nodes: Node[], z: number): number | undefined {
  const c = nodes.filter((n) => Number.isFinite(n.z) && good(n.p)).sort((a, b) => a.z - b.z);
  if (c.length < 2 || z < c[0].z || z > c[c.length - 1].z) return undefined;
  for (let i = 0; i < c.length - 1; i++) {
    if (z >= c[i].z && z <= c[i + 1].z) {
      const dz = c[i + 1].z - c[i].z;
      const f = dz > 0 ? (z - c[i].z) / dz : 0;
      return Math.exp(lerp(Math.log(c[i].p as number), Math.log(c[i + 1].p as number), f));
    }
  }
  return undefined;
}

// The cross-section computation: 4D sampling, blending, vertical fields, FL lines.
import { FT_PER_M, M_PER_FT, type RoutePoint } from '../geo/greatcircle';
import { flightProfile } from '../geo/profile';
import type { Waypoint } from '../geo/route';
import { columnFromPoint } from '../data/columns';
import { MODELS } from '../data/models';
import type { ModelData } from '../data/openmeteo';
import { applyTerrain, blendColumns, heightAtPressure, sampleField, type Column, type FieldSample } from './column';
import { cloudAt, icingPossible, type CloudSettings } from './cloud';
import { flToHpa } from './isa';
import { lclAglM } from './lcl';
import { icingColumn, type IcingCell } from './icing';
import { solarElevationDeg, sunPhase } from './sun';
import { freezingFlag, weatherFromCode, type FreezingFlag, type Wx } from './weather';
import { checkColumn, type Issue } from './sanity';
import { groundSpeed, trackComponents } from './wind';
import { fmtLocal, fmtUtc, fmtUtcDateTime } from '../time';

export interface Aircraft { tasKt: number; climbFpm: number; descentFpm: number; ceilingFt: number }

export const FL_LINES = [30, 50, 65, 75, 85, 100];

export interface CrossSectionInput {
  waypoints: Waypoint[];
  samples: RoutePoint[];
  /** terrain height AMSL at each sample, metres (Open-Meteo 90 m DEM) */
  terrainM: number[];
  /** highest terrain within the corridor (±5 NM) at each sample, metres; defaults to terrainM */
  terrainMaxM?: number[];
  /** distance (NM) of each fetched model point along the route */
  fetchDistances: number[];
  data: ModelData;
  depMs: number;
  aircraft: Aircraft;
  cruiseFt: number;
  cloud: CloudSettings;
  yMaxFt: number;
  rowFt: number;
  /** convective cover (%) used by the icing index; default 0 (see met/icing.ts, assumption A2) */
  convectivePct?: number;
}

export class TimeRangeError extends Error {}

export interface TimeBlend { h0: number; h1: number; f: number; t0: number; t1: number }

export function timeBracket(times: number[], tMs: number): TimeBlend {
  if (tMs < times[0] || tMs > times[times.length - 1]) {
    throw new TimeRangeError(`Forecast covers ${fmtUtcDateTime(times[0])} – ${fmtUtcDateTime(times[times.length - 1])}; a point of the flight is at ${fmtUtcDateTime(tMs)}.`);
  }
  let h0 = Math.floor((tMs - times[0]) / (times[1] - times[0]));
  h0 = Math.min(h0, times.length - 2);
  const t0 = times[h0], t1 = times[h0 + 1];
  return { h0, h1: h0 + 1, f: (tMs - t0) / (t1 - t0), t0, t1 };
}

export interface HzBlend { j0: number; j1: number; w: number }

export function horizontalBlend(fetchDistances: number[], d: number): HzBlend {
  const n = fetchDistances.length;
  if (n === 1) return { j0: 0, j1: 0, w: 0 };
  let j = 0;
  while (j < n - 2 && d > fetchDistances[j + 1]) j++;
  const span = fetchDistances[j + 1] - fetchDistances[j];
  return { j0: j, j1: j + 1, w: span > 0 ? Math.min(1, Math.max(0, (d - fetchDistances[j]) / span)) : 0 };
}

export interface SampleResult {
  d: number; lat: number; lon: number; trackDeg: number; waypoint?: number;
  terrainM: number;
  /** highest terrain within ±5 NM of the track, metres */
  terrainMaxM: number;
  /** sun elevation at the sample position and ETA, degrees */
  sunElev: number;
  wx: Wx;
  fz: FreezingFlag;
  etaMs: number;
  plannedAltFt: number;
  col: Column;
  tb: TimeBlend;
  hz: HzBlend;
  invalid: boolean;
  issues: Issue[];
  /** wind at the planned altitude, kt (u east, v north) */
  windU?: number; windV?: number;
  /** tailwind positive, kt */
  tailKt?: number;
  gsKt?: number;
  t2?: number; td2?: number;
  lclAmslFt?: number;
  fzlFt?: number;
  /** vertical grid arrays, one entry per altitude row (NaN below terrain / no data) */
  T: number[]; Td: number[]; RH: number[]; cc: number[]; u: number[]; v: number[];
  cloudFrac: number[]; inCloud: boolean[]; icing: boolean[];
  /** icing index per row (autorouter / Ogimet formula, see met/icing.ts); NaN = no data */
  ice: IcingCell[];
  zeroCFt?: number;
  flFt: (number | null)[];
}

export interface CrossSection {
  modelLabel: string;
  runInitMs: number;
  depMs: number;
  arrMs: number;
  validFromMs: number;
  validToMs: number;
  totalNM: number;
  waypoints: Waypoint[];
  waypointDistances: number[];
  samples: SampleResult[];
  altitudes: number[];
  rowFt: number;
  yMaxFt: number;
  cruiseFt: number;
  peakFt: number;
  tocNM: number; todNM: number;
  path: { d: number; altFt: number }[];
  cloud: CloudSettings;
  convectivePct: number;
  issues: Issue[];
  etaIterations: number;
}

export function computeCrossSection(inp: CrossSectionInput): CrossSection {
  const { samples, data, aircraft } = inp;
  const model = MODELS[data.model];
  const n = samples.length;
  const colCache = new Map<string, Column>();
  const raw = (j: number, h: number): Column => {
    const k = `${j}|${h}`;
    let c = colCache.get(k);
    if (!c) { c = columnFromPoint(data.points[j], model, h); colCache.set(k, c); }
    return c;
  };
  const columnAt = (i: number, tMs: number): { col: Column; tb: TimeBlend; hz: HzBlend } => {
    const tb = timeBracket(data.times, tMs);
    const hz = horizontalBlend(inp.fetchDistances, samples[i].d);
    const cols = [raw(hz.j0, tb.h0), raw(hz.j1, tb.h0), raw(hz.j0, tb.h1), raw(hz.j1, tb.h1)];
    const w = [(1 - hz.w) * (1 - tb.f), hz.w * (1 - tb.f), (1 - hz.w) * tb.f, hz.w * tb.f];
    return { col: applyTerrain(blendColumns(cols, w), inp.terrainM[i]), tb, hz };
  };

  const depElevFt = (inp.waypoints[0].elevFt ?? inp.terrainM[0] * FT_PER_M);
  const destElevFt = (inp.waypoints[inp.waypoints.length - 1].elevFt ?? inp.terrainM[n - 1] * FT_PER_M);
  const cruiseFt = Math.min(inp.cruiseFt, aircraft.ceilingFt);

  // --- 4D sampling: iterate ETA <-> wind along track at the planned altitude --------------------
  let t = samples.map((s) => s.d / aircraft.tasKt); // hours, no-wind first guess
  let iterations = 0;
  for (; iterations < 4; iterations++) {
    const prof = flightProfile({ totalH: t[n - 1], depElevFt, destElevFt, cruiseFt, climbFpm: aircraft.climbFpm, descentFpm: aircraft.descentFpm });
    const next = [0];
    for (let i = 0; i < n - 1; i++) {
      const { col } = columnAt(i, inp.depMs + t[i] * 3600e3);
      const z = prof.altAt(t[i]) * M_PER_FT;
      const u = sampleField(col.nodes, z, 'u', true)?.value ?? 0, v = sampleField(col.nodes, z, 'v', true)?.value ?? 0;
      const { along, cross } = trackComponents(u, v, samples[i].trackDeg);
      const gs = groundSpeed(aircraft.tasKt, along, cross);
      if (!(gs > 20)) throw new Error(`ground speed ${Number.isFinite(gs) ? gs.toFixed(0) : 'undefined'} kt at ${samples[i].d.toFixed(0)} NM: wind too strong for this TAS`);
      next.push(next[i] + (samples[i + 1].d - samples[i].d) / gs);
    }
    const delta = Math.max(...next.map((x, i) => Math.abs(x - t[i])));
    t = next;
    if (delta < 1 / 3600) { iterations++; break; }
  }
  const totalH = t[n - 1];
  const prof = flightProfile({ totalH, depElevFt, destElevFt, cruiseFt, climbFpm: aircraft.climbFpm, descentFpm: aircraft.descentFpm });

  // --- final columns and vertical fields ---------------------------------------------------------
  const altitudes: number[] = [];
  for (let a = 0; a <= inp.yMaxFt + 1e-6; a += inp.rowFt) altitudes.push(a);
  const issues: Issue[] = [];
  const out: SampleResult[] = [];
  for (let i = 0; i < n; i++) {
    const etaMs = inp.depMs + t[i] * 3600e3;
    const { col, tb, hz } = columnAt(i, etaMs);
    const colIssues = checkColumn(col);
    const invalid = colIssues.some((x) => x.severity === 'error');
    const ground = inp.terrainM[i];
    const plannedAltFt = prof.altAt(t[i]);
    const wx = weatherFromCode(col.single.code);
    const r: SampleResult = {
      d: samples[i].d, lat: samples[i].lat, lon: samples[i].lon, trackDeg: samples[i].trackDeg, waypoint: samples[i].waypoint,
      terrainM: ground, terrainMaxM: Math.max(ground, inp.terrainMaxM?.[i] ?? ground), sunElev: solarElevationDeg(samples[i].lat, samples[i].lon, etaMs), wx, fz: freezingFlag(col, col.single.precip, wx), etaMs, plannedAltFt, col, tb, hz, invalid, issues: colIssues,
      T: [], Td: [], RH: [], cc: [], u: [], v: [], cloudFrac: [], inCloud: [], icing: [], ice: [], flFt: [],
    };
    if (!invalid) {
      const u = sampleField(col.nodes, plannedAltFt * M_PER_FT, 'u', true), v = sampleField(col.nodes, plannedAltFt * M_PER_FT, 'v', true);
      if (u && v) {
        r.windU = u.value; r.windV = v.value;
        const { along, cross } = trackComponents(u.value, v.value, samples[i].trackDeg);
        r.tailKt = along; r.gsKt = groundSpeed(aircraft.tasKt, along, cross);
      } else colIssues.push({ severity: 'warn', code: 'WIND_MISSING', message: `no wind at planned altitude ${plannedAltFt.toFixed(0)} ft` });
      r.t2 = col.single.T2; r.td2 = col.single.Td2;
      if (r.t2 !== undefined && r.td2 !== undefined) r.lclAmslFt = (ground + lclAglM(r.t2, r.td2)) * FT_PER_M;
      if (col.single.fzl !== undefined) r.fzlFt = col.single.fzl * FT_PER_M;
    }
    for (const a of altitudes) {
      const z = a * M_PER_FT;
      if (invalid || z < ground) {
        for (const arr of [r.T, r.Td, r.RH, r.cc, r.u, r.v, r.cloudFrac]) arr.push(NaN);
        r.inCloud.push(false); r.icing.push(false);
        continue;
      }
      const g = (f: 'T' | 'Td' | 'RH' | 'cc' | 'u' | 'v', clamp = false): number | undefined => sampleField(col.nodes, z, f, clamp)?.value;
      const T = g('T'), Td = g('Td'), RH = g('RH'), cc = g('cc', true);
      r.T.push(T ?? NaN); r.Td.push(Td ?? NaN); r.RH.push(RH ?? NaN); r.cc.push(cc ?? NaN);
      r.u.push(g('u', true) ?? NaN); r.v.push(g('v', true) ?? NaN);
      const c = cloudAt(inp.cloud, cc, RH, T);
      r.cloudFrac.push(c.frac); r.inCloud.push(c.inCloud); r.icing.push(icingPossible(c.inCloud, T));
    }
    r.ice = icingColumn({ T: r.T, RH: r.RH, cc: r.cc, inCloud: r.inCloud, convPct: inp.convectivePct ?? 0 });
    // 0 °C height from the column (lowest crossing above ground), for comparison with the model's freezing level
    if (!invalid) r.zeroCFt = zeroCrossingFt(col);
    r.flFt = FL_LINES.map((fl) => {
      if (invalid) return null;
      const z = heightAtPressure(col.nodes, flToHpa(fl));
      return z === undefined ? null : z * FT_PER_M;
    });
    out.push(r);
    issues.push(...colIssues.map((x) => ({ ...x, message: `${x.message} (at ${samples[i].d.toFixed(0)} NM)` })));
  }

  // path with TOC / TOD
  const dAt = (tH: number): number => {
    if (tH <= t[0]) return samples[0].d;
    for (let i = 0; i < n - 1; i++) if (tH <= t[i + 1]) return samples[i].d + ((tH - t[i]) / (t[i + 1] - t[i])) * (samples[i + 1].d - samples[i].d);
    return samples[n - 1].d;
  };
  const tocNM = dAt(prof.tocH), todNM = dAt(prof.todH);
  const path = [{ d: 0, altFt: prof.altAt(0) }];
  const marks = [{ d: tocNM, altFt: prof.altAt(prof.tocH) }, { d: todNM, altFt: prof.altAt(prof.todH) }];
  for (const s of out) path.push({ d: s.d, altFt: s.plannedAltFt });
  path.push(...marks);
  path.sort((a, b) => a.d - b.d);

  let vf = Infinity, vt = -Infinity;
  for (const s of out) { vf = Math.min(vf, s.tb.t0); vt = Math.max(vt, s.tb.t1); }
  return {
    modelLabel: model.label, runInitMs: data.runInitMs, depMs: inp.depMs, arrMs: inp.depMs + totalH * 3600e3,
    validFromMs: vf, validToMs: vt, totalNM: samples[n - 1].d,
    waypoints: inp.waypoints, waypointDistances: samples.filter((s) => s.waypoint !== undefined).map((s) => s.d),
    samples: out, altitudes, rowFt: inp.rowFt, yMaxFt: inp.yMaxFt, cruiseFt, peakFt: prof.peakFt,
    tocNM, todNM, path, cloud: inp.cloud, convectivePct: inp.convectivePct ?? 0, issues, etaIterations: iterations,
  };
}

/** Lowest height (ft AMSL) where T crosses 0 °C going up, from the column nodes. */
export function zeroCrossingFt(col: Column): number | undefined {
  const c = col.nodes.filter((n) => n.T !== undefined && Number.isFinite(n.z)).sort((a, b) => a.z - b.z);
  for (let i = 0; i < c.length - 1; i++) {
    const a = c[i].T as number, b = c[i + 1].T as number;
    if ((a > 0 && b <= 0) || (a >= 0 && b < 0)) return (c[i].z + ((0 - a) / (b - a)) * (c[i + 1].z - c[i].z)) * FT_PER_M;
  }
  return undefined;
}

// ----- hover read-out -----------------------------------------------------------------------------

const fx = (x: number | undefined, d = 1) => (x === undefined || !Number.isFinite(x) ? '–' : x.toFixed(d));

function fieldLine(label: string, unit: string, s: FieldSample | undefined, d = 1): string {
  if (!s) return `${label}: no data at this height`;
  return `${label}: ${fx(s.value, d)} ${unit}  ⟵ ${s.method === 'clamp' ? `clamped to ${s.lo.src}` : `${s.lo.src}${s.lo.native === false ? ' (interp.)' : ''} ↔ ${s.hi.src}${s.hi.native === false ? ' (interp.)' : ''}, f=${s.f.toFixed(2)} [${s.method}]`}`;
}

export function describeAt(cs: CrossSection, i: number, altFt: number): string[] {
  const s = cs.samples[i];
  const z = altFt * M_PER_FT;
  const lines: string[] = [];
  lines.push(`${cs.modelLabel} · run ${fmtUtcDateTime(cs.runInitMs)}`);
  lines.push(`${s.d.toFixed(1)} NM · ${s.lat.toFixed(3)}°N ${s.lon.toFixed(3)}°E · track ${s.trackDeg.toFixed(0)}°`);
  lines.push(`ETA ${fmtUtc(s.etaMs)} (${fmtLocal(s.etaMs)} LT) · valid ${fmtUtc(s.tb.t0)}×${(1 - s.tb.f).toFixed(2)} + ${fmtUtc(s.tb.t1)}×${s.tb.f.toFixed(2)}`);
  lines.push(`Horizontal: model point #${s.hz.j0 + 1}×${(1 - s.hz.w).toFixed(2)} + #${s.hz.j1 + 1}×${s.hz.w.toFixed(2)}`);
  lines.push(`Height ${altFt.toFixed(0)} ft AMSL (${z.toFixed(0)} m) · terrain ${(s.terrainM * FT_PER_M).toFixed(0)} ft, highest within 5 NM ${(s.terrainMaxM * FT_PER_M).toFixed(0)} ft`);
  lines.push(`Sun ${s.sunElev.toFixed(1)}° → ${{ day: 'day', civil: 'civil twilight', night: 'night' }[sunPhase(s.sunElev)]}`);
  if (s.invalid) { lines.push('Column failed sanity checks — not plotted.'); return lines; }
  if (z < s.terrainM) { lines.push('Below terrain.'); return lines; }
  const nodes = s.col.nodes;
  lines.push(fieldLine('T', '°C', sampleField(nodes, z, 'T')));
  lines.push(fieldLine('Td', '°C', sampleField(nodes, z, 'Td')));
  lines.push(fieldLine('RH', '%', sampleField(nodes, z, 'RH'), 0));
  const ccS = sampleField(nodes, z, 'cc', true);
  lines.push(fieldLine('Model cloud cover', '%', ccS, 0));
  const u = sampleField(nodes, z, 'u', true), v = sampleField(nodes, z, 'v', true);
  if (u && v) {
    const spd = Math.hypot(u.value, v.value), dir = ((Math.atan2(-u.value, -v.value) * 180) / Math.PI + 360) % 360;
    lines.push(`Wind: ${dir.toFixed(0).padStart(3, '0')}° / ${spd.toFixed(0)} kt  ⟵ ${u.lo.src} ↔ ${u.hi.src}, f=${u.f.toFixed(2)} [u,v components]`);
  } else lines.push('Wind: no data at this height');
  const k = Math.round(altFt / cs.rowFt);
  if (k >= 0 && k < cs.altitudes.length) {
    const c = cloudAt(cs.cloud, s.cc[k], s.RH[k], s.T[k]);
    const ic = s.ice[k];
    if (ic && ic.index >= 30) lines.push(`Icing index (autorouter/Ogimet formula): ${ic.index.toFixed(0)} = (${ic.layeredPct.toFixed(0)} % × layered ${ic.layered.toFixed(0)} + ${ic.convPct.toFixed(0)} % × convective ${ic.convective.toFixed(0)}) / 200 → ${ic.index > 80 ? 'SEVERE' : 'moderate'}`);
    else if (ic) lines.push(`Icing index: ${ic.index.toFixed(0)} (below 30: not classified)`);
    lines.push(`Cloud (${cs.cloud.mode === 'model' ? `model ≥${cs.cloud.modelThreshold} %` : `RH-derived, eff. RH ≥${cs.cloud.rhThreshold} %`}): ${c.inCloud ? 'IN CLOUD' : 'clear'}${c.value !== undefined ? ` (${c.value.toFixed(0)} %)` : ''}${s.icing[k] ? ' · icing possible (cloud, −15…0 °C)' : ''}`);
  }
  lines.push(`Surface: T ${fx(s.t2)} °C, Td ${fx(s.td2)} °C · LCL ≈ ${s.lclAmslFt === undefined ? '–' : s.lclAmslFt.toFixed(0)} ft AMSL`);
  lines.push(`0 °C: column ${s.zeroCFt === undefined ? '–' : s.zeroCFt.toFixed(0)} ft${s.zeroCFt === undefined ? '' : ` (${(s.zeroCFt - s.terrainM * FT_PER_M).toFixed(0)} ft above terrain, ${(s.zeroCFt - s.terrainMaxM * FT_PER_M).toFixed(0)} ft above the highest terrain within 5 NM)`} · model freezing level ${s.fzlFt === undefined ? 'n/a' : s.fzlFt.toFixed(0)} ft`);
  lines.push(`Planned: ${s.plannedAltFt.toFixed(0)} ft · ${s.tailKt === undefined ? '–' : (s.tailKt >= 0 ? 'tailwind ' : 'headwind ') + Math.abs(s.tailKt).toFixed(0)} kt · GS ${fx(s.gsKt, 0)} kt`);
  lines.push(`Precip ${fx(s.col.single.precip)} mm/h · ${s.wx.label || 'no significant weather'} · CAPE ${fx(s.col.single.cape, 0)} J/kg${s.fz === 'model' ? ' · FREEZING PRECIPITATION in the model weather code' : s.fz === 'risk' ? ' · FZRA risk: precipitation with a warm layer above sub-zero air' : ''}`);
  return lines;
}

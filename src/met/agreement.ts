// Model agreement: the same route summary (cloud base, freezing level, wind at cruise altitude) from several models.
import { FT_PER_M, M_PER_FT } from '../geo/greatcircle';
import type { ModelId } from '../data/models';
import { sampleField } from './column';
import type { CrossSection } from './crosssection';
import { trackComponents } from './wind';

export interface AgreementSeries {
  model: ModelId;
  label: string;
  runInitMs: number;
  depMs: number;
  arrMs: number;
  /** distance of each sample from departure, NM */
  d: number[];
  /** lowest cloud (active cloud mode) above the ground, ft AMSL; null = no cloud up to the chart top or no data */
  cloudBaseFt: (number | null)[];
  /** 0 °C height derived from the column, ft AMSL */
  freezingFt: (number | null)[];
  /** wind speed at the cruise altitude, kt */
  windKt: (number | null)[];
  /** along-track component at the cruise altitude, kt (+ = tailwind) */
  tailKt: (number | null)[];
  terrainFt: number[];
  /** temperature at the cruise / reference altitude, °C */
  tempC: (number | null)[];
  /** x axis: NM along a route, or hours after the start in time mode (one airport) */
  xUnit: 'NM' | 'h';
  /** highest height the model has data for in every column, ft AMSL (above this the model says nothing) */
  topDataFt: number;
  cloudMode: string;
}

export function summarizeForAgreement(cs: CrossSection, model: ModelId): AgreementSeries {
  const z = cs.cruiseFt * M_PER_FT;
  const S = cs.samples;
  const cloudBaseFt = S.map((s) => { const k = s.inCloud.findIndex((c) => c); return k < 0 ? null : cs.altitudes[k]; });
  const freezingFt = S.map((s) => (s.invalid || s.zeroCFt === undefined ? null : s.zeroCFt));
  const windKt: (number | null)[] = [], tailKt: (number | null)[] = [], tempC: (number | null)[] = [];
  const timeMode = cs.mode === 'time';
  for (const s of S) {
    tempC.push(s.invalid ? null : sampleField(s.col.nodes, z, 'T')?.value ?? null);
    const u = s.invalid ? undefined : sampleField(s.col.nodes, z, 'u', true), v = s.invalid ? undefined : sampleField(s.col.nodes, z, 'v', true);
    if (!u || !v) { windKt.push(null); tailKt.push(null); continue; }
    windKt.push(Math.hypot(u.value, v.value));
    tailKt.push(timeMode ? null : trackComponents(u.value, v.value, s.trackDeg).along);
  }
  const tops = S.map((s) => Math.max(...s.col.nodes.filter((n) => Number.isFinite(n.z)).map((n) => n.z)) * FT_PER_M);
  return {
    model, label: cs.modelLabel, runInitMs: cs.runInitMs, depMs: cs.depMs, arrMs: cs.arrMs,
    d: S.map((s) => s.d), cloudBaseFt, freezingFt, windKt, tailKt, tempC, xUnit: timeMode ? 'h' : 'NM', terrainFt: S.map((s) => s.terrainM * FT_PER_M),
    topDataFt: Math.min(...tops),
    cloudMode: cs.cloud.mode === 'model' ? `model cover ≥ ${cs.cloud.modelThreshold} %` : `RH-derived (eff. RH ≥ ${cs.cloud.rhThreshold} %)`,
  };
}

export interface Spread { perSample: (number | null)[]; mean: number | null; max: number | null; samples: number }

/** Spread (max − min) across models at every sample, ignoring models without a value; needs at least two. */
export function spreadOf(series: (number | null)[][]): Spread {
  const n = Math.max(0, ...series.map((s) => s.length));
  const per: (number | null)[] = [];
  for (let i = 0; i < n; i++) {
    const v = series.map((s) => s[i]).filter((x): x is number => x !== null && x !== undefined);
    per.push(v.length >= 2 ? Math.max(...v) - Math.min(...v) : null);
  }
  const ok = per.filter((x): x is number => x !== null);
  return { perSample: per, mean: ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null, max: ok.length ? Math.max(...ok) : null, samples: ok.length };
}

/** Number of samples where one model has cloud and another has none (both with data below the cloud). */
export function cloudPresenceDisagreement(series: AgreementSeries[]): { disagree: number; samples: number } {
  const n = Math.max(0, ...series.map((s) => s.d.length));
  let disagree = 0, samples = 0;
  for (let i = 0; i < n; i++) {
    const v = series.map((s) => s.cloudBaseFt[i]);
    if (v.length < 2) continue;
    samples++;
    if (v.some((x) => x === null) && v.some((x) => x !== null)) disagree++;
  }
  return { disagree, samples };
}

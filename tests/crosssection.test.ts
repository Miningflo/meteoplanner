import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { cumulativeNM, sampleRoute } from '../src/geo/greatcircle';
import { parseRoute } from '../src/geo/route';
import { DEFAULT_CLOUD } from '../src/met/cloud';
import { computeCrossSection, describeAt, horizontalBlend, timeBracket, TimeRangeError, type CrossSectionInput } from '../src/met/crosssection';
import { synthData } from './helpers';
import type { ModelData } from '../src/data/openmeteo';

const AC = { tasKt: 100, climbFpm: 650, descentFpm: 500, ceilingFt: 13000 };

function setup(data: ModelData, route = 'EBZW EBAW', depOffsetH = 1, terrain = 0): CrossSectionInput {
  const wps = parseRoute(route);
  const total = cumulativeNM(wps).at(-1)!;
  const n = Math.max(1, Math.ceil(total / (10 / 1.852)));
  const fd = Array.from({ length: n + 1 }, (_, k) => (total * k) / n);
  const samples = sampleRoute(wps, 5 / 1.852);
  return { waypoints: wps, samples, terrainM: samples.map(() => terrain), fetchDistances: fd, data: { ...data, points: fd.map((_, k) => data.points[k % data.points.length]) }, depMs: data.times[0] + depOffsetH * 3600e3, aircraft: AC, cruiseFt: 3500, cloud: DEFAULT_CLOUD, yMaxFt: 12000, rowFt: 250 };
}

describe('time and horizontal blending', () => {
  const times = [0, 3600e3, 7200e3];
  it('brackets and interpolates in time', () => {
    const a = timeBracket(times, 1800e3);
    expect([a.h0, a.h1]).toEqual([0, 1]); expect(a.f).toBeCloseTo(0.5, 12);
    const b = timeBracket(times, 5400e3);
    expect([b.h0, b.h1]).toEqual([1, 2]); expect(b.f).toBeCloseTo(0.5, 12);
    expect(timeBracket(times, 7200e3).h1).toBe(2);
  });
  it('refuses times outside the forecast instead of extrapolating', () => {
    expect(() => timeBracket(times, 8000e3)).toThrow(TimeRangeError);
    expect(() => timeBracket(times, -1)).toThrow(TimeRangeError);
  });
  it('horizontal weights follow distance', () => {
    const h = horizontalBlend([0, 10, 20], 15);
    expect(h).toEqual({ j0: 1, j1: 2, w: 0.5 });
    expect(horizontalBlend([0, 10, 20], 0)).toEqual({ j0: 0, j1: 1, w: 0 });
    expect(horizontalBlend([0, 10, 20], 20)).toEqual({ j0: 1, j1: 2, w: 1 });
  });
});

describe('ETA / wind iteration', () => {
  it('no wind: time = distance / TAS (+ converges immediately)', () => {
    const inp = setup(synthData({ windKt: 0 }));
    const cs = computeCrossSection(inp);
    expect((cs.arrMs - cs.depMs) / 3600e3).toBeCloseTo(cs.totalNM / 100, 6);
  });
  it('uniform 20 kt westerly: tailwind component follows the track and the ETA is self-consistent', () => {
    // wind from 270 (west): EBZW -> EBAW is heading ~ 300°, so the wind is mostly a headwind component
    const inp = setup(synthData({ windKt: 20, windFromDeg: 270 }));
    const cs = computeCrossSection(inp);
    const gs = cs.samples.slice(0, -1).map((s) => s.gsKt!);
    const t = (cs.arrMs - cs.depMs) / 3600e3;
    // time must equal the sum of segment distances over each segment's ground speed (consistency of the iteration)
    let sum = 0;
    for (let i = 0; i < cs.samples.length - 1; i++) sum += (cs.samples[i + 1].d - cs.samples[i].d) / cs.samples[i].gsKt!;
    expect(t).toBeCloseTo(sum, 3);
    expect(gs.every((g) => g > 80 && g < 120)).toBe(true);
    // wind from the west (270°): tailwind component = 20 kt × sin(track) (positive when flying east)
    for (const s of cs.samples.slice(0, -1)) expect(s.tailKt!).toBeCloseTo(20 * Math.sin((s.trackDeg * Math.PI) / 180), 1);
  });
  it('exact analytic case: due-east leg, wind from the west 20 kt -> GS 120 kt', () => {
    const wps = [{ name: 'A', lat: 51, lon: 5 }, { name: 'B', lat: 51, lon: 6 }];
    const total = cumulativeNM(wps).at(-1)!;
    const samples = sampleRoute(wps, 5);
    const data = synthData({ windKt: 20, windFromDeg: 270, nPoints: 2 });
    const cs = computeCrossSection({ waypoints: wps, samples, terrainM: samples.map(() => 0), fetchDistances: [0, total], data, depMs: data.times[0] + 3600e3, aircraft: AC, cruiseFt: 3500, cloud: DEFAULT_CLOUD, yMaxFt: 12000, rowFt: 250 });
    // track at the start is ~ 90° (great circle bends slightly): tailwind ≈ 20 kt, GS ≈ 120 kt
    expect(cs.samples[2].tailKt!).toBeGreaterThan(19.5);
    expect(cs.samples[2].gsKt!).toBeGreaterThan(119.5);
    expect((cs.arrMs - cs.depMs) / 3600e3).toBeCloseTo(total / 120, 2);
  });
  it('interpolates the wind linearly in time between forecast hours', () => {
    const wps = [{ name: 'A', lat: 51, lon: 5 }, { name: 'B', lat: 51, lon: 5.5 }];
    const total = cumulativeNM(wps).at(-1)!;
    const samples = sampleRoute(wps, 5);
    const data = synthData({ windKt: (h) => (h === 1 ? 0 : h === 2 ? 20 : 0), windFromDeg: 270, nPoints: 2 });
    const cs = computeCrossSection({ waypoints: wps, samples, terrainM: samples.map(() => 0), fetchDistances: [0, total], data, depMs: data.times[0] + 1.5 * 3600e3, aircraft: AC, cruiseFt: 3500, cloud: DEFAULT_CLOUD, yMaxFt: 12000, rowFt: 250 });
    expect(cs.samples[0].tailKt!).toBeCloseTo(10, 0); // halfway between 0 and 20 kt
    expect(cs.samples[0].tb.f).toBeCloseTo(0.5, 6);
  });
  it('throws a clear error when the flight leaves the forecast window', () => {
    const data = synthData({ windKt: 0, hours: 3 });
    expect(() => computeCrossSection(setup(data, 'EBZW EBAW', 2.9))).toThrow(TimeRangeError);
  });
});

describe('cross-section fields', () => {
  it('ISA atmosphere: FL lines sit at their nominal altitude and 0 °C at 7571 ft', () => {
    const cs = computeCrossSection(setup(synthData({ windKt: 0 })));
    const s = cs.samples[2];
    // in an ISA atmosphere the FL lines (pressure altitude) are at the same geometric height
    // (z is interpolated linearly in ln p between 800 and 700 hPa, which costs ~10 ft at FL075: that is the resolution limit)
    [3000, 5000, 6500, 7500, 8500, 10000].forEach((ft, k) => expect(Math.abs(s.flFt[k]! - ft)).toBeLessThan(15));
    // surface 15 °C, lapse 6.5 K/km: 0 °C at 2307.7 m = 7571 ft
    expect(Math.abs(s.zeroCFt! - 7571)).toBeLessThan(15);
  });
  it('masks the grid below terrain and never interpolates across it', () => {
    const inp = setup(synthData({ windKt: 0 }));
    inp.terrainM = inp.samples.map(() => 600); // 1969 ft
    const cs = computeCrossSection(inp);
    const s = cs.samples[1];
    expect(s.T[cs.altitudes.indexOf(1500)]).toBeNaN();
    expect(s.T[cs.altitudes.indexOf(2250)]).not.toBeNaN();
    expect(s.col.nodes.every((n) => n.kind !== 'level' || n.z >= 600)).toBe(true);
  });
  it('LCL marker from 2 m T/Td', () => {
    const cs = computeCrossSection(setup(synthData({ windKt: 0 })));
    expect(cs.samples[0].lclAmslFt!).toBeCloseTo(625 / 0.3048, 3);
  });
  it('hover read-out names model, run, valid times and bracketing levels', () => {
    const cs = computeCrossSection(setup(synthData({ windKt: 0 })));
    const txt = describeAt(cs, 2, 3000).join('\n');
    expect(txt).toMatch(/ICON-D2/); expect(txt).toMatch(/run 2026-12-11 12:00Z/);
    expect(txt).toMatch(/925hPa|900hPa/); expect(txt).toMatch(/interp\./);
  });
});

describe('golden: saved Open-Meteo ICON-D2 response -> cross-section data', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/icon-d2-ebzw-ebaw.json', import.meta.url), 'utf8')) as { fetchD: number[]; data: ModelData; terrain: number[] };
  const wps = parseRoute('EBZW EBAW');
  const samples = sampleRoute(wps, 5 / 1.852);
  const base: CrossSectionInput = { waypoints: wps, samples, terrainM: fx.terrain, fetchDistances: fx.fetchD, data: fx.data, depMs: fx.data.times[2], aircraft: AC, cruiseFt: 3500, cloud: DEFAULT_CLOUD, yMaxFt: 12000, rowFt: 250 };
  const r1 = (x: number | null | undefined) => (x === undefined || x === null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
  const summary = (cs: ReturnType<typeof computeCrossSection>) => ({
    run: new Date(cs.runInitMs).toISOString(), dep: new Date(cs.depMs).toISOString(), arr: new Date(cs.arrMs).toISOString(), iterations: cs.etaIterations,
    tocNM: r1(cs.tocNM), todNM: r1(cs.todNM), issues: cs.issues.length,
    samples: cs.samples.map((s) => ({
      d: r1(s.d), eta: new Date(s.etaMs).toISOString().slice(11, 16), alt: r1(s.plannedAltFt), tail: r1(s.tailKt), gs: r1(s.gsKt),
      lcl: r1(s.lclAmslFt), zeroC: r1(s.zeroCFt), fzl: r1(s.fzlFt), terrain: r1(s.terrainM), fl: s.flFt.map(r1),
      T: [0, 4, 8, 12, 20, 32].map((k) => r1(s.T[k])), cc: [0, 4, 8, 12, 20, 32].map((k) => r1(s.cc[k])), cloud: [0, 4, 8, 12, 20, 32].map((k) => r1(s.cloudFrac[k])),
    })),
  });
  it('matches the stored snapshot (model cloud)', () => { expect(summary(computeCrossSection(base))).toMatchSnapshot(); });
  it('matches the stored snapshot (RH-derived cloud)', () => {
    expect(summary(computeCrossSection({ ...base, cloud: { ...DEFAULT_CLOUD, mode: 'rh' } }))).toMatchSnapshot();
  });
  it('real data passes the sanity checks and the 0 °C height agrees with the model freezing level', () => {
    const cs = computeCrossSection(base);
    expect(cs.issues.filter((i) => i.severity === 'error')).toEqual([]);
    for (const s of cs.samples) if (s.zeroCFt !== undefined && s.fzlFt !== undefined) expect(Math.abs(s.zeroCFt - s.fzlFt)).toBeLessThan(900);
  });
  it('fixture points to the real run it came from', () => { expect(new Date(fx.data.runInitMs).toISOString()).toMatch(/^2026-12-11T15:00/); });
});

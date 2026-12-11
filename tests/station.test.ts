import { describe, expect, it } from 'vitest';
import { computeTimeSection, describeAt, TimeRangeError, type TimeSectionInput } from '../src/met/crosssection';
import { summarizeForAgreement } from '../src/met/agreement';
import { windTempTable } from '../src/met/tables';
import { DEFAULT_CLOUD } from '../src/met/cloud';
import { parseRoute } from '../src/geo/route';
import { synthData } from './helpers';
import type { ModelData } from '../src/data/openmeteo';

const HOUR = 3600e3;
const point = parseRoute('EBZW')[0];

function input(data: ModelData, over: Partial<TimeSectionInput> = {}): TimeSectionInput {
  return { point, terrainM: 0, data, startMs: data.times[2], spanH: 24, refAltFt: 3500, cloud: DEFAULT_CLOUD, yMaxFt: 12000, rowFt: 250, ...over };
}

describe('time section structure', () => {
  const data = synthData({ nPoints: 1, hours: 48, windKt: 0 });
  const cs = computeTimeSection(input(data));
  it('one column per hour: d in hours, times increasing, mode "time"', () => {
    expect(cs.mode).toBe('time');
    expect(cs.samples.length).toBe(25);
    expect(cs.samples.map((s) => s.d)).toEqual(Array.from({ length: 25 }, (_, k) => k));
    cs.samples.forEach((s, k) => expect(s.etaMs).toBe(data.times[2] + k * HOUR));
    expect(cs.totalNM).toBe(24);                          // the "distance" axis is the span in hours
    expect(cs.waypoints).toEqual([point]); expect(cs.path).toEqual([]);
    expect(cs.arrMs - cs.depMs).toBe(24 * HOUR);
  });
  it('every column is at the same place with the same terrain', () => {
    expect(new Set(cs.samples.map((s) => `${s.lat},${s.lon},${s.terrainM}`)).size).toBe(1);
  });
  it('vertical fields follow the (ISA) atmosphere: 0 °C at 7571 ft, FL050 at 5000 ft, LCL from 2 m values', () => {
    const s = cs.samples[5];
    expect(Math.abs(s.zeroCFt! - 7571)).toBeLessThan(15);
    expect(Math.abs(s.flFt[1]! - 5000)).toBeLessThan(15);
    expect(s.lclAmslFt!).toBeCloseTo(625 / 0.3048, 3);
  });
});

describe('time interpolation and evolution', () => {
  it('wind is interpolated linearly between forecast hours (half-way between 0 and 20 kt = 10 kt)', () => {
    const data = synthData({ nPoints: 1, hours: 24, windKt: (h) => (h === 4 ? 20 : 0), windFromDeg: 270 });
    const cs = computeTimeSection(input(data, { startMs: data.times[3] + 0.5 * HOUR, spanH: 3 }));
    const s0 = cs.samples[0];
    expect(s0.tb.f).toBeCloseTo(0.5, 9);
    expect(Math.hypot(s0.windU!, s0.windV!)).toBeCloseTo(10, 6);
    expect(s0.windU!).toBeCloseTo(10, 6);                  // from the west: blowing toward east
    expect(s0.wind10Kt!).toBeCloseTo(10, 6);               // 10 m wind follows the same blend
    expect(Math.round(s0.wind10Dir!)).toBe(270);
  });
  it('cloud that the model brings in at hour 6 appears in the section at hour 6 and not before', () => {
    const d = synthData({ nPoints: 1, hours: 24, windKt: 0 });
    for (const k of Object.keys(d.points[0].hourly)) if (/^cloud_cover_(925|900)hPa$/.test(k)) d.points[0].hourly[k] = d.points[0].hourly[k].map((_, h) => (h >= 6 ? 100 : 0));
    const cs = computeTimeSection(input(d, { startMs: d.times[0], spanH: 10 }));
    const row = cs.altitudes.indexOf(2750);               // between 925 (2500 ft) and 900 hPa (3240 ft)
    expect(cs.samples[4].inCloud[row]).toBe(false);
    expect(cs.samples[6].inCloud[row]).toBe(true);
    expect(cs.samples[8].cloudFrac[row]).toBeGreaterThan(0.9);
  });
});

describe('window handling', () => {
  const data = synthData({ nPoints: 1, hours: 10, windKt: 0 });
  it('a span longer than the forecast is clipped to the forecast, never extrapolated', () => {
    const cs = computeTimeSection(input(data, { startMs: data.times[0], spanH: 48 }));
    expect(cs.totalNM).toBe(9);
    expect(cs.samples[cs.samples.length - 1].etaMs).toBe(data.times[9]);
  });
  it('a start before the run is moved to the first forecast hour', () => {
    const cs = computeTimeSection(input(data, { startMs: data.times[0] - 5 * HOUR, spanH: 6 }));
    expect(cs.depMs).toBe(data.times[0]);
  });
  it('a start with less than an hour of forecast left is an error with a clear message', () => {
    expect(() => computeTimeSection(input(data, { startMs: data.times[9] - 0.5 * HOUR }))).toThrow(TimeRangeError);
    expect(() => computeTimeSection(input(data, { startMs: data.times[9] + 5 * HOUR }))).toThrow(/Forecast covers/);
  });
});

describe('panels in time mode', () => {
  const data = synthData({ nPoints: 1, hours: 48, windKt: 12, windFromDeg: 300 });
  const cs = computeTimeSection(input(data, { terrainM: 0 }));
  it('wind/temperature table: one row every 3 hours, labelled with the time', () => {
    const rows = windTempTable(cs);
    expect(rows.length).toBe(9);                          // 0, 3, … 24 h
    expect(rows[0].label).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}Z$/);
    expect(rows[1].etaMs - rows[0].etaMs).toBe(3 * HOUR);
    expect(rows[0].cells[0].dirDeg).toBeCloseTo(300, 3); expect(rows[0].cells[0].spdKt).toBeCloseTo(12, 3);
  });
  it('model agreement summary uses hours on the x axis and temperature instead of along-track wind', () => {
    const a = summarizeForAgreement(cs, 'icon_d2');
    expect(a.xUnit).toBe('h'); expect(a.d[a.d.length - 1]).toBe(24);
    expect(a.tailKt.every((x) => x === null)).toBe(true);
    expect(a.tempC[3]).toBeCloseTo(15 - 0.0065 * 3500 * 0.3048, 1);
    expect(a.windKt[3]).toBeCloseTo(12, 6);
  });
  it('hover read-out talks about time, not ETA or track', () => {
    const t = describeAt(cs, 4, 3000).join('\n');
    expect(t).toMatch(/after the start/); expect(t).toMatch(/Time \d{2}:\d{2}Z/); expect(t).toMatch(/10 m wind/);
    expect(t).not.toMatch(/Planned:|Horizontal:|track/);
  });
});


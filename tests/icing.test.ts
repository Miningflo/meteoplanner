import { describe, expect, it } from 'vitest';
import { classifyIcing, combinedIndex, convectiveIndex, esWaterHpa, icingColumn, layeredIndex, RHO_SAT_20C, vaporDensity } from '../src/met/icing';
import { computeCrossSection } from '../src/met/crosssection';
import { makeCrossSection, synthData } from './helpers';

describe('layered index = 100 · (−t) · (t + 14) / 49, valid −14 ≤ t ≤ 0 (autorouter GRAMET wiki)', () => {
  it('hand-worked values', () => {
    expect(layeredIndex(-7)).toBeCloseTo(100, 12);          // 100·7·7/49: the maximum
    expect(layeredIndex(-10.5)).toBeCloseTo(75, 12);        // 100·10.5·3.5/49
    expect(layeredIndex(-3)).toBeCloseTo((100 * 3 * 11) / 49, 12); // 67.35
    expect(layeredIndex(0)).toBeCloseTo(0, 12);
    expect(layeredIndex(-14)).toBeCloseTo(0, 12);
  });
  it('is symmetric about −7 °C and zero outside the valid range (assumption A6)', () => {
    expect(layeredIndex(-4)).toBeCloseTo(layeredIndex(-10), 12);
    expect(layeredIndex(-14.5)).toBe(0); expect(layeredIndex(-20)).toBe(0); expect(layeredIndex(1)).toBe(0);
  });
});

describe('vapour density', () => {
  it('Magnus over water (Alduchov & Eskridge 1996 constants)', () => {
    expect(esWaterHpa(20)).toBeCloseTo(23.37, 1);  // tabulated 23.39 hPa
    expect(esWaterHpa(0)).toBeCloseTo(6.1094, 9);
  });
  it('saturated air at 20 °C holds about 17.3 g/m³', () => {
    expect(RHO_SAT_20C * 1000).toBeCloseTo(17.25, 1);
  });
  it('scales with RH', () => { expect(vaporDensity(5, 50)).toBeCloseTo(vaporDensity(5, 100) / 2, 12); });
});

describe('convective index = 200 · (ρ_base − ρ_cell) / ρ_sat(20 °C) · sqrt((T − 253.15) / 20)', () => {
  it('worked example: cloud base +2 °C, cell −5 °C, both saturated', () => {
    // independent hand calculation (e = 6.1094·exp(17.625 t / (t + 243.04)) hPa, ρ = e·100 / (461.5·T))
    const rho = (t: number) => (6.1094 * Math.exp((17.625 * t) / (t + 243.04)) * 100) / (461.5 * (t + 273.15));
    const expected = ((200 * (rho(2) - rho(-5))) / rho(20)) * Math.sqrt((268.15 - 253.15) / 20);
    expect(expected).toBeGreaterThan(21); expect(expected).toBeLessThan(22.5); // ≈ 21.5
    expect(convectiveIndex(-5, vaporDensity(2, 100), vaporDensity(-5, 100))).toBeCloseTo(expected, 9);
  });
  it('zero outside −20…0 °C, never negative, grows with the vapour-density difference', () => {
    expect(convectiveIndex(-21, 0.006, 0.001)).toBe(0);
    expect(convectiveIndex(0.5, 0.006, 0.001)).toBe(0);
    expect(convectiveIndex(-5, 0.002, 0.004)).toBe(0); // A7
    expect(convectiveIndex(-5, 0.008, 0.003)).toBeGreaterThan(convectiveIndex(-5, 0.006, 0.003));
  });
});

describe('combination and classes', () => {
  it('(layered% · layered + convective% · convective) / 200', () => {
    expect(combinedIndex(100, 100, 0, 0)).toBe(50);           // with convective% = 0 the index cannot exceed 50
    expect(combinedIndex(100, 100, 100, 100)).toBe(100);
    expect(combinedIndex(50, 100, 100, 20)).toBeCloseTo(35, 12);
  });
  it('30…80 moderate, above 80 severe, below 30 not classified', () => {
    expect([29.9, 30, 80, 80.1].map(classifyIcing)).toEqual(['none', 'moderate', 'moderate', 'severe']);
  });
});

describe('icingColumn (gating and inputs)', () => {
  const col = { T: [2, -3, -7, -10, -16], RH: [100, 100, 100, 100, 100], cc: [100, 100, 80, 60, 100], inCloud: [true, true, true, true, true] };
  it('layered term only by default: cover × layered index / 200', () => {
    const r = icingColumn({ ...col, convPct: 0 });
    expect(r[0].index).toBeCloseTo(0, 12);                        // +2 °C: no layered icing
    expect(r[1].index).toBeCloseTo((100 * layeredIndex(-3)) / 200, 12);
    expect(r[2].index).toBeCloseTo((80 * 100) / 200, 12);         // 40 = moderate
    expect(r[3].index).toBeCloseTo((60 * layeredIndex(-10)) / 200, 12);
    expect(r[4].index).toBe(0);                                   // −16 °C outside the layered range
    expect(r.every((c) => c.convective === 0)).toBe(true);
  });
  it('not in cloud (or no data) means no icing', () => {
    const r = icingColumn({ ...col, inCloud: [false, true, false, true, true], T: [2, -3, -7, NaN, -16], convPct: 0 });
    expect(r[0].index).toBe(0); expect(r[2].index).toBe(0); expect(r[3].index).toBe(0);
    expect(r[1].index).toBeGreaterThan(30);
  });
  it('convective term uses the cloud base found below the cell (A3)', () => {
    const r = icingColumn({ ...col, convPct: 100 });
    expect(r[2].base).toBe(0);                                    // contiguous cloud from row 0
    const rhoBase = vaporDensity(2, 100), rhoCell = vaporDensity(-7, 100);
    expect(r[2].convective).toBeCloseTo(convectiveIndex(-7, rhoBase, rhoCell), 12);
    expect(r[2].index).toBeCloseTo((80 * 100 + 100 * r[2].convective) / 200, 12);
    const gap = icingColumn({ ...col, inCloud: [true, false, true, true, true], convPct: 100 });
    expect(gap[2].base).toBe(2);                                  // the gap at row 1 starts a new cloud
  });
});

describe('in the cross-section', () => {
  it('synthetic cloudy ISA column: index follows the formula at each altitude', () => {
    const d = synthData({ windKt: 0 });
    // make every level cloudy (cover 100 %)
    for (const p of d.points) for (const k of Object.keys(p.hourly)) if (k.startsWith('cloud_cover_') && k.endsWith('hPa')) p.hourly[k] = p.hourly[k].map(() => 100);
    const cs = makeCrossSection('EBZW EBAW', d, 1, 0);
    const s = cs.samples[2];
    const k = cs.altitudes.indexOf(8000); // ISA at 8000 ft: 15 − 0.0065·2438.4 = −0.85 °C
    expect(s.T[k]).toBeCloseTo(15 - 0.0065 * 2438.4, 1);
    expect(s.ice[k].index).toBeCloseTo((100 * layeredIndex(s.T[k])) / 200, 6);
    expect(s.ice[cs.altitudes.indexOf(2000)].index).toBe(0); // warm
    expect(cs.convectivePct).toBe(0);
  });
  it('the convective cover setting changes the index and is reported', () => {
    const d = synthData({ windKt: 0 });
    for (const p of d.points) for (const k of Object.keys(p.hourly)) if (k.startsWith('cloud_cover_') && k.endsWith('hPa')) p.hourly[k] = p.hourly[k].map(() => 100);
    const base = makeCrossSection('EBZW EBAW', d, 1, 0);
    // recompute with convective cover 100 % through the public function
    const withConv = computeCrossSection({
      waypoints: base.waypoints, samples: base.samples.map((s) => ({ lat: s.lat, lon: s.lon, d: s.d, trackDeg: s.trackDeg, leg: 0, waypoint: s.waypoint })),
      terrainM: base.samples.map(() => 0), fetchDistances: [0, base.totalNM / 2, base.totalNM], data: { ...d, points: [d.points[0], d.points[1], d.points[2]] }, depMs: d.times[1],
      aircraft: { tasKt: 100, climbFpm: 650, descentFpm: 500, ceilingFt: 13000 }, cruiseFt: 3500, cloud: base.cloud, yMaxFt: 12000, rowFt: 250, convectivePct: 100,
    });
    const k = withConv.altitudes.indexOf(8000);
    expect(withConv.convectivePct).toBe(100);
    expect(withConv.samples[2].ice[k].convPct).toBe(100);
    expect(withConv.samples[2].ice[k].index).toBeGreaterThanOrEqual(base.samples[2].ice[k].index);
  });
});

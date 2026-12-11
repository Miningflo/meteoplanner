import { describe, expect, it } from 'vitest';
import { runwayEnds } from '../src/data/airports';
import { heightAtPressure, pressureAtHeight } from '../src/met/column';
import { flToHpa } from '../src/met/isa';
import { bestRunway, buildMeteogram, runwayComponents, windSeries, type AirfieldForecast } from '../src/met/meteogram';
import { dryAdiabatTempC, soundingMarks, soundingPoints } from '../src/met/skewt';
import { formatCell, windTempTable } from '../src/met/tables';
import { makeCrossSection, synthData } from './helpers';

describe('wind / temperature table', () => {
  // sea-level terrain: the synthetic low-level nodes then sit exactly on the ISA line
  const cs = makeCrossSection('EBZW EBAW', synthData({ windKt: 20, windFromDeg: 270 }), 1, 0);
  const rows = windTempTable(cs);
  it('rows: departure, midpoint, destination, in route order', () => {
    expect(rows.map((r) => r.label)).toEqual(['EBZW', 'MID', 'EBAW']);
    expect(rows[1].d).toBeGreaterThan(cs.totalNM / 2 - 3); expect(rows[1].d).toBeLessThan(cs.totalNM / 2 + 3);
    expect(rows[0].etaMs).toBeLessThan(rows[2].etaMs);
  });
  it('values at 1000/2000/5000/10000 ft AMSL follow the (ISA) atmosphere and the uniform wind', () => {
    const c = rows[1].cells;
    expect(c.every((x) => !x.missing)).toBe(true);
    expect(c[0].dirDeg).toBeCloseTo(270, 3); expect(c[0].spdKt).toBeCloseTo(20, 3);
    expect(c[0].tC).toBeCloseTo(15 - 0.0065 * 304.8, 1);
    expect(c[2].tC).toBeCloseTo(15 - 0.0065 * 1524, 1);
    expect(c[3].tC).toBeCloseTo(15 - 0.0065 * 3048, 1);
  });
  it('marks levels below the terrain instead of inventing a value', () => {
    const hi = windTempTable(makeCrossSection('EBZW EBAW', synthData({ windKt: 10 }), 1, 700));
    expect(hi[0].cells[0].missing).toBe('terrain'); // 1000 ft = 305 m < 700 m
    expect(hi[0].cells[1].missing).toBe('terrain'); // 2000 ft = 610 m
    expect(hi[0].cells[2].missing).toBeUndefined();
    expect(formatCell(hi[0].cells[0])).toBe('below terrain');
  });
  it('formats like GAMET text', () => {
    expect(formatCell({ dirDeg: 290, spdKt: 15, tC: 3 })).toBe('290/15 +3');
    expect(formatCell({ dirDeg: 5, spdKt: 4, tC: -12 })).toBe('005/04 −12');
    expect(formatCell({ dirDeg: 0.2, spdKt: 4, tC: 0 })).toBe('360/04 0');
  });
});

describe('Skew-T maths', () => {
  it('dry adiabat: theta at 1000 hPa and 300 K at 500 hPa', () => {
    expect(dryAdiabatTempC(300, 1000)).toBeCloseTo(26.85, 9);
    expect(dryAdiabatTempC(300, 500)).toBeCloseTo(300 * 0.5 ** (2 / 7) - 273.15, 9); // ≈ −27.0 °C
    expect(dryAdiabatTempC(300, 500)).toBeCloseTo(-27.0, 0);
  });
  const cs = makeCrossSection('EBZW EBAW', synthData({ windKt: 0 }), 1, 0);
  const col = cs.samples[2].col;
  it('pressureAtHeight inverts heightAtPressure', () => {
    for (const p of [1000, 925, 850, 700, 650]) {
      const z = heightAtPressure(col.nodes, p)!;
      expect(pressureAtHeight(col.nodes, z)).toBeCloseTo(p, 6);
    }
    expect(pressureAtHeight(col.nodes, -100)).toBeUndefined();
    expect(pressureAtHeight(col.nodes, 20000)).toBeUndefined();
  });
  it('sounding points are ordered from the ground up and carry the native flag', () => {
    const pts = soundingPoints(col);
    expect(pts[0].surface).toBe(true);
    for (let i = 1; i < pts.length; i++) expect(pts[i].p).toBeLessThan(pts[i - 1].p);
    expect(pts.find((p) => p.src === '925hPa')!.native).toBe(false); // ICON-D2: interpolated by the provider
    expect(pts.find((p) => p.src === '850hPa')!.native).toBe(true);
  });
  it('marks: planned altitude, 0 °C level and LCL in pressure', () => {
    const m = soundingMarks(col, 0, 3500);
    expect(m.plannedP).toBeCloseTo(flToHpa(35), 0);                        // ISA: 3500 ft
    expect(m.zeroFt).toBeCloseTo(7571, -1);
    expect(Math.abs(m.zeroP! - 1013.25 * (1 - (0.0065 * 2307.7) / 288.15) ** 5.25588)).toBeLessThan(1.5);
    expect(m.lclFtAmsl).toBeCloseTo(625 / 0.3048, 3);
    expect(m.lclP!).toBeLessThan(m.groundP!);
  });
});

describe('runway components and meteogram data', () => {
  it('head and crosswind (positive cross = from the right)', () => {
    const a = runwayComponents(34, 20, 34); expect(a.headKt).toBeCloseTo(20, 9); expect(a.crossKt).toBeCloseTo(0, 9);
    const b = runwayComponents(124, 20, 34); expect(b.headKt).toBeCloseTo(0, 9); expect(b.crossKt).toBeCloseTo(20, 9);
    const c = runwayComponents(304, 20, 34); expect(c.crossKt).toBeCloseTo(-20, 9);
    const d = runwayComponents(214, 20, 34); expect(d.headKt).toBeCloseTo(-20, 9);
  });
  it('EBZW has both ends of both runways with true headings; best end has the headwind', () => {
    const ends = runwayEnds('EBZW');
    expect(ends.map((e) => e.ident).sort()).toEqual(['03L', '03R', '21L', '21R']);
    expect(ends.find((e) => e.ident === '21R')!.headingDeg).toBe(214);
    const best = bestRunway(ends, 230, 12, 20)!;
    expect(best.rwy.startsWith('21')).toBe(true);
    expect(best.headKt).toBeGreaterThan(11);
    expect(Math.abs(best.crossKt)).toBeCloseTo(12 * Math.sin((16 * Math.PI) / 180), 6);
    expect(Math.abs(best.gustCrossKt)).toBeCloseTo(20 * Math.sin((16 * Math.PI) / 180), 6);
    expect(bestRunway([], 230, 12, 20)).toBeUndefined();
  });
  const t0 = Date.UTC(2026, 11, 11, 15);
  const fc: AirfieldForecast = {
    icao: 'EBZW', name: 'x', lat: 51, lon: 5.5, elevFt: 278, model: 'icon_d2', modelLabel: 'ICON-D2', runInitMs: t0,
    hourlyTimes: Array.from({ length: 6 }, (_, h) => t0 + h * 3600e3),
    hourly: {
      wind_speed_10m: [5, 6, 7, 8, 9, 10], wind_direction_10m: [200, 210, 220, 230, 240, 250], wind_gusts_10m: [8, 9, 10, 11, 12, 13],
      visibility: [null, null, null, null, null, null], cloud_cover_low: [0, 10, 20, 30, 40, 50], freezing_level_height: [1000, 1000, 1000, 1000, 1000, 1000],
      temperature_2m: [5, 5, 5, 5, 5, 5], dew_point_2m: [3, 3, 3, 3, 3, 3], precipitation: [0, 0, 0.5, 0, 0, 0], cloud_cover_mid: [0, 0, 0, 0, 0, 0], cloud_cover_high: [0, 0, 0, 0, 0, 0],
    },
    m15Times: Array.from({ length: 9 }, (_, i) => t0 + i * 900e3), // 15:00 … 17:00
    m15: { wind_speed_10m: Array(9).fill(6), wind_direction_10m: Array(9).fill(215), wind_gusts_10m: Array(9).fill(9) },
  };
  it('uses 15-minute wind while it exists, hourly afterwards, with no duplicate times', () => {
    const w = windSeries(fc, runwayEnds('EBZW'), t0, t0 + 5 * 3600e3);
    expect(w.filter((x) => x.res === '15 min').length).toBe(9);
    expect(w.filter((x) => x.res === 'hourly').map((x) => (x.t - t0) / 3600e3)).toEqual([3, 4, 5]);
    const times = w.map((x) => x.t); expect(new Set(times).size).toBe(times.length);
    expect(w[0].cross).toBeDefined();
  });
  it('visibility: none for ICON, or a clearly separate IFS series', () => {
    expect(buildMeteogram(fc, [], t0, t0 + 5 * 3600e3).vis).toBeUndefined();
    const withVis = { ...fc, vis: { modelLabel: 'ECMWF IFS HRES 9 km', runInitMs: t0, times: fc.hourlyTimes, v: [6000, 8000, 10000, 20000, null, 9000] } };
    const mg = buildMeteogram(withVis, [], t0, t0 + 5 * 3600e3);
    expect(mg.vis!.own).toBe(false); expect(mg.vis!.modelLabel).toBe('ECMWF IFS HRES 9 km');
    expect(mg.vis!.series.v).toEqual([6, 8, 10, 20, null, 9]); // metres -> km
    expect(mg.hasCross).toBe(false);
  });
  it('freezing level converted to feet', () => {
    expect(buildMeteogram(fc, [], t0, t0 + 5 * 3600e3).fzlFt.v[0]).toBeCloseTo(3280.84, 1);
  });
});

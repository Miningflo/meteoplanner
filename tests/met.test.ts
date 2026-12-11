import { describe, expect, it } from 'vitest';
import { altitudeFtFromPressure, flToHpa, pressureFromAltitudeFt } from '../src/met/isa';
import { interpLnP, interpTime, lnpFraction, spdDirFromUV, uvFromSpdDir } from '../src/met/interp';
import { applyTerrain, blendColumns, heightAtPressure, sampleField, type Column, type Node } from '../src/met/column';
import { groundSpeed, tailwind, trackComponents } from '../src/met/wind';
import { lclAglM } from '../src/met/lcl';
import { cloudAt, cloudFraction, convectionFlag, effectiveRH, iceWaterRatio, icingPossible } from '../src/met/cloud';
import { checkColumn } from '../src/met/sanity';

describe('ISA / flight levels', () => {
  it('matches ICAO standard-atmosphere table values', () => {
    expect(pressureFromAltitudeFt(0)).toBeCloseTo(1013.25, 6);
    expect(flToHpa(50)).toBeCloseTo(843, 0);   // 5 000 ft
    expect(flToHpa(100)).toBeCloseTo(696.8, 0); // 10 000 ft
    expect(flToHpa(30)).toBeCloseTo(908.1, 0);  // 3 000 ft
  });
  it('round-trips', () => {
    for (const ft of [0, 3000, 6500, 8500, 10000]) expect(altitudeFtFromPressure(pressureFromAltitudeFt(ft))).toBeCloseTo(ft, 6);
  });
  it('refuses the stratosphere', () => { expect(() => pressureFromAltitudeFt(40000)).toThrow(RangeError); });
});

describe('ln(p) and time interpolation', () => {
  it('ln p, not linear p', () => {
    expect(lnpFraction(Math.sqrt(1000 * 500), 1000, 500)).toBeCloseTo(0.5, 12);
    // 700 hPa lies at ln-fraction 0.5 between 1000 and 490: the value is the mean there
    expect(interpLnP(Math.sqrt(1000 * 490), 1000, 10, 490, 0)).toBeCloseTo(5, 9);
    // linear-in-p would give a different answer at 850 hPa
    expect(interpLnP(850, 1000, 20, 700, 0)).not.toBeCloseTo(20 * (700 - 850) / (700 - 1000), 1);
  });
  it('time interpolation is linear', () => { expect(interpTime(10, 20, 0.25)).toBe(12.5); });
  it('wind component conversions round-trip', () => {
    const { u, v } = uvFromSpdDir(20, 270);
    expect(u).toBeCloseTo(20, 9); expect(v).toBeCloseTo(0, 9);
    const r = spdDirFromUV(u, v); expect(r.spd).toBeCloseTo(20, 9); expect(r.dir).toBeCloseTo(270, 9);
  });
});

const lvl = (p: number, z: number, T: number, extra: Partial<Node> = {}): Node => ({ src: `${p}hPa`, kind: 'level', p, z, T, ...extra });

describe('vertical column', () => {
  const nodes: Node[] = [lvl(1000, 100, 10), lvl(850, 1500, 0), lvl(700, 3000, -10)];
  it('T is linear in ln p between levels (exact for an isothermal-lapse layer)', () => {
    // between 1000 and 850 hPa at z where ln p is half-way, T is half-way
    const z = 100 + 0.5 * 1400;
    const s = sampleField(nodes, z, 'T')!;
    expect(s.method).toBe('ln p');
    expect(s.value).toBeCloseTo(5, 9);
    expect(Math.exp(Math.log(1000) + 0.5 * (Math.log(850) - Math.log(1000)))).toBeCloseTo(922.0, 0);
  });
  it('returns nothing above the top and below the lowest node unless clamped', () => {
    expect(sampleField(nodes, 4000, 'T')).toBeUndefined();
    expect(sampleField(nodes, 50, 'T')).toBeUndefined();
    const w: Node[] = [{ src: '10m', kind: 'agl', z: 10, u: 5 }, { src: '850hPa', kind: 'level', z: 1500, p: 850, u: 20 }];
    expect(sampleField(w, 0, 'u', true)!.value).toBe(5);
  });
  it('height of a pressure surface is linear in ln p', () => {
    expect(heightAtPressure(nodes, 850)).toBeCloseTo(1500, 9);
    const p = Math.exp((Math.log(850) + Math.log(700)) / 2);
    expect(heightAtPressure(nodes, p)).toBeCloseTo(2250, 6);
    expect(heightAtPressure(nodes, 1100)).toBeUndefined(); // below the column
    expect(heightAtPressure(nodes, 500)).toBeUndefined();  // above it
  });
  it('terrain masking removes levels below the ground and pins the surface node', () => {
    const col: Column = { nodes: [{ src: '2m', kind: 'surface', z: 0, p: 1013, T: 12 }, { src: '10m', kind: 'agl', z: NaN, aglM: 10, u: 3 }, lvl(1000, 100, 10), lvl(975, 330, 8), lvl(850, 1500, 0)], single: {} };
    const m = applyTerrain(col, 300);
    expect(m.nodes.map((n) => n.src)).toEqual(['2m', '10m', '975hPa', '850hPa']);
    expect(m.nodes[0].z).toBe(300);
    expect(m.nodes[1].z).toBe(310);
    // nothing is interpolated across the terrain: below the surface node there is no value
    expect(sampleField(m.nodes, 250, 'T')).toBeUndefined();
  });
});

describe('blending of columns', () => {
  const col = (code: number, T2: number): Column => ({ nodes: [{ src: '2m', kind: 'surface', z: 0, T: T2 }], single: { code, T2 } });
  it('quantities are interpolated, the weather code is not averaged (nearest / dominant weight)', () => {
    const b = blendColumns([col(3, 10), col(61, 20)], [0.7, 0.3]);
    expect(b.single.T2).toBeCloseTo(13, 12);
    expect(b.single.code).toBe(3);                       // not 0.7·3 + 0.3·61 = 20.4
    expect(blendColumns([col(3, 10), col(61, 20)], [0.2, 0.8]).single.code).toBe(61);
    expect(blendColumns([col(66, 0), col(0, 0), col(0, 0), col(0, 0)], [0.25, 0.25, 0.25, 0.25]).single.code).toBe(66); // tie -> first
  });
});

describe('wind along track', () => {
  it('head / tail / cross', () => {
    const w = uvFromSpdDir(20, 270); // from the west
    expect(tailwind(w.u, w.v, 90)).toBeCloseTo(20, 9);   // flying east: tailwind
    expect(tailwind(w.u, w.v, 270)).toBeCloseTo(-20, 9); // flying west: headwind
    const c = trackComponents(w.u, w.v, 0);              // flying north, wind from the west pushes right
    expect(c.along).toBeCloseTo(0, 9); expect(c.cross).toBeCloseTo(20, 9);
  });
  it('ground speed with drift correction', () => {
    expect(groundSpeed(100, 0, 0)).toBe(100);
    expect(groundSpeed(100, 20, 0)).toBe(120);
    expect(groundSpeed(100, 0, 50)).toBeCloseTo(86.6025, 3);
    expect(groundSpeed(100, 0, 120)).toBeNaN();
  });
});

describe('LCL', () => {
  it('125 m per °C of spread', () => {
    expect(lclAglM(15, 10)).toBe(625);
    expect(lclAglM(10, 12)).toBe(0);
  });
});

describe('cloud rules', () => {
  it('ice/water saturation ratio within 3 % of textbook values (simplified Clausius–Clapeyron)', () => {
    expect(iceWaterRatio(5)).toBe(1);
    expect(iceWaterRatio(-10)).toBeCloseTo(1.103, 1);
    expect(iceWaterRatio(-20)).toBeCloseTo(1.215, 1);
    expect(Math.abs(iceWaterRatio(-10) / 1.103 - 1)).toBeLessThan(0.03);
    expect(Math.abs(iceWaterRatio(-20) / 1.215 - 1)).toBeLessThan(0.03);
  });
  it('effective RH: water above 0 °C, half-way at −10 °C, ice at −20 °C and below', () => {
    expect(effectiveRH(90, 5)).toBe(90);
    expect(effectiveRH(90, -10)).toBeCloseTo(90 * (1 + 0.5 * (iceWaterRatio(-10) - 1)), 9);
    expect(effectiveRH(90, -25)).toBeCloseTo(90 * iceWaterRatio(-25), 9);
  });
  it('fractions and modes', () => {
    expect(cloudFraction(20, 25)).toBe(0);
    expect(cloudFraction(25, 25)).toBe(0);
    expect(cloudFraction(62.5, 25)).toBeCloseTo(0.5, 9);
    expect(cloudAt({ mode: 'model', modelThreshold: 25, rhThreshold: 90 }, 30, 10, 0).inCloud).toBe(true);
    expect(cloudAt({ mode: 'rh', modelThreshold: 25, rhThreshold: 90 }, 30, 10, 0).inCloud).toBe(false);
    expect(cloudAt({ mode: 'rh', modelThreshold: 25, rhThreshold: 90 }, 0, 95, 5).inCloud).toBe(true);
  });
  it('icing-possible mask and convection flag', () => {
    expect(icingPossible(true, -5)).toBe(true);
    expect(icingPossible(true, 2)).toBe(false);
    expect(icingPossible(true, -16)).toBe(false);
    expect(icingPossible(false, -5)).toBe(false);
    expect(convectionFlag(100)).toBe(''); expect(convectionFlag(500)).toBe('TCU'); expect(convectionFlag(2000)).toBe('CB');
  });
});

describe('sanity checks', () => {
  it('flags RH outside 0–100 and non-increasing heights, notes inversions', () => {
    const bad: Column = { nodes: [lvl(1000, 100, 10, { RH: 120 }), lvl(950, 90, 9, { RH: 50 })], single: {} };
    const codes = checkColumn(bad).map((i) => i.code);
    expect(codes).toContain('RH_RANGE'); expect(codes).toContain('Z_ORDER');
    const inv: Column = { nodes: [lvl(1000, 100, 5), lvl(950, 500, 8)], single: {} };
    expect(checkColumn(inv).map((i) => [i.severity, i.code])).toEqual([['info', 'INVERSION']]);
    const ok: Column = { nodes: [lvl(1000, 100, 10, { RH: 90 }), lvl(950, 500, 8, { RH: 80 })], single: {} };
    expect(checkColumn(ok)).toEqual([]);
  });
});

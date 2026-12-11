import { describe, expect, it } from 'vitest';
import { cloudPresenceDisagreement, spreadOf, summarizeForAgreement } from '../src/met/agreement';
import { makeCrossSection, synthData } from './helpers';

const cloudAt = (levels: number[]) => {
  const d = synthData({ windKt: 0 });
  for (const pt of d.points) for (const k of Object.keys(pt.hourly)) if (/^cloud_cover_\d+hPa$/.test(k)) {
    const l = Number(/\d+/.exec(k)![0]);
    pt.hourly[k] = pt.hourly[k].map(() => (levels.includes(l) ? 100 : 0));
  }
  return d;
};

describe('summary of one model', () => {
  it('cloud base: where model cover first reaches the 25 % threshold between levels (hand-worked)', () => {
    // cover 100 % at 925 and 900 hPa, 0 elsewhere. ISA heights: 950 hPa = 540 m, 925 hPa = 762 m.
    // cover(z) is linear in height between nodes: 25 % at 540 + 0.25 · (762 − 540) = 595.5 m = 1953 ft -> first 250-ft row above is 2000 ft
    const cs = makeCrossSection('EBZW EBAW', cloudAt([925, 900]), 1, 0);
    const a = summarizeForAgreement(cs, 'icon_d2');
    expect(a.cloudBaseFt.every((x) => x === 2000)).toBe(true);
    expect(a.cloudMode).toBe('model cover ≥ 25 %');
  });
  it('clear sky gives null, freezing level and cruise wind come from the column', () => {
    const d = synthData({ windKt: 18, windFromDeg: 270 });
    const a = summarizeForAgreement(makeCrossSection('EBZW EBAW', d, 1, 0), 'icon_d2');
    expect(a.cloudBaseFt.every((x) => x === null)).toBe(true);
    expect(Math.abs(a.freezingFt[2]! - 7571)).toBeLessThan(15);   // ISA: 0 °C at 7571 ft
    expect(a.windKt[2]).toBeCloseTo(18, 6);
    // westerly 18 kt, track ~300° (EBZW → EBAW): along-track component = 18 · sin(track)
    const track = makeCrossSection('EBZW EBAW', d, 1, 0).samples[2].trackDeg;
    expect(a.tailKt[2]).toBeCloseTo(18 * Math.sin((track * Math.PI) / 180), 6);
  });
  it('reports how high the model has data (HARMONIE-style top at 700 hPa)', () => {
    const a = summarizeForAgreement(makeCrossSection('EBZW EBAW', synthData({ windKt: 0 }), 1, 0), 'icon_d2');
    expect(a.topDataFt).toBeGreaterThan(13000);   // 600 hPa ≈ 13 800 ft in the ISA test atmosphere
  });
});

describe('spread between models', () => {
  it('max − min per sample, mean and max; models without a value are ignored', () => {
    const r = spreadOf([[10, 12, null, 20], [14, 12, 9, null], [11, 15, null, null]]);
    expect(r.perSample).toEqual([4, 3, null, null]);   // sample 2 has a single value, sample 3 too
    expect(r.mean).toBeCloseTo(3.5, 12); expect(r.max).toBe(4); expect(r.samples).toBe(2);
    expect(spreadOf([[1, 2, 3]]).mean).toBeNull();      // one model: no spread
  });
  it('cloud/no-cloud disagreement', () => {
    const base = summarizeForAgreement(makeCrossSection('EBZW EBAW', cloudAt([925, 900]), 1, 0), 'icon_d2');
    const clear = summarizeForAgreement(makeCrossSection('EBZW EBAW', synthData({ windKt: 0 }), 1, 0), 'ecmwf_ifs025');
    const r = cloudPresenceDisagreement([base, clear]);
    expect(r.samples).toBe(base.d.length); expect(r.disagree).toBe(base.d.length);
    expect(cloudPresenceDisagreement([base, base]).disagree).toBe(0);
  });
});

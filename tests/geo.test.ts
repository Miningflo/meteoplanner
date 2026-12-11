import { describe, expect, it } from 'vitest';
import { cumulativeNM, distanceNM, initialBearingDeg, intermediatePoint, pointAtDistance, sampleRoute } from '../src/geo/greatcircle';
import { flightProfile } from '../src/geo/profile';
import { parseRoute, RouteParseError } from '../src/geo/route';

describe('great-circle sampling', () => {
  it('one degree of latitude is ~60 NM', () => {
    expect(distanceNM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(60.04, 1);
  });
  it('bearings and midpoints', () => {
    expect(initialBearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: 10 })).toBeCloseTo(90, 6);
    expect(initialBearingDeg({ lat: 0, lon: 0 }, { lat: -5, lon: 0 })).toBeCloseTo(180, 6);
    const m = intermediatePoint({ lat: 0, lon: 0 }, { lat: 0, lon: 10 }, 0.5);
    expect(m.lat).toBeCloseTo(0, 9); expect(m.lon).toBeCloseTo(5, 9);
  });
  it('samples at the spacing, includes both ends and every waypoint', () => {
    const wps = [{ lat: 51, lon: 5 }, { lat: 51, lon: 5.5 }, { lat: 50.5, lon: 6 }];
    const s = sampleRoute(wps, 5);
    const total = cumulativeNM(wps)[2];
    expect(s[0].d).toBe(0);
    expect(s[s.length - 1].d).toBeCloseTo(total, 9);
    expect(s.filter((p) => p.waypoint !== undefined).map((p) => p.waypoint)).toEqual([0, 1, 2]);
    for (let i = 1; i < s.length; i++) {
      expect(s[i].d).toBeGreaterThan(s[i - 1].d);
      expect(s[i].d - s[i - 1].d).toBeLessThanOrEqual(5 + 1e-9);
    }
  });
  it('great-circle distance of samples adds up along a leg', () => {
    const a = { lat: 50.9, lon: 5.5 }, b = { lat: 51.2, lon: 4.46 };
    const s = sampleRoute([a, b], 3);
    expect(distanceNM(a, s[4])).toBeCloseTo(s[4].d, 6);
  });
  it('track follows the leg', () => {
    const wps = [{ lat: 51, lon: 5 }, { lat: 51, lon: 6 }, { lat: 52, lon: 6 }];
    const p = pointAtDistance(wps, 1);
    expect(p.trackDeg).toBeGreaterThan(85); expect(p.trackDeg).toBeLessThan(95);
    const last = pointAtDistance(wps, 1e6);
    expect(last.trackDeg).toBeCloseTo(0, 0);
  });
});

describe('flight profile', () => {
  const base = { depElevFt: 278, destElevFt: 39, cruiseFt: 3500, climbFpm: 650, descentFpm: 500 };
  it('climb, cruise, descent', () => {
    const p = flightProfile({ ...base, totalH: 1 });
    expect(p.tocH).toBeCloseTo((3500 - 278) / 650 / 60, 9);
    expect(p.todH).toBeCloseTo(1 - (3500 - 39) / 500 / 60, 9);
    expect(p.altAt(0)).toBe(278);
    expect(p.altAt(0.5)).toBe(3500);
    expect(p.altAt(1)).toBeCloseTo(39, 6);
    expect(p.reachesCruise).toBe(true);
  });
  it('short flight never reaches cruise and stays continuous', () => {
    const p = flightProfile({ ...base, totalH: 0.15 });
    expect(p.reachesCruise).toBe(false);
    expect(p.peakFt).toBeLessThan(3500);
    expect(p.altAt(p.tocH - 1e-9)).toBeCloseTo(p.altAt(p.tocH + 1e-9), 0);
    expect(p.altAt(0.15)).toBeCloseTo(39, 6);
  });
});

describe('route parsing', () => {
  it('resolves ICAO codes offline and lat/lon', () => {
    const r = parseRoute('EBZW 50.60,5.20 EBAW');
    expect(r.map((w) => w.name)).toEqual(['EBZW', '50.60,5.20', 'EBAW']);
    expect(r[0].elevFt).toBe(278);
  });
  it('a single airport is a valid input (station mode), nothing at all is not', () => {
    const one = parseRoute('ebzw');
    expect(one.length).toBe(1); expect(one[0].icao).toBe('EBZW'); expect(one[0].elevFt).toBe(278);
    expect(parseRoute('50.9,5.4').length).toBe(1);
    expect(() => parseRoute('')).toThrow(RouteParseError);
    expect(() => parseRoute('  > ')).toThrow(RouteParseError);
  });
  it('rejects garbage and unknown codes', () => {
    expect(() => parseRoute('EBZW ZZZZ')).toThrow(RouteParseError);
    expect(() => parseRoute('EBZW banana')).toThrow(RouteParseError);
  });
});

import { describe, expect, it } from 'vitest';
import { describeAt } from '../src/met/crosssection';
import { parseRoute, routeToText } from '../src/geo/route';
import { windTempTable } from '../src/met/tables';
import { makeCrossSection, synthData } from './helpers';

const HOUR = 3600e3;
const hoursOf = (cs: { arrMs: number; depMs: number }) => (cs.arrMs - cs.depMs) / HOUR;

describe('stop marker in the route text', () => {
  it('EBBR* is a stop, the others are not, and the text round-trips', () => {
    const r = parseRoute('EBZW EBBR* EBAW');
    expect(r.map((w) => !!w.stop)).toEqual([false, true, false]);
    expect(r[1].icao).toBe('EBBR'); expect(r[1].elevFt).toBe(175);
    expect(routeToText(r)).toBe('EBZW EBBR* EBAW');
    expect(parseRoute('EBZW 50.5,5.1* EBAW')[1]).toMatchObject({ stop: true, lat: 50.5, lon: 5.1 });
    expect(routeToText(parseRoute('EBZW 50.5,5.1* EBAW'))).toBe('EBZW 50.5000,5.1000* EBAW');
  });
  it('a stop marked on the first or last point changes nothing; unknown codes still fail', () => {
    expect(() => parseRoute('EBZW ZZZZ* EBAW')).toThrow(/ZZZZ/);
    const data = synthData({ windKt: 0 });
    const plain = makeCrossSection('EBZW EBAW', data, 1, 0, 3500, 0, 30);
    const ends = makeCrossSection('EBZW* EBAW*', data, 1, 0, 3500, 0, 30);
    expect(hoursOf(ends)).toBeCloseTo(hoursOf(plain), 9);
    expect(ends.stops).toEqual([]);
  });
});

describe('timeline with a stop (no wind: ground speed = TAS = 100 kt)', () => {
  const data = synthData({ windKt: 0 });
  const over = makeCrossSection('EBZW EBBR EBAW', data, 1, 0, 3500, 0, 15);   // via point WITHOUT *: overflown
  const stop = makeCrossSection('EBZW EBBR* EBAW', data, 1, 0, 3500, 0, 15);
  it('a via point without * is overflown: no stops, ground time is ignored', () => {
    expect(over.stops).toEqual([]);
    expect(hoursOf(over)).toBeCloseTo(over.totalNM / 100, 6);
    expect(hoursOf(makeCrossSection('EBZW EBBR EBAW', data, 1, 0, 3500, 0, 45))).toBeCloseTo(hoursOf(over), 9);
  });
  it('a stop adds exactly the ground time to the arrival, and none before it', () => {
    expect(hoursOf(stop)).toBeCloseTo(stop.totalNM / 100 + 0.25, 6);
    const st = stop.stops![0], s = stop.samples[st.index];
    expect(st.name).toBe('EBBR'); expect(st.groundMin).toBe(15);
    expect((s.etaMs - stop.depMs) / HOUR).toBeCloseTo(s.d / 100, 6);                 // arrival: no ground time yet
    expect(s.departMs! - s.etaMs).toBeCloseTo(15 * 60e3, 3);                         // leaves 15 min later
    const after = stop.samples[st.index + 1];
    expect((after.etaMs - stop.depMs) / HOUR).toBeCloseTo(after.d / 100 + 0.25, 6);  // everything after is shifted
    expect(stop.samples.filter((x) => x.departMs !== undefined).length).toBe(1);
  });
  it('the weather timing after the stop follows: the wind/temperature table shows the later ETA', () => {
    const rows = windTempTable(stop), rowsOver = windTempTable(over);
    const dest = rows[rows.length - 1], destOver = rowsOver[rowsOver.length - 1];
    expect(dest.etaMs - destOver.etaMs).toBeCloseTo(15 * 60e3, 3);
  });
});

describe('planned profile with a stop', () => {
  const data = synthData({ windKt: 0 });
  const stop = makeCrossSection('EBZW EBBR* EBAW', data, 1, 0, 3500, 0, 15);
  const st = stop.stops![0];
  it('the aircraft is at the field elevation at the stop and climbs out again afterwards', () => {
    expect(stop.samples[st.index].plannedAltFt).toBeCloseTo(175, 6);
    expect(st.elevFt).toBe(175);
    const next = stop.samples[st.index + 1];
    expect(next.plannedAltFt).toBeGreaterThan(175);                                  // climbing out
    expect(next.plannedAltFt).toBeLessThanOrEqual(3500);
    expect(stop.path.some((p) => Math.abs(p.d - st.d) < 1e-6 && Math.abs(p.altFt - 175) < 1e-6)).toBe(true);
  });
  it('each leg has its own top of climb / descent; a leg too short for the cruise altitude gets a single top', () => {
    expect(stop.pathMarks!.map((m) => m.label)).toEqual(['TOC', 'TOD', 'TOP', 'STOP']);   // leg 1 (40 NM) reaches 3500 ft, leg 2 (17 NM) does not
    const top = stop.pathMarks!.find((m) => m.label === 'TOP')!;
    expect(top.altFt).toBeLessThan(3500); expect(top.altFt).toBeGreaterThan(175);
    expect(top.d).toBeGreaterThan(st.d); expect(top.d).toBeLessThan(stop.totalNM);
    const toc = stop.pathMarks![0], tod = stop.pathMarks![1];
    expect(toc.d).toBeLessThan(tod.d); expect(tod.d).toBeLessThan(st.d);
    expect(stop.peakFt).toBe(3500);
  });
  it('path distances never decrease (it can be drawn left to right)', () => {
    for (let i = 1; i < stop.path.length; i++) expect(stop.path[i].d).toBeGreaterThanOrEqual(stop.path[i - 1].d - 1e-9);
  });
  it('without a stop the path and marks are the same as before: one TOC and one TOD', () => {
    const plain = makeCrossSection('EBZW EBAW', data, 1, 0, 3500);
    expect(plain.pathMarks!.map((m) => m.label)).toEqual(['TOC', 'TOD']);
    expect(plain.stops).toEqual([]);
  });
  it('hover read-out at the stop tells arrival, departure and field', () => {
    const t = describeAt(stop, st.index, 1000).join('\n');
    expect(t).toMatch(/STOP at EBBR: arrive \d{2}:\d{2}Z, leave \d{2}:\d{2}Z \(15 min on the ground, field 175 ft\)/);
    expect(describeAt(stop, 1, 1000).join('\n')).not.toMatch(/STOP/);
  });
});

describe('with wind the ETA iteration still converges across a stop', () => {
  it('headwind on leg 1 and tailwind on leg 2 change the time but keep the ground time', () => {
    const data = synthData({ windKt: 20, windFromDeg: 270 });
    const a = makeCrossSection('EBZW EBBR* EBAW', data, 1, 0, 3500, 0, 15);
    const b = makeCrossSection('EBZW EBBR* EBAW', data, 1, 0, 3500, 0, 0);
    expect(hoursOf(a) - hoursOf(b)).toBeCloseTo(0.25, 2);
    expect(a.etaIterations).toBeLessThanOrEqual(5);
  });
});

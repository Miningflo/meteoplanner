import { describe, expect, it } from 'vitest';
import { fmtLocal, fmtUtc, parseInputValue, toInputValue, tomorrow0900Local, wallToUtc } from '../src/time';
import { isoPolylines, isoSegments } from '../src/render/contour';

describe('UTC / Europe/Brussels', () => {
  it('winter (CET, UTC+1) and summer (CEST, UTC+2)', () => {
    expect(new Date(wallToUtc(2026, 12, 12, 9, 0, 'Europe/Brussels')).toISOString()).toBe('2026-12-12T08:00:00.000Z');
    expect(new Date(wallToUtc(2026, 7, 1, 9, 0, 'Europe/Brussels')).toISOString()).toBe('2026-07-01T07:00:00.000Z');
  });
  it('round-trips the datetime-local value in both zones', () => {
    const ms = Date.UTC(2026, 11, 11, 17, 30);
    expect(toInputValue(ms, 'UTC')).toBe('2026-12-11T17:30');
    expect(toInputValue(ms, 'Europe/Brussels')).toBe('2026-12-11T18:30');
    expect(parseInputValue('2026-12-11T18:30', 'Europe/Brussels')).toBe(ms);
    expect(parseInputValue('2026-12-11T17:30', 'UTC')).toBe(ms);
    expect(fmtUtc(ms)).toBe('17:30Z'); expect(fmtLocal(ms)).toBe('18:30');
  });
  it('tomorrow 09:00 local is a day ahead in Brussels time, also across midnight UTC', () => {
    const now = Date.UTC(2026, 11, 11, 23, 30); // 00:30 on the 12th in Brussels
    expect(new Date(tomorrow0900Local(now)).toISOString()).toBe('2026-12-13T08:00:00.000Z');
  });
  it('handles the spring DST change (2026-03-29)', () => {
    expect(new Date(wallToUtc(2026, 3, 29, 9, 0, 'Europe/Brussels')).toISOString()).toBe('2026-03-29T07:00:00.000Z');
    expect(new Date(wallToUtc(2026, 3, 28, 9, 0, 'Europe/Brussels')).toISOString()).toBe('2026-03-28T08:00:00.000Z');
  });
});

describe('isotherm extraction (marching squares)', () => {
  it('a vertical gradient crossing 0 at row 1.5 gives a horizontal line there', () => {
    const f = [[10, 5, -5, -10], [10, 5, -5, -10], [10, 5, -5, -10]];
    const segs = isoSegments(f, 0);
    expect(segs.length).toBe(2);
    for (const [, ak, , bk] of segs) { expect(ak).toBeCloseTo(1.5, 9); expect(bk).toBeCloseTo(1.5, 9); }
  });
  it('interpolates the crossing position linearly and skips cells with missing data', () => {
    const f = [[6, -2], [6, -2], [NaN, NaN]];
    const segs = isoSegments(f, 0);
    expect(segs.length).toBe(1);
    expect(segs[0][1]).toBeCloseTo(0.75, 9);
    expect(isoSegments([[NaN, 1], [1, 1]], 0)).toEqual([]);
  });
});

describe('contour polylines', () => {
  it('a straight crossing becomes ONE polyline, not one stroke per cell', () => {
    const f = Array.from({ length: 6 }, () => [10, 5, -5, -10]);
    const lines = isoPolylines(f, 0);
    expect(lines.length).toBe(1);
    expect(lines[0].length).toBe(6); // one vertex per column
    for (const [, k] of lines[0]) expect(k).toBeCloseTo(1.5, 9);
    const xs = lines[0].map((p) => p[0]);
    expect(xs.slice().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5].map((v) => v));
  });
  it('a closed ring is stitched into one closed polyline; two separate features stay separate', () => {
    const ring = [[0, 0, 0, 0, 0], [0, 5, 5, 5, 0], [0, 5, 9, 5, 0], [0, 5, 5, 5, 0], [0, 0, 0, 0, 0]];
    const r = isoPolylines(ring, 4);
    expect(r.length).toBe(1);
    expect(r[0][0][0]).toBeCloseTo(r[0][r[0].length - 1][0], 9);
    const two = [[0, 9, 0, 0, 0, 9, 0]];
    expect(isoPolylines([[0, 9, 0], [0, 9, 0]].concat([]), 4).length).toBe(2);
    void two;
  });
});

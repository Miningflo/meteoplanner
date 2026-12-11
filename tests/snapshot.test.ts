import { describe, expect, it } from 'vitest';
import { parseSnapshot, snapshotAgeMin } from '../src/data/metar';
import { parseStations } from '../scripts/fetch-weather.mjs';
import { readFileSync } from 'node:fs';

describe('station list file', () => {
  it('parses codes, ignores comments, upper-cases and de-duplicates', () => {
    expect(parseStations('# header\nEBLG ehbk, EHEH\nEBBL  # missing in the open feed\n\nebaw EBLG;EBBR')).toEqual(['EBLG', 'EHBK', 'EHEH', 'EBBL', 'EBAW', 'EBBR']);
    expect(parseStations('toolong  12  # x')).toEqual([]);
  });
  it('the shipped weather-stations.txt covers the home-area stations of the brief', () => {
    const st = parseStations(readFileSync(new URL('../weather-stations.txt', import.meta.url), 'utf8'));
    for (const id of ['EBLG', 'EHBK', 'EHEH', 'EBAW', 'EBBR', 'EBCI', 'EBBL']) expect(st).toContain(id);
    expect(st.length).toBeLessThanOrEqual(60);
  });
});

describe('snapshot format', () => {
  it('reads what scripts/fetch-weather.mjs writes', () => {
    const s = parseSnapshot<{ icaoId: string }>({ fetchedAt: '2026-12-11T18:07:00.000Z', stations: ['EBLG'], data: [{ icaoId: 'EBLG' }] });
    expect(s.fetchedAtMs).toBe(Date.UTC(2026, 11, 11, 18, 7));
    expect(s.data[0].icaoId).toBe('EBLG');
    expect(snapshotAgeMin(s, Date.UTC(2026, 11, 11, 18, 37))).toBe(30);
  });
  it('refuses anything else (e.g. a dev server answering with index.html)', () => {
    expect(() => parseSnapshot({})).toThrow();
    expect(() => parseSnapshot({ fetchedAt: 'yesterday', stations: [], data: [] })).toThrow();
    expect(() => parseSnapshot({ fetchedAt: '2026-12-11T18:07:00Z', stations: 'EBLG', data: [] })).toThrow();
  });
});

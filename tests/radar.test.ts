import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseRadarMeta, radarTileUrl, RADAR_MAX_NATIVE_ZOOM } from '../src/data/radar';

const real = JSON.parse(readFileSync(new URL('./fixtures/rainviewer-maps.json', import.meta.url), 'utf8'));

describe('RainViewer metadata (real response)', () => {
  const m = parseRadarMeta(real);
  it('13 observed frames in time order, host kept, no satellite on the free tier', () => {
    expect(m.host).toBe('https://tilecache.rainviewer.com');
    expect(m.frames.length).toBe(13);
    for (let i = 1; i < m.frames.length; i++) expect(m.frames[i].timeMs).toBeGreaterThan(m.frames[i - 1].timeMs);
    expect(m.frames[1].timeMs - m.frames[0].timeMs).toBe(600000);          // 10-minute steps
    expect(m.hasSatellite).toBe(false);
  });
  it('tile template is the tested URL scheme and keeps the {z}/{x}/{y} placeholders for Leaflet', () => {
    const u = radarTileUrl(m.host, m.frames[0].path);
    expect(u).toMatch(/^https:\/\/tilecache\.rainviewer\.com\/v2\/radar\/[0-9a-f]+\/256\/\{z\}\/\{x\}\/\{y\}\/2\/1_1\.png$/);
  });
  it('native zoom limit is 7 (zoom 8+ returned only a placeholder image)', () => { expect(RADAR_MAX_NATIVE_ZOOM).toBe(7); });
  it('rejects unexpected metadata instead of guessing', () => {
    expect(() => parseRadarMeta({})).toThrow();
    expect(() => parseRadarMeta({ host: 'x', radar: { past: [] } })).toThrow();
  });
});

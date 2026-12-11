// RainViewer radar tiles (https://www.rainviewer.com/api.html).
// Checked 2026-12-11: weather-maps.json and the tiles send CORS *; 13 past frames (10-minute steps); native tiles exist up to
// zoom 7 (zoom 8+ returns a 1 370-byte placeholder, so Leaflet is told maxNativeZoom 7 and upscales); the free API's `satellite`
// and `nowcast` lists were empty. Terms as far as they could be read: personal and educational use, credit with a link,
// no published rate limit but "cache aggressively" — so this layer is opt-in and refreshes metadata at most every 5 minutes.
const META_URL = 'https://api.rainviewer.com/public/weather-maps.json';

export const RADAR_MAX_NATIVE_ZOOM = 7;
export const RADAR_REFRESH_MS = 5 * 60 * 1000;
export const RADAR_ATTRIBUTION = 'Radar: <a href="https://www.rainviewer.com/" target="_blank" rel="noopener noreferrer">RainViewer</a>';

export interface RadarFrame { timeMs: number; path: string }
export interface RadarMeta { host: string; frames: RadarFrame[]; generatedMs: number; hasSatellite: boolean }

/** Parse weather-maps.json; only observed radar frames are used (nowcast is not part of this layer). */
export function parseRadarMeta(json: unknown): RadarMeta {
  const j = json as { host?: string; generated?: number; radar?: { past?: { time: number; path: string }[] }; satellite?: { infrared?: unknown[] } };
  if (!j?.host || !Array.isArray(j.radar?.past) || j.radar!.past!.length === 0) throw new Error('unexpected RainViewer metadata');
  return {
    host: j.host,
    frames: j.radar!.past!.map((f) => ({ timeMs: f.time * 1000, path: f.path })).sort((a, b) => a.timeMs - b.timeMs),
    generatedMs: (j.generated ?? 0) * 1000,
    hasSatellite: (j.satellite?.infrared?.length ?? 0) > 0,
  };
}

/** Leaflet tile URL template: 256 px tiles, colour scheme 2, smoothed, snow shown (the combination that was tested). */
export const radarTileUrl = (host: string, path: string): string => `${host}${path}/256/{z}/{x}/{y}/2/1_1.png`;

export async function fetchRadarMeta(): Promise<RadarMeta> {
  const r = await fetch(META_URL, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`RainViewer HTTP ${r.status}`);
  return parseRadarMeta(await r.json());
}

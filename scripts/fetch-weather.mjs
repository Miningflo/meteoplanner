// Fetches METAR and TAF for the stations in weather-stations.txt from aviationweather.gov (server side, so CORS does not matter)
// and writes data/metar.json and data/taf.json. Used by the scheduled GitHub Actions workflow, and locally for development:
//   node scripts/fetch-weather.mjs [output dir]      (default: public/data, served by `npm run dev`)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const API = 'https://aviationweather.gov/api/data';
const CHUNK = 30;

/** Station codes from the text of weather-stations.txt: '#' comments, ICAO codes separated by whitespace/commas, upper-cased, unique. */
export function parseStations(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    for (const tok of line.replace(/#.*$/, '').split(/[\s,;]+/)) {
      const t = tok.trim().toUpperCase();
      if (/^[A-Z0-9]{4}$/.test(t) && !out.includes(t)) out.push(t);
    }
  }
  return out;
}

async function get(kind, ids, attempt = 0) {
  const r = await fetch(`${API}/${kind}?ids=${ids.join(',')}&format=json`, { headers: { 'User-Agent': 'meteo-planner-weather-job', Accept: 'application/json' } });
  if (!r.ok) {
    if (attempt < 2) { await new Promise((res) => setTimeout(res, 3000 * (attempt + 1))); return get(kind, ids, attempt + 1); }
    throw new Error(`${kind}: HTTP ${r.status}`);
  }
  const t = await r.text();
  return t.trim() ? JSON.parse(t) : []; // an empty body means no station matched
}

export async function fetchAll(stations) {
  const result = {};
  for (const kind of ['metar', 'taf']) {
    result[kind] = [];
    for (let i = 0; i < stations.length; i += CHUNK) result[kind].push(...(await get(kind, stations.slice(i, i + CHUNK))));
  }
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const outDir = process.argv[2] ?? join(root, 'public', 'data');
  const stations = parseStations(readFileSync(join(root, 'weather-stations.txt'), 'utf8'));
  const { metar, taf } = await fetchAll(stations);
  if (metar.length === 0 && taf.length === 0) throw new Error('aviationweather.gov returned nothing for any station — not publishing an empty snapshot');
  mkdirSync(outDir, { recursive: true });
  const fetchedAt = new Date().toISOString();
  writeFileSync(join(outDir, 'metar.json'), JSON.stringify({ fetchedAt, stations, data: metar }));
  writeFileSync(join(outDir, 'taf.json'), JSON.stringify({ fetchedAt, stations, data: taf }));
  const has = (arr) => new Set(arr.map((x) => x.icaoId));
  console.log(`${fetchedAt}: ${stations.length} stations requested -> METAR ${metar.length}, TAF ${taf.length}`);
  console.log('no METAR for:', stations.filter((s) => !has(metar).has(s)).join(' ') || '–');
  console.log('no TAF for  :', stations.filter((s) => !has(taf).has(s)).join(' ') || '–');
  console.log(`written to ${outDir}`);
}

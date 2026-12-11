// Build-time filter of the OurAirports CSV (public domain) -> src/data-build/airports.json
// Also writes src/data-build/runways.json (true headings) for the same airports.
// Usage: node scripts/build-airports.mjs [airports.csv] [runways.csv]   (downloads them if no path is given)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const URL_CSV = 'https://davidmegginson.github.io/ourairports-data/airports.csv';
const URL_RWY = 'https://davidmegginson.github.io/ourairports-data/runways.csv';
const COUNTRIES = new Set(['BE', 'NL', 'LU', 'DE', 'FR', 'GB']); // Benelux + neighbours
const TYPES = { large_airport: 'L', medium_airport: 'M', small_airport: 'S' };

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const arg = process.argv[2];
const text = arg ? readFileSync(arg, 'utf8') : await (await fetch(URL_CSV)).text();
const rows = parseCsv(text);
const head = rows.shift();
const ix = Object.fromEntries(head.map((h, i) => [h, i]));
const out = [];
for (const r of rows) {
  const ident = r[ix.ident];
  if (!COUNTRIES.has(r[ix.iso_country])) continue;
  const t = TYPES[r[ix.type]];
  if (!t || !/^[A-Z]{4}$/.test(ident)) continue;
  const lat = Number(r[ix.latitude_deg]), lon = Number(r[ix.longitude_deg]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
  const elev = r[ix.elevation_ft] === '' ? null : Number(r[ix.elevation_ft]);
  // [icao, name, lat, lon, elevation ft, type, country]
  out.push([ident, r[ix.name], +lat.toFixed(5), +lon.toFixed(5), elev, t, r[ix.iso_country]]);
}
out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
const dest = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data-build', 'airports.json');
writeFileSync(dest, JSON.stringify(out));
console.log(`wrote ${out.length} airports -> ${dest}`);
console.log('EBZW:', out.find((a) => a[0] === 'EBZW'), ' EBBL:', out.find((a) => a[0] === 'EBBL'));

// ---- runways: [le_ident, le_heading_true, he_ident, he_heading_true, length_ft, surface] per open runway ----
const idents = new Set(out.map((a) => a[0]));
const rtext = process.argv[3] ? readFileSync(process.argv[3], 'utf8') : await (await fetch(URL_RWY)).text();
const rrows = parseCsv(rtext);
const rh = rrows.shift();
const ri = Object.fromEntries(rh.map((h, i) => [h, i]));
const hdg = (x) => (x === '' || x === undefined ? null : Math.round(Number(x)));
const runways = {};
for (const r of rrows) {
  const id = r[ri.airport_ident];
  if (!idents.has(id) || r[ri.closed] === '1') continue;
  (runways[id] ??= []).push([r[ri.le_ident], hdg(r[ri.le_heading_degT]), r[ri.he_ident], hdg(r[ri.he_heading_degT]), Number(r[ri.length_ft]) || null, r[ri.surface] || null]);
}
const rdest = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data-build', 'runways.json');
writeFileSync(rdest, JSON.stringify(runways));
console.log(`wrote runways for ${Object.keys(runways).length} airports -> ${rdest}`);
console.log('EBZW runways:', JSON.stringify(runways.EBZW));

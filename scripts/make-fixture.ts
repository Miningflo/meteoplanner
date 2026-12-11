// Dev script: capture a real Open-Meteo response as a test fixture, and run the pipeline on it.
// Usage: npx vite-node scripts/make-fixture.ts
import { writeFileSync } from 'node:fs';
import { parseRoute } from '../src/geo/route';
import { cumulativeNM, pointsAtDistances, sampleRoute } from '../src/geo/greatcircle';
import { fetchModelData } from '../src/data/openmeteo';
import { fetchElevations } from '../src/data/elevation';
import { computeCrossSection } from '../src/met/crosssection';
import { DEFAULT_CLOUD } from '../src/met/cloud';

const wps = parseRoute('EBZW EBAW');
const total = cumulativeNM(wps).at(-1)!;
const n = Math.max(1, Math.ceil(total / (10 / 1.852)));
const fetchD = Array.from({ length: n + 1 }, (_, k) => (total * k) / n);
const fpts = pointsAtDistances(wps, fetchD);
const { data } = await fetchModelData('icon_d2', fpts, console.log);
const samples = sampleRoute(wps, 5 / 1.852);
const terrain = await fetchElevations(samples);
// trim to 12 hours to keep the fixture small
const keep = 13;
const trimmed = { ...data, times: data.times.slice(0, keep), points: data.points.map((p) => ({ ...p, hourly: Object.fromEntries(Object.entries(p.hourly).map(([k, v]) => [k, v.slice(0, keep)])) })) };
writeFileSync('tests/fixtures/icon-d2-ebzw-ebaw.json', JSON.stringify({ route: 'EBZW EBAW', fetchD, data: trimmed, terrain, samples: samples.length }));
console.log('run', new Date(data.runInitMs).toISOString(), 'points', data.points.length, 'samples', samples.length, 'total NM', total.toFixed(1));

const dep = data.times[2];
const cs = computeCrossSection({ waypoints: wps, samples, terrainM: terrain, fetchDistances: fetchD, data: trimmed, depMs: dep, aircraft: { tasKt: 100, climbFpm: 650, descentFpm: 500, ceilingFt: 13000 }, cruiseFt: 3500, cloud: DEFAULT_CLOUD, yMaxFt: 12000, rowFt: 250 });
console.log('iterations', cs.etaIterations, 'ETA', new Date(cs.arrMs).toISOString(), 'issues', cs.issues.length);
const seen = new Set<string>(); for (const i of cs.issues) { const k = i.code + i.message.replace(/ \(at.*/, ''); if (!seen.has(k)) { seen.add(k); console.log(' ', i.severity, i.message); } }
const s = cs.samples[3];
console.log('sample3 nodes:'); for (const nd of s.col.nodes) console.log('  ', nd.src.padEnd(7), 'z', nd.z?.toFixed(0), 'p', nd.p?.toFixed(0), 'T', nd.T?.toFixed(1), 'RH', nd.RH?.toFixed(0), 'cc', nd.cc?.toFixed(0), 'u', nd.u?.toFixed(1), 'v', nd.v?.toFixed(1));
console.log('terrain', s.terrainM, 'FL lines', s.flFt.map((x) => x?.toFixed(0)), 'lcl', s.lclAmslFt?.toFixed(0), 'fzl', s.fzlFt?.toFixed(0), '0C', s.zeroCFt?.toFixed(0), 'tail', s.tailKt?.toFixed(1));

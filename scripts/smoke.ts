// Dev script: run the pipeline for the validation routes / models on live data and print a summary.
// Usage: npx vite-node scripts/smoke.ts
import { parseRoute } from '../src/geo/route';
import { cumulativeNM, pointsAtDistances, sampleRoute } from '../src/geo/greatcircle';
import { fetchModelData } from '../src/data/openmeteo';
import { fetchElevations } from '../src/data/elevation';
import { computeCrossSection } from '../src/met/crosssection';
import { DEFAULT_CLOUD } from '../src/met/cloud';
import type { ModelId } from '../src/data/models';

async function run(routeTxt: string, model: ModelId) {
  const wps = parseRoute(routeTxt);
  const total = cumulativeNM(wps).at(-1)!;
  const n = Math.max(1, Math.ceil(total / (10 / 1.852)));
  const fetchD = Array.from({ length: n + 1 }, (_, k) => (total * k) / n);
  const { data } = await fetchModelData(model, pointsAtDistances(wps, fetchD), (m) => console.log('   ', m));
  const samples = sampleRoute(wps, 5 / 1.852);
  const terrain = await fetchElevations(samples);
  const cs = computeCrossSection({ waypoints: wps, samples, terrainM: terrain, fetchDistances: fetchD, data, depMs: data.times[3], aircraft: { tasKt: 100, climbFpm: 650, descentFpm: 500, ceilingFt: 13000 }, cruiseFt: 3500, cloud: DEFAULT_CLOUD, yMaxFt: 12000, rowFt: 250 });
  const errs = cs.issues.filter((i) => i.severity === 'error').length, inv = cs.issues.filter((i) => i.code === 'INVERSION').length;
  const maxTerr = Math.max(...terrain) * 3.28084;
  const gs = cs.samples.map((s) => s.gsKt ?? NaN).filter(Number.isFinite);
  const zc = cs.samples.map((s) => s.zeroCFt).filter((x): x is number => x !== undefined), fz = cs.samples.map((s) => s.fzlFt).filter((x): x is number => x !== undefined);
  console.log(`${model.padEnd(13)} ${routeTxt.padEnd(24)} ${total.toFixed(0).padStart(4)} NM  ${((cs.arrMs - cs.depMs) / 60000).toFixed(0)} min  GS ${Math.min(...gs).toFixed(0)}–${Math.max(...gs).toFixed(0)} kt  maxTerrain ${maxTerr.toFixed(0)} ft  samples ${samples.length}  errors ${errs}  inversions ${inv}  iter ${cs.etaIterations}  0°C ${zc.length ? Math.round(zc.reduce((a, b) => a + b) / zc.length) : '–'} ft vs model fzl ${fz.length ? Math.round(fz.reduce((a, b) => a + b) / fz.length) : 'n/a'} ft`);
  for (const m of new Set(cs.issues.filter((i) => i.severity !== 'info').map((i) => i.message.replace(/ \(at.*/, '')))) console.log('     issue:', m);
}
for (const r of ['EBZW EBAW', 'EBZW EBSP', 'EBZW 50.13,5.79 ELLX']) await run(r, 'icon_d2');
for (const m of ['icon_eu', 'ecmwf_ifs025'] as const) await run('EBZW EBAW', m);

// DOM panels for Phase 2: wind/temp table, METAR/TAF, canvas fitting.
import type { CrossSection } from '../met/crosssection';
import { formatCell, TABLE_ALTS_FT, windTempTable } from '../met/tables';
import { decodeMetar, decodeTaf, type AwcMetar, type AwcTaf } from '../met/metar';
import { distanceNM } from '../geo/greatcircle';
import { findAirport } from '../data/airports';
import { fmtLocal, fmtUtc, fmtUtcDateTime } from '../time';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Size a canvas for the device pixel ratio and return a context in CSS pixels. */
export function fitCanvas(canvas: HTMLCanvasElement, cssW: number, cssH: number): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  canvas.style.width = `${cssW}px`; canvas.style.height = `${cssH}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function renderTable(el: HTMLElement, cs: CrossSection | null) {
  if (!cs) { el.innerHTML = '<p class="note">No cross-section yet.</p>'; return; }
  const rows = windTempTable(cs);
  const head = TABLE_ALTS_FT.map((a) => `<th>${a.toLocaleString('en-GB')} ft</th>`).join('');
  const timeMode = cs.mode === 'time';
  const cells = (r: (typeof rows)[number]) => r.cells.map((c) => `<td class="${c.missing ? 'miss' : ''}">${esc(formatCell(c))}</td>`).join('');
  const body = timeMode
    ? rows.map((r) => `<tr><th>${esc(r.label)}</th><td>${fmtLocal(r.etaMs)} LT</td>${cells(r)}</tr>`).join('')
    : rows.map((r) => `<tr><th>${esc(r.label)}</th><td>${r.d.toFixed(0)} NM</td><td>${fmtUtc(r.etaMs)} (${fmtLocal(r.etaMs)} LT)</td>${cells(r)}</tr>`).join('');
  const lead = timeMode ? '<th>Time (UTC)</th><th>Local</th>' : '<th>Point</th><th>Dist.</th><th>ETA</th>';
  el.innerHTML = `<table class="gamet"><thead><tr>${lead}${head}</tr></thead><tbody>${body}</tbody></table>
    <p class="note">Wind true direction/speed in kt, temperature in °C, at heights AMSL, ${timeMode ? `over ${esc(cs.waypoints[0].name)}, every 3 hours` : 'for the ETA at each point'}. ${esc(cs.modelLabel)}, run ${fmtUtcDateTime(cs.runInitMs)}; ${timeMode ? 'interpolated linearly in time between forecast hours.' : 'interpolated in time and along the route like the cross-section.'} A model-derived approximation of GAMET section II — the official GAMET is a forecaster's product.</p>`;
}

export interface StationResult { icao: string; name: string; lat: number; lon: number; metar?: AwcMetar; taf?: AwcTaf }

export const DEFAULT_STATIONS = ['EBLG', 'EHBK', 'EHEH', 'EBAW', 'EBBR', 'EBCI', 'EBBL'];

export function stationList(routeIcaos: string[]): string[] {
  const ids = [...DEFAULT_STATIONS];
  for (const i of routeIcaos) if (/^[A-Z]{4}$/.test(i) && !ids.includes(i)) ids.push(i);
  return ids.slice(0, 30);
}

export type MetarSource = 'worker' | 'snapshot' | 'none';

export function renderMetar(el: HTMLElement, opts: { source: MetarSource; from: { name: string; lat: number; lon: number }; results: StationResult[]; error?: string; loading?: boolean; nowMs: number; departureIcao?: string; /** snapshot mode: when it was fetched and which stations it covers */ snapshot?: { fetchedMs: number; stations: string[] } }) {
  if (opts.source === 'none') {
    el.innerHTML = `<p class="note">No METAR/TAF source. aviationweather.gov sends no CORS headers, so the browser cannot read it directly. Either publish the site with the scheduled GitHub Actions workflow (it writes <code>data/metar.json</code> next to the app), run <code>npm run fetch:weather</code> for local development, or enter a proxy Worker URL under <b>Data sources</b>. Until then use <a href="https://aviationweather.gov/" target="_blank" rel="noopener">aviationweather.gov</a> or skeyes.</p>`;
    return;
  }
  if (opts.loading) { el.innerHTML = '<p class="note">Loading METAR/TAF…</p>'; return; }
  if (opts.error) { el.innerHTML = `<p class="note" style="color:#b3261e">${esc(opts.error)}</p>`; return; }
  const sorted = opts.results.map((r) => ({ r, d: distanceNM(opts.from, r) })).sort((a, b) => a.d - b.d);
  const parts: string[] = [];
  if (opts.snapshot) {
    const age = Math.round((opts.nowMs - opts.snapshot.fetchedMs) / 60000);
    parts.push(`<p class="note"><b>Snapshot</b> fetched ${fmtUtc(opts.snapshot.fetchedMs)} (${age} min ago) by the scheduled GitHub Actions job — not live. ${age > 45 ? '<b style="color:#b3261e">The snapshot is old: the job may be delayed or have failed; use aviationweather.gov or skeyes for current reports.</b> ' : ''}Only the airports in <code>weather-stations.txt</code> are included.</p>`);
  }
  const available = sorted.filter((x) => x.r.metar).slice(0, 3).map((x) => `${x.r.icao} ${x.d.toFixed(0)} NM`);
  if (opts.departureIcao && !sorted.some((x) => x.r.icao === opts.departureIcao && x.r.metar)) {
    parts.push(`<p class="note"><b>${esc(opts.departureIcao)}</b> has no METAR/TAF in the open feed. Nearest stations with a METAR: ${esc(available.join(' · ') || 'none')} (distance from ${esc(opts.from.name)}).</p>`);
  }
  for (const { r, d } of sorted) {
    if (!r.metar && !r.taf) {
      if (r.icao === opts.departureIcao) continue; // already explained in the note above
      const missing = opts.snapshot && !opts.snapshot.stations.includes(r.icao);
      const msg = missing ? `${r.icao}: not in the snapshot — add it to weather-stations.txt` : r.icao === 'EBBL' ? 'EBBL: not available from open sources — check ops.skeyes.be' : `${r.icao}: no METAR/TAF in the open feed`;
      parts.push(`<div class="station na"><h3>${esc(msg)} <small>(${d.toFixed(0)} NM from ${esc(opts.from.name)})</small></h3></div>`);
      continue;
    }
    let h = `<div class="station"><h3>${esc(r.icao)} ${esc(r.name)} <small>${d.toFixed(0)} NM from ${esc(opts.from.name)}</small>`;
    if (r.metar) {
      const m = decodeMetar(r.metar, opts.nowMs);
      h += `${m.category ? `<span class="badge ${esc(m.category)}">${esc(m.category)}</span>` : ''}${m.stale ? `<span class="badge stale">STALE ${m.ageMin} min</span>` : ''}</h3>`;
      h += `<div><b>METAR</b> ${fmtUtc(m.obsMs)} · ${m.ageMin} min old</div><pre>${esc(m.raw)}</pre>`;
      h += `<div class="dec">wind ${esc(m.wind)} · visibility ${esc(m.visibility)}${m.weather.length ? ` · ${esc(m.weather.join(', '))}` : ''} · cloud ${esc(m.clouds.join(', ') || '—')} · ${esc(m.temp)} · ${esc(m.qnh)}</div>`;
    } else h += '</h3><div class="note">no METAR in the open feed</div>';
    if (r.taf) {
      const t = decodeTaf(r.taf);
      h += `<details><summary><b>TAF</b> valid ${esc(t.valid)}</summary><pre>${esc(t.rawLines.join('\n'))}</pre><div class="dec">${t.groups.map((g) => `<div><b>${esc(g.label)}</b> ${esc(g.period)}: ${esc(g.text)}</div>`).join('')}</div></details>`;
    }
    parts.push(h + '</div>');
  }
  el.innerHTML = parts.join('') + '<p class="note">Decoded from the raw report; the raw text is authoritative. Times are UTC.</p>';
}

export function airportOrNull(icao: string) { return findAirport(icao) ?? null; }

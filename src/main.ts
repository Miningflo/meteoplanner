import './style.css';
import { fetchAirfield, type AirfieldRef } from './data/airfield';
import { findAirport, runwayEnds } from './data/airports';
import { fetchElevations } from './data/elevation';
import { fetchMetars, fetchSnapshot, fetchTafs } from './data/metar';
import type { AwcMetar, AwcTaf } from './met/metar';
import { MODELS, MODEL_ORDER, type ModelId } from './data/models';
import { cachePrune } from './data/cache';
import { estimateCalls, fetchModelData, OpenMeteoError, RateLimitError, rateLimitMessage, type ModelData } from './data/openmeteo';
import { corridorPoints, cumulativeNM, pointsAtDistances, sampleRoute, type RoutePoint } from './geo/greatcircle';
import { parseRoute, routeToText, RouteParseError, type Waypoint } from './geo/route';
import { DEFAULT_CLOUD, type CloudSettings } from './met/cloud';
import { computeCrossSection, computeTimeSection, describeAt, TimeRangeError, type Aircraft, type CrossSection } from './met/crosssection';
import { ChartView, DEFAULT_LAYERS, type LayerKey, type Layers } from './render/chart';
import { fmtLocalDateTime, fmtUtcDateTime, parseInputValue, tomorrow0900Local, toInputValue, type Zone } from './time';
import { RouteMap } from './ui/map';
import { fetchRadarMeta, RADAR_REFRESH_MS, type RadarMeta } from './data/radar';
import { buildMeteogram, type AirfieldForecast } from './met/meteogram';
import { drawMeteogram, meteogramHeight } from './render/meteogram';
import { drawSkewT, SKEWT_HEIGHT } from './render/skewt';
import { airportOrNull, fitCanvas, renderMetar, renderTable, stationList, type StationResult } from './ui/panels';
import { renderProducts } from './ui/products';
import { composite, downloadCanvas, pngFilename } from './ui/export';
import { summarizeForAgreement, type AgreementSeries } from './met/agreement';
import { agreementHeight, drawAgreement, MODEL_STYLE } from './render/agreement';
import { fmtLocal, fmtUtc } from './time';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STORE = 'meteoplanner.settings.v1';

interface Settings {
  route: string; model: ModelId; cruise: string; zone: Zone; depMs: number;
  aircraft: Aircraft; cloud: CloudSettings; layers: Layers; sampleKm: number; fetchKm: number; yMax: number;
  alt: string; crossLimit?: number; workerUrl: string; convPct: number; highContrast: boolean; spanH: number; groundMin: number;
}

const roundUp5 = (ms: number) => Math.ceil(ms / 300000) * 300000;
const DEFAULTS: Settings = {
  route: 'EBZW EBAW', model: 'icon_d2', cruise: '3500', zone: 'UTC', depMs: roundUp5(Date.now() + 3600e3),
  aircraft: { tasKt: 100, climbFpm: 650, descentFpm: 500, ceilingFt: 13000 }, // Tecnam P-Mentor
  cloud: DEFAULT_CLOUD, layers: DEFAULT_LAYERS, sampleKm: 5, fetchKm: 10, yMax: 12000,
  alt: '', convPct: 0, highContrast: false, spanH: 36, groundMin: 15, workerUrl: (import.meta.env.VITE_WORKER_URL as string | undefined) ?? '',
};

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Partial<Settings> | null;
    if (!s) return { ...DEFAULTS };
    // the departure time is always re-based to "now + 1 h" on a new visit (a saved time is nearly always stale)
    return { ...DEFAULTS, ...s, aircraft: { ...DEFAULTS.aircraft, ...s.aircraft }, cloud: { ...DEFAULT_CLOUD, ...s.cloud }, layers: { ...DEFAULT_LAYERS, ...s.layers }, depMs: DEFAULTS.depMs };
  } catch { return { ...DEFAULTS }; }
}
const S = loadSettings();
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch { /* storage unavailable */ } };

// ---- elements -----------------------------------------------------------------------------------
const routeEl = $<HTMLInputElement>('route'), modelEl = $<HTMLSelectElement>('model'), cruiseEl = $<HTMLInputElement>('cruise');
const altEl = $<HTMLInputElement>('alt'), depEl = $<HTMLInputElement>('dep'), shiftEl = $<HTMLInputElement>('shift'), shiftOut = $<HTMLOutputElement>('shiftOut'), depInfo = $('depInfo');
const updateBtn = $<HTMLButtonElement>('update'), statusEl = $('status'), bannerEl = $('banner'), readoutEl = $('readout'), legendEl = $('legend');
const num = (id: string) => $<HTMLInputElement>(id);

for (const id of MODEL_ORDER) modelEl.add(new Option(MODELS[id].label, id));

const LAYER_LABELS: Record<LayerKey, string> = { clouds: 'Clouds', iceIdx: 'Icing index', icing: 'Icing mask (simple)', isotherms: 'Isotherms', isotachs: 'Isotachs (≥ 25 kt)', corridor: 'Terrain ±5 NM', sun: 'Day/night band', sky: 'Sky background', flLines: 'FL lines', barbs: 'Wind barbs', temps: 'Temperatures', lcl: 'LCL estimate', path: 'Flight path', wind: 'Wind strip', precip: 'Precip / CAPE' };
const layersEl = $('layers');
for (const k of Object.keys(LAYER_LABELS) as LayerKey[]) {
  const l = document.createElement('label'); l.className = 'inline';
  const c = document.createElement('input'); c.type = 'checkbox'; c.checked = S.layers[k];
  c.addEventListener('change', () => { S.layers[k] = c.checked; save(); render(); });
  l.append(c, ` ${LAYER_LABELS[k]}`); layersEl.append(l);
}

// ---- state --------------------------------------------------------------------------------------
interface Loaded { wps: Waypoint[]; samples: RoutePoint[]; fetchD: number[]; fpts: { lat: number; lon: number }[]; data: ModelData; terrain: number[]; terrainMax: number[]; fromCache: boolean }
let loaded: Loaded | null = null;
let cs: CrossSection | null = null;
let busy = false;
/** a notice that must survive recompute(): the rate-limit message shown together with a stored run */
let stickyStatus = false;
let shiftH = 0;

const chart = new ChartView($<HTMLCanvasElement>('chart'), (h) => {
  readoutEl.textContent = h && cs ? describeAt(cs, h.i, h.altFt).join('\n') : 'Hover or tap the chart to read the values behind every point.';
});
const map = new RouteMap($('map'), (w) => { routeEl.value = routeToText(w); markDirty(); });

function setStatus(msg: string, err = false) { statusEl.textContent = msg; statusEl.className = err ? 'err' : ''; }
function markDirty() { updateBtn.classList.add('dirty'); }

function parseCruise(s: string): number | undefined {
  const t = s.trim().toUpperCase().replace(/\s+/g, '');
  const fl = /^FL(\d{2,3})$/.exec(t);
  if (fl) return +fl[1] * 100;
  const v = Number(t.replace(/FT$/, ''));
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

const effectiveDepMs = () => S.depMs + shiftH * 3600e3;

function showDeparture() {
  depEl.value = toInputValue(S.depMs, S.zone);
  shiftOut.textContent = shiftH === 0 ? '±0 h' : `${shiftH > 0 ? '+' : '−'}${Math.abs(shiftH).toFixed(2).replace(/\.?0+$/, '')} h`;
  const e = effectiveDepMs();
  depInfo.textContent = `Departure ${fmtUtcDateTime(e)} · ${fmtLocalDateTime(e)}`;
}


// ---- station mode (one airport) vs route mode ---------------------------------------------------------
const isStation = () => !!loaded && loaded.wps.length === 1;

/** Cross-section (route) or time section (one airport) for one model's data, with the current settings. */
function runModel(data: ModelData, cruiseFt: number): CrossSection {
  const L = loaded!;
  if (L.wps.length === 1) {
    return computeTimeSection({ point: L.wps[0], terrainM: L.terrain[0], data, startMs: effectiveDepMs(), spanH: S.spanH, refAltFt: cruiseFt, cloud: S.cloud, yMaxFt: S.yMax, rowFt: 250, convectivePct: S.convPct });
  }
  return computeCrossSection({
    waypoints: L.wps, samples: L.samples, terrainM: L.terrain, terrainMaxM: L.terrainMax, fetchDistances: L.fetchD, data,
    depMs: effectiveDepMs(), aircraft: S.aircraft, cruiseFt, cloud: S.cloud, yMaxFt: S.yMax, rowFt: 250, convectivePct: S.convPct, groundMin: S.groundMin,
  });
}

/** Labels and visibility of the controls that only make sense in one of the two modes. */
function applyModeUi(count: number) {
  const station = count === 1;
  $('modeInfo').textContent = station ? 'Station mode: weather evolution over this airport (time on the x axis). Add a second point for a route.' : '';
  $('cruiseTitle').textContent = station ? 'Reference altitude' : 'Cruise altitude';
  $('cruiseHint').textContent = station ? 'ft AMSL or FLnnn — for the wind / temperature comparison' : 'ft AMSL or FLnnn';
  $('depLegend').textContent = station ? 'Start time' : 'Departure';
  ($('spanWrap') as HTMLElement).hidden = !station;
  ($('aircraftBox') as HTMLElement).hidden = station;
  $('soundHint').textContent = station ? 'Skew-T over the airport at the start and 12 hours later' : 'Skew-T at departure and destination, for the ETA at each';
}

// ---- Phase 2 panels ------------------------------------------------------------------------------
const tableEl = $('table'), soundEl = $('soundings'), meteoEl = $('meteograms'), meteoStatus = $('meteoStatus'), metarEl = $('metar');
interface MeteoItem { ref: AirfieldRef; role: 'dep' | 'via' | 'dest' | 'alt'; wpIndex?: number; fc?: AirfieldForecast; error?: string }
let meteoItems: MeteoItem[] = [];
let metarState: { results: StationResult[]; error?: string; loading?: boolean } = { results: [] };

function refOf(w: Waypoint): AirfieldRef {
  const a = w.icao ? airportOrNull(w.icao) : null;
  return a ? { icao: a.icao, name: a.name, lat: a.lat, lon: a.lon, elevFt: a.elevFt } : { icao: w.name, name: 'point on route', lat: w.lat, lon: w.lon, elevFt: null };
}

function airfieldRefs(wps: Waypoint[]): { ref: AirfieldRef; role: MeteoItem['role']; wpIndex?: number }[] {
  const out: { ref: AirfieldRef; role: MeteoItem['role']; wpIndex?: number }[] = [{ ref: refOf(wps[0]), role: 'dep', wpIndex: 0 }];
  // every intermediate AIRPORT gets its weather too (a plain coordinate has no airfield)
  wps.forEach((w, k) => { if (k > 0 && k < wps.length - 1 && w.icao) out.push({ ref: refOf(w), role: 'via', wpIndex: k }); });
  if (wps.length > 1) out.push({ ref: refOf(wps[wps.length - 1]), role: 'dest', wpIndex: wps.length - 1 });
  const alt = S.alt.trim().toUpperCase();
  const a = alt ? findAirport(alt) : undefined;
  if (a && !out.some((o) => o.ref.icao === a.icao)) out.push({ ref: { icao: a.icao, name: a.name, lat: a.lat, lon: a.lon, elevFt: a.elevFt }, role: 'alt' });
  return out;
}

async function loadMeteograms(wps: Waypoint[]) {
  const refs = airfieldRefs(wps);
  meteoItems = refs.map((r) => ({ ...r }));
  meteoStatus.textContent = 'Loading airfield forecasts…';
  drawMeteograms();
  await Promise.all(meteoItems.map(async (it) => {
    try { it.fc = await fetchAirfield(S.model, it.ref); } catch (e) { it.error = e instanceof RateLimitError ? rateLimitMessage(e) : (e as Error).message; }
  }));
  meteoStatus.textContent = '';
  drawMeteograms();
}

function drawMeteograms() {
  meteoEl.innerHTML = '';
  const W = Math.max(320, Math.floor(meteoEl.clientWidth || 900));
  for (const it of meteoItems) {
    const box = document.createElement('div'); box.className = 'mg'; meteoEl.append(box);
    if (!it.fc) { box.innerHTML = `<p class="note"><b>${it.ref.icao}</b>: ${it.error ? 'forecast unavailable — ' + it.error : 'loading…'}</p>`; continue; }
    const dep = effectiveDepMs();
    const nowH = Math.floor(Date.now() / 3600e3) * 3600e3;
    const times = it.fc.hourlyTimes;
    const start = Math.max(times[0], Math.min(nowH, dep) - 3600e3);
    const end = Math.min(times[times.length - 1], Math.max(start + 36 * 3600e3, dep + 12 * 3600e3));
    const mg = buildMeteogram(it.fc, runwayEnds(it.ref.icao), start, end);
    let marks: { label: string; ms: number }[] = [];
    if (it.role === 'dep') marks = [{ label: cs?.mode === 'time' ? 'start' : 'dep', ms: dep }];
    else if (cs && it.role === 'via') {
      const smp = cs.samples.find((x) => x.waypoint === it.wpIndex);
      if (smp) marks = smp.departMs !== undefined ? [{ label: 'arr', ms: smp.etaMs }, { label: 'dep', ms: smp.departMs }] : [{ label: 'ETA', ms: smp.etaMs }];
    } else if (cs) marks = [{ label: 'ETA', ms: cs.arrMs }];
    const canvas = document.createElement('canvas'); box.append(canvas);
    const H = meteogramHeight();
    drawMeteogram(fitCanvas(canvas, W, H), W, H, mg, { marks, crossLimitKt: S.crossLimit, highContrast: S.highContrast });
  }
}

function drawSoundings() {
  soundEl.innerHTML = '';
  if (!cs || !loaded) { soundEl.innerHTML = '<p class="note">No cross-section yet.</p>'; return; }
  const full = (soundEl.clientWidth || 900);
  const W = full >= 700 ? Math.floor((full - 10) / 2) : full;
  const n = cs.samples.length;
  // route: departure and destination at their ETAs; station: the start and 12 h later
  const picks: [number, string][] = cs.mode === 'time' ? [[0, `${loaded.wps[0].name} · start`], [Math.min(n - 1, 12), `${loaded.wps[0].name} · +${Math.min(n - 1, 12)} h`]] : [[0, loaded.wps[0].name], [n - 1, loaded.wps[loaded.wps.length - 1].name]];
  picks.forEach(([idx, name]) => {
    const s = cs!.samples[idx as number];
    const canvas = document.createElement('canvas'); soundEl.append(canvas);
    drawSkewT(fitCanvas(canvas, W, SKEWT_HEIGHT), W, SKEWT_HEIGHT, {
      title: `${name} · ${cs!.mode === 'time' ? 'at' : 'ETA'} ${fmtUtc(s.etaMs)} (${fmtLocal(s.etaMs)} LT)`,
      subtitle: `${cs!.modelLabel} · run ${fmtUtcDateTime(cs!.runInitMs)}`,
      subtitle2: `valid ${fmtUtc(s.tb.t0)}×${(1 - s.tb.f).toFixed(2)} + ${fmtUtc(s.tb.t1)}×${s.tb.f.toFixed(2)} (linear in time) · ${s.lat.toFixed(2)}°N ${s.lon.toFixed(2)}°E`,
      col: s.col, groundM: s.terrainM, plannedFt: cs!.cruiseFt, plannedLabel: cs!.mode === 'time' ? 'reference' : 'planned',
    });
  });
}

async function loadMetar(wps: Waypoint[]) {
  const from = { name: wps[0].name, lat: wps[0].lat, lon: wps[0].lon };
  const departureIcao = wps[0].icao;
  const render = (extra: Partial<Parameters<typeof renderMetar>[1]>) => renderMetar(metarEl, { source: S.workerUrl ? 'worker' : 'snapshot', from, results: [], nowMs: Date.now(), departureIcao, ...extra });
  render({ loading: true });
  try {
    const icaos = [...wps.map((w) => w.icao), S.alt.trim().toUpperCase()].filter((x): x is string => !!x);
    const ids = stationList(icaos);
    let ms: AwcMetar[], ts: AwcTaf[], snapshot: { fetchedMs: number; stations: string[] } | undefined;
    if (S.workerUrl) {
      [ms, ts] = await Promise.all([fetchMetars(S.workerUrl, ids), fetchTafs(S.workerUrl, ids)]);
    } else {
      const [sm, st] = await Promise.all([fetchSnapshot<AwcMetar>('metar'), fetchSnapshot<AwcTaf>('taf')]);
      if (!sm && !st) { render({ source: 'none', loading: false }); return; }
      ms = sm?.data ?? []; ts = st?.data ?? [];
      snapshot = { fetchedMs: (sm ?? st)!.fetchedAtMs, stations: (sm ?? st)!.stations };
    }
    const results: StationResult[] = [];
    // snapshot mode shows the snapshot's stations; proxy mode the default list plus the route's airports
    const shown = snapshot ? [...new Set([...snapshot.stations, ...ids])] : ids;
    for (const id of shown) {
      const ap = findAirport(id), metar = ms.find((m) => m.icaoId === id), taf = ts.find((t) => t.icaoId === id);
      const lat = ap?.lat ?? metar?.lat ?? taf?.lat, lon = ap?.lon ?? metar?.lon ?? taf?.lon;
      if (lat === undefined || lon === undefined) continue;
      results.push({ icao: id, name: ap?.name ?? metar?.name ?? taf?.name ?? '', lat, lon, metar, taf });
    }
    metarState = { results };
    render({ results, snapshot });
  } catch (e) { metarState = { results: [], error: `METAR/TAF failed: ${(e as Error).message}` }; render({ error: metarState.error }); }
}

// ---- model agreement -----------------------------------------------------------------------------
const agreeEl = $('agreement'), agreeNotes = $('agreeNotes'), agreeStatus = $('agreeStatus'), agreeBtn = $<HTMLButtonElement>('agreeBtn'), agreePick = $('agreePick');
const agreeData = new Map<ModelId, ModelData>(), agreeErr = new Map<ModelId, string>();
for (const id of MODEL_ORDER) {
  const l = document.createElement('label'); l.className = 'inline';
  const c = document.createElement('input'); c.type = 'checkbox'; c.checked = true; c.value = id; c.name = 'agree';
  const sw = document.createElement('span'); sw.textContent = '■'; sw.style.color = MODEL_STYLE[id].color;
  l.append(c, sw, ` ${MODELS[id].label}`); agreePick.append(l);
}

async function runAgreement() {
  if (!loaded || agreeBtn.disabled) return;
  agreeBtn.disabled = true; agreeErr.clear();
  try {
    const picked = [...document.querySelectorAll<HTMLInputElement>('input[name=agree]:checked')].map((c) => c.value as ModelId);
    if (picked.length < 2) { agreeStatus.textContent = 'Pick at least two models.'; return; }
    for (const m of picked) {
      if (agreeData.has(m)) continue;
      if (m === S.model) { agreeData.set(m, loaded.data); continue; }
      try {
        agreeStatus.textContent = `Fetching ${MODELS[m].label}…`;
        agreeData.set(m, (await fetchModelData(m, loaded.fpts, (t) => { agreeStatus.textContent = t; })).data);
      } catch (e) { agreeErr.set(m, e instanceof RateLimitError ? rateLimitMessage(e) : (e as Error).message); if (e instanceof RateLimitError) break; }
    }
    agreeStatus.textContent = '';
    drawAgreementPanel(picked);
  } finally { agreeBtn.disabled = false; }
}

function drawAgreementPanel(picked?: ModelId[]) {
  if (!loaded || agreeData.size === 0) return;
  const want = picked ?? [...document.querySelectorAll<HTMLInputElement>('input[name=agree]:checked')].map((c) => c.value as ModelId);
  const cruiseFt = parseCruise(cruiseEl.value);
  if (cruiseFt === undefined) return;
  const series: AgreementSeries[] = [], notes: string[] = [];
  for (const m of want) {
    const data = agreeData.get(m);
    if (!data) { if (agreeErr.has(m)) notes.push(`${MODELS[m].label}: not loaded — ${agreeErr.get(m)}`); continue; }
    try {
      series.push(summarizeForAgreement(runModel(data, cruiseFt), m));
      notes.push(`${MODELS[m].label}: ${MODELS[m].note}`);
    } catch (e) { notes.push(`${MODELS[m].label}: ${e instanceof TimeRangeError ? 'the flight is outside this model\'s forecast window' : (e as Error).message}`); }
  }
  agreeNotes.innerHTML = notes.map((n) => `<div>${n.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>`).join('');
  agreeEl.innerHTML = '';
  if (series.length < 2) { agreeEl.innerHTML = '<p class="note">Fewer than two models can be drawn for this flight.</p>'; return; }
  const W = Math.max(320, Math.floor(agreeEl.clientWidth || 900)), H = agreementHeight(series.length);
  const canvas = document.createElement('canvas'); agreeEl.append(canvas);
  drawAgreement(fitCanvas(canvas, W, H), W, H, series, { cruiseFt, yMaxFt: S.yMax, depMs: effectiveDepMs(), highContrast: S.highContrast });
}
/** Tell the user what "Compare models" will cost in free API calls before they press it. */
function updateAgreeCost() {
  if (!loaded) return;
  const picked = [...document.querySelectorAll<HTMLInputElement>('input[name=agree]:checked')].map((c) => c.value as ModelId);
  const need = picked.filter((m) => m !== S.model && !agreeData.has(m));
  const calls = need.reduce((a, m) => a + estimateCalls(MODELS[m], loaded!.fpts.length), 0);
  agreeStatus.textContent = need.length ? `Fetches ${need.length} more model${need.length === 1 ? '' : 's'}: about ${calls} of your 10 000 free daily calls.` : '';
}
document.querySelectorAll<HTMLInputElement>('input[name=agree]').forEach((c) => c.addEventListener('change', updateAgreeCost));
agreeBtn.addEventListener('click', () => void runAgreement());

function renderPhase2() {
  drawAgreementPanel();
  renderTable(tableEl, cs);
  drawSoundings();
  drawMeteograms();
}

// ---- data load ----------------------------------------------------------------------------------
async function update() {
  if (busy) return;
  busy = true; updateBtn.disabled = true; stickyStatus = false;
  try {
    const wps = parseRoute(routeEl.value);
    S.alt = altEl.value.trim().toUpperCase();
    if (S.alt && !findAirport(S.alt)) throw new RouteParseError(`unknown alternate ${S.alt}`);
    map.setRoute(wps);
    applyModeUi(wps.length);
    const station = wps.length === 1;
    const total = station ? 0 : cumulativeNM(wps).at(-1)!;
    if (!station && total < 1) throw new RouteParseError('departure and destination are the same point');
    if (total > 400) throw new RouteParseError(`route is ${total.toFixed(0)} NM; the planner is meant for flights up to 400 NM`);
    // station mode: one model point at the airport, no route samples
    const samples = station ? [] : sampleRoute(wps, S.sampleKm / 1.852);
    const nFetch = Math.max(1, Math.ceil(total / (S.fetchKm / 1.852)));
    const fetchD = station ? [0] : Array.from({ length: nFetch + 1 }, (_, k) => (total * k) / nFetch);
    const fpts = station ? [{ lat: wps[0].lat, lon: wps[0].lon }] : pointsAtDistances(wps, fetchD);
    setStatus(`Fetching ${MODELS[S.model].label} for ${fpts.length} point${fpts.length === 1 ? '' : 's'}…`);
    // terrain under the track and at ±2.5 / ±5 NM either side (highest terrain within the 5 NM corridor)
    const OFFS = [-5, -2.5, 2.5, 5];
    const elevPts = station ? [fpts[0]] : [...samples, ...samples.flatMap((p) => corridorPoints(p, OFFS))];
    const [{ data, fromCache, offline, rateLimited }, elev] = await Promise.all([
      fetchModelData(S.model, fpts, (m) => setStatus(m)),
      fetchElevations(elevPts),
    ]);
    const terrain = station ? [elev[0]] : elev.slice(0, samples.length);
    const terrainMax = station ? terrain : terrain.map((t, i) => Math.max(t, ...elev.slice(samples.length + i * OFFS.length, samples.length + (i + 1) * OFFS.length)));
    loaded = { wps, samples, fetchD, fpts, data, terrain, terrainMax, fromCache };
    agreeData.clear(); agreeErr.clear(); agreeEl.innerHTML = ''; agreeNotes.textContent = '';
    updateBtn.classList.remove('dirty');
    setStatus(rateLimited
      ? `${rateLimitMessage(rateLimited)} Showing the last stored ${MODELS[S.model].label} run ${fmtUtcDateTime(data.runInitMs)} (downloaded ${fmtUtcDateTime(data.fetchedAtMs)}); it may be out of date.`
      : offline
      ? `OFFLINE — showing the last stored ${MODELS[S.model].label} run ${fmtUtcDateTime(data.runInitMs)} (downloaded ${fmtUtcDateTime(data.fetchedAtMs)}); it may be out of date`
      : `${MODELS[S.model].label}: run ${fmtUtcDateTime(data.runInitMs)} · ${fpts.length} model point${fpts.length === 1 ? '' : 's'} · ${fromCache ? 'from cache (no API calls)' : `downloaded ${fmtUtcDateTime(data.fetchedAtMs)} (about ${estimateCalls(MODELS[S.model], fpts.length)} free calls)`}`, !!rateLimited);
    stickyStatus = !!rateLimited;
    updateAgreeCost();
    map.invalidate();
    recompute();
    void loadMeteograms(wps);
    void loadMetar(wps);
  } catch (e) {
    const msg = e instanceof RateLimitError ? rateLimitMessage(e) : e instanceof RouteParseError || e instanceof OpenMeteoError ? e.message : `Failed: ${(e as Error).message}`;
    setStatus(msg, true);
    if (!loaded) chart.set(null, S.layers, msg);
  } finally { busy = false; updateBtn.disabled = false; }
}

function recompute() {
  if (!loaded) return;
  showDeparture();
  const cruiseFt = parseCruise(cruiseEl.value);
  if (cruiseFt === undefined) { setStatus('Cruise altitude: use feet (3500) or a flight level (FL035).', true); return; }
  try {
    cs = runModel(loaded.data, cruiseFt);
    if (!isStation() && cruiseFt > S.aircraft.ceilingFt) setStatus(`Cruise altitude capped at the service ceiling (${S.aircraft.ceilingFt} ft).`);
    else if (statusEl.className === 'err' && !stickyStatus) setStatus(`${MODELS[S.model].label}: run ${fmtUtcDateTime(loaded.data.runInitMs)}`);
    render();
  } catch (e) {
    cs = null;
    const msg = e instanceof TimeRangeError ? e.message : `Cannot compute: ${(e as Error).message}`;
    setStatus(msg, true); chart.set(null, S.layers, msg); bannerEl.hidden = true; legendEl.innerHTML = ''; renderTable(tableEl, null); drawSoundings();
  }
}

function render() {
  if (!cs) return;
  chart.set(cs, S.layers, undefined, S.highContrast);
  const errs = cs.issues.filter((i) => i.severity === 'error');
  bannerEl.hidden = errs.length === 0;
  if (errs.length) {
    const uniq = [...new Set(errs.map((i) => i.message))];
    bannerEl.textContent = `Sanity check failed — ${errs.length} violation(s); affected columns are not plotted: ${uniq.slice(0, 4).join(' | ')}${uniq.length > 4 ? ' …' : ''}`;
  }
  legendEl.innerHTML = legendHtml(cs);
  renderPhase2();
}

function legendHtml(c: CrossSection): string {
  const m = MODELS[S.model];
  const levels = m.levels.map((l) => `${l}${m.interpolatedLevels.includes(l) ? 'i' : ''}`).join(', ');
  const inv = c.issues.filter((i) => i.code === 'INVERSION').length;
  const cloud = c.cloud.mode === 'model'
    ? `shaded where the model's cloud cover on the level is ≥ ${c.cloud.modelThreshold} % (darker = more; autorouter starts at 25 %, Ogimet's original at 50 %)`
    : `shaded where the effective RH ≥ ${c.cloud.rhThreshold} %: RH over water at ≥ 0 °C, blended to RH over ice between 0 and −20 °C (ice/water ratio from Clausius–Clapeyron with constant latent heat — a simplification)`;
  const tm = c.mode === 'time';
  return `<ul>
    ${tm ? `<li><b>Time section over ${c.waypoints[0].name}:</b> every column is one hour at the airport (linear in time between forecast hours); time on the x axis in UTC with local time, dates at 00:00 UTC. The bar on top is the sun over the airport, the strip below is the 10 m wind (bars) and gusts (dashed).</li>` : ''}
    <li><b>Clouds:</b> ${cloud}. Vertical resolution is limited: bases and tops are interpolated between pressure levels (${levels} hPa; <i>i</i> = interpolated by the provider).</li>
    <li><b>Green = icing index</b> (autorouter GRAMET / Ogimet formula): (layered% × layered index + convective% × convective index) / 200, shaded from 30 (moderate, light green) and above 80 (severe, dark green with white hatch); below 30 the source gives no class. Layered index = 100·(−t)(t+14)/49 for −14…0 °C, evaluated inside cloud (active mode) with the model's cloud cover as the layered %. <b>Convective cover is ${c.convectivePct} %</b>${c.convectivePct === 0 ? ' (no model provides it) — the convective term is off and the index cannot exceed 50, so “severe” cannot appear' : ''}. Unvalidated against autorouter; assumptions are listed in <code>met/icing.ts</code>.</li>
    <li><b>Hatched orange</b> (optional layer): the simple mask, in cloud and −15 °C ≤ T ≤ 0 °C. Not a severity.</li>
    <li><b>Isotherms</b> (as on the autorouter GRAMET): <b style="color:#d32f2f">0 °C red dotted</b>, every other 10 °C green and labelled; ◇ the model's own freezing-level height${m.hasFreezingLevel ? '' : ' (not provided by this model)'}. Rain falling through warm air above sub-zero air can freeze on contact — look for an inversion in the lines.</li>
    <li><b>Wind symbols:</b> the circle is the model cloud cover in eighths (empty = clear, full = overcast; a ring around it = calm), barbs as usual, number = °C. <b>Brown dash-dot lines</b> are isotachs: dash + 1 dot = 25 kt, + 2 dots = 50 kt, + 3 dots = 75 kt (strong wind = 25 kt or more).</li>
    <li><b>Terrain:</b> dark brown = under the track; <b>light brown</b> = highest terrain within 5 NM of the track (Open-Meteo 90 m DEM, sampled at ±2.5 and ±5 NM). The coloured bar on top is the sun at each position and ETA: yellow day, orange civil twilight, navy night (NOAA solar equations; sunrise/sunset = sun centre at −0.833°). The optional sky background blends from blue (day) to dark (night).</li>
    <li><b>Purple dashed:</b> surface-based cloud-base estimate, LCL ≈ 125 m × (T − Td) from 2 m values.</li>
    <li><b>Dotted grey:</b> flight levels, from ISA pressure altitude located in the model column (they rise and fall with the real atmosphere).${tm ? '' : ' <b>Pink:</b> planned path with TOC / TOD.'}${c.stops?.length ? ` <b>■ STOP:</b> a via point marked * — the path descends to the field elevation and climbs out again after ${c.stops[0].groundMin.toFixed(0)} min on the ground (setting); later times are shifted accordingly. A via point without * is overflown at cruise altitude.` : ''}</li>
    <li><b>Right margin:</b> model levels, ● native, ○ interpolated by the provider. Numbers with ° are temperatures (°C); barbs are wind in kt.</li>
    <li>Heights use each column's own geopotential height; levels below the terrain are masked. Values are interpolated linearly in time between forecast hours${tm ? '' : ` and along the route between model points ${S.fetchKm} km apart`}.${inv ? ` ${inv} temperature inversion(s) noted in the columns.` : ''}</li>
    <li><b>${m.label}:</b> ${m.note}</li>
  </ul>`;
}

// ---- wiring -------------------------------------------------------------------------------------
function initControls() {
  routeEl.value = S.route; modelEl.value = S.model; cruiseEl.value = S.cruise;
  num('tas').value = String(S.aircraft.tasKt); num('climb').value = String(S.aircraft.climbFpm);
  num('descent').value = String(S.aircraft.descentFpm); num('groundMin').value = String(S.groundMin); num('ceiling').value = String(S.aircraft.ceilingFt);
  num('ccThr').value = String(S.cloud.modelThreshold); num('rhThr').value = String(S.cloud.rhThreshold);
  ($('span') as HTMLSelectElement).value = String(S.spanH);
  altEl.value = S.alt; num('crossLimit').value = S.crossLimit ? String(S.crossLimit) : ''; num('workerUrl').value = S.workerUrl;
  num('convPct').value = String(S.convPct);
  num('sampleKm').value = String(S.sampleKm); num('fetchKm').value = String(S.fetchKm); num('yMax').value = String(S.yMax);
  document.querySelectorAll<HTMLInputElement>('input[name=zone]').forEach((r) => { r.checked = r.value === S.zone; });
  document.querySelectorAll<HTMLInputElement>('input[name=cloud]').forEach((r) => { r.checked = r.value === S.cloud.mode; });
  showDeparture();
}
initControls();

updateBtn.addEventListener('click', () => { S.route = routeEl.value; save(); void update(); });
routeEl.addEventListener('input', markDirty);
routeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') updateBtn.click(); });
modelEl.addEventListener('change', () => { S.model = modelEl.value as ModelId; save(); void update(); });
cruiseEl.addEventListener('input', () => { S.cruise = cruiseEl.value; save(); recompute(); });

depEl.addEventListener('change', () => { const ms = parseInputValue(depEl.value, S.zone); if (ms !== undefined) { S.depMs = ms; shiftH = 0; shiftEl.value = '0'; recompute(); showDeparture(); } });
document.querySelectorAll<HTMLInputElement>('input[name=zone]').forEach((r) => r.addEventListener('change', () => { if (r.checked) { S.zone = r.value as Zone; save(); showDeparture(); } }));
const setDep = (ms: number) => { S.depMs = ms; shiftH = 0; shiftEl.value = '0'; showDeparture(); recompute(); };
$('q1').addEventListener('click', () => setDep(roundUp5(Date.now() + 3600e3)));
$('q3').addEventListener('click', () => setDep(roundUp5(Date.now() + 3 * 3600e3)));
$('qtom').addEventListener('click', () => setDep(tomorrow0900Local(Date.now())));
shiftEl.addEventListener('input', () => { shiftH = Number(shiftEl.value); showDeparture(); recompute(); });

const acField = (id: string, key: keyof Aircraft) => num(id).addEventListener('input', () => {
  const v = Number(num(id).value);
  if (Number.isFinite(v) && v > 0) { S.aircraft[key] = v; save(); recompute(); }
});
num('groundMin').addEventListener('input', () => { const v = Number(num('groundMin').value); if (Number.isFinite(v) && v >= 0 && v <= 240) { S.groundMin = v; save(); recompute(); } });
acField('tas', 'tasKt'); acField('climb', 'climbFpm'); acField('descent', 'descentFpm'); acField('ceiling', 'ceilingFt');

document.querySelectorAll<HTMLInputElement>('input[name=cloud]').forEach((r) => r.addEventListener('change', () => { if (r.checked) { S.cloud = { ...S.cloud, mode: r.value as CloudSettings['mode'] }; save(); recompute(); } }));
num('ccThr').addEventListener('input', () => { const v = Number(num('ccThr').value); if (v > 0 && v < 100) { S.cloud = { ...S.cloud, modelThreshold: v }; save(); recompute(); } });
num('rhThr').addEventListener('input', () => { const v = Number(num('rhThr').value); if (v >= 50 && v <= 100) { S.cloud = { ...S.cloud, rhThreshold: v }; save(); recompute(); } });
num('convPct').addEventListener('input', () => { const v = Number(num('convPct').value); if (v >= 0 && v <= 100) { S.convPct = v; save(); recompute(); } });
num('yMax').addEventListener('input', () => { const v = Number(num('yMax').value); if (v >= 4000 && v <= 15000) { S.yMax = v; save(); recompute(); } });
num('sampleKm').addEventListener('input', () => { const v = Number(num('sampleKm').value); if (v >= 2 && v <= 20) { S.sampleKm = v; save(); markDirty(); } });
num('fetchKm').addEventListener('input', () => { const v = Number(num('fetchKm').value); if (v >= 2 && v <= 40) { S.fetchKm = v; save(); markDirty(); } });

altEl.addEventListener('input', markDirty);
$('span').addEventListener('change', () => { S.spanH = Number(($('span') as HTMLSelectElement).value); save(); recompute(); });
num('crossLimit').addEventListener('input', () => { const v = Number(num('crossLimit').value); S.crossLimit = v > 0 ? v : undefined; save(); drawMeteograms(); });
num('workerUrl').addEventListener('change', () => {
  const v = num('workerUrl').value.trim();
  if (v && !/^(https:\/\/|http:\/\/localhost)/i.test(v)) { setStatus('Proxy URL must start with https:// (http://localhost is allowed for local testing)', true); return; }
  S.workerUrl = v; save(); if (loaded) void loadMetar(loaded.wps);
});
let resizeT = 0;
window.addEventListener('resize', () => { window.clearTimeout(resizeT); resizeT = window.setTimeout(() => { drawSoundings(); drawMeteograms(); drawAgreementPanel(); }, 150); });
renderProducts($('products'));

// ---- radar overlay (opt-in) ------------------------------------------------------------------------
const radarOn = $<HTMLInputElement>('radarOn'), radarFrame = $<HTMLInputElement>('radarFrame'), radarPlay = $<HTMLButtonElement>('radarPlay'), radarTime = $('radarTime');
let radarMeta: RadarMeta | null = null, radarTimer = 0, radarRefresh = 0, radarPlaying = false;
const showRadarFrame = () => {
  if (!radarMeta) return;
  const f = radarMeta.frames[Number(radarFrame.value)];
  map.setRadar(radarMeta, Number(radarFrame.value));
  radarTime.textContent = `${fmtUtc(f.timeMs)} (${fmtLocal(f.timeMs)} LT) · ${Math.round((Date.now() - f.timeMs) / 60000)} min ago`;
};
async function loadRadar() {
  try {
    radarMeta = await fetchRadarMeta();
    radarFrame.max = String(radarMeta.frames.length - 1);
    if (!radarFrame.disabled) radarFrame.value = String(Math.min(Number(radarFrame.value), radarMeta.frames.length - 1));
    else radarFrame.value = radarFrame.max;
    radarFrame.disabled = false; radarPlay.disabled = false;
    showRadarFrame();
  } catch (e) { radarTime.textContent = `radar unavailable: ${(e as Error).message}`; }
}
function stopRadar() { radarPlaying = false; radarPlay.textContent = '▶'; window.clearInterval(radarTimer); }
radarOn.addEventListener('change', () => {
  window.clearInterval(radarRefresh); stopRadar();
  if (radarOn.checked) { void loadRadar(); radarRefresh = window.setInterval(() => void loadRadar(), RADAR_REFRESH_MS); }
  else { map.setRadar(null); radarFrame.disabled = true; radarPlay.disabled = true; radarTime.textContent = ''; radarMeta = null; }
});
radarFrame.addEventListener('input', () => { stopRadar(); showRadarFrame(); });
radarPlay.addEventListener('click', () => {
  if (radarPlaying) { stopRadar(); return; }
  radarPlaying = true; radarPlay.textContent = '⏸';
  radarTimer = window.setInterval(() => { if (!radarMeta) return; radarFrame.value = String((Number(radarFrame.value) + 1) % radarMeta.frames.length); showRadarFrame(); }, 700);
});

// ---- high contrast, PNG export, print -------------------------------------------------------------
const hcEl = $<HTMLInputElement>('hc');
hcEl.checked = S.highContrast;
hcEl.addEventListener('change', () => { S.highContrast = hcEl.checked; save(); if (cs) render(); });
$('printBtn').addEventListener('click', () => window.print());

async function exportPng(kind: 'chart' | 'soundings' | 'meteograms' | 'agreement') {
  if (!cs || !loaded) { setStatus('Nothing to export yet.', true); return; }
  const info = `${cs.modelLabel} run ${fmtUtcDateTime(cs.runInitMs)} · dep ${fmtUtcDateTime(cs.depMs)} · ${S.route}${S.highContrast ? ' · high contrast' : ''}`;
  let sheet: HTMLCanvasElement | undefined;
  if (kind === 'chart') {
    const c = chart.renderForExport(2);
    if (c) sheet = composite([c], 'single', info, c.width / 2);
  } else {
    const list = [...(kind === 'soundings' ? soundEl : kind === 'meteograms' ? meteoEl : agreeEl).querySelectorAll('canvas')];
    if (list.length) sheet = composite(list, kind === 'soundings' ? 'horizontal' : 'vertical', info);
  }
  if (!sheet) { setStatus(`No ${kind} to export yet.`, true); return; }
  await downloadCanvas(sheet, pngFilename(kind === 'chart' ? (cs.mode === 'time' ? 'time-section' : 'cross-section') : kind, S.route, cs.depMs, S.model));
}
$('pngChart').addEventListener('click', () => void exportPng('chart'));
document.querySelectorAll<HTMLButtonElement>('[data-png]').forEach((b) => b.addEventListener('click', () => void exportPng(b.dataset.png as 'soundings' | 'meteograms' | 'agreement')));

// installable / offline app shell (production build only; never during `npm run dev`)
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js').catch(() => { /* optional */ });

void cachePrune();
void update();

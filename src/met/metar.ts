// Minimal METAR / TAF decode from the aviationweather.gov Data API JSON (+ the raw text).
export const STALE_MIN = 75;
const KM_PER_SM = 1.609344;

export interface AwcMetar {
  icaoId: string; name?: string; lat?: number; lon?: number;
  obsTime: number; reportTime?: string; rawOb: string;
  temp?: number | null; dewp?: number | null; altim?: number | null;
  wdir?: number | string | null; wspd?: number | null; wgst?: number | null;
  visib?: number | string | null; fltCat?: string | null;
}

export interface AwcTafGroup {
  timeFrom: number; timeTo: number; fcstChange: string | null; probability: number | null;
  wdir: number | string | null; wspd: number | null; wgst: number | null;
  visib: number | string | null; wxString: string | null;
  clouds: { cover: string; base: number | null; type: string | null }[];
}
export interface AwcTaf {
  icaoId: string; name?: string; lat?: number; lon?: number; issueTime?: string; validTimeFrom: number; validTimeTo: number; rawTAF: string; fcsts: AwcTafGroup[];
}

// WMO 306 table 4678 (present weather), the common codes only
const INTENSITY: Record<string, string> = { '-': 'light', '+': 'heavy' };
const DESCRIPTOR: Record<string, string> = { MI: 'shallow', BC: 'patches', PR: 'partial', DR: 'low drifting', BL: 'blowing', SH: 'showers', TS: 'thunderstorm', FZ: 'freezing' };
/** connecting word after a descriptor, only used when a phenomenon follows ("showers of rain", but just "showers" for VCSH) */
const CONNECT: Record<string, string> = { BC: 'of', SH: 'of', TS: 'with' };
const PHENOM: Record<string, string> = { DZ: 'drizzle', RA: 'rain', SN: 'snow', SG: 'snow grains', IC: 'ice crystals', PL: 'ice pellets', GR: 'hail', GS: 'small hail', UP: 'unknown precip.', BR: 'mist', FG: 'fog', FU: 'smoke', VA: 'volcanic ash', DU: 'dust', SA: 'sand', HZ: 'haze', PO: 'dust whirls', SQ: 'squalls', FC: 'funnel cloud', SS: 'sandstorm', DS: 'duststorm' };

export function decodeWeather(tok: string): string | undefined {
  const m = /^(VC)?([-+])?((?:MI|BC|PR|DR|BL|SH|TS|FZ)*)((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)*)$/.exec(tok);
  if (!m || (!m[3] && !m[4])) return undefined;
  const parts: string[] = [];
  if (m[2]) parts.push(INTENSITY[m[2]]);
  for (let i = 0; i < m[3].length; i += 2) parts.push(DESCRIPTOR[m[3].slice(i, i + 2)]);
  if (m[4] && m[3]) { const c = CONNECT[m[3].slice(-2)]; if (c) parts.push(c); }
  for (let i = 0; i < m[4].length; i += 2) parts.push(PHENOM[m[4].slice(i, i + 2)]);
  if (m[1]) parts.push('in the vicinity');
  return parts.join(' ');
}

export interface MetarDecoded {
  icao: string; name?: string; lat?: number; lon?: number;
  obsMs: number; ageMin: number; stale: boolean;
  raw: string;
  wind: string; visibility: string; weather: string[]; clouds: string[];
  temp: string; qnh: string; category?: string;
}

const fmtDir = (d: number | string | null | undefined) => (d === 'VRB' ? 'VRB' : typeof d === 'number' ? `${String(d).padStart(3, '0')}°` : '—');

export function decodeMetar(m: AwcMetar, nowMs: number): MetarDecoded {
  const toks = m.rawOb.trim().split(/\s+/);
  // wind group index, then optional variable-direction group, then visibility
  const wi = toks.findIndex((t) => /^(\d{3}|VRB)\d{2,3}(G\d{2,3})?(KT|MPS)$/.test(t));
  let i = wi + 1;
  let wind = m.wspd === 0 && m.wdir === 0 ? 'calm' : `${fmtDir(m.wdir)} ${m.wspd ?? '—'} kt${m.wgst ? ` gusting ${m.wgst}` : ''}`;
  if (wi >= 0 && /^\d{3}V\d{3}$/.test(toks[i] ?? '')) { wind += `, variable ${toks[i].replace('V', '°–')}°`; i++; }
  let visibility = '—';
  const vt = toks[i];
  if (vt === 'CAVOK') visibility = 'CAVOK (≥ 10 km, no significant cloud)';
  else if (/^\d{4}$/.test(vt ?? '')) visibility = vt === '9999' ? '10 km or more' : `${Number(vt)} m`;
  else if (/^\d+(\/\d+)?SM$/.test(vt ?? '')) visibility = vt;
  else if (typeof m.visib === 'number') visibility = `${(m.visib * KM_PER_SM).toFixed(1)} km`;
  else if (typeof m.visib === 'string' && m.visib.endsWith('+')) visibility = `≥ ${(parseFloat(m.visib) * KM_PER_SM).toFixed(0)} km`;
  const weather: string[] = [], clouds: string[] = [];
  for (const t of toks.slice(Math.max(i, 0))) {
    if (t === 'TEMPO' || t === 'BECMG' || t === 'NOSIG') break; // trend part is not the observation
    // '///' = cloud type not observable (automatic stations); it carries no information, so it is dropped
    const c = /^(FEW|SCT|BKN|OVC)(\d{3})(CB|TCU|\/\/\/)?$/.exec(t);
    if (c) { clouds.push(`${c[1]} ${(Number(c[2]) * 100).toLocaleString('en-GB')} ft${c[3] && c[3] !== '///' ? ` (${c[3]})` : ''}`); continue; }
    if (/^(NSC|NCD|SKC|CLR)$/.test(t)) { clouds.push(t === 'NSC' ? 'no significant cloud' : t === 'NCD' ? 'no cloud detected' : 'clear'); continue; }
    if (/^VV\d{3}$/.test(t)) { clouds.push(`vertical visibility ${(Number(t.slice(2)) * 100).toLocaleString('en-GB')} ft`); continue; }
    const w = decodeWeather(t);
    if (w) weather.push(w);
  }
  const ageMin = Math.round((nowMs - m.obsTime * 1000) / 60000);
  return {
    icao: m.icaoId, name: m.name, lat: m.lat, lon: m.lon, obsMs: m.obsTime * 1000, ageMin, stale: ageMin > STALE_MIN, raw: m.rawOb,
    wind, visibility, weather, clouds,
    temp: m.temp == null ? '—' : `${m.temp} °C / dew point ${m.dewp ?? '—'} °C`,
    qnh: m.altim == null ? '—' : `QNH ${Math.round(m.altim)} hPa`, category: m.fltCat ?? undefined,
  };
}

const dd = (s: number) => { const d = new Date(s * 1000); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCHours()).padStart(2, '0')}Z`; };

export interface TafGroupDecoded { label: string; period: string; text: string }
export interface TafDecoded { icao: string; name?: string; issue?: string; valid: string; rawLines: string[]; groups: TafGroupDecoded[] }

export function decodeTaf(t: AwcTaf): TafDecoded {
  // raw TAF split before every change group
  const rawLines = t.rawTAF.trim().replace(/\s+(?=(BECMG|TEMPO|FM\d{6}|PROB\d\d)\b)/g, '\n').replace(/(PROB\d\d)\n(TEMPO)/g, '$1 $2').split('\n');
  const groups = t.fcsts.map((g): TafGroupDecoded => {
    const label = g.fcstChange ? `${g.probability ? `PROB${g.probability} ` : ''}${g.fcstChange}` : g.probability ? `PROB${g.probability}` : 'BASE';
    const bits: string[] = [];
    if (g.wdir !== null && g.wdir !== undefined && g.wspd !== null) bits.push(`wind ${fmtDir(g.wdir)} ${g.wspd} kt${g.wgst ? ` G${g.wgst}` : ''}`);
    if (typeof g.visib === 'number') bits.push(`vis ${(g.visib * KM_PER_SM).toFixed(1)} km`);
    else if (typeof g.visib === 'string' && g.visib.endsWith('+')) bits.push('vis ≥ 10 km');
    if (g.wxString) bits.push(g.wxString.split(' ').map((w) => decodeWeather(w) ?? w).join(', '));
    if (g.clouds?.length) bits.push(g.clouds.map((c) => `${c.cover}${c.base != null ? ` ${c.base.toLocaleString('en-GB')} ft` : ''}${c.type ? ` ${c.type}` : ''}`).join(' · '));
    return { label, period: `${dd(g.timeFrom)}–${dd(g.timeTo)}`, text: bits.join('; ') || '(no change in elements shown)' };
  });
  return { icao: t.icaoId, name: t.name, issue: t.issueTime, valid: `${dd(t.validTimeFrom)}–${dd(t.validTimeTo)}`, rawLines, groups };
}

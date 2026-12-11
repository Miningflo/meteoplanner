import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeMetar, decodeTaf, decodeWeather, STALE_MIN, type AwcMetar, type AwcTaf } from '../src/met/metar';

const metars = JSON.parse(readFileSync(new URL('./fixtures/awc-metar.json', import.meta.url), 'utf8')) as AwcMetar[];
const tafs = JSON.parse(readFileSync(new URL('./fixtures/awc-taf.json', import.meta.url), 'utf8')) as AwcTaf[];
const by = (id: string) => metars.find((m) => m.icaoId === id)!;
const NOW = Date.UTC(2026, 11, 11, 16, 40);

describe('METAR decode (real aviationweather.gov data)', () => {
  it('EBAW: wind, 9999, layers, temperatures, QNH, category', () => {
    const d = decodeMetar(by('EBAW'), NOW);
    expect(d.wind).toBe('290° 11 kt');
    expect(d.visibility).toBe('10 km or more');
    expect(d.clouds).toEqual(['FEW 1,300 ft', 'SCT 1,600 ft', 'BKN 2,100 ft']);
    expect(d.temp).toBe('7 °C / dew point 4 °C');
    expect(d.qnh).toBe('QNH 1017 hPa');
    expect(d.category).toBe('MVFR');
  });
  it('present weather and cloud types come from the raw text', () => {
    expect(decodeMetar(by('EBBR'), NOW).weather).toEqual(['light showers of rain']);
    expect(decodeMetar(by('EBCI'), NOW).clouds[0]).toBe('FEW 1,800 ft (TCU)');
  });
  it('variable wind group is decoded', () => { expect(decodeMetar(by('EBCI'), NOW).wind).toBe('290° 8 kt, variable 250°–330°'); });
  it('the TEMPO trend is not mistaken for the observation', () => {
    const d = decodeMetar(by('EHEH'), NOW);
    expect(d.clouds).toEqual(['FEW 2,400 ft', 'SCT 2,800 ft', 'BKN 7,700 ft']);
    expect(d.raw).toContain('TEMPO 31015G25KT');
  });
  it('flags a METAR older than 75 minutes as stale', () => {
    const m = by('EBAW');
    const at = (min: number) => decodeMetar(m, m.obsTime * 1000 + min * 60000);
    expect(STALE_MIN).toBe(75);
    expect(at(74).stale).toBe(false);
    expect(at(76).stale).toBe(true);
    expect(at(30).ageMin).toBe(30);
  });
  it('handles synthetic edge cases: calm, VRB, CAVOK, metres, gusts, no cloud', () => {
    const base = { icaoId: 'XXXX', obsTime: NOW / 1000 } as AwcMetar;
    const calm = decodeMetar({ ...base, rawOb: 'METAR XXXX 111620Z 00000KT CAVOK 10/05 Q1020', wdir: 0, wspd: 0, temp: 10, dewp: 5, altim: 1020 }, NOW);
    expect(calm.wind).toBe('calm'); expect(calm.visibility).toContain('CAVOK');
    const vrb = decodeMetar({ ...base, rawOb: 'METAR XXXX 111620Z VRB03KT 4000 BR NSC 05/04 Q1020', wdir: 'VRB', wspd: 3 }, NOW);
    expect(vrb.wind).toBe('VRB 3 kt'); expect(vrb.visibility).toBe('4000 m'); expect(vrb.weather).toEqual(['mist']); expect(vrb.clouds).toEqual(['no significant cloud']);
    const gust = decodeMetar({ ...base, rawOb: 'METAR XXXX 111620Z 24015G27KT 1200 +TSRA OVC008CB 12/11 Q1002', wdir: 240, wspd: 15, wgst: 27 }, NOW);
    expect(gust.wind).toBe('240° 15 kt gusting 27'); expect(gust.weather).toEqual(['heavy thunderstorm with rain']); expect(gust.clouds).toEqual(['OVC 800 ft (CB)']);
  });
  it('automatic-station cloud groups with an unobservable type (///) are decoded (real EHBK report)', () => {
    const raw = 'METAR EHBK 111725Z AUTO 27006KT 210V320 9999 FEW011/// BKN027/// BKN030/// 05/04 Q1016 NOSIG';
    const d = decodeMetar({ icaoId: 'EHBK', obsTime: NOW / 1000, rawOb: raw, wdir: 270, wspd: 6, temp: 5, dewp: 4, altim: 1016 }, NOW);
    expect(d.clouds).toEqual(['FEW 1,100 ft', 'BKN 2,700 ft', 'BKN 3,000 ft']);
    expect(d.wind).toBe('270° 6 kt, variable 210°–320°');
  });
  it('weather glossary', () => {
    expect(decodeWeather('FZFG')).toBe('freezing fog');
    expect(decodeWeather('-SN')).toBe('light snow');
    expect(decodeWeather('SHGS')).toBe('showers of small hail');
    expect(decodeWeather('VCSH')).toBe('showers in the vicinity');   // real EHAM report; no dangling "of"
    expect(decodeWeather('TS')).toBe('thunderstorm');
    expect(decodeWeather('+TSRA')).toBe('heavy thunderstorm with rain');
    expect(decodeWeather('BLSN')).toBe('blowing snow');
    expect(decodeWeather('29011KT')).toBeUndefined();
    expect(decodeWeather('FEW013')).toBeUndefined();
  });
});

describe('TAF decode (real data)', () => {
  const ebbr = () => decodeTaf(tafs.find((t) => t.icaoId === 'EBBR')!);
  it('splits the raw TAF into one line per change group', () => {
    expect(ebbr().rawLines).toEqual([
      'TAF EBBR 111100Z 1112/1218 29010KT 9999 SCT020 SCT045',
      'PROB40 1113/1119 4000 SHRA FEW010 BKN014TCU',
      'PROB30 TEMPO 1204/1208 BKN008',
    ]);
  });
  it('decodes validity and groups with probability labels, visibility in km', () => {
    const d = ebbr();
    expect(d.valid).toBe('11/12Z–12/18Z');
    expect(d.groups.map((g) => g.label)).toEqual(['BASE', 'PROB40 PROB', 'PROB30 TEMPO']);
    expect(d.groups[0].text).toContain('wind 290° 10 kt');
    expect(d.groups[0].text).toContain('vis ≥ 10 km');
    expect(d.groups[1].text).toContain('vis 4.0 km');
    expect(d.groups[1].text).toContain('showers of rain');
    expect(d.groups[1].text).toContain('BKN 1,400 ft TCU');
  });
  it('shows what the AWC JSON does not carry as unchanged, not as a guess', () => {
    expect(ebbr().groups[2].text).toBe('BKN 800 ft');
  });
});

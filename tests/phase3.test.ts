import { describe, expect, it } from 'vitest';
import { corridorPoints, destinationPoint, distanceNM, initialBearingDeg } from '../src/geo/greatcircle';
import { solarElevationDeg, solarParams, sunPhase, sunriseSunset } from '../src/met/sun';
import { freezingFlag, warmLayerAboveCold, weatherFromCode } from '../src/met/weather';
import type { Column, Node } from '../src/met/column';
import { DISCLAIMER, pngFilename } from '../src/ui/export';

describe('destination point / corridor', () => {
  it('goes the requested distance on the requested bearing', () => {
    const a = { lat: 50.9, lon: 5.5 };
    for (const [b, d] of [[0, 5], [90, 5], [215, 2.5], [300, 40]] as const) {
      const p = destinationPoint(a, b, d);
      expect(distanceNM(a, p)).toBeCloseTo(d, 6);
      expect(initialBearingDeg(a, p)).toBeCloseTo(b, 4);
    }
    expect(destinationPoint({ lat: 0, lon: 0 }, 90, 60.04).lon).toBeCloseTo(1, 2);
  });
  it('corridor points lie 5 NM either side of the track', () => {
    const c = corridorPoints({ lat: 51, lon: 5, trackDeg: 90 }, [-5, -2.5, 2.5, 5]);
    expect(c.length).toBe(4);
    expect(c[0].lat).toBeGreaterThan(51); expect(c[3].lat).toBeLessThan(51);         // heading east: left = north
    expect(distanceNM({ lat: 51, lon: 5 }, c[0])).toBeCloseTo(5, 6);
    expect(distanceNM({ lat: 51, lon: 5 }, c[1])).toBeCloseTo(2.5, 6);
  });
});

describe('sun (NOAA general solar position equations)', () => {
  it('declination and equation of time at known dates', () => {
    const sol = solarParams(Date.UTC(2026, 5, 21, 12));   // June solstice
    expect((sol.declRad * 180) / Math.PI).toBeCloseTo(23.44, 0);
    const dec = solarParams(Date.UTC(2026, 11, 21, 12));  // December solstice
    expect((dec.declRad * 180) / Math.PI).toBeCloseTo(-23.44, 0);
    const eq = solarParams(Date.UTC(2026, 10, 3, 12));    // early November: sun ~16 min fast, the yearly maximum of the equation of time
    expect(eq.eqtimeMin).toBeGreaterThan(15.5); expect(eq.eqtimeMin).toBeLessThan(16.7);
    const feb = solarParams(Date.UTC(2026, 1, 11, 12));   // mid-February: about −14 min
    expect(feb.eqtimeMin).toBeLessThan(-13.5); expect(feb.eqtimeMin).toBeGreaterThan(-14.8);
  });
  it('equator near the equinox: sun (almost) overhead at solar noon, 90° below at solar midnight', () => {
    const noon = Date.UTC(2026, 2, 20, 12);
    const solarNoon = noon - solarParams(noon).eqtimeMin * 60000;           // snoon = 720 − 4·lon − eqtime (minutes UTC)
    expect(solarElevationDeg(0, 0, solarNoon)).toBeGreaterThan(89.5);
    expect(solarElevationDeg(0, 0, solarNoon + 12 * 3600e3)).toBeLessThan(-89.5);
    expect(solarElevationDeg(0, 0, noon)).toBeGreaterThan(87.5);              // 7 min before solar noon
  });
  it('Brussels (50.85°N, 4.35°E) on 11 Dec 2026: sunrise ≈ 07:35 and sunset ≈ 15:40 UTC; elevation is −0.833° at both', () => {
    const { sunrise, sunset } = sunriseSunset(50.85, 4.35, Date.UTC(2026, 11, 11, 12));
    const hm = (ms: number) => { const d = new Date(ms); return d.getUTCHours() + d.getUTCMinutes() / 60; };
    expect(hm(sunrise!)).toBeGreaterThan(7.4); expect(hm(sunrise!)).toBeLessThan(7.8);
    expect(hm(sunset!)).toBeGreaterThan(15.5); expect(hm(sunset!)).toBeLessThan(15.9);
    // the two formulas (sunrise by hour angle, elevation by hour angle) agree
    expect(solarElevationDeg(50.85, 4.35, sunrise!)).toBeCloseTo(-0.833, 1);
    expect(solarElevationDeg(50.85, 4.35, sunset!)).toBeCloseTo(-0.833, 1);
    expect(sunriseSunset(80, 0, Date.UTC(2026, 11, 21, 12))).toEqual({}); // polar night
  });
  it('phases', () => {
    expect([10, -0.5, -0.9, -5.9, -6.1, -30].map(sunPhase)).toEqual(['day', 'day', 'civil', 'civil', 'night', 'night']);
    expect(sunPhase(solarElevationDeg(50.85, 4.35, Date.UTC(2026, 11, 11, 12)))).toBe('day');
    expect(sunPhase(solarElevationDeg(50.85, 4.35, Date.UTC(2026, 11, 11, 20)))).toBe('night');
  });
});

describe('weather code', () => {
  it('WMO codes', () => {
    expect(weatherFromCode(0).kind).toBe('none');
    expect(weatherFromCode(3).kind).toBe('none');
    expect(weatherFromCode(45).kind).toBe('fog');
    expect(weatherFromCode(51).label).toBe('light drizzle');
    expect(weatherFromCode(53).label).toBe('moderate drizzle');
    expect(weatherFromCode(55).label).toBe('dense drizzle');
    expect(weatherFromCode(63).label).toBe('moderate rain');
    expect(weatherFromCode(75).label).toBe('heavy snow');
    expect(weatherFromCode(61)).toMatchObject({ kind: 'rain', freezing: false });
    expect(weatherFromCode(66)).toMatchObject({ kind: 'rain', freezing: true });
    expect(weatherFromCode(57)).toMatchObject({ kind: 'drizzle', freezing: true });
    expect(weatherFromCode(73).kind).toBe('snow');
    expect(weatherFromCode(81).kind).toBe('showers');
    expect(weatherFromCode(86).kind).toBe('snowshowers');
    expect(weatherFromCode(96)).toMatchObject({ kind: 'thunder', hail: true });
    expect(weatherFromCode(undefined).kind).toBe('none');
  });
});

describe('freezing rain risk', () => {
  const n = (z: number, T: number, kind: Node['kind'] = 'level'): Node => ({ src: `${z}`, kind, z, T, p: 1000 - z / 10 });
  const col = (...ns: Node[]): Column => ({ nodes: ns, single: {} });
  const rain = weatherFromCode(61);
  it('warm layer above sub-zero air', () => {
    expect(warmLayerAboveCold(col(n(0, -2, 'surface'), n(500, 3), n(1500, -4)))).toBe(true);
    expect(warmLayerAboveCold(col(n(0, 4, 'surface'), n(500, 2), n(1500, -4)))).toBe(false); // normal profile
    expect(warmLayerAboveCold(col(n(0, -2, 'surface'), n(500, -3), n(1500, -9)))).toBe(false); // all cold
  });
  it('flag: precipitation through the inversion, or a freezing code from the model', () => {
    const inv = col(n(0, -2, 'surface'), n(500, 3), n(1500, -4));
    expect(freezingFlag(inv, 0.5, rain)).toBe('risk');
    expect(freezingFlag(inv, 0, weatherFromCode(0))).toBe('');          // no precipitation
    expect(freezingFlag(inv, 0.05, rain)).toBe('');                       // below 0.1 mm/h
    expect(freezingFlag(col(n(0, 3, 'surface'), n(500, -2)), 1, rain)).toBe('');
    expect(freezingFlag(col(n(0, 3, 'surface')), 0, weatherFromCode(66))).toBe('model');
  });
});

describe('PNG export', () => {
  it('file names carry kind, route, departure (UTC) and model, and are file-system safe', () => {
    const dep = Date.UTC(2026, 11, 11, 19, 10);
    expect(pngFilename('cross-section', 'EBZW EBAW', dep, 'icon_d2')).toBe('meteoplanner_cross-section_EBZW-EBAW_20261211T1910Z_icon_d2.png');
    const odd = pngFilename('soundings', 'EBZW 50.13,5.79 ELLX', dep, 'ecmwf_ifs025');
    expect(odd).toBe('meteoplanner_soundings_EBZW-50.13_5.79-ELLX_20261211T1910Z_ecmwf_ifs025.png');
    expect(/^[A-Za-z0-9._-]+$/.test(odd)).toBe(true);
  });
  it('the exported disclaimer is the required wording', () => {
    expect(DISCLAIMER).toBe('Planning aid only — not an official briefing. Check GAMET, LL SIGWX, TAF/METAR, AIRMET/SIGMET via skeyes.');
  });
});

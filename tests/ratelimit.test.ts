import { afterEach, describe, expect, it, vi } from 'vitest';
import { cachePut } from '../src/data/cache';
import { estimateCalls, fetchModelData, lastKey, rateLimitFromResponse, rateLimitMessage, RateLimitError, type ModelData } from '../src/data/openmeteo';
import { MODELS } from '../src/data/models';
import { fetchElevations } from '../src/data/elevation';
import { synthData } from './helpers';

// The 429 the real API returned on 2026-12-11 (headers and body as observed)
const daily = (resetEpochS: number) => new Response(JSON.stringify({ reason: 'Daily API request limit exceeded. Please try again tomorrow.', error: true }), {
  status: 429, headers: { 'X-RateLimit-Limit': '10000.0', 'X-RateLimit-Remaining': '0.0', 'X-RateLimit-Reset': String(resetEpochS), 'X-RateLimit-Window': '86400', 'Retry-After': '15480' },
});
const RESET = 1797033626; // 2026-12-12T00:00:26Z
const NOW = (RESET - 15480) * 1000; // 19:42:26Z

afterEach(() => vi.unstubAllGlobals());

describe('429 handling', () => {
  it('recognises the daily limit and its reset time from the real response', async () => {
    const e = await rateLimitFromResponse(daily(RESET), NOW);
    expect(e).toBeInstanceOf(RateLimitError);
    expect(e.scope).toBe('day');
    expect(e.resetMs).toBe(RESET * 1000);
    expect(new Date(e.resetMs!).toISOString()).toBe('2026-12-12T00:00:26.000Z');
  });
  it('falls back to Retry-After when there is no reset header, and tells hourly from per-minute limits', async () => {
    const hourly = await rateLimitFromResponse(new Response('{"reason":"Hourly API request limit exceeded."}', { status: 429, headers: { 'Retry-After': '900' } }), 1000);
    expect(hourly.scope).toBe('hour'); expect(hourly.resetMs).toBe(1000 + 900 * 1000);
    const minute = await rateLimitFromResponse(new Response('{"reason":"Minutely API request limit exceeded."}', { status: 429, headers: { 'X-RateLimit-Window': '60' } }), 1000);
    expect(minute.scope).toBe('minute');
    expect((await rateLimitFromResponse(new Response('nope', { status: 429 }))).scope).toBe('unknown');
  });
  it('the message says which limit, when it resets (UTC and Brussels time) and that cached routes are free', async () => {
    const m = rateLimitMessage(await rateLimitFromResponse(daily(RESET), NOW), NOW);
    expect(m).toMatch(/daily limit/); expect(m).toMatch(/00:00Z \(01:00 LT\)/); expect(m).toMatch(/4 h 18 min/);
    expect(m).toMatch(/already loaded costs nothing/);
  });
  it('the cost estimate follows points × variables ÷ 10 (the ICON-D2 route of the session: 9 points ≈ 80 calls)', () => {
    const c = estimateCalls(MODELS.icon_d2, 9);
    expect(c).toBeGreaterThan(70); expect(c).toBeLessThan(95);
    expect(estimateCalls(MODELS.icon_d2, 18)).toBeCloseTo(2 * c, -1);
    expect(estimateCalls(MODELS.ecmwf_ifs025, 9)).toBeLessThan(c); // fewer levels, fewer variables
  });
});

describe('what the app does when the limit blocks a download', () => {
  const pts = [{ lat: 51, lon: 5.5 }, { lat: 51.1, lon: 5.0 }];
  const metaOk = () => new Response(JSON.stringify({ last_run_initialisation_time: 1797010800 }), { status: 200 });
  const stub = (forecast: () => Response) => vi.stubGlobal('fetch', vi.fn(async (u: string) => (String(u).includes('meta.json') ? metaOk() : forecast())));

  it('uses the last stored run for the route and says it was rate limited', async () => {
    const stored: ModelData = { ...synthData({ nPoints: 2 }), model: 'icon_d2', runInitMs: 1796900000e3 / 1000 };
    await cachePut(lastKey('icon_d2', pts), stored);
    stub(() => daily(RESET));
    const r = await fetchModelData('icon_d2', pts);
    expect(r.rateLimited).toBeInstanceOf(RateLimitError);
    expect(r.data).toEqual(stored); expect(r.fromCache).toBe(true);
  });
  it('without a stored run it throws the RateLimitError (no endless waiting for a daily limit)', async () => {
    stub(() => daily(RESET));
    const t0 = Date.now();
    await expect(fetchModelData('icon_d2', [{ lat: 40, lon: 1 }, { lat: 40.1, lon: 1.1 }])).rejects.toBeInstanceOf(RateLimitError);
    expect(Date.now() - t0).toBeLessThan(2000);            // it did NOT sit through a 60 s countdown
  });
  it('elevation requests report the limit the same way', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => daily(RESET)));
    await expect(fetchElevations([{ lat: 1.234, lon: 2.345 }])).rejects.toBeInstanceOf(RateLimitError);
  });
});

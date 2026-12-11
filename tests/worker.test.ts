import { describe, expect, it } from 'vitest';
import { handle } from '../worker/src/index';

const req = (path: string, init: RequestInit = {}) => new Request(`https://proxy.example${path}`, init);
const okFetch = (calls: string[]) => (async (u: string | URL | Request) => { calls.push(String(u)); return new Response('[{"icaoId":"EBLG"}]', { status: 200 }); }) as typeof fetch;

describe('proxy Worker', () => {
  it('forwards only the allowlisted upstream paths, with a validated id list', async () => {
    const calls: string[] = [];
    const r = await handle(req('/metar?ids=eblg,ehbk'), {}, okFetch(calls));
    expect(r.status).toBe(200);
    expect(calls).toEqual(['https://aviationweather.gov/api/data/metar?ids=EBLG,EHBK&format=json']);
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(r.headers.get('Cache-Control')).toBe('public, max-age=60');
    const t = await handle(req('/taf?ids=EBLG'), {}, okFetch([]));
    expect(t.headers.get('Cache-Control')).toBe('public, max-age=300');
  });
  it('rejects anything else', async () => {
    const calls: string[] = [];
    for (const [path, status] of [['/metar', 400], ['/metar?ids=../etc', 400], ['/metar?ids=EBLG,', 400], ['/metar?ids=TOOLONG', 400], ['/other?ids=EBLG', 404], ['/', 404], ['/metar?ids=' + Array(31).fill('EBLG').join(','), 400]] as const) {
      expect((await handle(req(path), {}, okFetch(calls))).status).toBe(status);
    }
    expect((await handle(req('/metar?ids=EBLG', { method: 'POST' }), {}, okFetch(calls))).status).toBe(405);
    expect(calls).toEqual([]); // nothing was ever forwarded
  });
  it('answers preflight and enforces an origin allowlist', async () => {
    const env = { ALLOWED_ORIGINS: 'https://me.github.io' };
    const pre = await handle(req('/metar?ids=EBLG', { method: 'OPTIONS', headers: { Origin: 'https://me.github.io' } }), env, okFetch([]));
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('https://me.github.io');
    const bad = await handle(req('/metar?ids=EBLG', { headers: { Origin: 'https://evil.example' } }), env, okFetch([]));
    expect(bad.status).toBe(403);
    const good = await handle(req('/metar?ids=EBLG', { headers: { Origin: 'https://me.github.io' } }), env, okFetch([]));
    expect(good.status).toBe(200);
  });
  it('reports upstream failures as 502 and caches successes', async () => {
    const fail = (async () => new Response('x', { status: 500 })) as typeof fetch;
    expect((await handle(req('/metar?ids=EBLG'), {}, fail)).status).toBe(502);
    const down = (async () => { throw new Error('net'); }) as typeof fetch;
    expect((await handle(req('/metar?ids=EBLG'), {}, down)).status).toBe(502);
    const store = new Map<string, Response>();
    const cache = { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => { store.set(r.url, res); } };
    const calls: string[] = [];
    const a = await handle(req('/metar?ids=EBLG'), {}, okFetch(calls), cache);
    const b = await handle(req('/metar?ids=EBLG'), {}, okFetch(calls), cache);
    expect(a.headers.get('X-Cache')).toBe('MISS'); expect(b.headers.get('X-Cache')).toBe('HIT');
    expect(calls.length).toBe(1);
    expect(await b.text()).toBe('[{"icaoId":"EBLG"}]');
  });
});

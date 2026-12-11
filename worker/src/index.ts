// Cloudflare Worker: CORS proxy + cache for ONE upstream (aviationweather.gov METAR/TAF JSON).
// Only /metar and /taf with a validated list of ICAO ids are forwarded. Nothing else is reachable.

export interface Env {
  /** comma-separated list of allowed Origin values; empty/undefined = any origin ("*") */
  ALLOWED_ORIGINS?: string;
}

const UPSTREAM = 'https://aviationweather.gov/api/data';
const KINDS = { metar: 60, taf: 300 } as const; // cache seconds
const IDS = /^[A-Z0-9]{4}(,[A-Z0-9]{4}){0,29}$/;

interface CacheLike {
  match(req: Request): Promise<Response | undefined>;
  put(req: Request, res: Response): Promise<void>;
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get('Origin');
  const h: Record<string, string> = { 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' };
  if (allowed.length === 0) h['Access-Control-Allow-Origin'] = '*';
  else if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

const json = (status: number, body: unknown, extra: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...extra } });

export async function handle(req: Request, env: Env, fetchFn: typeof fetch = fetch, cache?: CacheLike): Promise<Response> {
  const cors = corsHeaders(req, env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'GET') return json(405, { error: 'method not allowed' }, cors);
  const url = new URL(req.url);
  const kind = url.pathname.replace(/^\/+|\/+$/g, '') as keyof typeof KINDS;
  if (!(kind in KINDS)) return json(404, { error: 'not found: use /metar?ids=EBLG,EHBK or /taf?ids=…' }, cors);
  const ids = (url.searchParams.get('ids') ?? '').toUpperCase();
  if (!IDS.test(ids)) return json(400, { error: 'ids must be 1–30 four-character ICAO codes, comma separated' }, cors);

  const origin = req.headers.get('Origin');
  if (env.ALLOWED_ORIGINS && origin && !corsHeaders(req, env)['Access-Control-Allow-Origin']) return json(403, { error: 'origin not allowed' }, cors);

  const key = new Request(`https://cache.invalid/${kind}?ids=${ids}`);
  const hit = await cache?.match(key);
  if (hit) {
    const h = new Headers(hit.headers); // Headers (not an object spread): header names are case-insensitive
    for (const [k, v] of Object.entries(cors)) h.set(k, v);
    h.set('X-Cache', 'HIT');
    return new Response(hit.body, { status: hit.status, headers: h });
  }

  let up: Response;
  try {
    up = await fetchFn(`${UPSTREAM}/${kind}?ids=${ids}&format=json`, { headers: { 'User-Agent': 'meteo-planner-proxy', Accept: 'application/json' } });
  } catch {
    return json(502, { error: 'upstream unreachable' }, cors);
  }
  if (!up.ok) return json(502, { error: `upstream HTTP ${up.status}` }, { ...cors, 'X-Upstream-Status': String(up.status) });
  const body = await up.text();
  const res = new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${KINDS[kind]}`, 'X-Cache': 'MISS', ...cors } });
  await cache?.put(key, res.clone());
  return res;
}

export default {
  async fetch(req: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const cache = (globalThis as unknown as { caches?: { default: CacheLike } }).caches?.default;
    void ctx;
    return handle(req, env, fetch, cache);
  },
};

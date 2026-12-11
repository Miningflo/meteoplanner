// Local test of the Worker handler: runs worker/src/index.ts behind a plain Node HTTP server on :8787
// (live requests to aviationweather.gov go out from this process, so no CORS issue arises upstream).
// Usage: npx vite-node scripts/dev-proxy.ts      then enter http://localhost:8787 under "Data sources".
import { createServer } from 'node:http';
import { handle } from '../worker/src/index';

const store = new Map<string, { res: Response; at: number }>();
const cache = {
  match: async (r: Request) => { const e = store.get(r.url); return e && Date.now() - e.at < 60000 ? e.res.clone() : undefined; },
  put: async (r: Request, res: Response) => { store.set(r.url, { res, at: Date.now() }); },
};
createServer(async (nreq, nres) => {
  const req = new Request(`http://localhost:8787${nreq.url}`, { method: nreq.method, headers: nreq.headers as Record<string, string> });
  const res = await handle(req, { ALLOWED_ORIGINS: '' }, fetch, cache);
  nres.writeHead(res.status, Object.fromEntries(res.headers));
  nres.end(Buffer.from(await res.arrayBuffer()));
}).listen(8787, () => console.log('proxy on http://localhost:8787'));

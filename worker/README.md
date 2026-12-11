# Meteo Planner proxy (Cloudflare Worker) — OPTIONAL

> Not required: without it the app shows METAR/TAF from the snapshot that the scheduled GitHub Actions job publishes next to the site (see the main README). Use this Worker only if you want live reports for any airport on demand.

aviationweather.gov's Data API sends **no CORS headers**, so a browser on GitHub Pages cannot call it directly
(verified 2026-12-11 for GET and preflight). This Worker is the only backend of the project and does one thing:

* `GET /metar?ids=EBLG,EHBK` → `https://aviationweather.gov/api/data/metar?ids=…&format=json`
* `GET /taf?ids=EBLG,EHBK`   → `https://aviationweather.gov/api/data/taf?ids=…&format=json`

Safeguards: only those two upstream paths exist; `ids` must be 1–30 four-character ICAO codes; only GET/OPTIONS;
responses are cached (METAR 60 s, TAF 300 s) in the Cloudflare cache; `ALLOWED_ORIGINS` can restrict browsers to your Pages origin.
No credentials, no other upstream, nothing is stored.

## Deploy (not done yet — needs a Cloudflare account, free tier is enough)

```bash
cd worker
npx wrangler login
npx wrangler deploy          # prints https://meteo-planner-proxy.<account>.workers.dev
```

Then paste that URL into **Data sources → METAR/TAF proxy URL** in the app (stored in your browser), or build with
`VITE_WORKER_URL=https://… npm run build`. Optionally set `ALLOWED_ORIGINS` in `wrangler.toml` to `https://<user>.github.io`.

The handler (`src/index.ts`) is a plain function and is unit-tested in `tests/worker.test.ts` without Cloudflare.

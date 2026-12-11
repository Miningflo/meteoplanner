# Meteo Planner

Low-level route weather for VFR flight planning from EBZW (Genk-Zwartberg), surface to FL100.
Core feature: a GRAMET-style **route cross-section** drawn from open model data (Open-Meteo: DWD ICON-D2,
ICON-EU, ECMWF IFS 0.25°). Static site (Vite + TypeScript, Canvas 2D, Leaflet), no backend.

> Planning aid only — not an official briefing. Check GAMET, LL SIGWX, TAF/METAR, AIRMET/SIGMET via skeyes.

## Run

```bash
npm install
npm run dev          # http://localhost:5173   (on WSL + /mnt/c set CHOKIDAR_USEPOLLING=1 so edits are picked up)
npm test             # Vitest (152 tests)
npm run fetch:weather    # METAR/TAF snapshot into public/data for local development
npm run build        # type-check + static build in dist/
npm run build:airports   # regenerate src/data-build/airports.json from OurAirports
```

`.github/workflows/deploy.yml` builds and publishes `dist/` to GitHub Pages on every push to `main`, by hand, and every 20 minutes (to refresh the METAR/TAF snapshot). `base` is `./`, so any sub-path works. In the repository settings set *Pages → Source* to **GitHub Actions**.

## Status

| Phase | Content | State |
|---|---|---|
| 1 | route input + map, Open-Meteo fetch (ICON-D2 / ICON-EU / IFS 0.25°), cross-section: terrain, clouds (model and RH-derived), 0 / −10 °C lines, FL lines, wind barbs, temperatures, head/tailwind strip, LCL marker, icing-possible mask, planned path, precipitation/CAPE strip, time axis, hover read-out, footer, tests | **done** |
| 2 | wind/temp table, Skew-T, airfield meteograms (with runway crosswind), METAR/TAF, proxy Worker, official-products panel | **done, except deploying the Worker** (needs your Cloudflare account) |
| 3 | model agreement, radar (opt-in), PWA, PNG export, high-contrast mode, icing index | **done** (icing index and agreement are unvalidated against reference products; satellite is link-out only) |

## What was verified against the live APIs (2026-12-11)

* **CORS:** Open-Meteo forecast, elevation and run-metadata send `access-control-allow-origin: *`. **aviationweather.gov sends none** (GET and preflight) → a Worker is needed in phase 2. OurAirports CSV and RainViewer/EUMETView are CORS-open.
* **Pressure levels (1000…600 hPa):** ICON-D2 and ICON-EU return all 9 levels. **IFS HRES 9 km (`ecmwf_ifs`) has no pressure-level data**; the usable ECMWF model is `ecmwf_ifs025` with only 1000, 925, 850, 700, 600 hPa. AROME France HD has none; AROME France lacks 975 hPa; HARMONIE has only 1000/925/850/700 hPa (nothing above ~10 000 ft). These are therefore not used for the cross-section (phase 3: agreement view only, clipped).
* **Native vs interpolated:** Open-Meteo documents 800/900/925 hPa as interpolated for ICON-D2; the chart marks them (○, `i`). A collinearity check on live data was consistent for T at 925/800 hPa but inconclusive, so the docs' list is used as is. For ICON-EU and IFS no interpolation is documented.
* **Vertical velocity:** null for ICON-D2/EU, AROME and HARMONIE; only IFS 0.25° has it → not used.
* **Visibility:** discontinued for ICON (DWD feed migration 30 Nov 2026); ECMWF still offers it (phase 2 meteogram).
* **Height levels** (ICON-D2): wind at 10/80/120/180 m, temperature at 80/120/180 m — used for the lowest layer. IFS 0.25° has none of the temperatures.
* **Run time:** `https://api.open-meteo.com/data/<model>/static/meta.json` (redirects for the DWD ids; the code uses `dwd_icon_d2_native` / `dwd_icon_eu_native` directly) gives `last_run_initialisation_time`. It is read before **and** after the download; if a new run appeared in between, the download is repeated so the reported run is the run of the data. The copy on S3 is stale for DWD — do not use it.
* **Rate limit is the real constraint:** cost ≈ points × variables ÷ 10 per request (not per forecast hour); 600/min, 5 000/h, 10 000/day. 300 points × 63 variables is accepted but costs 1 890 units. Requests are split to ≤ 450 units, 429 is retried after the reset. Default fetch spacing is 10 km (a 40 NM route ≈ 9 points ≈ 75 units).
* **Elevation API:** max 100 coordinates per call.
* **METAR/TAF:** EBBL is absent from aviationweather.gov (as expected). METARs came back for EBAW, EBBR, EBCI, EBLG, EHBK, EHEH; a TAF request for EBLG, EHBK, EBBL, EBBR returned EBBR, EHBK, EBLG (the other home-area stations were not requested for TAF).
* **skeyes:** ops.skeyes.be answers 403 without a login; no deep links could be verified → phase 2 panel will link the product index unless you give me the URLs.
* **Licence:** free tier is non-commercial; CC BY 4.0 attribution is in the footer.

## How the cross-section is built

1. **Route** → great-circle legs; samples every 5 km (≤ spacing, every waypoint is a sample). The model is fetched every 10 km and blended linearly along track (`HzBlend`); the grid cell used is reported in the hover read-out.
2. **4D sampling** (`met/crosssection.ts`): ETA at each sample from TAS and the forecast wind along track at the planned altitude (climb/cruise/descent profile from the rates), iterated until the ETAs stop moving (≤ 4 rounds, typically 3). Ground speed holds the track: `sqrt(TAS² − cross²) + along`. The model is interpolated **linearly in time** between the two bracketing hours; a flight outside the 48 h window (72 h for EU/IFS) raises an error instead of extrapolating.
3. **Columns** (`met/column.ts`): nodes = 2 m surface, 10/80/120/180 m, pressure levels. Height of each level is **that column's geopotential height**. Levels below the DEM ground are removed (terrain masking); nothing is interpolated across the ground. T, Td, RH are interpolated in ln p (p(z) log-linear between nodes, which makes the fraction equal to the z-fraction); wind as u/v components; cloud cover linear. Above the top level there is no extrapolation.
4. **FL lines:** ISA pressure of FL030…FL100 (ICAO constants, `met/isa.ts`), located in each column by z linear in ln p. Resolution limit: ~10 ft at FL075 in an ISA test.
5. **Clouds** (toggle, default *model cover*):
   * *Model:* shaded from `cloud_cover` ≥ 25 % (editable; autorouter 25 %, Ogimet's original 50 %), darker towards 100 %.
   * *RH-derived (my own rule):* effective RH = RH_water for T ≥ 0 °C, blended linearly to RH_ice = RH_water × es_w/es_i between 0 and −20 °C (50 % at −10 °C); cloud where effective RH ≥ 90 % (editable). **The Magnus-over-ice coefficients could not be verified from a primary source** (the water ones were: 6.1094 / 17.625 / 243.04, Alduchov & Eskridge 1996 via Wikipedia), so es_w/es_i uses the Clausius–Clapeyron form with constant latent heat of fusion (3.34·10⁵ J/kg, R_v 461.5 J/kg/K). It is within ~1.5 % of textbook ratios at −10 and −20 °C (tested). The 90 % threshold and the transition zone are design choices, not published values.
   * Default stays *model cover* until you have compared both against the reference products (see `VALIDATION.md`).
6. **LCL marker:** 125 m × (T − Td) above ground from 2 m values. **Isotherms** (every 10 °C, 0 °C red dotted) by marching squares on the gridded T, stitched into polylines (`render/contour.ts`); ◇ marks the model's own `freezing_level_height` (ICON only) as a check.
7. **Icing index** (`met/icing.ts`), from <https://www.autorouter.aero/wiki/gramet/#Icing> ("the formula was developed by Ogimet"): `index = (layered% · layered index + convective% · convective index) / 200`; layered index `100·(−t)(t+14)/49` for −14 ≤ t ≤ 0 °C; convective index `200·(ρv(cloud base) − ρv(cell)) / ρv(sat. 20 °C) · sqrt((T − 253.15)/20)` for 253.15 ≤ T ≤ 273.15 K; **30–80 moderate, > 80 severe**, below 30 no class. Shown as green shading (light = moderate, dark with white hatch = severe). The page leaves several inputs undefined; these are **my choices, unvalidated** (listed as A1–A7 in `met/icing.ts`):
   * layered % = the model's cloud cover at the cell; **convective % = a setting, default 0** because no model offers a convective cloud fraction (GFS does, Open-Meteo does not) — with 0 the index cannot exceed 50, so *severe never appears by default*;
   * "cloud base" = the lowest row of the contiguous in-cloud rows below the cell (active cloud mode); ρv from RH and T with Magnus over water (Alduchov & Eskridge constants, verified) and R_v = 461.5; T in the square root = cell temperature in K; layered index = 0 outside −14…0 °C; negative density differences clamped to 0; cells not in cloud = 0.
   The simple mask "in cloud and −15 ≤ T ≤ 0 °C" remains as an optional layer (off by default). ICON-D2's `convective_cloud_base/top` were 0.0 in every hour of three summer test runs, so they are not used.
8. **Convection flag:** CAPE ≥ 300 J/kg → TCU, ≥ 1000 → CB. **Heuristic placeholders, unvalidated** (`met/cloud.ts`, one place to change). Convective cloud base/top are fetched for ICON-D2 but not drawn yet (the API returned 0.0 in a non-convective situation, so their meaning needs checking in a convective case first).
9. **Sanity checks** (`met/sanity.ts`): RH outside 0–100 %, non-increasing geopotential height → red banner and the column is **not plotted**; temperature inversions are noted in the legend.

## Open-Meteo's free allowance — what costs what

The free tier gives **600 calls per minute, 5 000 per hour and 10 000 per day per network connection**. A forecast request costs about *points × variables ÷ 10* calls (independent of the number of hours); the elevation and run-metadata requests are nearly free. In practice:

| Action | Cost |
|---|---|
| a **new route** (≈ 9 model points, ICON-D2) plus the meteograms | ≈ 80 + ≈ 10 calls |
| the **same route again** while the model run is unchanged | **0** (served from the browser cache; the run metadata is free) |
| moving the departure slider, changing cruise altitude, cloud settings, span, layers | **0** (recomputed from the cached data) |
| **Compare models** (4 more models) | ≈ 240–350 calls — the panel shows the estimate before you press |
| a station-mode (single airport) fetch | ≈ 9 calls |

When the allowance runs out the app says **which limit** (per-minute limits are waited out, hourly/daily ones are not), **when it resets** (UTC and local) and, if it has one, **uses the last stored run** for that route with a red notice instead of failing. Automated tests must not hit the live API from fresh browsers (each fresh browser re-downloads everything): use the saved fixtures / mocked responses, as the scripts in `scripts/` and the Playwright checks in this project's history do.

## Via points: overflight or stop

An intermediate point in the route text is **overflown at cruise altitude by default** (`EBZW EBBR EBAW`). Add **`*`** to land there (`EBZW EBBR* EBAW`, also `50.5,5.1*`):

* the flight is split into one segment per leg, each with its own climb / cruise / descent: the path **descends to the field elevation** (a square **STOP** marker) and climbs out again; a leg too short for the cruise altitude gets a single **TOP**;
* the aircraft stands on the ground for the **ground time at a stop** (Aircraft profile, default **15 min — my assumption, change it**): every later ETA, and therefore the model time used for the weather after the stop, is shifted by that time; leaving the stop the wind at the field elevation is used;
* the time axis shows **arrival→departure** at the stop and the hover read-out says "STOP at EBBR: arrive …, leave … (15 min on the ground, field 175 ft)";
* every intermediate **airport** — stop or not — gets its **field elevation** on the chart, its **meteogram** (with arrival / departure marks) and is included in the METAR/TAF list; a plain coordinate has none of these;
* a `*` on the first or last point is ignored. Nothing else about the route changes (an unmarked via point behaves exactly as before — the golden snapshot is unchanged).

## Station mode — one airport, weather over time

Enter **a single airport** (ICAO or `lat,lon`) instead of a route and the planner shows how the weather *evolves over that point*: the same GRAMET-style chart, but **time on the x axis** (`computeTimeSection` in `met/crosssection.ts`; each column is one hour at the airport, interpolated linearly between forecast hours; only one model point is fetched). Everything that was a layer of the route chart works unchanged — clouds, isotherms, FL lines, isotachs, icing index, wind barbs and temperatures, weather symbols — plus:

* time axis in UTC with local time, clock-aligned ticks, dates at 00:00 UTC, the sun band for the airport (day / civil twilight / night);
* a **10 m wind strip** (bars = speed, dashed = gusts) instead of the along-track wind; no flight path and no terrain corridor;
* **span** selector (12 / 24 / 36 / 48 h; clipped to what the model covers — never extrapolated), the departure field and shift slider become the *start time*, the cruise altitude becomes the *reference altitude* for the wind/temperature comparison;
* wind/temperature table every 3 hours, Skew-T at the start and 12 h later, airfield meteogram, METAR/TAF, radar map, PNG export (`…_time-section_…png`) and high contrast all work;
* **model agreement** in station mode compares the models' *timing*: cloud base, freezing level, wind and temperature at the reference altitude against hours after the start (the big differences are usually *when* a front or warm sector arrives).

## Phase 3

* **Model agreement** (`met/agreement.ts`, `render/agreement.ts`; button *Compare models*, opt-in because every extra model costs rate-limit budget): the same route and departure time through up to five models — ICON-D2, ICON-EU, ECMWF IFS 0.25°, **AROME France**, **KNMI HARMONIE Europe** — drawn as four small overlaid plots: cloud base (lowest cloud in the active cloud mode), freezing level (0 °C from each column, since AROME/HARMONIE/IFS provide none), wind speed and along-track wind at the cruise altitude. Each model has its own colour, dash pattern and marker (works in black and white). Every plot states the mean and maximum spread, and the cloud plot how many points disagree on cloud vs clear. Probed 2026-12-11: AROME France returns 8 levels (no 975 hPa) and runs to about +51 h (run metadata under `meteofrance_arome_france0025`); **HARMONIE only has 1000/925/850/700 hPa** (no data above ~10 000 ft, shown in the legend) and runs to about +60 h. Both are therefore *valid but limited*; they are also selectable as the main model, where the chart stays empty above their top level. It follows the departure slider, cloud settings and cruise altitude without refetching.
* **Radar** (`data/radar.ts`, off by default): RainViewer observed frames (13 × 10 min) on the route map with a time slider and play button. Verified: CORS `*`, tile scheme `…/256/{z}/{x}/{y}/2/1_1.png`, **native tiles only to zoom 7** (zoom 8+ returns a 1 370-byte placeholder; Leaflet upscales). Terms as far as they could be read: *personal and educational use*, credit with a link (shown on the map), no published rate limit but "cache aggressively" (metadata is fetched on opt-in and then every 5 min; nothing is requested otherwise). Their API page timed out for me, so the full terms are not confirmed: **if this site is opened to many users, ask RainViewer first**. **Satellite is not offered**: RainViewer's free `satellite` list is empty and the EUMETSAT licence could not be read, so the EUMETSAT view is a link under *Official products*.
* **PWA** (`public/manifest.webmanifest`, `public/sw.js`): installable, app shell works offline after one visit. The service worker handles **same-origin files only** (never the weather APIs, tiles or radar), pre-caches the build's hashed assets, ignores `Vary` for them (module scripts are CORS requests) and is stamped with the build time so each deploy replaces the old cache. With no network the app opens and draws the **last stored model run** for that route, saying so ("OFFLINE — showing the last stored … run …; it may be out of date"). Open-Meteo requests use `cache: 'no-cache'` so a new run is never hidden by heuristic browser caching. Registered in production builds only.
* **PNG export**: *Export PNG* (cross-section at 2×) and a *PNG* button on the soundings, meteograms and model-agreement panels. Every exported image carries the planning-aid disclaimer and the data attribution; file names are `meteoplanner_<kind>_<route>_<departure UTC>_<model>.png`.
* **High contrast** (checkbox above the chart, also applies to meteograms and the agreement plot): white background, no grey or coloured fills — clouds as light / medium / cross hatching, icing index as vertical hatch (moderate) and solid black (severe), terrain hatched, corridor dotted, tailwind hatched vs headwind solid, black lines with different dashes, white halo under the flight path. **Print** hides controls and map. The Skew-T is not converted.

## Taken from the autorouter GRAMET page

Inspired by <https://www.autorouter.aero/wiki/gramet/> ("GRAMET interpretation"); only conventions and features, drawn with my own code and data (ICON/IFS, not GFS):

* **Isotherms:** 0 °C red dotted, every other 10 °C green, labelled.
* **Cloud-cover circle** in each wind symbol, filled in eighths of the model cloud cover (ring = calm); temperature number beside it.
* **Isotachs** for strong wind (≥ 25 kt): brown dash-dot, dash + 1 / 2 / 3 dots for 25 / 50 / 75 kt.
* **Terrain corridor:** the highest terrain within 5 NM of the track as a second, light-brown line (elevation sampled at the track and at ±2.5 and ±5 NM; Open-Meteo 90 m DEM). The hover read-out says how far 0 °C is above the terrain and above the highest terrain in the corridor (the page's advice: a freezing level near or below the terrain is a warning; one well above it leaves a descent into warmer air as an escape).
* **Weather symbols** (rain, drizzle, showers, snow, thunderstorm, fog) from the model's WMO weather code, plus an **FZRA** flag: *model* when the code itself is freezing rain/drizzle, *FZRA?* when ≥ 0.1 mm/h of precipitation coincides with a warm layer above sub-zero air (the inversion pattern the page warns about; a heuristic, not a forecast). The weather code is categorical, so when columns are blended along the route and in time the dominant neighbour is taken instead of an average.
* **Day/night:** a band on top of the plot (yellow day, orange civil twilight, navy night) and an optional sky background (blue by day, dark at night, gradient between −6° and +6° sun elevation), from the sun position at every sample's position and ETA. NOAA's *General Solar Position Calculations* (coefficients read from the PDF; sunrise/sunset zenith 90.833°, civil twilight at −6°).
* **Information line** with model, run, valid times and departure was already there.

Looked at and **not** adopted: the turbulence index (its "horizontal shear" is not defined on the page and it targets upper-level turbulence), thunderstorm likelihood from the lifted index (no model provides it here; the CAPE flag stays a labelled heuristic), the tropopause (irrelevant below FL120), PDF output (PNG export is phase 3). The page's blue/black sky is optional here because it hurts printing and outdoor readability.

## Phase 2 panels

* **Wind & temperature table** (`met/tables.ts`): wind (true °/kt) and temperature at 1 000 / 2 000 / 5 000 / 10 000 ft AMSL at the departure, the sample nearest the midpoint, every waypoint and the destination, **for the ETA at that point**, from the same blended columns as the cross-section. Levels below the terrain say "below terrain". A model-derived approximation of GAMET section II, not the official product.
* **Skew-T** at departure and destination for the ETA (`met/skewt.ts`, `render/skewt.ts`): log-p axis, skewed isotherms, dry adiabats (κ = 2/7; **moist adiabats are not drawn** — no verified constants were at hand), T and Td curves, native (●) vs provider-interpolated (○) levels, 2 m values (■), ground, level heights and wind barbs from the column's own geopotential heights. Marks: planned altitude, 0 °C level, LCL (125 m × (T − Td) rule).
* **Airfield meteograms** for departure, destination and an optional alternate (`data/airfield.ts`, `met/meteogram.ts`, `render/meteogram.ts`): low/mid/high cloud cover, 10 m wind and gusts with direction, runway crosswind, T/Td, precipitation, freezing level, visibility. Runway **true** headings come from OurAirports (bundled; ends without a heading are skipped); crosswind (+ = from the right) is for the runway end with the largest headwind at each step. ICON-D2 wind/gust/T use the **15-minute** series (precipitation stays hourly so units are not mixed). A crosswind limit is drawn only if you enter one — no limit is assumed. **Visibility:** ICON-D2/EU and IFS 0.25° do not provide it; only ECMWF IFS HRES 9 km does, so that row is fetched from IFS HRES and labelled with its own model and run ("not the selected model").
* **METAR / TAF** (`met/metar.ts`, `data/metar.ts`): raw text plus a minimal decode (wind incl. variable group, visibility from the raw text, weather, cloud layers with CB/TCU, T/Td, QNH, flight category), **STALE** badge above 75 min, nearest stations with distance from the departure; EBZW (no METAR/TAF) points to the nearest ones; EBBL shows "not available from open sources — check ops.skeyes.be". Needs the proxy below.
* **METAR/TAF sources — no Cloudflare needed.** aviationweather.gov sends no CORS headers, so the browser cannot read it, but a *server-side* job can. Two ways, tried in this order:
  1. **GitHub Pages snapshot (default, free, nothing to set up).** `.github/workflows/deploy.yml` also runs every 20 minutes (`7,27,47 * * * *`): it rebuilds the site, runs `scripts/fetch-weather.mjs` and publishes `data/metar.json` and `data/taf.json` next to the app, which the browser reads from its own origin. The airports come from **`weather-stations.txt`** (edit it to add the fields you use; ones missing in the open feed are skipped and listed in the job log). Honest limits: it is a *snapshot* (shown with its age; the app warns above 45 min), GitHub schedules can run late under load (minimum interval 5 min, avoid the top of the hour), only listed airports are available, and scheduled runs happen on the default branch only. For local development run `npm run fetch:weather` (writes `public/data`, git-ignored). Verified against the live feed: 14 stations → 13 METAR + 13 TAF, EBBL absent as expected.
  2. **Proxy Worker** (`worker/`), optional, for live reports of *any* airport: needs a free Cloudflare account (not created; free plan = 100 000 requests/day). The handler is unit-tested and was also run locally against the live feed (`npx vite-node scripts/dev-proxy.ts`, then `http://localhost:8787` under *Data sources*). If a proxy URL is set it takes precedence.
* **Official products**: links only. **I did not probe ops.skeyes.be** (login site, scraping excluded), so no skeyes deep link is verified: every skeyes entry opens the index and you can paste a deep link per product, remembered in your browser. Other entries are site indexes.

## Layout

```
src/geo/       great-circle sampling, flight profile, route parsing
src/met/       ISA, interpolation, column model, cloud rules, LCL, wind, sanity, cross-section core
src/data/      Open-Meteo client, models, IndexedDB cache, elevation, airports (OurAirports subset)
src/render/    Canvas 2D chart (own thin layer), hover/crosshair
src/ui/        Leaflet map
tests/         Vitest incl. golden snapshot of a saved ICON-D2 response (tests/fixtures)
scripts/       build-airports.mjs (airports + runways), make-fixture.ts, smoke.ts (live run of the validation routes), dev-proxy.ts (run the Worker handler locally)
worker/        Cloudflare Worker (METAR/TAF proxy) + README
```

Units: ft, kt, °C, NM, hPa; times in UTC with Europe/Brussels alongside. Aircraft profile (default Tecnam P-Mentor:
100 kt TAS, 650/500 ft/min, ceiling 13 000 ft) is saved in `localStorage`.

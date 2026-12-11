# Validation

Automated checks (`npm test`, 152 tests) cover the maths: great-circle sampling, ETA/wind iteration, time interpolation,
ln p interpolation, ISA flight-level pressures, head/tailwind, terrain masking, LCL, cloud rules, sanity checks, time zones,
Phase 2: wind/temp table, pressure-at-height, Skew-T maths, runway components and 15-minute/hourly merging, METAR/TAF decoding on saved **real** aviationweather.gov data, and the Worker handler. Plus a **golden snapshot** (`tests/__snapshots__`) of the computed cross-section data for a saved ICON-D2 response
(`tests/fixtures/icon-d2-ebzw-ebaw.json`, run 2026-12-11 15:00Z). If a snapshot changes, check that the change is intended before updating it.

What no unit test can tell is whether the *picture* agrees with the products you will use in real life. That comparison
needs you: Ogimet blocks automated access, autorouter and skeyes need a login. **None of the comparisons below has been done yet.**

## Procedure (per route)

Routes: **EBZW–EBAW**, **EBZW–EBSP**, **EBZW–ELLX via the Ardennes** (`EBZW 50.13,5.79 ELLX`).
Use the same departure time everywhere, ideally 3–6 h ahead and on a day with some weather (low cloud, a front, or an
inversion) — a clear day tells you nothing about clouds.

1. In Meteo Planner: set cruise 3500 ft, TAS 100 kt, pick ICON-D2, note the *run time* printed in the chart header. Save the chart (screenshot).
   Repeat with cloud mode *RH-derived* and with ICON-EU / IFS 0.25°.
2. **Ogimet GRAMET** (ogimet.com, GRAMET for the route or the nearest points; it uses GFS/ECMWF-type data — note which run) :
   compare cloud base/top at the departure end and mid-route, 0 °C height, wind at 3000/5000 ft.
3. **autorouter GRAMET**: same points. It shows cloud from 25 % cover. Compare cloud layers to *model cover ≥ 25 %*.
4. **skeyes cross-sections / soundings / GAMET** (ops.skeyes.be, login): compare freezing level, cloud base, the GAMET section II
   winds/temps at 1000/2000/5000/10 000 ft with the same values read from the hover panel.
5. Fill the table below. Differences of one model level (~1000 ft at 925–850 hPa) in cloud base are expected: vertical resolution limits.

| Route | Item | Meteo Planner (model, run) | Ogimet | autorouter | skeyes | Note |
|---|---|---|---|---|---|---|
| EBZW–EBAW | cloud base dep | | | | | |
| | 0 °C height | | | | | |
| | wind at cruise | | | | | |
| EBZW–EBSP | | | | | | |
| EBZW–ELLX | | | | | | |

6. Decide the **default cloud mode** (`DEFAULT_CLOUD` in `src/met/cloud.ts`) and the RH threshold (90 %) from this comparison.

## Things to expect (and what has been observed in the data so far)

Observed on live data (2026-12-11, run 15:00Z), `scripts/smoke.ts`:

* The 0 °C height derived from the column agrees with the model's own `freezing_level_height` within ~40 ft on average for ICON-D2 and ICON-EU
  (e.g. 3234 vs 3275 ft on EBZW–EBAW) — a good sign for the vertical coordinate and interpolation. The single-column sanity checks reported no violations on the three routes.
* All three models run on the three routes without errors; the Ardennes leg reaches 1 942 ft terrain, EBSP 1 512 ft on the route (field elevation 1 581 ft, OurAirports).
* ICON-D2 800/900/925 hPa are interpolated by the provider; clouds and temperatures between 925 and 850 hPa therefore carry less independent information than the chart's resolution suggests.
* IFS 0.25° has only 1000/925/850/700/600 hPa: a coarse picture, no model freezing level, no height-level temperatures. Expect it to disagree with ICON in cloud base by several hundred feet simply from resolution.
* ICON visibility is no longer provided.
* Cloud threshold: autorouter shows cloud from 25 % cover, Ogimet's original from 50 %. Switching the threshold in the app changes the cloud extent a lot (the model's 40–70 % layers appear/disappear). When comparing to Ogimet use 50 %.
* Model fetch spacing is 10 km by default; a front or a narrow cloud edge can be smeared between model points. Compare at 5 km fetch spacing if a feature looks too smooth.
* Open-Meteo's `precipitation` is the sum over the preceding hour; the strip shows it per hour, interpolated linearly in time.
* Not yet verified: whether `surface_pressure` returned by Open-Meteo is adjusted to the 90 m DEM height. It is only used as the lowest node for the FL-line search and FL lines are far above the ground here.

## Phase 2 — what to compare by hand

* **Wind/temperature table vs GAMET section II** (skeyes): same route and time; compare the 1 000 / 2 000 / 5 000 / 10 000 ft winds and temperatures. GAMET is an area forecast written by a forecaster, so expect it to differ from a single model by ±10° / ±5 kt and ~1–2 °C; a *systematic* offset (e.g. always warmer) is the interesting finding.
* **Skew-T vs the skeyes soundings** at departure/destination: check the inversion height, 0 °C level and the cloud layers (Td close to T). ICON-D2's 800/900/925 hPa points are interpolated (hollow circles) — features between 950 and 850 hPa are not independent information.
* **Meteogram vs METAR/TAF**: wind, gust and low cloud against the nearest METAR (EBLG, EHBK, EHEH) over the last hours — the meteogram starts at the run, so compare the first hours directly.
* **Crosswind**: check one runway/hour by hand (wind direction − runway true heading; OurAirports headings are *true*, the model winds are true as well, ATIS/METAR winds are magnetic: expect ~3° at EBZW).
* **Visibility** shown comes from IFS HRES 9 km (labelled), not from the selected model.

Observed while building Phase 2 (2026-12-11, live data):

* The live EHBK METAR contains `FEW011/// BKN027///` (automatic station, cloud type not observable). The first decoder version dropped these layers; fixed and covered by a test.
* aviationweather.gov returned one transient HTTP 502 through the proxy; the client retries once.
* IFS HRES visibility is the only model visibility available through Open-Meteo (ICON-D2, ICON-EU, IFS 0.25° all return null).
* Known approximations: the Skew-T has no moist adiabats; METAR decode is minimal (no RVR, no runway-state groups); TAF group decode uses AWC's JSON, which leaves elements that do not change blank, so the raw TAF is shown first.

## Icing index — what to compare

The index implements the formula on autorouter's GRAMET wiki page (developed by Ogimet). The tests check the formulas against hand-worked values
(layered index 100 at −7 °C, 75 at −10.5 °C, 0 at −14 and 0 °C; the combination `(L%·LI + C%·CI)/200`; class limits 30 / 80; a worked convective example), but
**nothing yet compares the picture with autorouter's**. To do so:

1. Same route, time and **cloud threshold** as autorouter (it shows cloud from 25 %; keep *model cover ≥ 25 %*). Autorouter uses GFS (three cloud levels), we use ICON-D2/EU/IFS, so expect different cloud and therefore different icing areas — compare the *temperature range and the classes*, not cell for cell.
2. Where autorouter shows green but we show nothing (or the reverse), look at the hover read-out: it prints `L% × layered + C% × convective`. Differences in cloud cover (A1) and in the convective cover (A2) are the first suspects.
3. Raise **Convective cover for the icing index** (Clouds & display) in steps (0 → 25 → 50 → 100 %) to see how much of autorouter's green depends on the convective term. This is the main open question: the page does not say how the two cover percentages are derived from GFS.
4. Decide A1–A7 (see `met/icing.ts`) from that comparison; they are all in one file.

Observed while building it: on 2026-12-11 the layered term alone stays below 30 in all of today's ICON-D2 cloud (e.g. 45 % cover at −10 °C → 45·82/200 ≈ 18), so the default chart shows no icing index even though the simple mask highlights cloud between −15 and 0 °C. That is the formula working as published, and a reason to check the convective cover question above before trusting a "no icing" picture.

## GRAMET-inspired layers — what to compare

* **Isotachs** against autorouter's brown dash-dot lines (their data is GFS, ours ICON/IFS: positions differ, the 25-kt pattern should be recognisable). Check the 25-kt line against the hover wind speed at the same point.
* **Terrain corridor:** pick a point where the light-brown line is clearly above the dark one and check the hover value (terrain under the track vs highest within 5 NM) against a VFR chart / the DEM of your choice; the 90 m DEM smooths narrow peaks, so treat it as a lower bound.
* **Weather symbols and FZRA flags:** compare with the nearest METAR/TAF present weather. *FZRA?* is a pattern flag (precipitation + warm layer above sub-zero air), not a forecast; look at the Skew-T at the same point to see the inversion.
* **Sun:** the band changes colour at the computed sunrise/sunset (sun centre −0.833°) and civil twilight (−6°). Compare with an almanac for EBZW; NOAA quotes about a minute of accuracy.
* **Cloud-cover circle:** eighths of the model's cloud cover at the level (interpolated for the hollow ○ levels).

Bugs found while doing this: the WMO weather code had been blended like a quantity (code 3 and 61 → "27.8"); the drizzle/rain/snow code labels were indexed as if consecutive (53 read "dense"); with few route samples every column became a barb column and the temperature numbers disappeared. All fixed and covered by tests.

## Phase 3 — what to check

* **Model agreement:** run it on a day with weather. Compare the *cloud base* plot with the cloud base you see in each model's own cross-section (Ogimet/autorouter/skeyes if they offer that model). Large spread in cloud base with small spread in wind is typical and tells you to trust the wind and doubt the cloud. HARMONIE's coarse levels and IFS 0.25°'s five levels make their cloud base step in ~1 000-ft jumps: that is resolution, not disagreement.
* **Radar:** compare the showers with the weather symbols and the precipitation strip at the same time; the radar is observation, the model is forecast, so the first frames should agree and later ones may not.
* **PWA offline:** load the app online once, switch the device to flight mode, reopen it: the chart of the last route must appear with the OFFLINE notice. (The service worker is only registered in the production build — `npm run build && npm run preview`.)
* **High contrast:** print the page (or export the PNG) in black and white and check that cloud density, icing classes, terrain and the tailwind/headwind bars are still distinguishable.

Found and fixed while building Phase 3:

* Offline reload showed an empty page: on a first visit the page loads its scripts before the service worker controls it, so they were never cached → the worker now pre-caches the build's assets; then the lookup still missed them because module scripts are CORS requests (`Vary: Origin`) → `ignoreVary`.
* Offline, the run metadata was still "fetched" because it has no `Cache-Control` and the browser reused it heuristically (a fresh forecast could even be paired with a stale run time online) → `cache: 'no-cache'`.
* High-contrast mode still leaked colour (wind symbols, weather symbols, meteogram lines) → made monochrome.

## METAR/TAF snapshot

* The scheduled job's data is only as fresh as the last run: the panel shows the snapshot's age; compare one report with aviationweather.gov directly to see the delay (snapshot age + report age).
* After the first deployment check the *Actions* tab: scheduled runs should appear about every 20 minutes (they can be late, and GitHub disables scheduled workflows in a public repository after 60 days without activity — I did not verify that rule in this session; re-enable from the Actions tab if the data stops).
* Found on real data: `VCSH` was decoded as "showers of in the vicinity" → fixed.

## Station mode (one airport)

* Compare the time section with the **meteogram** of the same airport (same model, same run): the surface wind strip must match the meteogram's wind, and the cloud arriving in the section should coincide with the meteogram's low/mid cloud rows.
* Compare the 0 °C line and cloud base at one time with the **Skew-T** for that time, and with an actual **METAR/TAF** over the first hours: the model starts at its run time, so check the first columns against the latest METAR and the later ones against the TAF.
* The section is the model *at one grid point*: showers, fog and local effects smaller than the grid (2 km for ICON-D2) are not resolved — the model-agreement view shows how much the models disagree about timing.
* Found while building it: an epsilon in the wrong place dropped the last column of a section whose span was an exact multiple of the step; a CSS rule (`label { display: flex }`) overrode the `hidden` attribute so the Span selector stayed visible in route mode — both fixed and covered.

## Via points and stops

* Plan a real two-leg flight with a stop (e.g. `EBZW EBBR* EBAW`) and check by hand: the descent to the field and the climb-out are plausible for your aircraft (default 650 ft/min climb, 500 ft/min descent) and the ground time you set; the ETAs after the stop equal the departure time from the stop plus the leg time.
* A leg too short to reach the cruise altitude shows one **TOP** (the highest point reached) instead of TOC/TOD — compare with your own climb/descent estimate.
* The wind used just after take-off is the wind at the field elevation (not the cruise wind); the weather after the stop is taken from the forecast at the *later* time.
* Tests use a no-wind atmosphere where ground speed equals TAS, so a stop adds exactly the ground time (15 min → +0.25 h) and a via point without `*` changes nothing.
* The route with a via airport could not be re-run on live data in the session that built this (the free Open-Meteo quota was used up by testing); it was run in the real app with the saved ICON-D2 fixture answering the API calls.

## Rate limit behaviour

* Verified against the real 429 the API returned on 2026-12-11 (headers `X-RateLimit-Limit 10000`, `Remaining 0`, `Reset`, `Window 86400`, `Retry-After`, body "Daily API request limit exceeded"): the daily limit is recognised, the reset time is shown in UTC and Brussels time, and the app does not sit through a countdown.
* With a stored run for the route the app uses it (red notice); without one it explains the limit. Tested in the real app with mocked responses (a newer run whose download is refused, and a browser with no cache).
* Found while doing it: the notice was erased by the next recompute (the status line reset any red message) → it now persists until the next update.
* The reset time to trust is the one in the message / the `X-RateLimit-Reset` header (midnight UTC for the daily window).

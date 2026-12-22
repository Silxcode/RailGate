# RailGate

**Know before you cross.** Railway gate status and upcoming train estimates for
level crossings in India.

RailGate is a local-first, static web app. It needs no backend, API key or
database to run: train timetables, track geometry, map tiles and local reports
do the work in the browser.

## What it does

- Map-first gate finder, starting with **Belagavi First Gate** and the other
  Tilakwadi-side crossings in Belagavi.
- Search any city, station code or gate across India (8,000+ timetable stations).
- Nationwide bundled gate index: **29,853 curated + OpenStreetMap crossings**
  across **30 states/UTs**, mapped to stations and pre-mapped track legs. State
  bundles load on demand; browsers never call Overpass at runtime.
- Timetable snapshot **20 December 2026**: 12,352 services and 8,411 stations.
- Local user reports that take priority for 10 minutes, with local points/stats.
- "Use my location" to jump to the nearest station, add a gate by panning the
  map, deep links (`?gate=bgm-first`, `?station=BGM`) and light/dark themes.
- Works without Supabase; optional Supabase settings enable cross-device
  reports (apply `supabase_schema_railgate_reports.sql`) and the admin page.

## Architecture

| Layer | Files | Role |
| --- | --- | --- |
| UI shell | `index.html`, `css/styles.css`, `js/app.js` | Map-first editorial interface, responsive bottom sheet, theme and interactions |
| Map | `js/services/mapService.js` | Leaflet map, gate status markers, mapped track overlay |
| Local timetable engine | `js/core/*.ts`, `js/services/scheduleService.js` | Loads compressed train + track bundles; finds trains passing any coordinate |
| Gate model | `js/data/gates.js`, `js/services/gateService.js`, `public/data/gates/` | State-sharded national gate index + manifest (station → state); local custom gates |
| Gate ingestion | `scripts/ingest-gates.mjs` | Cached India OSM extract + curated gates → spatial station/track mapping (build-time only) |
| Data refresh | `scripts/refresh-data.mjs`, `.github/workflows/refresh-data.yml` | Validated timetable refresh + monthly gate-index rebuild |
| Prediction | `js/services/statusPredictor.js` | Cached per-minute schedule crossing window + fresh local reports |
| Reports | `js/services/crowdService.js` | LocalStorage report queue; optional Supabase sync |

Data bundles live in `public/data/`:

- `services.bin` — 12,352 train services and 8,411 stations (gzip JSON, 20 Dec 2026)
- `alignments.bin` — mapped track geometry (gzip JSON)
- `snapshot.json` — snapshot date and bundle version
- `gates/manifest.json` — state shard index, counts and station → state map
- `gates/<state>.json` — gates with pre-mapped track legs, loaded per state
- `stations.json` — older station directory kept for reference

Refresh data (OSM responses are cached in `.cache/gates/`, ignored by Git):

```sh
npm run data:refresh              # pull newer timetable snapshot if available
npm run gates:ingest -- --offline # rebuild gate shards from cached India OSM extract
npm run gates:ingest -- --refresh # refresh OSM extract from Overpass, then rebuild
```

## Run locally

Use Node 24 (`.nvmrc`):

```sh
npm ci
npm run dev
```

Open the URL Vite prints. If port 5173 is in use, Vite picks the next free port
(for example `http://localhost:5174`).

```sh
npm test        # timetable engine + prediction tests
npm run build   # static production bundle in dist/
npm run preview # serve the build locally
```

## Deploy for free

The production output is plain static files.

- **Netlify:** import the repository; `netlify.toml` sets `npm run build`,
  publish `dist`, Node 24. `public/_headers` adds security and cache headers.
- **Vercel:** import the repository; `vercel.json` sets the build, output and
  headers. `.nvmrc` pins Node 24.
- **Cloudflare Pages / any static host:** build `npm run build`, serve `dist`.

No environment variables are required. For optional Supabase sync, copy
`.env.example` to `.env.local`, set `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY`, and apply `supabase_schema_railgate_reports.sql` to
that project. The admin UI at `/admin.html` additionally uses
`backend_setup.sql` if configured.

`.github/workflows/refresh-data.yml` runs monthly (or on manual dispatch): it
checks for a newer timetable snapshot, refreshes the OSM gate extract, rebuilds
the gate shards, tests, builds and commits changed data. `checks.yml` runs tests
and the build on pull requests and pushes.

## Data, attribution and limits

See [NOTICE.md](NOTICE.md). Timetables are derived from pjay-in's Indian
Railways delays archive (CC BY 4.0); tracks, station coordinates, OSM crossings
and map tiles are © OpenStreetMap contributors (ODbL). The local timetable/track
core is adapted from TrainRadar (MIT).

Status is an estimate from the timetable, mapped track and local reports. It is
not an official gate signal or live railway feed. Always obey the warning
signal, gate keeper and station announcements.

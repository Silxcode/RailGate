# RailGate deployment

RailGate is a static Vite app. No backend, API key or database is required.

## Build locally

Use Node 24 (see `.nvmrc`):

```sh
npm ci
npm test
npm run build
npm run preview
```

The production output is `dist/`.

## Free static hosting

### Netlify
1. Import `github.com/Silxcode/RailGate`.
2. `netlify.toml` sets `npm run build`, publish `dist`, Node 24.
3. Deploy. `public/_headers` supplies security and cache headers.

### Vercel
1. Import the repository.
2. `vercel.json` sets build, output and headers; `.nvmrc` pins Node 24.
3. Deploy.

### Cloudflare Pages / other static hosts
Build command `npm run build`, output directory `dist`, Node 24. No environment
variables are needed.

## Optional Supabase sync

Copy `.env.example` to `.env.local` and set:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-anon-key
```

Apply `supabase_schema_railgate_reports.sql` to that project for cross-device
community reports. Without these settings RailGate runs in local-first mode:
reports, custom gates and preferences stay in the visitor's browser, and
`/admin.html` shows a setup notice instead of failing.

## Data

`public/data/` ships the 20 December 2026 timetable snapshot (`services.bin`,
`alignments.bin`, about 4.6 MB) plus the state-sharded national gate index under
`public/data/gates/` (29,853 gates across 34 states/UTs, about 18 MB total; only
the selected state's shard is fetched at runtime). Browsers never call Overpass
directly.

Refresh cadence: run `npm run data:refresh`, then
`npm run gates:ingest -- --refresh`, then `npm test && npm run build`. The
`refresh-data.yml` GitHub workflow does this monthly and commits changed data.
See [NOTICE.md](NOTICE.md) and `public/data/README.txt` for attribution and terms.

Gate status is an estimate from scheduled train passages and local reports, not
an official railway signal or guaranteed live gate status.

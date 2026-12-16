# LAGOON

Global Intelligence Platform. Signal from the noise.

Built on Next.js 16 and React 19.

## V2 Build Included

- Command-center UI shell with map-first layout, dense right-side intelligence panels, live ticker, and UTC header.
- Expanded map layers: conflicts, quakes, fires, flights, maritime, cameras, volcanoes, GPS jamming, weather, disasters, cables, bases, nuclear, pipelines, satellite.
- Unified source orchestration with stale-safe rendering and status tracking.
- Canary Grid implementation with 8 signals, composite scoring, and rolling in-memory history.
- Infrastructure proximity engine (bases, cables, nuclear, pipelines) integrated into alert generation.
- AI situational brief API with Anthropic support and cached fallback narrative.
- Unified search API + modal (`/` shortcut).
- Keyboard shortcuts for layer toggles (`1-9`, `0`) and ops commands (`R`, `S`, `F`, `Esc`, `/`).
- Screenshot/export via `html2canvas` with timestamp watermark.
- PWA baseline: manifest + service worker shell cache + offline indicator.
- Social metadata: Open Graph/Twitter + generated OG card route.

## API Surface

- New V2 endpoints under `app/api/*`: `gdelt`, `quakes`, `fires`, `flights`, `markets`, `conflicts`, `maritime`, `weather`, `cameras`, `satellite`, `volcanoes`, `spacewx`, `cyber`, `jamming`, `canary`, `search`, `brief`, `news`, `status`.
- Existing normalized endpoints remain under `app/api/data/*`.

## Run

```bash
npm install
npm run dev
```

## Validate

```bash
npm run typecheck
npm run build
```

## Environment

Copy `.env.example` to `.env.local` and set available keys.

Required for core map:
- `NEXT_PUBLIC_MAPBOX_TOKEN`

Optional live-source keys:
- `FIRMS_MAP_KEY`
- `OPENSKY_USERNAME`
- `OPENSKY_PASSWORD`
- `AISHUB_USERNAME`
- `AISHUB_KEY`
- `ACLED_API_KEY`
- `ACLED_EMAIL`
- `OPEN_EXCHANGE_RATES_APP_ID`
- `WINDY_WEBCAMS_KEY`
- `COPERNICUS_INSTANCE_ID`
- `COPERNICUS_CLIENT_ID`
- `COPERNICUS_CLIENT_SECRET`
- `OTX_API_KEY`
- `ABUSEIPDB_KEY`
- `ANTHROPIC_API_KEY`
- `ANTHROPIC_MODEL` (defaults to `claude-sonnet-5-5`)
- `BROADCASTIFY_API_KEY`
- `WAQI_API_TOKEN`
- `KV_REST_API_URL` / `KV_REST_API_TOKEN` (persistent share snapshots; in-memory without them)
- `YOUTUBE_API_KEY` (live video search; YouTube Data API v3, about 100 searches a day on a default project)
- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_ENABLE_PWA`
- `RELAY_SERVER_URL`

## Notes

- Sources without credentials degrade gracefully to disabled/stale-safe behavior.
- Static infrastructure overlays are bundled in `lib/infrastructure/*.json` and mirrored in `public/infrastructure/`.
- Canary/brief history is in-memory by default (no persistent snapshot DB wired yet).

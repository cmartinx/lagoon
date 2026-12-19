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
- `FRED_API_KEY` (optional; rates and credit work without it through FRED's public download. Free at fred.stlouisfed.org)
- `EIA_API_KEY` (weekly energy inventories; switched off without it. Free at eia.gov/opendata)
- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_ENABLE_PWA`
- `RELAY_SERVER_URL`

## Notes

- Sources without credentials degrade gracefully to disabled/stale-safe behavior.
- Static infrastructure overlays are bundled in `lib/infrastructure/*.json` and mirrored in `public/infrastructure/`.
- Canary/brief history is in-memory by default (no persistent snapshot DB wired yet).

## Research

Lagoon keeps a local record of what it sees so that event types can be tested against market moves.

- **Store:** `data/lagoon.db` (SQLite, not committed). Every recorded event keeps the time Lagoon first saw it; that time is never overwritten. Override the location with `LAGOON_DB_PATH`.
- **Recording:** happens automatically whenever a source refreshes, and every five minutes in the background while the server is running. Set `LAGOON_RECORDER=off` to disable the background loop.
- **History:** `npm run backfill` loads five years of magnitude 5.5+ earthquakes (USGS), daily prices (Yahoo Finance, unofficial) and daily news coverage for the topics in `lib/research/topics.ts` (GDELT DOC API, free, no key; `--no-news` skips it). Use `npm run backfill -- --years=10` for more. Archived rows are flagged, because their time of availability is an estimate.
- **Studies:** open `/research` (RESEARCH in the header). Results are shown two ways: *reaction* (from the close before the event) and *tradable* (from the first close after it was known).
- **Correlations:** scans every stored series against every other for same-day links and leads of up to five trading days. Results are corrected for the number of tests and kept only if they hold in both halves of the history.
- **Dislocations:** related instrument pairs whose price ratio has drifted from its one-year norm. These are stretched relationships, not arbitrage.
- **Public data streams:** the backfill also loads the series in `lib/streams/catalog.ts`, and the running server tops them up every half hour:
  - *FRED* (no key needed): Treasury yields, the 10-year/2-year curve, real yields and breakevens, SOFR, high-yield and investment-grade credit spreads, the broad dollar, Chicago Fed financial conditions, the Fed's balance sheet, jobless claims and mortgage rates.
  - *CFTC Commitments of Traders* (no key): large speculators' net position as a share of open interest, for each instrument with a matching futures contract plus the 10-year Treasury note.
  - *US Treasury Fiscal Data* (no key): the Treasury's daily cash balance.
  - *Coinbase* (no key): Bitcoin and Ether, as instruments alongside the Yahoo ones. They trade through weekends; research reads them on the shared weekday calendar.
  - *EIA* (free `EIA_API_KEY`): weekly crude, gasoline, distillate and natural gas stocks. Skipped cleanly without the key.

  Each value is filed under the day it was **published**, not the day it describes (positioning measured on Tuesday is filed under Friday), so a "lead" cannot come from data nobody had yet. Release lags follow the normal schedule and are not corrected for holiday weeks. Revised series (financial conditions, jobless claims) hold today's revised history. `--no-streams`, `--no-prices` and `--no-quakes` skip parts of the backfill.
- **Prediction-market odds as series:** the backfill picks the busiest live Polymarket and Kalshi yes/no markets under each topic in `lib/prediction/tracked.ts` (Fed policy, recession, inflation, oil, tariffs, war and ceasefire, chokepoints, fiscal standoffs, Bitcoin thresholds; up to three per topic per venue), then stores each one's daily probability over its whole life. The running server adds new markets and tops up history hourly. Markets pinned near 0 or 1, or barely traded, are not picked. They enter the correlation scan as daily changes in probability once they have about six months of history, and Dislocations pairs them by their gap in probability points, which is how the same question priced differently on two venues shows up. Markets are chosen by wording, so read the list before trusting a result. `--no-odds` skips this.
- **In the scans:** yields and spreads enter the correlation scan as daily changes and weekly reports as the change between publications. Dislocations pairs yields with yields using their spread in percentage points. The dashboard's Impact panel shows the same streams live (`/api/streams`).
- **Checks:** `npm run test:research`.

Results are research output, not trading signals. Costs, slippage and position sizing are not modelled.


### Prediction markets (Polymarket vs Kalshi)

The **Prediction markets** tab on `/research` reads every open yes/no market from both venues' public
market-data endpoints (no keys), pairs questions with matching wording, and shows the probability gap and
whether YES on one venue plus NO on the other costs less than 1.00 at quoted prices. It is read-only: Lagoon
never places orders. Matches are made on wording, so check both venues' resolution rules; the "locked"
figure ignores fees, transfer costs and capital tied up until resolution.

### Player props (NBA over/unders on Kalshi)

Research → Player props asks whether Kalshi's NBA points, rebounds and assists lines already price the
situation a game is played in: rest, travel, altitude, opponent and recent form. Read-only; it holds no
Kalshi account and cannot place an order.

```
npm run props -- backfill     # every settled prop, each game's real start time, and the price 5 minutes before tip (about 1.5 hours the first time; resumes)
npm run props -- analyze      # test every situation and score it against the verification criteria
npm run props -- live         # mark tonight's lines that sit in a verified (or closest-miss) situation
npm run props -- paper        # one pass of the props paper book: pretend buys only
npm run test:props            # checks on made-up data with a planted effect
```

- Data is Kalshi public market data only (series KXNBAPTS, KXNBAREB, KXNBAAST and the game records). NBA.com
  statistics are not used: its terms bar use "in connection with any gambling activity". There are no minutes,
  positions or injury reports, so "defence against a position" is not tested.
- The line is the strike priced closest to 50¢ five minutes before the scheduled tip. The start time comes from
  Kalshi's game record, not from the prop's own expiry, which is not a reliable clock.
- The 2025-26 season is searched; 2026-27 is held back and opened only for patterns that pass every other
  required check. Criteria are the ones saved on the Discovery tab.
- Only a pattern that passes everything gets a strategy card and can be promoted, and only to the props paper
  book (pretend $100 buys at the offered price, settled from Kalshi's result).

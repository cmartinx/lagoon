// Loads history into Lagoon's research store so event studies have something to work with.
//   npm run backfill            (five years)
//   npm run backfill -- --years=10
//
// What it loads:
//   - Earthquakes of magnitude 5.5+ from the USGS catalogue.
//   - Daily closes for every instrument in lib/markets/instruments.ts, from Yahoo Finance's public
//     chart endpoint (unofficial; fine for exploration, not a substitute for a licensed price feed).
//   - Daily news coverage for each topic in lib/research/topics.ts, from the GDELT DOC API (free, no
//     key). GDELT decides how far back it will answer; the script reports the span it actually got.
//     Skip with --no-news.
//   - Daily closes for crypto from Coinbase's public market-data endpoint (no key).
//   - Public data streams from lib/streams/catalog.ts: rates, credit spreads and financial conditions
//     from FRED, speculative futures positioning from the CFTC, the Treasury's cash balance, and, with
//     a free EIA_API_KEY, weekly energy inventories. Each is filed under the day it was published, not
//     the day it describes. Skip with --no-streams.
//   - Prediction-market odds: the busiest live Polymarket and Kalshi markets under each topic in
//     lib/prediction/tracked.ts, as a daily probability over each market's life. Skip with --no-odds.
//   --no-quakes and --no-prices skip those parts, e.g. to top up only the streams.
//
// Keys are optional and read from .env.local: FRED_API_KEY (falls back to FRED's public download)
// and EIA_API_KEY (skipped without it).
//   - Social sentiment (opt in with --social): daily posting volume and tone per topic, from Bluesky by
//     default (free). --social-days=90 sets how far back (Bluesky only exists from 2023, and is thin
//     before late 2024). --social-provider=x uses X instead, which needs X_BEARER_TOKEN and costs money.
//     --only=social skips everything else. About 20 minutes for 90 days of Bluesky.
//
// Everything loaded here is flagged as backfilled. Lagoon did not see these events live, so their
// "first seen" time is an estimate: the reported event time plus an assumed publication delay.

import { INSTRUMENTS } from '@/lib/markets/instruments';
import { closeDb, dbPath } from '@/lib/research/db';
import { insertEvents, upsertDailyPrices, upsertSeries, type EventRow } from '@/lib/research/recorder';
import { NEWS_TOPICS, topicSeriesName } from '@/lib/research/topics';
import { ODDS_TOPICS, refreshOdds } from '@/lib/prediction/tracked';
import { loadSummary } from '@/lib/research/queries';
import { SOURCE_LABELS, streamsFrom, toKnownDays, type Stream } from '@/lib/streams/catalog';
import { FRED_PUBLIC_SPACING_MS, eiaKeyed, fetchCoinbaseDaily, fetchCot, fetchEia, fetchFred, fetchTreasuryCash, fredKeyed, type Observation } from '@/lib/streams/sources';

// The app reads keys from .env.local through Next.js; a script has to load the file itself.
for (const file of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(file);
  } catch {
    // No such file: every key is optional.
  }
}
import { backfillSocial, type SocialBackfillResult } from '@/lib/sentiment/backfill';

const yearsArg = process.argv.find((arg) => arg.startsWith('--years='));
const YEARS = Math.min(25, Math.max(1, Number(yearsArg?.split('=')[1] ?? 5) || 5));
const argValue = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];
const ONLY_SOCIAL = argValue('only') === 'social';
const SOCIAL = ONLY_SOCIAL || process.argv.includes('--social');
const SOCIAL_DAYS = Math.min(1100, Math.max(1, Number(argValue('social-days') ?? 90) || 90));
const SOCIAL_PROVIDER = argValue('social-provider') ?? 'bluesky';
const MIN_MAGNITUDE = 5.5;
// USGS usually publishes a reviewed location within tens of minutes; assume half an hour.
const ASSUMED_PUBLICATION_DELAY_MS = 30 * 60_000;

interface UsgsCatalogue {
  features?: Array<{
    id?: string;
    geometry?: { coordinates?: number[] };
    properties?: { mag?: number; place?: string; time?: number; title?: string };
  }>;
}

interface YahooChart {
  chart?: {
    result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ close?: Array<number | null> }> } }>;
    error?: { description?: string } | null;
  };
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(60_000),
    headers: { 'User-Agent': 'Mozilla/5.0 (Lagoon backfill)', Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return (await response.json()) as T;
}

async function backfillEarthquakes(): Promise<number> {
  let added = 0;
  const now = new Date();

  // One request per year keeps each response comfortably under the catalogue's result limit.
  for (let back = 0; back < YEARS; back += 1) {
    const end = new Date(now);
    end.setUTCFullYear(now.getUTCFullYear() - back);
    const start = new Date(end);
    start.setUTCFullYear(end.getUTCFullYear() - 1);

    const url =
      'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&orderby=time-asc' +
      `&minmagnitude=${MIN_MAGNITUDE}&starttime=${start.toISOString().slice(0, 10)}&endtime=${end.toISOString().slice(0, 10)}`;

    try {
      const payload = await getJson<UsgsCatalogue>(url);
      const rows: EventRow[] = [];
      for (const feature of payload.features ?? []) {
        const time = feature.properties?.time;
        const magnitude = feature.properties?.mag;
        if (!feature.id || typeof time !== 'number' || typeof magnitude !== 'number') continue;
        const [lng, lat] = feature.geometry?.coordinates ?? [];
        rows.push({
          // Same id scheme as the live feed, so a quake seen live is never duplicated by the archive.
          id: `earthquakes:${feature.id}`,
          layer: 'earthquakes',
          source: 'usgs-archive',
          title: feature.properties?.title ?? feature.properties?.place ?? `M${magnitude}`,
          lat: typeof lat === 'number' ? lat : null,
          lng: typeof lng === 'number' ? lng : null,
          magnitude,
          eventTime: time,
          firstSeen: time + ASSUMED_PUBLICATION_DELAY_MS,
          backfilled: true,
          props: { place: feature.properties?.place },
        });
      }
      const inserted = insertEvents(rows);
      added += inserted;
      console.log(`  earthquakes ${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)}: ${rows.length} found, ${inserted} new`);
    } catch (error) {
      console.log(`  earthquakes ${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)}: FAILED (${error instanceof Error ? error.message : error})`);
    }
  }

  return added;
}

async function backfillPrices(): Promise<{ ok: string[]; failed: string[] }> {
  const ok: string[] = [];
  const failed: string[] = [];

  for (const instrument of INSTRUMENTS) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(instrument.symbol)}?range=${YEARS}y&interval=1d`;
    try {
      const rows: Array<{ day: string; close: number }> = [];
      if (instrument.source === 'coinbase') {
        for (const candle of await fetchCoinbaseDaily(instrument.symbol, Math.round(YEARS * 365.25))) {
          rows.push({ day: candle.day, close: candle.value });
        }
        if (rows.length === 0) throw new Error('no candles returned');
      } else {
        const payload = await getJson<YahooChart>(url);
        const result = payload.chart?.result?.[0];
        const timestamps = result?.timestamp ?? [];
        const closes = result?.indicators?.quote?.[0]?.close ?? [];
        timestamps.forEach((timestamp, index) => {
          const close = closes[index];
          if (typeof close !== 'number' || !Number.isFinite(close) || close <= 0) return;
          rows.push({ day: new Date(timestamp * 1000).toISOString().slice(0, 10), close });
        });
        if (rows.length === 0) throw new Error(payload.chart?.error?.description ?? 'no closes returned');
      }

      upsertDailyPrices(instrument.symbol, rows);
      ok.push(instrument.name);
      console.log(`  ${instrument.name.padEnd(30)} ${rows.length} days (${rows[0].day} → ${rows[rows.length - 1].day})`);
    } catch (error) {
      failed.push(instrument.name);
      console.log(`  ${instrument.name.padEnd(30)} FAILED (${error instanceof Error ? error.message : error})`);
    }
    // Be polite to an endpoint we are guests on.
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  return { ok, failed };
}

interface GdeltTimeline {
  timeline?: Array<{ data?: Array<{ date?: string; value?: number; norm?: number }> }>;
}

function gdeltStamp(date: Date): string {
  return date.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

async function backfillNews(): Promise<{ ok: string[]; failed: string[] }> {
  const ok: string[] = [];
  const failed: string[] = [];
  const end = new Date();
  const start = new Date(end);
  start.setUTCFullYear(end.getUTCFullYear() - YEARS);

  for (const topic of NEWS_TOPICS) {
    const url =
      'https://api.gdeltproject.org/api/v2/doc/doc?mode=timelinevolraw&format=json' +
      `&query=${encodeURIComponent(topic.query)}&startdatetime=${gdeltStamp(start)}&enddatetime=${gdeltStamp(end)}`;
    try {
      const payload = await getJson<GdeltTimeline>(url);
      // Collapse whatever resolution GDELT returns into one value per day: the share of all
      // monitored coverage that matched, so growth in GDELT's own size does not look like a trend.
      const byDay = new Map<string, { matched: number; total: number }>();
      for (const point of payload.timeline?.[0]?.data ?? []) {
        const stamp = point.date ?? '';
        if (stamp.length < 8 || typeof point.value !== 'number') continue;
        const day = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
        const bucket = byDay.get(day) ?? { matched: 0, total: 0 };
        bucket.matched += point.value;
        bucket.total += typeof point.norm === 'number' ? point.norm : 0;
        byDay.set(day, bucket);
      }
      const rows = [...byDay.entries()]
        .map(([day, bucket]) => ({ day, value: bucket.total > 0 ? bucket.matched / bucket.total : bucket.matched }))
        .sort((a, b) => a.day.localeCompare(b.day));
      if (rows.length === 0) throw new Error('no data returned');

      upsertSeries(topicSeriesName(topic.id), rows);
      ok.push(topic.label);
      console.log(`  ${topic.label.padEnd(30)} ${rows.length} days (${rows[0].day} → ${rows[rows.length - 1].day})`);
    } catch (error) {
      failed.push(topic.label);
      console.log(`  ${topic.label.padEnd(30)} FAILED (${error instanceof Error ? error.message : error})`);
    }
    // GDELT asks for no more than one request every five seconds.
    await new Promise((resolve) => setTimeout(resolve, 6000));
  }

  return { ok, failed };
}

interface StreamOutcome {
  ok: string[];
  failed: string[];
  skipped: string[];
}

function historyStart(): string {
  const start = new Date();
  start.setUTCFullYear(start.getUTCFullYear() - YEARS);
  return start.toISOString().slice(0, 10);
}

function storeStream(stream: Stream, points: Observation[], outcome: StreamOutcome) {
  if (points.length === 0) throw new Error('no data returned');
  upsertSeries(stream.id, toKnownDays(stream, points));
  outcome.ok.push(stream.label);
  const note = stream.caveat ? `  [${stream.caveat}]` : '';
  console.log(`  ${stream.label.padEnd(44)} ${String(points.length).padStart(5)} readings (${points[0].day} → ${points[points.length - 1].day})${note}`);
}

function failStream(stream: Stream, error: unknown, outcome: StreamOutcome) {
  outcome.failed.push(stream.label);
  console.log(`  ${stream.label.padEnd(44)} FAILED (${error instanceof Error ? error.message : error})`);
}

async function backfillStreams(): Promise<StreamOutcome> {
  const outcome: StreamOutcome = { ok: [], failed: [], skipped: [] };
  const start = historyStart();

  console.log(`\n${SOURCE_LABELS.fred}${fredKeyed() ? '' : ' (no FRED_API_KEY: using the public download)'}:`);
  for (const stream of streamsFrom('fred')) {
    try {
      storeStream(stream, await fetchFred(stream.code, start, 60_000), outcome);
    } catch (error) {
      failStream(stream, error, outcome);
    }
    await new Promise((resolve) => setTimeout(resolve, fredKeyed() ? 500 : FRED_PUBLIC_SPACING_MS));
  }

  console.log(`\n${SOURCE_LABELS.treasury}:`);
  for (const stream of streamsFrom('treasury')) {
    try {
      storeStream(stream, await fetchTreasuryCash(start, 60_000), outcome);
    } catch (error) {
      failStream(stream, error, outcome);
    }
  }

  console.log(`\n${SOURCE_LABELS.cftc} (large speculators, net share of open interest):`);
  const cot = streamsFrom('cftc');
  try {
    const byCode = await fetchCot(cot.map((stream) => stream.code), start, 90_000);
    for (const stream of cot) {
      try {
        const rows = byCode.get(stream.code) ?? [];
        storeStream(stream, rows.map((row) => ({ day: row.day, value: row.netPct })), outcome);
      } catch (error) {
        failStream(stream, error, outcome);
      }
    }
  } catch (error) {
    for (const stream of cot) failStream(stream, error, outcome);
  }

  console.log(`\n${SOURCE_LABELS.eia}:`);
  if (!eiaKeyed()) {
    for (const stream of streamsFrom('eia')) outcome.skipped.push(stream.label);
    console.log('  skipped: set EIA_API_KEY in .env.local (free at eia.gov/opendata) to load weekly inventories.');
  } else {
    for (const stream of streamsFrom('eia')) {
      try {
        storeStream(stream, (await fetchEia(stream.code, start, 60_000)) ?? [], outcome);
      } catch (error) {
        failStream(stream, error, outcome);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  return outcome;
}

async function main() {
  console.log(`Lagoon backfill: ${YEARS} year${YEARS === 1 ? '' : 's'} into ${dbPath()}\n`);

  let quakes = 0;
  if (!ONLY_SOCIAL && !process.argv.includes('--no-quakes')) {
    console.log('Earthquakes (USGS, magnitude 5.5+):');
    quakes = await backfillEarthquakes();
  }

  let prices: { ok: string[]; failed: string[] } | null = null;
  if (!ONLY_SOCIAL && !process.argv.includes('--no-prices')) {
    console.log('\nDaily prices (Yahoo Finance; crypto from Coinbase):');
    prices = await backfillPrices();
  }

  let news: { ok: string[]; failed: string[] } | null = null;
  if (!ONLY_SOCIAL && !process.argv.includes('--no-news')) {
    console.log('\nNews coverage by topic (GDELT; about six seconds per topic):');
    news = await backfillNews();
  }

  let social: SocialBackfillResult | null = null;
  if (SOCIAL) {
    console.log(`\nSocial sentiment by topic (${SOCIAL_PROVIDER}, last ${SOCIAL_DAYS} days):`);
    try {
      social = await backfillSocial(SOCIAL_PROVIDER, SOCIAL_DAYS);
    } catch (error) {
      console.log(`  FAILED (${error instanceof Error ? error.message : error})`);
    }
  }

  const streams = ONLY_SOCIAL || process.argv.includes('--no-streams') ? null : await backfillStreams();

  let odds: Awaited<ReturnType<typeof refreshOdds>> | null = null;
  if (!ONLY_SOCIAL && !process.argv.includes('--no-odds')) {
    console.log(`\nPrediction-market odds (Polymarket and Kalshi; topics: ${ODDS_TOPICS.map((topic) => topic.label).join(', ')}):`);
    try {
      odds = await refreshOdds(Math.round(YEARS * 365.25), (line) => console.log(line));
      for (const error of odds.errors) console.log(`  ${error}`);
      if (odds.tracked === 0) console.log('  no market matched the topics with enough trading.');
    } catch (error) {
      console.log(`  FAILED (${error instanceof Error ? error.message : error})`);
    }
  }

  const summary = loadSummary();
  console.log('\nDone.');
  console.log(`  ${quakes} new earthquakes; store now holds ${summary.layers.reduce((total, row) => total + row.count, 0)} events.`);
  if (prices) console.log(`  Prices loaded for ${prices.ok.length} of ${INSTRUMENTS.length} instruments.`);
  if (prices && prices.failed.length > 0) console.log(`  No prices for: ${prices.failed.join(', ')}`);
  if (news) console.log(`  News coverage loaded for ${news.ok.length} of ${NEWS_TOPICS.length} topics.`);
  if (news && news.failed.length > 0) console.log(`  No coverage for: ${news.failed.join(', ')}`);
  if (streams) {
    console.log(`  Public data streams loaded: ${streams.ok.length}.`);
    if (streams.failed.length > 0) console.log(`  Streams that failed: ${streams.failed.join(', ')}`);
    if (streams.skipped.length > 0) console.log(`  Streams skipped for want of a key: ${streams.skipped.join(', ')}`);
  }
  if (odds) console.log(`  Prediction markets tracked: ${odds.tracked} (${odds.added} new), history loaded for ${odds.updated.length}.`);
  if (social) {
    console.log(`  ${social.provider}: ${social.ok.length} topics loaded, tone on ${social.daysWithTone} topic-days, volume on ${social.daysWithVolume}.`);
    if (social.daysCapped > 0) console.log(`  ${social.daysCapped} topic-days hit the sample cap with no total from the network, so no volume was stored for them.`);
    if (social.failed.length > 0) console.log(`  No social data for: ${social.failed.map((row) => row.topic).join(', ')}`);
  }
  console.log('\nOpen /research in Lagoon to run a study.');
  closeDb();
}

main().catch((error) => {
  console.error('Backfill failed:', error);
  process.exit(1);
});

// Loads history into Lagoon's research store so event studies have something to work with.
//   npm run backfill            (five years)
//   npm run backfill -- --years=10
//
// What it loads:
//   - Earthquakes of magnitude 5.5+ from the USGS catalogue.
//   - Daily closes for every instrument in lib/markets/instruments.ts, from Yahoo Finance's public
//     chart endpoint (unofficial; fine for exploration, not a substitute for a licensed price feed).
//
// Everything loaded here is flagged as backfilled. Lagoon did not see these events live, so their
// "first seen" time is an estimate: the reported event time plus an assumed publication delay.

import { INSTRUMENTS } from '@/lib/markets/instruments';
import { closeDb, dbPath } from '@/lib/research/db';
import { insertEvents, upsertDailyPrices, type EventRow } from '@/lib/research/recorder';
import { loadSummary } from '@/lib/research/queries';

const yearsArg = process.argv.find((arg) => arg.startsWith('--years='));
const YEARS = Math.min(25, Math.max(1, Number(yearsArg?.split('=')[1] ?? 5) || 5));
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
      const payload = await getJson<YahooChart>(url);
      const result = payload.chart?.result?.[0];
      const timestamps = result?.timestamp ?? [];
      const closes = result?.indicators?.quote?.[0]?.close ?? [];

      const rows: Array<{ day: string; close: number }> = [];
      timestamps.forEach((timestamp, index) => {
        const close = closes[index];
        if (typeof close !== 'number' || !Number.isFinite(close) || close <= 0) return;
        rows.push({ day: new Date(timestamp * 1000).toISOString().slice(0, 10), close });
      });
      if (rows.length === 0) throw new Error(payload.chart?.error?.description ?? 'no closes returned');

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

async function main() {
  console.log(`Lagoon backfill: ${YEARS} year${YEARS === 1 ? '' : 's'} into ${dbPath()}\n`);

  console.log('Earthquakes (USGS, magnitude 5.5+):');
  const quakes = await backfillEarthquakes();

  console.log('\nDaily prices (Yahoo Finance):');
  const prices = await backfillPrices();

  const summary = loadSummary();
  console.log('\nDone.');
  console.log(`  ${quakes} new earthquakes; store now holds ${summary.layers.reduce((total, row) => total + row.count, 0)} events.`);
  console.log(`  Prices loaded for ${prices.ok.length} of ${INSTRUMENTS.length} instruments.`);
  if (prices.failed.length > 0) console.log(`  No prices for: ${prices.failed.join(', ')}`);
  console.log('\nOpen /research in Lagoon to run a study.');
  closeDb();
}

main().catch((error) => {
  console.error('Backfill failed:', error);
  process.exit(1);
});

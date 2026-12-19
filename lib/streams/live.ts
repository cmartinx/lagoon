import { TTLCache } from '@/lib/cache';
import { INSTRUMENT_BY_ID } from '@/lib/markets/instruments';
import { STREAMS, knownOn, streamsFrom, toKnownDays, type Stream, type StreamGroup, type StreamUnit } from '@/lib/streams/catalog';
import { FRED_PUBLIC_SPACING_MS, eiaKeyed, fetchCot, fetchEia, fetchFred, fetchTreasuryCash, fredKeyed, type Observation } from '@/lib/streams/sources';

// The latest reading of each public data stream, for the dashboard. Fetched server-side, cached, and
// written into the research store on the way through so the record keeps growing between backfills.

export interface StreamReading {
  id: string;
  label: string;
  group: StreamGroup;
  unit: StreamUnit;
  cadence: 'daily' | 'weekly';
  panel: boolean; // shown on the dashboard, as opposed to research-only
  value: number;
  change: number | null; // against the previous observation
  monthChange: number | null; // against about a month earlier
  asOf: string; // the day the value describes
  series: number[];
  caveat?: string;
}

export interface PositioningReading {
  id: string;
  instrumentId: string | null;
  label: string;
  netPct: number; // large speculators' net position as a share of open interest
  change: number | null; // percentage points against the previous week
  percentile: number | null; // where today's reading sits within the last three years, 0 to 100
  asOf: string; // the Tuesday the positions were measured
  released: string;
  series: number[];
}

export interface StreamPayload {
  timestamp: string;
  readings: StreamReading[];
  positioning: PositioningReading[];
  unavailable: string[]; // sources that were tried and failed
  needsKey: string[]; // sources switched off for want of a key
  sources: string[];
}

const cache = new TTLCache<StreamPayload>();
const CACHE_MS = 30 * 60_000;
const DAILY_LOOKBACK_DAYS = 150;
const WEEKLY_LOOKBACK_DAYS = 3 * 366;

function daysAgo(count: number): string {
  return new Date(Date.now() - count * 86_400_000).toISOString().slice(0, 10);
}

function reading(stream: Stream, points: Observation[]): StreamReading | null {
  if (points.length === 0) return null;
  const last = points[points.length - 1];
  const previous = points[points.length - 2];
  const monthBack = points[points.length - 1 - (stream.cadence === 'daily' ? 21 : 4)];
  return {
    id: stream.id,
    label: stream.label,
    group: stream.group,
    unit: stream.unit,
    cadence: stream.cadence,
    panel: Boolean(stream.panel),
    value: last.value,
    change: previous ? last.value - previous.value : null,
    monthChange: monthBack ? last.value - monthBack.value : null,
    asOf: last.day,
    series: points.slice(stream.cadence === 'daily' ? -44 : -26).map((point) => point.value),
    caveat: stream.caveat,
  };
}

async function record(stream: Stream, points: Observation[]) {
  if (points.length === 0) return;
  try {
    const { upsertSeries } = await import('@/lib/research/recorder');
    upsertSeries(stream.id, toKnownDays(stream, points));
  } catch (error) {
    console.warn('[LAGOON] recorder:', error instanceof Error ? error.message : error);
  }
}

// Runs tasks a few at a time, so a public endpoint is not hit with a burst.
async function inBatches<T>(items: T[], size: number, task: (item: T) => Promise<void>, pauseMs = 0) {
  for (let i = 0; i < items.length; i += size) {
    if (i > 0 && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    await Promise.allSettled(items.slice(i, i + size).map(task));
  }
}

let inFlight: Promise<StreamPayload> | null = null;

// One load at a time: the dashboard and the background recorder often ask together, and without a
// FRED key the first load takes around half a minute because requests have to be spaced out.
export function getStreams(): Promise<StreamPayload> {
  const cached = cache.get('all');
  if (cached) return Promise.resolve(cached);
  inFlight ??= loadStreams().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function loadStreams(): Promise<StreamPayload> {

  const readings: StreamReading[] = [];
  const positioning: PositioningReading[] = [];
  const unavailable = new Set<string>();
  const needsKey: string[] = [];
  const sources = new Set<string>();

  const keep = (stream: Stream, points: Observation[]) => {
    const result = reading(stream, points);
    if (result) readings.push(result);
    void record(stream, points);
  };

  const fred = async () => {
    let failed = 0;
    const list = streamsFrom('fred');
    // The official API allows bursts; the keyless download refuses requests that arrive together.
    const keyed = fredKeyed();
    await inBatches(list, keyed ? 4 : 1, async (stream) => {
      try {
        const points = await fetchFred(stream.code, daysAgo(stream.cadence === 'daily' ? DAILY_LOOKBACK_DAYS : WEEKLY_LOOKBACK_DAYS), 12_000);
        if (points.length === 0) throw new Error('empty');
        keep(stream, points);
      } catch {
        failed += 1;
      }
    }, keyed ? 0 : FRED_PUBLIC_SPACING_MS);
    if (failed < list.length) sources.add(fredKeyed() ? 'FRED' : 'FRED (public download)');
    if (failed > 0) unavailable.add(failed === list.length ? 'FRED' : `FRED (${failed} of ${list.length} series)`);
  };

  const treasury = async () => {
    const stream = streamsFrom('treasury')[0];
    try {
      const points = await fetchTreasuryCash(daysAgo(DAILY_LOOKBACK_DAYS), 12_000);
      if (points.length === 0) throw new Error('empty');
      keep(stream, points);
      sources.add('US Treasury');
    } catch {
      unavailable.add('US Treasury');
    }
  };

  const cftc = async () => {
    const list = streamsFrom('cftc');
    try {
      const byCode = await fetchCot(list.map((stream) => stream.code), daysAgo(WEEKLY_LOOKBACK_DAYS), 15_000);
      for (const stream of list) {
        const rows = byCode.get(stream.code) ?? [];
        if (rows.length === 0) continue;
        const last = rows[rows.length - 1];
        const previous = rows[rows.length - 2];
        const below = rows.filter((row) => row.netPct <= last.netPct).length;
        positioning.push({
          id: stream.id,
          instrumentId: stream.instrumentId ?? null,
          label: stream.instrumentId ? (INSTRUMENT_BY_ID[stream.instrumentId]?.name ?? stream.label) : stream.label.replace(/^.*?: /, ''),
          netPct: last.netPct,
          change: previous ? last.netPct - previous.netPct : null,
          // A percentile over a few readings says nothing.
          percentile: rows.length >= 52 ? Math.round((below / rows.length) * 100) : null,
          asOf: last.day,
          released: knownOn(stream, last.day),
          series: rows.slice(-52).map((row) => row.netPct),
        });
        void record(stream, rows.map((row) => ({ day: row.day, value: row.netPct })));
      }
      if (positioning.length === 0) throw new Error('empty');
      sources.add('CFTC');
    } catch {
      unavailable.add('CFTC');
    }
  };

  const eia = async () => {
    if (!eiaKeyed()) {
      needsKey.push('EIA weekly inventories (EIA_API_KEY)');
      return;
    }
    let failed = 0;
    const list = streamsFrom('eia');
    await inBatches(list, 2, async (stream) => {
      try {
        const points = await fetchEia(stream.code, daysAgo(WEEKLY_LOOKBACK_DAYS), 12_000);
        if (!points || points.length === 0) throw new Error('empty');
        keep(stream, points);
      } catch {
        failed += 1;
      }
    });
    if (failed < list.length) sources.add('EIA');
    if (failed > 0) unavailable.add('EIA');
  };

  await Promise.allSettled([fred(), treasury(), cftc(), eia()]);

  const order = new Map(STREAMS.map((stream, index) => [stream.id, index]));
  const byCatalogue = (a: { id: string }, b: { id: string }) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);

  const payload: StreamPayload = {
    timestamp: new Date().toISOString(),
    readings: readings.sort(byCatalogue),
    positioning: positioning.sort(byCatalogue),
    unavailable: [...unavailable],
    needsKey,
    sources: [...sources],
  };

  // Only cache a useful answer, so a temporary upstream failure is retried on the next request.
  if (readings.length > 0 || positioning.length > 0) cache.set('all', payload, CACHE_MS);
  return payload;
}

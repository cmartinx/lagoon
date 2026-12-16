import { TTLCache } from '@/lib/cache';
import type { CommodityId } from '@/lib/data/trade-routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Benchmark futures used as a price signal for each trade lane. Quotes come from Yahoo Finance's
// public chart endpoint, which is unofficial and delayed: treat these as indicative, not tradable prices.
const BENCHMARKS: Array<{ commodity: CommodityId; symbol: string; name: string; unit: string }> = [
  { commodity: 'crude', symbol: 'BZ=F', name: 'Brent crude', unit: 'per barrel' },
  { commodity: 'lng', symbol: 'TTF=F', name: 'Dutch TTF gas', unit: 'per MWh' },
  { commodity: 'iron-ore', symbol: 'TIO=F', name: 'Iron ore 62% Fe', unit: 'per tonne' },
  { commodity: 'coal', symbol: 'MTF=F', name: 'Rotterdam coal (API2)', unit: 'per tonne' },
  { commodity: 'grain', symbol: 'ZW=F', name: 'Chicago wheat', unit: 'per bushel' },
  { commodity: 'copper', symbol: 'HG=F', name: 'COMEX copper', unit: 'per pound' },
];

export interface CommodityQuote {
  commodity: CommodityId;
  symbol: string;
  name: string;
  unit: string;
  price: number;
  currency: string;
  changePct: number | null;
  series: number[];
}

interface CommodityPayload {
  timestamp: string;
  source: string;
  quotes: CommodityQuote[];
  unavailable: string[];
}

interface YahooChart {
  chart?: {
    result?: Array<{
      meta?: { regularMarketPrice?: number; chartPreviousClose?: number; currency?: string };
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
  };
}

const cache = new TTLCache<CommodityPayload>();
const CACHE_MS = 10 * 60_000;

async function fetchQuote(benchmark: (typeof BENCHMARKS)[number]): Promise<CommodityQuote | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(benchmark.symbol)}?range=1mo&interval=1d`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    headers: { 'User-Agent': 'Mozilla/5.0 (Lagoon dashboard)', Accept: 'application/json' },
  });
  if (!response.ok) return null;

  const payload = (await response.json()) as YahooChart;
  const result = payload.chart?.result?.[0];
  const series = (result?.indicators?.quote?.[0]?.close ?? []).filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value),
  );
  const price = result?.meta?.regularMarketPrice ?? series[series.length - 1];
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;

  // Day-on-day move from the last two daily closes; the feed's own "previous close" spans the whole range.
  const previous = series.length >= 2 ? series[series.length - 2] : undefined;
  const changePct = previous ? ((price - previous) / previous) * 100 : null;

  return {
    commodity: benchmark.commodity,
    symbol: benchmark.symbol,
    name: benchmark.name,
    unit: benchmark.unit,
    price,
    currency: result?.meta?.currency ?? 'USD',
    changePct,
    series: series.slice(-22),
  };
}

export async function GET() {
  const cached = cache.get('quotes');
  if (cached) return Response.json(cached);

  const settled = await Promise.allSettled(BENCHMARKS.map((benchmark) => fetchQuote(benchmark)));
  const quotes: CommodityQuote[] = [];
  const unavailable: string[] = [];

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled' && result.value) quotes.push(result.value);
    else unavailable.push(BENCHMARKS[index].name);
  });

  const payload: CommodityPayload = {
    timestamp: new Date().toISOString(),
    source: 'Yahoo Finance (delayed futures quotes)',
    quotes,
    unavailable,
  };

  // Only cache a useful answer, so a temporary upstream failure is retried on the next request.
  if (quotes.length > 0) cache.set('quotes', payload, CACHE_MS);

  return Response.json(payload, { headers: { 'Cache-Control': 'no-store' } });
}

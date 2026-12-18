import { TTLCache } from '@/lib/cache';
import { INSTRUMENTS, type Instrument } from '@/lib/markets/instruments';

// Server-side quote fetching. Quotes come from Yahoo Finance's public chart endpoint, which is
// unofficial and delayed: indicative readings for a dashboard, not tradable prices.

export interface Quote {
  id: string;
  symbol: string;
  name: string;
  unit: string;
  group: Instrument['group'];
  commodity?: Instrument['commodity'];
  price: number;
  currency: string;
  changePct: number | null;
  weekChangePct: number | null;
  series: number[];
}

export interface QuotePayload {
  timestamp: string;
  source: string;
  quotes: Quote[];
  unavailable: string[];
}

interface YahooChart {
  chart?: {
    result?: Array<{
      meta?: { regularMarketPrice?: number; currency?: string };
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
  };
}

const cache = new TTLCache<QuotePayload>();
const CACHE_MS = 10 * 60_000;
export const QUOTE_SOURCE = 'Yahoo Finance (delayed quotes)';

function pctChange(from: number | undefined, to: number): number | null {
  return typeof from === 'number' && from !== 0 ? ((to - from) / from) * 100 : null;
}

async function fetchQuote(instrument: Instrument): Promise<Quote | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(instrument.symbol)}?range=1mo&interval=1d`;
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

  return {
    id: instrument.id,
    symbol: instrument.symbol,
    name: instrument.name,
    unit: instrument.unit,
    group: instrument.group,
    commodity: instrument.commodity,
    price,
    currency: result?.meta?.currency ?? 'USD',
    // Day-on-day from the last two daily closes; five sessions back for the week.
    changePct: pctChange(series[series.length - 2], price),
    weekChangePct: pctChange(series[series.length - 6], price),
    series: series.slice(-22),
  };
}

export async function getQuotes(): Promise<QuotePayload> {
  const cached = cache.get('all');
  if (cached) return cached;

  const settled = await Promise.allSettled(INSTRUMENTS.map((instrument) => fetchQuote(instrument)));
  const quotes: Quote[] = [];
  const unavailable: string[] = [];

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled' && result.value) quotes.push(result.value);
    else unavailable.push(INSTRUMENTS[index].name);
  });

  const payload: QuotePayload = { timestamp: new Date().toISOString(), source: QUOTE_SOURCE, quotes, unavailable };

  // Only cache a useful answer, so a temporary upstream failure is retried on the next request.
  if (quotes.length > 0) {
    cache.set('all', payload, CACHE_MS);
    // Keep a timestamped copy of every reading for research.
    void import('@/lib/research/recorder')
      .then(({ recordPriceTicks }) => recordPriceTicks(quotes))
      .catch((error) => console.warn('[LAGOON] recorder:', error instanceof Error ? error.message : error));
  }
  return payload;
}

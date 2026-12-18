import { TTLCache } from '@/lib/cache';
import { INSTRUMENTS, type Instrument } from '@/lib/markets/instruments';
import { fetchCoinbaseDaily } from '@/lib/streams/sources';

// Server-side quote fetching. Quotes come from Yahoo Finance's public chart endpoint, which is
// unofficial and delayed: indicative readings for a dashboard, not tradable prices. Crypto comes from
// Coinbase's public market-data endpoint instead, since it trades when everything else is shut.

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
export const QUOTE_SOURCE = 'Yahoo Finance (delayed quotes); crypto from Coinbase';

function pctChange(from: number | undefined, to: number): number | null {
  return typeof from === 'number' && from !== 0 ? ((to - from) / from) * 100 : null;
}

async function fetchCoinbaseQuote(instrument: Instrument): Promise<Quote | null> {
  // The last entry is today's candle, still forming: the latest trade rather than a close.
  const candles = await fetchCoinbaseDaily(instrument.symbol, 30, true, 8000);
  const series = candles.map((candle) => candle.value);
  const price = series[series.length - 1];
  if (typeof price !== 'number') return null;
  return {
    id: instrument.id,
    symbol: instrument.symbol,
    name: instrument.name,
    unit: instrument.unit,
    group: instrument.group,
    commodity: instrument.commodity,
    price,
    currency: 'USD',
    // Against the last midnight-UTC close, and seven calendar days back for the week.
    changePct: pctChange(series[series.length - 2], price),
    weekChangePct: pctChange(series[series.length - 8], price),
    series: series.slice(-22),
  };
}

async function fetchQuote(instrument: Instrument): Promise<Quote | null> {
  if (instrument.source === 'coinbase') return fetchCoinbaseQuote(instrument);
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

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
      meta?: { regularMarketPrice?: number; regularMarketTime?: number; currency?: string };
      timestamp?: number[];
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

// A one-day move bigger than this is far more likely to be a bad print or a contract roll in a thin
// future than a real move, so the change is withheld instead of shown. Volatility indices are exempt.
const MAX_PLAUSIBLE_DAY_PCT = 40;
const MAX_PREVIOUS_CLOSE_AGE_S = 7 * 86_400;

// Day-on-day and week-on-week change for a quote, from daily bars that may have gaps.
// While a session is open the last bar is today's and equals the live price, so the comparison is the bar
// before it. If today's bar is missing, the last bar is already the previous close. Taking "two bars
// back" in both cases, as this used to, turned a missing bar into a two-day change.
export function dailyChange(
  bars: Array<{ time: number | null; close: number }>,
  price: number,
  marketTime: number | null,
  options: { volatile?: boolean } = {},
): { changePct: number | null; weekChangePct: number | null; suspect: boolean } {
  const last = bars[bars.length - 1];
  if (!last) return { changePct: null, weekChangePct: null, suspect: false };
  const lastIsLive = Math.abs(last.close - price) <= Math.abs(price) * 1e-9;
  const previousIndex = lastIsLive ? bars.length - 2 : bars.length - 1;
  const previous = bars[previousIndex];
  const reference = marketTime ?? last.time;
  // A thin contract can go days without a trade; a "daily" change against a week-old close is not one.
  const stale = Boolean(previous && previous.time !== null && reference !== null && reference - previous.time > MAX_PREVIOUS_CLOSE_AGE_S);
  let changePct = previous && !stale ? pctChange(previous.close, price) : null;
  let weekChangePct = pctChange(bars[previousIndex - 4]?.close, price);
  let suspect = false;
  if (!options.volatile) {
    if (changePct !== null && Math.abs(changePct) > MAX_PLAUSIBLE_DAY_PCT) {
      changePct = null;
      suspect = true;
    }
    if (weekChangePct !== null && Math.abs(weekChangePct) > MAX_PLAUSIBLE_DAY_PCT * 2) weekChangePct = null;
  }
  return { changePct, weekChangePct, suspect };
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
  const times = result?.timestamp ?? [];
  const bars = (result?.indicators?.quote?.[0]?.close ?? [])
    .map((close, index) => ({ time: typeof times[index] === 'number' ? times[index] : null, close }))
    .filter((bar): bar is { time: number | null; close: number } => typeof bar.close === 'number' && Number.isFinite(bar.close));
  const series = bars.map((bar) => bar.close);
  const price = result?.meta?.regularMarketPrice ?? series[series.length - 1];
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;
  const change = dailyChange(bars, price, result?.meta?.regularMarketTime ?? null, { volatile: instrument.id === 'vix' });
  if (change.suspect) console.warn(`[LAGOON] quotes: ${instrument.name} shows an implausible one-day move; change withheld`);

  return {
    id: instrument.id,
    symbol: instrument.symbol,
    name: instrument.name,
    unit: instrument.unit,
    group: instrument.group,
    commodity: instrument.commodity,
    price,
    currency: result?.meta?.currency ?? 'USD',
    // Against the previous session's close; five sessions back for the week.
    changePct: change.changePct,
    weekChangePct: change.weekChangePct,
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

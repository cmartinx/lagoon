import type { PredictionMarket } from '@/lib/prediction/types';

// Kalshi's public market-data endpoints. No key needed for reading markets.
const BASE = 'https://external-api.kalshi.com/trade-api/v2';
const PAGE = 200;
// Kalshi lists about 20,000 open events (100 pages) and hands out the long-dated ones first, so stopping
// early misses everything that resolves soon.
const PAGES = 160;

// Categories left out by default: thousands of game-by-game markets that have no counterpart to compare with.
const SKIPPED_CATEGORIES = new Set(['sports']);

export interface KalshiMarket {
  ticker?: string;
  title?: string;
  subtitle?: string;
  yes_sub_title?: string;
  status?: string;
  market_type?: string;
  close_time?: string;
  yes_bid_dollars?: string | null;
  yes_ask_dollars?: string | null;
  last_price_dollars?: string | null;
  // Older responses quote prices in whole cents.
  yes_bid?: number | null;
  yes_ask?: number | null;
  last_price?: number | null;
  volume_24h?: number | null;
  volume_24h_fp?: string | null;
  open_interest?: number | null;
  open_interest_fp?: string | null;
  yes_bid_size_fp?: string | null;
  yes_ask_size_fp?: string | null;
  rules_primary?: string;
  rules_secondary?: string;
  can_close_early?: boolean;
  early_close_condition?: string;
}

export interface KalshiEvent {
  event_ticker?: string;
  series_ticker?: string;
  title?: string;
  category?: string;
  settlement_sources?: Array<{ name?: string; url?: string }>;
  markets?: KalshiMarket[];
}

function dollars(text: string | null | undefined, cents: number | null | undefined): number | null {
  if (typeof text === 'string' && text !== '') {
    const value = Number(text);
    if (Number.isFinite(value) && value >= 0 && value <= 1) return value;
  }
  if (typeof cents === 'number' && Number.isFinite(cents) && cents >= 0 && cents <= 100) return cents / 100;
  return null;
}

function count(text: string | null | undefined, plain: number | null | undefined): number {
  const value = typeof text === 'string' && text !== '' ? Number(text) : typeof plain === 'number' ? plain : 0;
  return Number.isFinite(value) ? value : 0;
}

export function parseKalshiMarket(raw: KalshiMarket, event?: KalshiEvent): PredictionMarket | null {
  if (!raw.ticker || (raw.market_type && raw.market_type !== 'binary')) return null;
  if (raw.status && !['active', 'open'].includes(raw.status)) return null;

  const bid = dollars(raw.yes_bid_dollars, raw.yes_bid);
  const ask = dollars(raw.yes_ask_dollars, raw.yes_ask);

  // Event title carries the question; the market's own label says which outcome within it.
  const pieces = [event?.title, raw.title, raw.yes_sub_title ?? raw.subtitle].filter((piece): piece is string => Boolean(piece));
  const title = [...new Set(pieces.map((piece) => piece.trim()))].join(' — ');
  if (!title) return null;

  return {
    venue: 'kalshi',
    id: raw.ticker,
    title,
    category: event?.category,
    // A zero bid or a 1.00 ask means there is no real quote on that side.
    yesBid: bid !== null && bid > 0 ? bid : null,
    yesAsk: ask !== null && ask > 0 && ask < 1 ? ask : null,
    last: dollars(raw.last_price_dollars, raw.last_price),
    volume24h: count(raw.volume_24h_fp, raw.volume_24h),
    liquidity: count(raw.open_interest_fp, raw.open_interest) || null,
    closesAt: raw.close_time ? Date.parse(raw.close_time) || null : null,
    // Price history is addressed by series, then market.
    historyKey: event?.series_ticker || undefined,
    seriesTicker: event?.series_ticker || undefined,
    yesBidSize: raw.yes_bid_size_fp ? count(raw.yes_bid_size_fp, null) : null,
    yesAskSize: raw.yes_ask_size_fp ? count(raw.yes_ask_size_fp, null) : null,
    rules: [raw.rules_primary, raw.rules_secondary, raw.early_close_condition].map((part) => (part ?? '').trim()).filter(Boolean).join(' ') || undefined,
    resolutionSource: (event?.settlement_sources ?? []).map((source) => source.name).filter(Boolean).slice(0, 6).join(', ') || undefined,
    url: `https://kalshi.com/markets/${encodeURIComponent((event?.series_ticker || raw.ticker).toLowerCase())}`,
  };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Kalshi answers 429 when asked too fast. Wait and ask again rather than give up on the page.
export async function kalshiJson<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/json' } });
    if (response.status === 429 && attempt < 6) {
      await pause(600 * (attempt + 1));
      continue;
    }
    if (!response.ok) throw new Error(`Kalshi returned ${response.status}`);
    return (await response.json()) as T;
  }
}

export async function fetchKalshiMarkets(options: { maxPages?: number } = {}): Promise<PredictionMarket[]> {
  const out: PredictionMarket[] = [];
  let cursor = '';

  for (let page = 0; page < (options.maxPages ?? PAGES); page += 1) {
    let payload: { events?: KalshiEvent[]; cursor?: string };
    try {
      payload = await kalshiJson(`/events?status=open&with_nested_markets=true&limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    } catch (error) {
      if (page === 0) throw error;
      break;
    }
    for (const event of payload.events ?? []) {
      if (SKIPPED_CATEGORIES.has((event.category ?? '').toLowerCase())) continue;
      for (const raw of event.markets ?? []) {
        const market = parseKalshiMarket(raw, event);
        if (market) out.push(market);
      }
    }
    cursor = payload.cursor ?? '';
    if (!cursor || (payload.events ?? []).length === 0) break;
  }

  return out;
}

// Fresh quotes for markets already being tracked, by ticker.
export async function fetchKalshiByTicker(tickers: string[]): Promise<Map<string, KalshiMarket>> {
  const out = new Map<string, KalshiMarket>();
  for (let start = 0; start < tickers.length; start += 80) {
    const batch = tickers.slice(start, start + 80);
    const payload = await kalshiJson<{ markets?: KalshiMarket[] }>(`/markets?limit=200&tickers=${encodeURIComponent(batch.join(','))}`);
    for (const market of payload.markets ?? []) if (market.ticker) out.set(market.ticker, market);
  }
  return out;
}

export interface BookLevel {
  price: number; // what one contract costs the buyer
  size: number;
}

// What a buyer can take right now, cheapest first. Kalshi publishes resting bids only: a YES buyer is
// filled by NO bids (at one minus their price), and a NO buyer by YES bids.
export async function fetchKalshiBook(ticker: string): Promise<{ yes: BookLevel[]; no: BookLevel[] }> {
  const payload = await kalshiJson<{ orderbook_fp?: { yes_dollars?: string[][]; no_dollars?: string[][] } }>(`/markets/${encodeURIComponent(ticker)}/orderbook`);
  const asks = (bids: string[][] | undefined) =>
    (bids ?? [])
      .map(([price, size]) => ({ price: 1 - Number(price), size: Number(size) }))
      .filter((level) => Number.isFinite(level.price) && level.size > 0 && level.price > 0 && level.price < 1)
      .sort((a, b) => a.price - b.price);
  return { yes: asks(payload.orderbook_fp?.no_dollars), no: asks(payload.orderbook_fp?.yes_dollars) };
}

// Kalshi's fee multiplier is set per series (most are 1, a few are 0 or 2).
export async function fetchKalshiSeriesFee(series: string): Promise<{ multiplier: number; type: string }> {
  const payload = await kalshiJson<{ series?: { fee_multiplier?: number; fee_type?: string } }>(`/series/${encodeURIComponent(series)}`);
  const multiplier = payload.series?.fee_multiplier;
  return { multiplier: typeof multiplier === 'number' && Number.isFinite(multiplier) ? multiplier : 1, type: payload.series?.fee_type ?? 'unknown' };
}

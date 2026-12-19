import type { PredictionMarket } from '@/lib/prediction/types';

// Kalshi's public market-data endpoints. No key needed for reading markets.
const BASE = 'https://external-api.kalshi.com/trade-api/v2';
const PAGE = 200;
const PAGES = 12;

// Categories left out by default: thousands of game-by-game markets that have no counterpart to compare with.
const SKIPPED_CATEGORIES = new Set(['sports', 'entertainment']);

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
}

export interface KalshiEvent {
  event_ticker?: string;
  series_ticker?: string;
  title?: string;
  category?: string;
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
    // Not every response names the series; it is the part of the event ticker before the first dash.
    historyKey: event?.series_ticker || event?.event_ticker?.split('-')[0] || raw.ticker.split('-')[0] || undefined,
  };
}

export async function fetchKalshiMarkets(): Promise<PredictionMarket[]> {
  const out: PredictionMarket[] = [];
  let cursor = '';

  for (let page = 0; page < PAGES; page += 1) {
    const url = `${BASE}/events?status=open&with_nested_markets=true&limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
    if (!response.ok) {
      if (page === 0) throw new Error(`Kalshi returned ${response.status}`);
      break;
    }
    const payload = (await response.json()) as { events?: KalshiEvent[]; cursor?: string };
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

import type { PredictionMarket } from '@/lib/prediction/types';

// Polymarket's public Gamma API. No key needed for market data.
const BASE = 'https://gamma-api.polymarket.com';
// The API returns at most 100 markets a page whatever limit is asked for.
const PAGE = 100;
// Sorted by 24-hour volume, 80 pages reaches down to markets trading under $100 a day.
const PAGES = 80;

export interface GammaMarket {
  id?: string | number;
  question?: string;
  slug?: string;
  category?: string;
  outcomes?: string | string[];
  outcomePrices?: string | string[];
  bestBid?: number | string | null;
  bestAsk?: number | string | null;
  lastTradePrice?: number | string | null;
  volume24hr?: number | string | null;
  liquidity?: number | string | null;
  liquidityNum?: number | null;
  endDate?: string | null;
  active?: boolean;
  closed?: boolean;
  events?: Array<{ slug?: string }>;
  clobTokenIds?: string | string[];
  description?: string;
  resolutionSource?: string;
  feesEnabled?: boolean;
  feeType?: string | null;
  feeSchedule?: { rate?: number; exponent?: number; takerOnly?: boolean } | null;
}

function list(raw: string | string[] | undefined): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function probability(value: unknown): number | null {
  const number = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(number) && number >= 0 && number <= 1 ? number : null;
}

function amount(value: unknown): number {
  const number = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : 0;
  return Number.isFinite(number) ? number : 0;
}

export function parseGammaMarket(raw: GammaMarket): PredictionMarket | null {
  const outcomes = list(raw.outcomes).map((label) => label.toLowerCase());
  // Only plain yes/no questions can be compared across venues.
  if (outcomes.length !== 2 || outcomes[0] !== 'yes' || outcomes[1] !== 'no') return null;
  if (!raw.question || raw.id === undefined || raw.closed) return null;

  const prices = list(raw.outcomePrices);
  const bid = probability(raw.bestBid);
  const ask = probability(raw.bestAsk);
  const eventSlug = raw.events?.[0]?.slug;

  return {
    venue: 'polymarket',
    id: String(raw.id),
    title: raw.question.trim(),
    category: raw.category,
    yesBid: bid !== null && bid > 0 ? bid : null,
    yesAsk: ask !== null && ask > 0 ? ask : null,
    last: probability(raw.lastTradePrice) ?? probability(prices[0]),
    volume24h: amount(raw.volume24hr),
    liquidity: raw.liquidityNum ?? (raw.liquidity !== undefined && raw.liquidity !== null ? amount(raw.liquidity) : null),
    closesAt: raw.endDate ? Date.parse(raw.endDate) || null : null,
    // The YES outcome's token, which is what price history is keyed by.
    historyKey: list(raw.clobTokenIds)[0] || undefined,
    // The market's own fee terms. feesEnabled false is a stated zero; a missing schedule is unknown.
    feeRate: raw.feesEnabled === false ? 0 : typeof raw.feeSchedule?.rate === 'number' ? raw.feeSchedule.rate : null,
    feeExponent: typeof raw.feeSchedule?.exponent === 'number' ? raw.feeSchedule.exponent : null,
    rules: raw.description?.trim() || undefined,
    resolutionSource: raw.resolutionSource?.trim() || undefined,
    url: eventSlug ? `https://polymarket.com/event/${encodeURIComponent(eventSlug)}` : undefined,
  };
}

export async function fetchPolymarketMarkets(): Promise<PredictionMarket[]> {
  const out: PredictionMarket[] = [];
  let cursor = '';
  for (let page = 0; page < PAGES; page += 1) {
    // The plain listing refuses offsets past 2,000, so this uses the keyset one, which hands back a cursor.
    const url = `${BASE}/markets/keyset?closed=false&active=true&order=volume24hr&ascending=false&limit=${PAGE}${cursor ? `&after_cursor=${encodeURIComponent(cursor)}` : ''}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
    if (!response.ok) {
      // A later page failing should not throw away the pages already read.
      if (page === 0) throw new Error(`Polymarket returned ${response.status}`);
      break;
    }
    const payload = (await response.json()) as { markets?: GammaMarket[]; next_cursor?: string };
    const rows = payload.markets ?? [];
    for (const row of rows) {
      const market = parseGammaMarket(row);
      if (market) out.push(market);
    }
    cursor = payload.next_cursor ?? '';
    if (!cursor || rows.length === 0) break;
  }
  return out;
}

// Fresh quotes for markets already being tracked, by id.
export async function fetchPolymarketById(ids: string[]): Promise<Map<string, GammaMarket>> {
  const out = new Map<string, GammaMarket>();
  for (let start = 0; start < ids.length; start += 40) {
    const batch = ids.slice(start, start + 40);
    const response = await fetch(`${BASE}/markets?limit=100&${batch.map((id) => `id=${encodeURIComponent(id)}`).join('&')}`, {
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Polymarket returned ${response.status}`);
    for (const row of (await response.json()) as GammaMarket[]) if (row.id !== undefined) out.set(String(row.id), row);
  }
  return out;
}

// The order book for a market's YES token, as what a buyer can take, cheapest first. Polymarket's NO
// book mirrors the YES book, so a NO buyer is filled against YES bids at one minus their price.
export async function fetchPolymarketBook(yesToken: string): Promise<{ yes: Array<{ price: number; size: number }>; no: Array<{ price: number; size: number }> }> {
  const response = await fetch(`https://clob.polymarket.com/book?token_id=${encodeURIComponent(yesToken)}`, {
    signal: AbortSignal.timeout(15_000),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Polymarket book returned ${response.status}`);
  const payload = (await response.json()) as { asks?: Array<{ price: string; size: string }>; bids?: Array<{ price: string; size: string }> };
  const levels = (rows: Array<{ price: string; size: string }> | undefined, flip: boolean) =>
    (rows ?? [])
      .map((row) => ({ price: flip ? 1 - Number(row.price) : Number(row.price), size: Number(row.size) }))
      .filter((level) => Number.isFinite(level.price) && level.size > 0 && level.price > 0 && level.price < 1)
      .sort((a, b) => a.price - b.price);
  return { yes: levels(payload.asks, false), no: levels(payload.bids, true) };
}

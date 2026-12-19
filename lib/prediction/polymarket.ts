import type { PredictionMarket } from '@/lib/prediction/types';

// Polymarket's public Gamma API. No key needed for market data.
const BASE = 'https://gamma-api.polymarket.com';
// The API returns at most 100 markets a page whatever limit is asked for.
const PAGE = 100;
const PAGES = 15;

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
    url: eventSlug ? `https://polymarket.com/event/${encodeURIComponent(eventSlug)}` : undefined,
  };
}

export async function fetchPolymarketMarkets(): Promise<PredictionMarket[]> {
  const out: PredictionMarket[] = [];
  for (let page = 0; page < PAGES; page += 1) {
    const url = `${BASE}/markets?closed=false&active=true&order=volume24hr&ascending=false&limit=${PAGE}&offset=${page * PAGE}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
    if (!response.ok) {
      // A later page failing should not throw away the pages already read.
      if (page === 0) throw new Error(`Polymarket returned ${response.status}`);
      break;
    }
    const payload = (await response.json()) as GammaMarket[] | { data?: GammaMarket[] };
    const rows = Array.isArray(payload) ? payload : payload.data ?? [];
    for (const row of rows) {
      const market = parseGammaMarket(row);
      if (market) out.push(market);
    }
    if (rows.length < PAGE) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return out;
}

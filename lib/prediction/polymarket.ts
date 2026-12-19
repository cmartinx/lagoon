import type { PredictionMarket } from '@/lib/prediction/types';

// Polymarket's public Gamma API. No key needed for market data.
const BASE = 'https://gamma-api.polymarket.com';
// The API returns at most 100 markets a page whatever limit is asked for.
const PAGE = 100;
// Sorted by 24-hour volume, 80 pages reaches down to markets trading under $100 a day.
const PAGES = 130;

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
  clobTokenIds?: string | string[];
  description?: string;
  resolutionSource?: string;
  feesEnabled?: boolean;
  feeType?: string | null;
  feeSchedule?: { rate?: number; exponent?: number; takerOnly?: boolean } | null;
  sportsMarketType?: string | null;
  gameStartTime?: string | null;
  groupItemTitle?: string | null;
  events?: Array<{ slug?: string; title?: string; seriesSlug?: string }>;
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

function startTime(raw: GammaMarket): number | null {
  // "2026-12-18 23:00:00+00"
  const text = (raw.gameStartTime ?? '').trim().replace(' ', 'T').replace(/\+00$/, 'Z');
  const at = Date.parse(text);
  return Number.isFinite(at) ? at : null;
}

// The two teams in "A vs. B", with any "Tournament: " prefix dropped.
function versus(title: string | undefined): [string, string] | null {
  const parts = (title ?? '').replace(/^[^:]{0,60}:\s+/, '').split(/\s+vs\.?\s+/i);
  return parts.length === 2 && parts[0].trim() && parts[1].trim() ? [parts[0].trim(), parts[1].trim()] : null;
}

// Game winners. Polymarket lists them two ways: one market with the two sides as its outcomes (most
// sports), or one yes/no market per side plus a draw market (soccer). Either way each side comes back as
// its own "this side wins" question. A side of a two-outcome market gets the id "<market id>#<0 or 1>".
export function parseGammaGame(raw: GammaMarket): PredictionMarket[] {
  if (raw.sportsMarketType !== 'moneyline' || raw.id === undefined || raw.closed) return [];
  const labels = list(raw.outcomes);
  if (labels.length !== 2) return [];
  const event = raw.events?.[0];
  const league = event?.seriesSlug ?? (raw.slug ?? '').split('-')[0];
  const startsAt = startTime(raw);
  const women = /women|^cwbb|^wnba|^wta|^wsl|-w$|feminin|frauen/i.test(league) || /\b(CWBB|WNBA|women'?s)\b/i.test((raw.description ?? '').slice(0, 200)) || /\bWomen\b|\(W\)/.test(raw.question ?? '');
  // Slugs read <league>-<first side>-<second side>-<yyyy>-<mm>-<dd>.
  const slug = (raw.slug ?? '').match(/^[a-z0-9]+-([a-z0-9]+)-([a-z0-9]+)-\d{4}-\d{2}-\d{2}/);
  const codes = slug ? [slug[1], slug[2]] : [];

  if (labels[0].toLowerCase() === 'yes' && labels[1].toLowerCase() === 'no') {
    const base = parseGammaMarket(raw);
    const teams = versus(event?.title);
    const side = (raw.groupItemTitle ?? '').trim();
    if (!base || !teams || !side || !teams.includes(side)) return [];
    base.sport = { side, opponent: teams[0] === side ? teams[1] : teams[0], startsAt, league, women, draw: true, twoWay: false };
    base.title = `${side} to beat ${base.sport.opponent}`;
    return [base];
  }

  const tokens = list(raw.clobTokenIds);
  const prices = list(raw.outcomePrices);
  const bid = probability(raw.bestBid);
  const ask = probability(raw.bestAsk);
  return [0, 1].map((index) => {
    // The listing's best bid and ask are for the first outcome; the second is its mirror.
    const yesBid = index === 0 ? bid : ask === null ? null : 1 - ask;
    const yesAsk = index === 0 ? ask : bid === null ? null : 1 - bid;
    return {
      venue: 'polymarket' as const,
      id: `${raw.id}#${index}`,
      title: `${labels[index]} to beat ${labels[1 - index]}`,
      category: 'Sports',
      yesBid: yesBid !== null && yesBid > 0 && yesBid < 1 ? yesBid : null,
      yesAsk: yesAsk !== null && yesAsk > 0 && yesAsk < 1 ? yesAsk : null,
      last: probability(prices[index]),
      volume24h: amount(raw.volume24hr),
      liquidity: raw.liquidityNum ?? null,
      closesAt: raw.endDate ? Date.parse(raw.endDate) || null : null,
      historyKey: tokens[index] || undefined,
      feeRate: raw.feesEnabled === false ? 0 : typeof raw.feeSchedule?.rate === 'number' ? raw.feeSchedule.rate : null,
      feeExponent: typeof raw.feeSchedule?.exponent === 'number' ? raw.feeSchedule.exponent : null,
      rules: raw.description?.trim() || undefined,
      resolutionSource: raw.resolutionSource?.trim() || undefined,
      url: event?.slug ? `https://polymarket.com/event/${encodeURIComponent(event.slug)}` : undefined,
      sport: { side: labels[index], opponent: labels[1 - index], code: codes[index], startsAt, league, women, draw: false, twoWay: true },
    };
  });
}

// Reads one tracked market back out of a fresh listing row, whichever of the shapes above it has.
export function parseGammaFor(id: string, raw: GammaMarket): PredictionMarket | null {
  if (!id.includes('#')) return parseGammaGame(raw).find((market) => market.id === id) ?? parseGammaMarket(raw);
  return parseGammaGame(raw).find((market) => market.id === id) ?? null;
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
      const game = parseGammaGame(row);
      if (game.length > 0) {
        out.push(...game);
        continue;
      }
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
  // Both sides of a two-outcome game share one market.
  const unique = [...new Set(ids.map((id) => id.split('#')[0]))];
  for (let start = 0; start < unique.length; start += 40) {
    const batch = unique.slice(start, start + 40);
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

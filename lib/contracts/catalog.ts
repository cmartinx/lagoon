import { fetchKalshiMarkets, parseKalshiMarket, type KalshiEvent, type KalshiMarket } from '@/lib/prediction/kalshi';
import { fetchPolymarketMarkets, parseGammaMarket, type GammaMarket } from '@/lib/prediction/polymarket';
import type { PredictionMarket } from '@/lib/prediction/types';

// Every open contract Lagoon can read, and the full detail of one contract including its rules.
//
// The listing comes from the same venue readers as the cross-venue scan, so a venue added there shows
// up here by adding it to READERS. Reading every open market takes a while (Kalshi alone has tens of
// thousands), so the list is kept in memory and refreshed in the background.

export const VENUE_LABEL: Record<string, string> = {
  polymarket: 'Polymarket',
  kalshi: 'Kalshi',
  cryptocom: 'Crypto.com',
  novig: 'Novig',
};

export function venueLabel(venue: string): string {
  return VENUE_LABEL[venue] ?? venue;
}

const READERS: Array<{ venue: string; read: () => Promise<PredictionMarket[]> }> = [
  { venue: 'polymarket', read: fetchPolymarketMarkets },
  { venue: 'kalshi', read: fetchKalshiMarkets },
];

export interface Catalog {
  fetchedAt: number;
  // Changes whenever any venue's list does, so callers can tell when to re-read it.
  version: string;
  markets: PredictionMarket[];
  counts: Record<string, number>;
  errors: string[];
  // Venues whose first read has not finished. Their contracts are missing, not absent.
  loading: string[];
}

const FRESH_MS = 10 * 60_000;
// How long a request waits for a venue's first read before answering with what it has.
const FIRST_WAIT_MS = 12_000;

interface VenueState {
  at: number;
  markets: PredictionMarket[];
  error?: string;
  run?: Promise<void>;
}

const state = globalThis as typeof globalThis & { __lagoonVenues?: Map<string, VenueState> };
const venues = (state.__lagoonVenues ??= new Map<string, VenueState>());

function refresh(reader: (typeof READERS)[number]): Promise<void> {
  const entry = venues.get(reader.venue) ?? { at: 0, markets: [] };
  venues.set(reader.venue, entry);
  if (!entry.run) {
    entry.run = reader
      .read()
      .then((markets) => {
        // An empty answer from a venue that had markets a moment ago is a failed read, not a closed venue.
        if (markets.length > 0 || entry.markets.length === 0) entry.markets = markets;
        entry.at = Date.now();
        entry.error = undefined;
      })
      .catch((error: unknown) => {
        entry.error = error instanceof Error ? error.message : 'unavailable';
        // Try again in a minute rather than on every request.
        entry.at = Date.now() - FRESH_MS + 60_000;
      })
      .finally(() => {
        entry.run = undefined;
      });
  }
  return entry.run;
}

// Each venue is read on its own, because one of them takes over a minute. A request gets what is held,
// waits briefly for a venue that has never been read, and says which venues are still loading.
export async function loadCatalog(force = false): Promise<Catalog> {
  const now = Date.now();
  const waits: Array<Promise<void>> = [];
  for (const reader of READERS) {
    const entry = venues.get(reader.venue);
    if (force || !entry || now - entry.at > FRESH_MS) {
      const run = refresh(reader);
      if (force || !entry || (entry.markets.length === 0 && !entry.error)) waits.push(run);
    }
  }
  if (waits.length > 0) {
    await Promise.race([Promise.all(waits), new Promise((resolve) => setTimeout(resolve, force ? 150_000 : FIRST_WAIT_MS))]);
  }

  const markets = new Map<string, PredictionMarket>();
  const counts: Record<string, number> = {};
  const errors: string[] = [];
  const loading: string[] = [];
  let fetchedAt = 0;
  for (const reader of READERS) {
    const entry = venues.get(reader.venue);
    counts[reader.venue] = entry?.markets.length ?? 0;
    for (const market of entry?.markets ?? []) markets.set(`${market.venue}:${market.id}`, market);
    if (entry?.error) errors.push(`${venueLabel(reader.venue)}: ${entry.error}`);
    if (entry?.run && (entry.markets.length === 0)) loading.push(venueLabel(reader.venue));
    fetchedAt = Math.max(fetchedAt, entry?.at ?? 0);
  }
  return { fetchedAt, version: `${fetchedAt}:${markets.size}`, markets: [...markets.values()], counts, errors, loading };
}

// ── One contract in full ────────────────────────────────────────────────────────────────────────────

export interface ContractDetail {
  market: PredictionMarket;
  // The venue's own resolution rules, verbatim. Empty when the venue returned none.
  rules: string;
  settlementSources: string[];
  opensAt: number | null;
  group?: string; // the event or series the market belongs to
}

const KALSHI = 'https://external-api.kalshi.com/trade-api/v2';
const GAMMA = 'https://gamma-api.polymarket.com';

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status === 404 ? 'not found' : `answered ${response.status}`}`);
  return (await response.json()) as T;
}

type KalshiMarketDetail = KalshiMarket & { event_ticker?: string; rules_primary?: string; rules_secondary?: string; open_time?: string };
type KalshiEventDetail = KalshiEvent & { settlement_sources?: Array<{ name?: string }> };

async function kalshiDetail(id: string): Promise<ContractDetail> {
  if (!/^[A-Za-z0-9._-]{2,120}$/.test(id)) throw new Error('not a Kalshi ticker');
  const { market: raw } = await getJson<{ market: KalshiMarketDetail }>(`${KALSHI}/markets/${encodeURIComponent(id)}`);
  let event: KalshiEventDetail | undefined;
  if (raw.event_ticker) {
    event = (await getJson<{ event: KalshiEventDetail }>(`${KALSHI}/events/${encodeURIComponent(raw.event_ticker)}`).catch(() => undefined))?.event;
  }
  // A market that has closed is still worth a page; read it as if open.
  const market = parseKalshiMarket({ ...raw, status: 'active' }, event);
  if (!market) throw new Error('not a yes/no market');
  return {
    market: { ...market, url: market.url ?? (event?.series_ticker ? `https://kalshi.com/markets/${event.series_ticker.toLowerCase()}` : undefined) },
    rules: [raw.rules_primary, raw.rules_secondary].map((part) => (part ?? '').trim()).filter(Boolean).join('\n\n'),
    settlementSources: (event?.settlement_sources ?? []).map((source) => (source.name ?? '').replace(/\s+$/, '')).filter(filled),
    opensAt: raw.open_time ? Date.parse(raw.open_time) || null : null,
    group: event?.title,
  };
}

// Kalshi's template sources sometimes arrive unfilled ("official government sources of "). Drop those.
function filled(name: string): boolean {
  return name.length > 0 && !/\s{2,}/.test(name) && !/ (of|in|for)$/.test(name);
}

type GammaDetail = GammaMarket & { description?: string; resolutionSource?: string; startDate?: string; events?: Array<{ slug?: string; title?: string }> };

async function polymarketDetail(id: string): Promise<ContractDetail> {
  if (!/^\d{1,12}$/.test(id)) throw new Error('not a Polymarket market id');
  const raw = await getJson<GammaDetail>(`${GAMMA}/markets/${id}`);
  const market = parseGammaMarket({ ...raw, closed: false });
  if (!market) throw new Error('not a yes/no market');
  return {
    market,
    rules: (raw.description ?? '').trim(),
    settlementSources: raw.resolutionSource ? [raw.resolutionSource] : [],
    opensAt: raw.startDate ? Date.parse(raw.startDate) || null : null,
    group: raw.events?.[0]?.title,
  };
}

const DETAIL_MS = 60_000;
const details = new Map<string, { at: number; detail: ContractDetail }>();

export async function loadContract(venue: string, id: string): Promise<ContractDetail> {
  const key = `${venue}:${id}`;
  const cached = details.get(key);
  if (cached && Date.now() - cached.at < DETAIL_MS) return cached.detail;

  let detail: ContractDetail;
  if (venue === 'kalshi') detail = await kalshiDetail(id);
  else if (venue === 'polymarket') detail = await polymarketDetail(id);
  else {
    // A venue with a listing reader but no detail reader: use the listing, and say there are no rules.
    const market = (await loadCatalog()).markets.find((item) => item.venue === venue && item.id === id);
    if (!market) throw new Error('not found');
    detail = { market, rules: (market as PredictionMarket & { rules?: string }).rules ?? '', settlementSources: [], opensAt: null };
  }
  details.set(key, { at: Date.now(), detail });
  if (details.size > 400) details.delete(details.keys().next().value as string);
  return detail;
}

import { loadCatalog, venueLabel } from '@/lib/contracts/catalog';
import { CONCEPTS } from '@/lib/contracts/concepts';
import { buildProfile } from '@/lib/contracts/profile';
import { mid, type PredictionMarket } from '@/lib/prediction/types';

// The list behind the contract browser: every open contract, searchable, with what Lagoon reads it as.

export interface ContractRow {
  venue: string;
  venueName: string;
  id: string;
  title: string;
  probability: number | null;
  closesAt: number | null;
  volume24h: number;
  concepts: Array<{ id: string; label: string }>;
  places: string[];
}

export interface ContractList {
  fetchedAt: number;
  total: number;
  covered: number; // contracts that touch something Lagoon has an input for
  matched: number;
  rows: ContractRow[];
  topics: Array<{ id: string; label: string; count: number }>;
  venues: Array<{ id: string; label: string; count: number }>;
  errors: string[];
  // Venues still being read for the first time. The page asks again until this is empty.
  loading: string[];
}

interface Indexed {
  market: PredictionMarket;
  text: string;
  concepts: Array<{ id: string; label: string }>;
  places: string[];
}

let index: { at: string; rows: Indexed[] } | null = null;

async function indexed(): Promise<{ rows: Indexed[]; fetchedAt: number; errors: string[]; loading: string[]; counts: Record<string, number> }> {
  const catalog = await loadCatalog();
  if (!index || index.at !== catalog.version) {
    index = {
      at: catalog.version,
      rows: catalog.markets.map((market) => {
        const profile = buildProfile({ question: market.title, rules: market.rules, closesAt: market.closesAt });
        return {
          market,
          text: `${market.title} ${market.id}`.toLowerCase(),
          concepts: profile.concepts.map((entry) => ({ id: entry.concept.id, label: entry.concept.label })),
          places: profile.places.map((entry) => entry.place.name),
        };
      }),
    };
  }
  return { rows: index.rows, fetchedAt: catalog.fetchedAt, errors: catalog.errors, loading: catalog.loading, counts: catalog.counts };
}

export async function listContracts(options: { query?: string; topic?: string; venue?: string; limit?: number } = {}): Promise<ContractList> {
  const { rows, fetchedAt, errors, loading, counts } = await indexed();
  const now = Date.now();
  const words = (options.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const open = rows.filter((row) => row.market.closesAt === null || row.market.closesAt > now);

  const topicCounts = new Map<string, number>();
  let covered = 0;
  for (const row of open) {
    if (row.concepts.length > 0) covered += 1;
    for (const concept of row.concepts) topicCounts.set(concept.id, (topicCounts.get(concept.id) ?? 0) + 1);
  }

  const matched = open.filter((row) => {
    if (options.venue && row.market.venue !== options.venue) return false;
    if (options.topic && !row.concepts.some((concept) => concept.id === options.topic)) return false;
    return words.every((word) => row.text.includes(word));
  });

  // With no search, lead with contracts Lagoon has inputs for; within that, the busiest.
  const browsing = words.length === 0 && !options.topic;
  matched.sort((a, b) => (browsing ? Number(b.concepts.length > 0) - Number(a.concepts.length > 0) : 0) || b.market.volume24h - a.market.volume24h);

  return {
    fetchedAt,
    total: open.length,
    covered,
    matched: matched.length,
    rows: matched.slice(0, options.limit ?? 80).map((row) => ({
      venue: row.market.venue,
      venueName: venueLabel(row.market.venue),
      id: row.market.id,
      title: row.market.title,
      probability: mid(row.market),
      closesAt: row.market.closesAt,
      volume24h: row.market.volume24h,
      concepts: row.concepts,
      places: row.places,
    })),
    topics: CONCEPTS.map((concept) => ({ id: concept.id, label: concept.label, count: topicCounts.get(concept.id) ?? 0 })).filter((topic) => topic.count > 0).sort((a, b) => b.count - a.count),
    venues: Object.entries(counts).map(([id, count]) => ({ id, label: venueLabel(id), count })),
    errors,
    loading,
  };
}

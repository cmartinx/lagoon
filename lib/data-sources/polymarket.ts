import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { makeAlert } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface PolymarketMarket {
  id?: number | string;
  question?: string;
  slug?: string;
  outcomePrices?: string;
  outcomes?: string;
  volume?: string;
  volume24hr?: number;
  liquidity?: string;
  endDate?: string;
  tags?: Array<{ label?: string }>;
}

function parseArrayField(raw?: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((value) => String(value));
    }
    return [];
  } catch {
    return [];
  }
}

export const polymarketSource: DataSource = {
  id: 'polymarket',
  name: 'Polymarket',
  category: 'economic',
  pollInterval: 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const markets = await fetchJson<PolymarketMarket[]>(
      'https://gamma-api.polymarket.com/markets?closed=false&limit=100',
    );

    const geopolitical = (markets ?? []).filter((market) => {
      const labels = (market.tags ?? []).map((tag) => (tag.label ?? '').toLowerCase());
      return labels.some((label) =>
        ['geopolitics', 'iran', 'ukraine', 'china', 'elections', 'economy'].some((target) =>
          label.includes(target),
        ),
      );
    });

    const normalized = geopolitical.slice(0, 25).map((market) => {
      const prices = parseArrayField(market.outcomePrices);
      const outcomes = parseArrayField(market.outcomes);
      const yesProbability = toNumber(prices[0], 0);

      return {
        id: String(market.id ?? market.slug ?? market.question ?? Math.random()),
        question: market.question ?? 'Unknown market',
        slug: market.slug,
        yesProbability,
        outcomes,
        prices,
        volume24hr: toNumber(market.volume24hr, 0),
        volume: toNumber(market.volume, 0),
        liquidity: toNumber(market.liquidity, 0),
        endDate: market.endDate,
      };
    });

    const alerts = normalized
      .filter((market) => market.yesProbability >= 0.7)
      .slice(0, 5)
      .map((market) =>
        makeAlert({
          id: `poly-high-${market.id}`,
          severity: 'medium',
          title: 'High conviction market',
          description: `${market.question} (${Math.round(market.yesProbability * 100)}% Yes)`,
          source: 'Polymarket',
        }),
      );

    return {
      source: 'Polymarket',
      timestamp: nowIso(),
      data: normalized,
      alerts,
      metrics: [
        {
          id: 'poly-geopolitical-markets',
          label: 'Tracked Markets',
          value: normalized.length,
        },
        {
          id: 'poly-total-volume',
          label: '24h Volume',
          value: Math.round(normalized.reduce((acc, market) => acc + market.volume24hr, 0)),
          unit: 'USD',
        },
      ],
    };
  },
};

import Parser from 'rss-parser';

import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { makeAlert } from '@/lib/data-sources/helpers';
import { nowIso } from '@/lib/utils';

interface TravelItem {
  title?: string;
  link?: string;
  pubDate?: string;
  contentSnippet?: string;
}

function detectLevel(title: string): number {
  const lowered = title.toLowerCase();
  if (lowered.includes('level 4')) return 4;
  if (lowered.includes('level 3')) return 3;
  if (lowered.includes('level 2')) return 2;
  return 1;
}

export const travelAdvisoriesSource: DataSource = {
  id: 'travel-advisories',
  name: 'US Travel Advisories',
  category: 'infrastructure',
  pollInterval: 12 * 60 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const parser = new Parser({ timeout: 20_000 });
    const feed = await parser.parseURL('https://travel.state.gov/_res/rss/TAsTWs.xml');

    const items = (feed.items ?? []).slice(0, 80).map((item) => {
      const row = item as TravelItem;
      const level = detectLevel(row.title ?? '');
      return {
        title: row.title ?? 'Advisory update',
        link: row.link,
        pubDate: row.pubDate,
        description: row.contentSnippet,
        level,
      };
    });

    const alerts = items
      .filter((item) => item.level >= 3)
      .slice(0, 5)
      .map((item, idx) =>
        makeAlert({
          id: `travel-${idx}-${item.title}`,
          severity: item.level >= 4 ? 'high' : 'medium',
          title: `Travel advisory level ${item.level}`,
          description: item.title,
          source: 'US State Department',
          timestamp: item.pubDate ? new Date(item.pubDate).toISOString() : nowIso(),
          metadata: { link: item.link },
        }),
      );

    return {
      source: 'US State Department',
      timestamp: nowIso(),
      data: items,
      alerts,
      metrics: [
        {
          id: 'travel-level34',
          label: 'Level 3/4',
          value: items.filter((item) => item.level >= 3).length,
        },
      ],
    };
  },
};

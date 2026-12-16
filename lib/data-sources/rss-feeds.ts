import Parser from 'rss-parser';

import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { makeAlert } from '@/lib/data-sources/helpers';
import { nowIso } from '@/lib/utils';

const FEEDS: Record<string, string> = {
  'Reuters World': 'https://feeds.reuters.com/Reuters/worldNews',
  'BBC World': 'http://feeds.bbci.co.uk/news/world/rss.xml',
  'Defense One': 'https://www.defenseone.com/rss/',
  'War on the Rocks': 'https://warontherocks.com/feed/',
  'The Hacker News': 'https://feeds.feedburner.com/TheHackersNews',
  'CISA Alerts': 'https://www.cisa.gov/cybersecurity-advisories/all.xml',
  'Federal Reserve': 'https://www.federalreserve.gov/feeds/press_all.xml',
  'Cloudflare Status': 'https://www.cloudflarestatus.com/history.rss',
};

const HIGH_SIGNAL_KEYWORDS = ['earthquake', 'strike', 'cyber', 'ransomware', 'hurricane', 'outage'];

interface FeedItem {
  source: string;
  title: string;
  link?: string;
  pubDate?: string;
  contentSnippet?: string;
}

export const rssFeedsSource: DataSource = {
  id: 'rss-feeds',
  name: 'RSS Feeds',
  category: 'news',
  pollInterval: 5 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const parser = new Parser({ timeout: 15_000 });

    const settled = await Promise.allSettled(
      Object.entries(FEEDS).map(async ([name, url]) => {
        const feed = await parser.parseURL(url);
        return (feed.items ?? []).slice(0, 8).map((item) => ({
          source: name,
          title: item.title ?? 'Untitled',
          link: item.link,
          pubDate: item.pubDate,
          contentSnippet: item.contentSnippet,
        }));
      }),
    );

    const merged = settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));

    const deduped = [...new Map(merged.map((item) => [item.title.toLowerCase(), item])).values()]
      .sort((a, b) => Date.parse(b.pubDate ?? '') - Date.parse(a.pubDate ?? ''))
      .slice(0, 120);

    const alerts = deduped
      .filter((item) => {
        const haystack = `${item.title} ${item.contentSnippet ?? ''}`.toLowerCase();
        return HIGH_SIGNAL_KEYWORDS.some((keyword) => haystack.includes(keyword));
      })
      .slice(0, 8)
      .map((item, idx) =>
        makeAlert({
          id: `rss-signal-${idx}-${item.title}`,
          severity: 'low',
          title: 'Signal keyword detected',
          description: `${item.source}: ${item.title}`,
          source: 'RSS Feeds',
          timestamp: item.pubDate ? new Date(item.pubDate).toISOString() : nowIso(),
          metadata: { link: item.link },
        }),
      );

    return {
      source: 'RSS Feeds',
      timestamp: nowIso(),
      data: deduped,
      alerts,
      metrics: [
        {
          id: 'rss-articles',
          label: 'Articles',
          value: deduped.length,
        },
        {
          id: 'rss-feeds-live',
          label: 'Feeds',
          value: Object.keys(FEEDS).length,
        },
      ],
    };
  },
};

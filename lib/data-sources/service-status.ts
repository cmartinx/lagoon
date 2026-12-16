import Parser from 'rss-parser';

import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { makeAlert } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso } from '@/lib/utils';

interface StatusJson {
  status?: {
    indicator?: string;
    description?: string;
  };
}

export const serviceStatusSource: DataSource = {
  id: 'service-status',
  name: 'Service Status',
  category: 'infrastructure',
  pollInterval: 5 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const parser = new Parser({ timeout: 15_000 });

    const [github, cloudflare, googleCloud] = await Promise.allSettled([
      fetchJson<StatusJson>('https://www.githubstatus.com/api/v2/status.json'),
      fetchJson<StatusJson>('https://www.cloudflarestatus.com/api/v2/status.json'),
      parser.parseURL('https://status.cloud.google.com/feed.atom'),
    ]);

    const entries = [
      {
        service: 'GitHub',
        indicator: github.status === 'fulfilled' ? github.value.status?.indicator ?? 'unknown' : 'unknown',
        description: github.status === 'fulfilled' ? github.value.status?.description ?? 'Unknown' : 'Unavailable',
      },
      {
        service: 'Cloudflare',
        indicator:
          cloudflare.status === 'fulfilled' ? cloudflare.value.status?.indicator ?? 'unknown' : 'unknown',
        description:
          cloudflare.status === 'fulfilled' ? cloudflare.value.status?.description ?? 'Unknown' : 'Unavailable',
      },
      {
        service: 'Google Cloud',
        indicator: googleCloud.status === 'fulfilled' ? 'none' : 'unknown',
        description:
          googleCloud.status === 'fulfilled'
            ? (googleCloud.value.items?.[0]?.title ?? 'Feed reachable')
            : 'Feed unreachable',
      },
    ];

    const alerts = entries
      .filter((entry) => entry.indicator !== 'none' && entry.indicator !== 'minor')
      .map((entry) =>
        makeAlert({
          id: `service-${entry.service}`,
          severity: entry.indicator === 'critical' ? 'critical' : 'medium',
          title: `${entry.service} service degradation`,
          description: entry.description,
          source: 'Service Status',
        }),
      );

    return {
      source: 'Service Status',
      timestamp: nowIso(),
      data: entries,
      alerts,
      metrics: [
        {
          id: 'service-degraded',
          label: 'Degraded Services',
          value: entries.filter((entry) => entry.indicator !== 'none').length,
        },
      ],
    };
  },
};

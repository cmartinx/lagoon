import Parser from 'rss-parser';

import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { makeAlert } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso } from '@/lib/utils';

interface OtxPulse {
  id?: string;
  name?: string;
  description?: string;
  modified?: string;
  tags?: string[];
  tlp?: string;
}

interface OtxResponse {
  results?: OtxPulse[];
}

export const cyberThreatsSource: DataSource = {
  id: 'cyber-threats',
  name: 'Cyber Threat Intel',
  category: 'cyber',
  pollInterval: 30 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const otxKey = process.env.OTX_API_KEY;
    const parser = new Parser({ timeout: 15_000 });

    const cisaFeedPromise = parser.parseURL(
      'https://www.cisa.gov/news-events/cybersecurity-advisories/all.xml',
    );

    const otxPromise = otxKey
      ? fetchJson<OtxResponse>('https://otx.alienvault.com/api/v1/pulses/subscribed?limit=10&page=1', {
          headers: { 'X-OTX-API-KEY': otxKey },
        })
      : Promise.resolve({ results: [] as OtxPulse[] });

    const [cisaFeed, otxFeed] = await Promise.all([cisaFeedPromise, otxPromise]);

    const cisaEntries = (cisaFeed.items ?? []).slice(0, 15).map((item) => ({
      id: item.guid ?? item.link ?? item.title ?? Math.random().toString(36).slice(2),
      title: item.title ?? 'CISA advisory',
      link: item.link,
      pubDate: item.pubDate,
      severity:
        (item.title ?? '').toLowerCase().includes('critical')
          ? 'critical'
          : (item.title ?? '').toLowerCase().includes('high')
            ? 'high'
            : 'medium',
      source: 'CISA',
    }));

    const otxEntries = (otxFeed.results ?? []).slice(0, 15).map((pulse) => ({
      id: pulse.id ?? Math.random().toString(36).slice(2),
      title: pulse.name ?? 'OTX pulse',
      description: pulse.description,
      severity: (pulse.tlp ?? '').toLowerCase() === 'red' ? 'high' : 'medium',
      source: 'OTX',
      modified: pulse.modified,
    }));

    const alerts = [...cisaEntries, ...otxEntries]
      .filter((entry) => entry.severity === 'critical' || entry.severity === 'high')
      .slice(0, 8)
      .map((entry) =>
        makeAlert({
          id: `cyber-${entry.id}`,
          severity: entry.severity === 'critical' ? 'critical' : 'high',
          title: 'Cyber threat advisory',
          description: entry.title,
          source: String(entry.source ?? 'Cyber Intel'),
          timestamp:
            'pubDate' in entry && entry.pubDate
              ? new Date(entry.pubDate).toISOString()
              : 'modified' in entry && entry.modified
                ? new Date(entry.modified).toISOString()
                : nowIso(),
        }),
      );

    return {
      source: 'Cyber Threat Intel',
      timestamp: nowIso(),
      data: {
        cisa: cisaEntries,
        otx: otxEntries,
      },
      alerts,
      metrics: [
        {
          id: 'cyber-cisa-count',
          label: 'CISA Advisories',
          value: cisaEntries.length,
        },
        {
          id: 'cyber-otx-count',
          label: 'OTX Pulses',
          value: otxEntries.length,
        },
      ],
    };
  },
};

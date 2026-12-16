import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { fetchText, nowIso } from '@/lib/utils';

export const ofacSource: DataSource = {
  id: 'ofac',
  name: 'OFAC Sanctions',
  category: 'infrastructure',
  pollInterval: 24 * 60 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const xml = await fetchText(
      'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_ADVANCED.XML',
      undefined,
      25_000,
    );

    const entries = xml.match(/<sdnEntry>/g)?.length ?? 0;

    return {
      source: 'OFAC',
      timestamp: nowIso(),
      data: {
        entries,
      },
      alerts: [],
      metrics: [
        {
          id: 'ofac-entries',
          label: 'SDN Entries',
          value: entries,
        },
      ],
    };
  },
};

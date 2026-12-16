import Parser from 'rss-parser';

import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert, makePointFeature } from '@/lib/data-sources/helpers';
import { findCountryCentroidInText } from '@/lib/data/country-centroids';
import { nowIso } from '@/lib/utils';

interface WhoItem {
  title?: string;
  link?: string;
  pubDate?: string;
  contentSnippet?: string;
}

export const whoSource: DataSource = {
  id: 'who',
  name: 'WHO Disease Outbreak News',
  category: 'health',
  pollInterval: 60 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const parser = new Parser({ timeout: 15_000 });
    const feed = await parser.parseURL('https://www.who.int/feeds/entity/don/en/rss.xml');

    const items = (feed.items ?? []).slice(0, 60).map((item) => {
      const row = item as WhoItem;
      return {
        title: row.title ?? 'WHO update',
        link: row.link,
        pubDate: row.pubDate,
        description: row.contentSnippet,
      };
    });

    const features = items
      .map((item, index) => {
        const centroid = findCountryCentroidInText(item.title) ?? findCountryCentroidInText(item.description);
        if (!centroid) return null;

        const diseaseLabel = item.title.split('-')[0]?.trim() || item.title;
        return makePointFeature(`who-outbreak-${index}`, centroid.lng, centroid.lat, {
          layerId: 'outbreaks',
          sourceId: 'who',
          title: item.title,
          disease: diseaseLabel,
          country: centroid.country,
          countryCode: centroid.code,
          link: item.link,
          publishedAt: item.pubDate ? new Date(item.pubDate).toISOString() : nowIso(),
          color: '#a855f7',
        });
      })
      .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

    const alerts = items.slice(0, 3).map((item, idx) =>
      makeAlert({
        id: `who-${idx}-${item.title}`,
        severity: 'medium',
        title: 'WHO outbreak update',
        description: item.title,
        source: 'WHO DON',
        timestamp: item.pubDate ? new Date(item.pubDate).toISOString() : nowIso(),
        metadata: { link: item.link },
      }),
    );

    return {
      source: 'WHO DON',
      timestamp: nowIso(),
      data: items,
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'who-items',
          label: 'Recent Posts',
          value: items.length,
        },
        {
          id: 'who-outbreak-points',
          label: 'Geo-tagged Outbreaks',
          value: features.length,
        },
      ],
    };
  },
};

import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert } from '@/lib/data-sources/helpers';
import { fetchGdeltArticles, fetchMergedGdeltGeoFeeds } from '@/lib/data/gdelt';
import { nowIso, toNumber } from '@/lib/utils';

export const gdeltSource: DataSource = {
  id: 'gdelt',
  name: 'GDELT',
  category: 'news',
  pollInterval: 5 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const [articles, geoResult] = await Promise.all([
      fetchGdeltArticles(),
      fetchMergedGdeltGeoFeeds(),
    ]);

    const pointFeatures = geoResult.geo.features;

    const alerts = articles
      .filter((article) => {
        const tone = toNumber(article.tone, 0);
        return tone <= -5;
      })
      .slice(0, 5)
      .map((article, idx) =>
        makeAlert({
          id: `gdelt-tone-${idx}-${article.url ?? article.title}`,
          severity: 'medium',
          title: 'Negative tone spike',
          description: article.title ?? 'High-salience negative article detected',
          source: 'GDELT',
        }),
      );

    return {
      source: 'GDELT',
      timestamp: nowIso(),
      data: articles,
      geoFeatures: ensureFeatureCollection(pointFeatures),
      alerts,
      metrics: [
        {
          id: 'gdelt-articles',
          label: 'Articles',
          value: articles.length,
        },
        {
          id: 'gdelt-neg-tone',
          label: 'Negative Tone',
          value: articles.filter((article) => toNumber(article.tone, 0) < 0).length,
        },
        {
          id: 'gdelt-geo-points',
          label: 'Geo Events',
          value: pointFeatures.length,
        },
      ],
    };
  },
};

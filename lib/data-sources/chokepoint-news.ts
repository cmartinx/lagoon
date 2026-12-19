import { fetchChokepointNews } from '@/lib/data/chokepoint-news';
import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { makePointFeature } from '@/lib/data-sources/helpers';
import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { nowIso } from '@/lib/utils';

// One reading per chokepoint, carried as a feature at the chokepoint so that everything which already
// works out chokepoint status from map features picks it up.
export const chokepointNewsSource: DataSource = {
  id: 'chokepoint-news',
  name: 'Chokepoint news pressure (GDELT)',
  category: 'news',
  pollInterval: 60 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const { pressures, failed } = await fetchChokepointNews();
    if (pressures.length === 0) throw new Error('GDELT returned no chokepoint coverage');
    if (failed.length > 0) console.warn(`[LAGOON] chokepoint-news: no reading for ${failed.join(', ')}`);
    const features = pressures.map((pressure) => {
      const point = CHOKEPOINTS.find((item) => item.id === pressure.chokepoint)!;
      return makePointFeature(`chokepoint-news-${point.id}`, point.lng, point.lat, {
        layerId: 'chokepoint-news',
        sourceId: 'chokepoint-news',
        chokepointId: point.id,
        level: pressure.level,
        ratio: Number(pressure.ratio.toFixed(2)),
        matched: pressure.matched,
        title: `${point.name}: threat coverage at ${pressure.ratio.toFixed(1)}× its usual level (${pressure.matched} articles, ${pressure.recentDays.join(' and ')})`,
      });
    });
    return {
      source: 'GDELT',
      timestamp: nowIso(),
      data: pressures,
      geoFeatures: { type: 'FeatureCollection', features },
      alerts: [],
      metrics: [{ id: 'chokepoint-news-raised', label: 'Chokepoints above normal', value: pressures.filter((item) => item.level !== 'calm').length }],
    };
  },
};

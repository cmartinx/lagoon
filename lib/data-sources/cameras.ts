import { cameraToSummaryItem, getCameraCatalog, toCameraFeatureCollection } from '@/lib/cameras/catalog';
import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection } from '@/lib/data-sources/helpers';
import { nowIso } from '@/lib/utils';

export const camerasSource: DataSource = {
  id: 'cameras',
  name: 'Live Cameras',
  category: 'infrastructure',
  pollInterval: 6 * 60 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    try {
      const catalog = await getCameraCatalog();
      const summary = catalog.map(cameraToSummaryItem);
      const featureCollection = toCameraFeatureCollection(catalog);
      const features = featureCollection.features.map((feature) => ({
        ...feature,
        properties: {
          ...(feature.properties ?? {}),
          sourceId: 'cameras',
        },
      }));

      if (summary.length === 0) {
        console.warn('[LAGOON] cameras: returned 0 results — check API key or endpoint');
      }

      return {
        source: 'Live Cameras',
        timestamp: nowIso(),
        data: summary,
        geoFeatures: ensureFeatureCollection(features),
        alerts: [],
        metrics: [
          {
            id: 'camera-count',
            label: 'Live Cameras',
            value: summary.length,
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown fetch error';
      console.error('[LAGOON] cameras: fetch failed —', message);
      throw error;
    }
  },
};

import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso } from '@/lib/utils';

interface GdacsPayload {
  features?: Array<{
    id?: string;
    geometry?: GeoJSON.Geometry;
    properties?: Record<string, unknown>;
  }>;
}

export const gdacsSource: DataSource = {
  id: 'gdacs',
  name: 'GDACS',
  category: 'natural',
  pollInterval: 15 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const payload = await fetchJson<GdacsPayload>(
      'https://www.gdacs.org/gdacsapi/api/events/geteventlist/MAP?eventlist=EQ,TC,FL,VO,DR,WF',
      undefined,
      20_000,
    );

    const features = (payload.features ?? [])
      .filter((feature): feature is { id?: string; geometry: GeoJSON.Geometry; properties?: Record<string, unknown> } =>
        Boolean(feature.geometry),
      )
      .map((feature) => {
        const sourceProperties = feature.properties ?? {};
        return {
          type: 'Feature' as const,
          id: feature.id,
          geometry: feature.geometry,
          properties: {
            ...sourceProperties,
            layerId: 'gdacs-disasters',
            sourceId: 'gdacs',
          },
        };
      });

    const alerts = features
      .filter((feature) => {
        const props = feature.properties as Record<string, unknown>;
        return String(props.alertlevel ?? '').toLowerCase() === 'red';
      })
      .slice(0, 5)
      .map((feature) => {
        const props = feature.properties as Record<string, unknown>;
        return makeAlert({
          id: `gdacs-red-${feature.id}`,
          severity: 'critical',
          title: 'GDACS red alert',
          description: String(props.name ?? props.eventname ?? 'Disaster event'),
          source: 'GDACS',
        });
      });

    return {
      source: 'GDACS',
      timestamp: nowIso(),
      data: payload.features ?? [],
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'gdacs-events',
          label: 'Active Disasters',
          value: features.length,
        },
      ],
    };
  },
};

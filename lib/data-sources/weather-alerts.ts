import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso } from '@/lib/utils';

interface NwsAlertFeature {
  id?: string;
  geometry?: GeoJSON.Geometry;
  properties?: {
    event?: string;
    severity?: string;
    areaDesc?: string;
    headline?: string;
    sent?: string;
  };
}

interface NwsResponse {
  features?: NwsAlertFeature[];
}

export const weatherAlertsSource: DataSource = {
  id: 'weather-alerts',
  name: 'NWS Alerts',
  category: 'natural',
  pollInterval: 5 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const payload = await fetchJson<NwsResponse>(
      'https://api.weather.gov/alerts/active?status=actual&severity=Extreme,Severe',
      undefined,
      20_000,
    );

    const features = (payload.features ?? [])
      .filter((feature): feature is NwsAlertFeature & { geometry: GeoJSON.Geometry } => Boolean(feature.geometry))
      .map((feature) => ({
        type: 'Feature' as const,
        id: feature.id,
        geometry: feature.geometry,
        properties: {
          layerId: 'weather-alerts',
          sourceId: 'weather-alerts',
          event: feature.properties?.event,
          severity: feature.properties?.severity,
          areaDesc: feature.properties?.areaDesc,
          headline: feature.properties?.headline,
          sent: feature.properties?.sent,
        },
      }));

    const alerts = (payload.features ?? []).slice(0, 10).map((feature, idx) =>
      makeAlert({
        id: feature.id ?? `nws-${idx}`,
        severity:
          (feature.properties?.severity ?? '').toLowerCase() === 'extreme'
            ? 'critical'
            : (feature.properties?.severity ?? '').toLowerCase() === 'severe'
              ? 'high'
              : 'medium',
        title: feature.properties?.event ?? 'Severe weather alert',
        description: feature.properties?.areaDesc ?? feature.properties?.headline ?? 'NWS advisory',
        source: 'NWS Alerts',
        timestamp: feature.properties?.sent ? new Date(feature.properties.sent).toISOString() : nowIso(),
      }),
    );

    return {
      source: 'NWS Alerts',
      timestamp: nowIso(),
      data: payload.features ?? [],
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'nws-alert-count',
          label: 'Active Alerts',
          value: (payload.features ?? []).length,
        },
      ],
    };
  },
};

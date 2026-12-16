import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface UsgsVolcano {
  volcano_name?: string;
  volcano_lat?: number;
  volcano_lon?: number;
  alert_level?: string;
  aviation_color_code?: string;
  update_timestamp?: string;
}

interface SmithsonianVolcanoFeature {
  id?: string;
  geometry?: GeoJSON.Geometry;
  properties?: {
    VOLCANO_NAME?: string;
    COUNTRY?: string;
  };
}

export const volcanoesSource: DataSource = {
  id: 'volcanoes',
  name: 'Volcano Monitoring',
  category: 'natural',
  pollInterval: 30 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const [usgsElevated, smithsonian] = await Promise.allSettled([
      fetchJson<UsgsVolcano[]>('https://volcanoes.usgs.gov/hans-public/api/volcano/getElevatedVolcanoes'),
      fetchJson<{ features?: SmithsonianVolcanoFeature[] }>(
        'https://webservices.volcano.si.edu/geoserver/GVP-VOTW/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=GVP-VOTW:E3WebApp_HoloceneVolcanoes&outputFormat=application/json',
        undefined,
        25_000,
      ),
    ]);

    const elevated = usgsElevated.status === 'fulfilled' ? usgsElevated.value : [];
    const gvp = smithsonian.status === 'fulfilled' ? smithsonian.value.features ?? [] : [];

    const elevatedFeatures = elevated
      .map((volcano, idx) => {
        const lat = toNumber(volcano.volcano_lat, Number.NaN);
        const lng = toNumber(volcano.volcano_lon, Number.NaN);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        return {
          type: 'Feature' as const,
          id: `usgs-volcano-${idx}`,
          geometry: {
            type: 'Point' as const,
            coordinates: [lng, lat],
          },
          properties: {
            layerId: 'volcanoes',
            sourceId: 'volcanoes',
            name: volcano.volcano_name,
            alertLevel: volcano.alert_level,
            aviationColor: volcano.aviation_color_code,
            color:
              String(volcano.alert_level ?? '').toUpperCase() === 'WARNING'
                ? '#ef4444'
                : String(volcano.alert_level ?? '').toUpperCase() === 'WATCH'
                  ? '#f97316'
                  : '#eab308',
          },
        };
      })
      .filter(Boolean) as GeoJSON.Feature[];

    const baseFeatures = gvp
      .filter((feature): feature is SmithsonianVolcanoFeature & { geometry: GeoJSON.Geometry } => Boolean(feature.geometry))
      .map((feature, idx) => ({
        type: 'Feature' as const,
        id: feature.id ?? `gvp-${idx}`,
        geometry: feature.geometry,
        properties: {
          ...(feature.properties ?? {}),
          layerId: 'volcanoes',
          sourceId: 'volcanoes',
          color: '#64748b',
        },
      }));

    const alerts = elevatedFeatures
      .filter((feature) => ['WATCH', 'WARNING'].includes(String(feature.properties?.alertLevel ?? '').toUpperCase()))
      .slice(0, 6)
      .map((feature) =>
        makeAlert({
          id: `volcano-${feature.id}`,
          severity:
            String(feature.properties?.alertLevel ?? '').toUpperCase() === 'WARNING' ? 'critical' : 'high',
          title: 'Elevated volcano alert',
          description: `${String(feature.properties?.name ?? 'Volcano')} (${String(feature.properties?.alertLevel ?? 'Unknown')})`,
          source: 'USGS Volcano',
        }),
      );

    return {
      source: 'Volcano Monitoring',
      timestamp: nowIso(),
      data: {
        elevated,
        gvpCount: gvp.length,
      },
      geoFeatures: ensureFeatureCollection([...baseFeatures, ...elevatedFeatures]),
      alerts,
      metrics: [
        {
          id: 'volcano-elevated',
          label: 'Elevated',
          value: elevated.length,
        },
        {
          id: 'volcano-known',
          label: 'Known Volcanoes',
          value: gvp.length,
        },
      ],
    };
  },
};

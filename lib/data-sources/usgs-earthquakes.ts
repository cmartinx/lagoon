import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert, makePointFeature } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface UsgsResponse {
  features?: Array<{
    id?: string;
    properties?: {
      mag?: number;
      place?: string;
      time?: number;
      tsunami?: number;
      title?: string;
      sig?: number;
      type?: string;
    };
    geometry?: {
      type?: string;
      coordinates?: number[];
    };
  }>;
}

export const usgsEarthquakesSource: DataSource = {
  id: 'usgs-earthquakes',
  name: 'USGS Earthquakes',
  category: 'natural',
  pollInterval: 2 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const payload = await fetchJson<UsgsResponse>(
      'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson',
    );

    const features = (payload.features ?? [])
      .map((feature) => {
        const coords = feature.geometry?.coordinates ?? [];
        const lng = toNumber(coords[0], Number.NaN);
        const lat = toNumber(coords[1], Number.NaN);
        const depth = toNumber(coords[2], 0);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          return null;
        }

        const mag = toNumber(feature.properties?.mag, 0);
        return makePointFeature(feature.id ?? `${lng}-${lat}`, lng, lat, {
          layerId: 'earthquakes',
          sourceId: 'usgs-earthquakes',
          magnitude: mag,
          title: feature.properties?.title ?? feature.properties?.place ?? 'Earthquake',
          place: feature.properties?.place,
          tsunami: toNumber(feature.properties?.tsunami, 0),
          significance: toNumber(feature.properties?.sig, 0),
          depth,
          time: feature.properties?.time ?? Date.now(),
          severityColor: mag >= 6 ? '#ef4444' : mag >= 5 ? '#f97316' : mag >= 3 ? '#f59e0b' : '#22c55e',
        });
      })
      .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

    const alerts = features
      .filter((feature) => toNumber(feature.properties?.magnitude, 0) >= 5)
      .map((feature) =>
        makeAlert({
          id: `quake-${feature.id}`,
          severity: toNumber(feature.properties?.magnitude, 0) >= 6 ? 'critical' : 'high',
          title: `M${toNumber(feature.properties?.magnitude, 0).toFixed(1)} earthquake`,
          description: String(feature.properties?.place ?? 'Unknown location'),
          source: 'USGS Earthquakes',
          timestamp: nowIso(),
          location: {
            lng: (feature.geometry as GeoJSON.Point).coordinates[0],
            lat: (feature.geometry as GeoJSON.Point).coordinates[1],
          },
        }),
      );

    const maxMag = features.reduce(
      (acc, feature) => Math.max(acc, toNumber(feature.properties?.magnitude, 0)),
      0,
    );

    return {
      source: 'USGS Earthquakes',
      timestamp: nowIso(),
      data: payload.features ?? [],
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'quake-count-hour',
          label: 'Past Hour',
          value: features.length,
        },
        {
          id: 'quake-max-mag',
          label: 'Max Magnitude',
          value: Number(maxMag.toFixed(1)),
        },
      ],
    };
  },
};

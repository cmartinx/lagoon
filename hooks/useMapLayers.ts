'use client';

import { useMemo } from 'react';

import { dedupeFetchJson } from '@/lib/fetch/dedupe-fetch';
import { useDataStore } from '@/lib/store/data-store';

export function useMapLayers(pollMs = 20_000, category = 'all') {
  void pollMs;
  const geo = useDataStore((state) => state.mapGeo);
  const setMapGeo = useDataStore((state) => state.setMapGeo);
  const health = useDataStore((state) => state.sourceHealth['map-geo']);

  return useMemo(
    () => ({
      geo:
        category === 'all'
          ? geo
          : {
              type: 'FeatureCollection',
              features: geo.features.filter((feature) => {
                return String(feature.properties?.layerId ?? '').includes(category);
              }),
            },
      loading: geo.features.length === 0,
      error: health?.status === 'down' ? health.error ?? 'Map source unavailable' : null,
      refresh: async () => {
        try {
          const payload = await dedupeFetchJson<GeoJSON.FeatureCollection>('map-geo-manual', '/api/data/geo?category=all');
          setMapGeo(payload);
        } catch {
          // Keep stale data on refresh failure.
        }
      },
    }),
    [geo, category, setMapGeo, health?.error, health?.status],
  );
}

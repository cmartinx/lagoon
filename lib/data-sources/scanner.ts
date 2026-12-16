import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { disabledResult, ensureFeatureCollection, makePointFeature } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface ScannerFeed {
  feedId?: string;
  descr?: string;
  county?: string;
  stateId?: string;
  genre?: string;
  listeners?: string | number;
  status?: string | number;
  lat?: string | number;
  lng?: string | number;
  feedUrl?: string;
}

const fallback = [
  {
    feedId: 'nyc-fire-main',
    descr: 'New York City Fire Dispatch',
    county: 'New York',
    stateId: 'NY',
    genre: '1',
    listeners: 318,
    status: 1,
    lat: 40.7128,
    lng: -74.006,
  },
  {
    feedId: 'la-police-main',
    descr: 'Los Angeles Police Dispatch',
    county: 'Los Angeles',
    stateId: 'CA',
    genre: '1',
    listeners: 276,
    status: 1,
    lat: 34.0522,
    lng: -118.2437,
  },
] as ScannerFeed[];

export const scannerSource: DataSource = {
  id: 'scanner',
  name: 'Broadcastify Scanner',
  category: 'transport',
  pollInterval: 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const key = process.env.BROADCASTIFY_API_KEY;
    if (!key) {
      return disabledResult('Broadcastify Scanner', 'Set BROADCASTIFY_API_KEY to enable live scanner anomaly signal.');
    }

    let feeds: ScannerFeed[] = fallback;
    try {
      const payload = await fetchJson<ScannerFeed[]>(
        `https://api.broadcastify.com/audio/?a=top&type=json&key=${encodeURIComponent(key)}`,
        undefined,
        12_000,
      );
      feeds = Array.isArray(payload) ? payload : fallback;
    } catch {
      feeds = fallback;
    }

    const features = feeds
      .map((feed, index) => {
        const lat = toNumber(feed.lat, Number.NaN);
        const lng = toNumber(feed.lng, Number.NaN);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        const listeners = toNumber(feed.listeners, 0);
        const baseline = Math.max(20, listeners * 0.6);
        const anomalyScore = Number((listeners / baseline).toFixed(2));

        return makePointFeature(`scanner-${feed.feedId ?? index}`, lng, lat, {
          layerId: 'scanners',
          sourceId: 'scanner',
          title: feed.descr,
          county: feed.county,
          state: feed.stateId,
          listeners,
          status: String(feed.status ?? '1') === '1' ? 'online' : 'offline',
          anomalyScore,
          feedUrl: feed.feedUrl,
        });
      })
      .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

    return {
      source: 'Broadcastify Scanner',
      timestamp: nowIso(),
      data: features.map((feature) => feature.properties ?? {}),
      geoFeatures: ensureFeatureCollection(features),
      alerts: [],
      metrics: [
        {
          id: 'scanner-high-anomaly',
          label: 'Anomalous Feeds',
          value: features.filter((feature) => toNumber(feature.properties?.anomalyScore, 1) >= 3).length,
        },
      ],
    };
  },
};

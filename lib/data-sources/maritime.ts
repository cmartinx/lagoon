import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { disabledResult, ensureFeatureCollection, makeAlert, makePointFeature } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface MaritimeVessel {
  MMSI?: string | number;
  SHIPNAME?: string;
  LAT?: string | number;
  LON?: string | number;
  SPEED?: string | number;
  COURSE?: string | number;
  TYPE?: string;
}

const fallbackVessels: MaritimeVessel[] = [
  { MMSI: 'fallback-1', SHIPNAME: 'NORFOLK TRAFFIC-1', LAT: 36.91, LON: -76.29, SPEED: 12, TYPE: 'cargo' },
  { MMSI: 'fallback-2', SHIPNAME: 'SUEZ TANKER-7', LAT: 31.26, LON: 32.32, SPEED: 9, TYPE: 'tanker' },
  { MMSI: 'fallback-3', SHIPNAME: 'YOKOSUKA PATROL', LAT: 35.285, LON: 139.67, SPEED: 14, TYPE: 'military' },
];

export const maritimeSource: DataSource = {
  id: 'maritime',
  name: 'Maritime AIS',
  category: 'transport',
  pollInterval: 8 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const username = process.env.AISHUB_USERNAME;
    const token = process.env.AISHUB_KEY;

    let vessels: MaritimeVessel[] = fallbackVessels;

    if (username && token) {
      const url =
        'http://data.aishub.net/ws.php' +
        `?username=${encodeURIComponent(username)}` +
        `&format=1&output=json&compress=0&latmin=15&latmax=45&lonmin=20&lonmax=65&key=${encodeURIComponent(token)}`;

      try {
        const payload = await fetchJson<unknown>(url, undefined, 20_000);
        if (Array.isArray(payload)) {
          vessels = payload as MaritimeVessel[];
        }
      } catch {
        vessels = fallbackVessels;
      }
    }

    const features = vessels
      .map((vessel, idx) => {
        const lat = toNumber(vessel.LAT, Number.NaN);
        const lng = toNumber(vessel.LON, Number.NaN);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        const type = String(vessel.TYPE ?? 'unknown').toLowerCase();
        // Zero speed only means the vessel is not moving (anchored or berthed); it says nothing about its transponder.
        const isStationary = toNumber(vessel.SPEED, 0) <= 0;
        const isSample = String(vessel.MMSI ?? '').startsWith('fallback-');

        return makePointFeature(String(vessel.MMSI ?? `vessel-${idx}`), lng, lat, {
          layerId: 'maritime',
          sourceId: 'maritime',
          vesselName: isSample ? `Sample · ${vessel.SHIPNAME ?? 'vessel'}` : vessel.SHIPNAME ?? 'Unknown vessel',
          sample: isSample || undefined,
          speed: toNumber(vessel.SPEED, 0),
          heading: toNumber(vessel.COURSE, 0),
          vesselType: type,
          aisOff: isStationary,
          color:
            type.includes('mil') ? '#ef4444' : type.includes('tank') ? '#fbbf24' : type.includes('fish') ? '#22c55e' : '#a1a1aa',
        });
      })
      .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

    const darkShips = features.filter((feature) => feature.properties?.aisOff && !feature.properties?.sample).length;

    const alerts = darkShips
      ? [
          makeAlert({
            id: 'maritime-dark-ships',
            severity: darkShips >= 10 ? 'high' : 'medium',
            title: 'Stationary vessels in monitored zones',
            description: `${darkShips} vessels reporting zero speed (anchored, berthed or waiting).`,
            source: 'Maritime AIS',
          }),
        ]
      : [];

    if (!username || !token) {
      alerts.push(
        ...disabledResult('Maritime AIS', 'Set AISHUB_USERNAME and AISHUB_KEY for live AIS feed.').alerts!,
      );
    }

    return {
      source: 'Maritime AIS',
      timestamp: nowIso(),
      data: features.map((feature) => feature.properties ?? {}),
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        { id: 'maritime-vessels', label: 'Tracked Vessels', value: features.length },
        { id: 'maritime-dark', label: 'Dark Ships', value: darkShips },
      ],
    };
  },
};

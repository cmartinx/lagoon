import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert, makePointFeature } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface OpenSkyResponse {
  time?: number;
  states?: Array<[
    string,
    string | null,
    string | null,
    number | null,
    number | null,
    number | null,
    number | null,
    number | null,
    boolean | null,
    number | null,
    number | null,
    number | null,
    unknown,
    number | null,
    string | null,
    boolean | null,
    number | null,
  ]>;
}

const MILITARY_PREFIXES = ['RCH', 'REACH', 'EVAC', 'RRR', 'NATO', 'MMF', 'FORTE'];

export const openskySource: DataSource = {
  id: 'opensky',
  name: 'OpenSky Network',
  category: 'transport',
  pollInterval: 30_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const username = process.env.OPENSKY_USERNAME;
    const password = process.env.OPENSKY_PASSWORD;
    const headers = new Headers();
    if (username && password) {
      headers.set('Authorization', `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`);
    }

    const response = await fetchJson<OpenSkyResponse>(
      'https://opensky-network.org/api/states/all?lamin=20&lomin=30&lamax=45&lomax=65',
      {
        headers,
      },
      20_000,
    );

    const states = response.states ?? [];

    const features = states
      .map((state) => {
        const lat = toNumber(state[6], Number.NaN);
        const lng = toNumber(state[5], Number.NaN);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return null;
        }

        const callsign = state[1]?.trim() ?? '';
        return makePointFeature(state[0], lng, lat, {
          layerId: 'flights',
          sourceId: 'opensky',
          icao24: state[0],
          callsign,
          originCountry: state[2],
          velocity: toNumber(state[9], 0),
          altitude: toNumber(state[13], toNumber(state[7], 0)),
          track: toNumber(state[10], 0),
          onGround: state[8] ?? false,
          verticalRate: toNumber(state[11], 0),
          isMilitaryCandidate: MILITARY_PREFIXES.some((prefix) => callsign.startsWith(prefix)),
        });
      })
      .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

    const militaryCandidates = features.filter(
      (feature) => feature.properties?.isMilitaryCandidate === true,
    );

    const alerts = militaryCandidates.slice(0, 4).map((feature) =>
      makeAlert({
        id: `flight-${feature.id}`,
        severity: 'low',
        title: 'Military-pattern callsign detected',
        description: `${String(feature.properties?.callsign)} (${String(feature.properties?.originCountry)})`,
        source: 'OpenSky Network',
        location: {
          lng: (feature.geometry as GeoJSON.Point).coordinates[0],
          lat: (feature.geometry as GeoJSON.Point).coordinates[1],
        },
      }),
    );

    return {
      source: 'OpenSky Network',
      timestamp: nowIso(),
      data: states,
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'flight-count',
          label: 'Tracked Aircraft',
          value: features.length,
        },
        {
          id: 'flight-military-candidates',
          label: 'Military Callsigns',
          value: militaryCandidates.length,
        },
      ],
    };
  },
};

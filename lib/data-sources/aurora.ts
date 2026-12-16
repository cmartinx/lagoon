import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makePointFeature } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface AuroraPoint {
  lng: number;
  lat: number;
  probability: number;
}

function collectAuroraTriples(input: unknown, out: AuroraPoint[]) {
  if (!Array.isArray(input)) return;

  for (const item of input) {
    if (Array.isArray(item) && item.length >= 3) {
      const lng = toNumber(item[0], Number.NaN);
      const lat = toNumber(item[1], Number.NaN);
      const probability = toNumber(item[2], Number.NaN);
      if (Number.isFinite(lng) && Number.isFinite(lat) && Number.isFinite(probability)) {
        out.push({ lng, lat, probability: Math.max(0, Math.min(100, probability)) });
        continue;
      }
    }

    if (Array.isArray(item)) {
      collectAuroraTriples(item, out);
    }
  }
}

function parseAuroraPayload(payload: unknown): AuroraPoint[] {
  const out: AuroraPoint[] = [];

  if (Array.isArray(payload)) {
    collectAuroraTriples(payload, out);
    return out;
  }

  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    for (const key of ['coordinates', 'data', 'points', 'ovation']) {
      collectAuroraTriples(record[key], out);
    }
  }

  return out;
}

function auroraColor(probability: number): string {
  return probability >= 50 ? '#a855f7' : '#22c55e';
}

export const auroraSource: DataSource = {
  id: 'aurora',
  name: 'NOAA Aurora Ovation',
  category: 'space',
  pollInterval: 30 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const payload = await fetchJson<unknown>('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json', undefined, 20_000);

    const points = parseAuroraPayload(payload)
      .filter((point) => Math.abs(point.lat) >= 45)
      .slice(0, 6000);

    const features = points.map((point, index) =>
      makePointFeature(`aurora-${index}`, point.lng, point.lat, {
        layerId: 'aurora',
        sourceId: 'aurora',
        probability: point.probability,
        color: auroraColor(point.probability),
      }),
    );

    const maxProbability = points.reduce((acc, point) => Math.max(acc, point.probability), 0);

    return {
      source: 'NOAA SWPC Ovation',
      timestamp: nowIso(),
      data: {
        points,
      },
      geoFeatures: ensureFeatureCollection(features),
      alerts: [],
      metrics: [
        {
          id: 'aurora-max-probability',
          label: 'Max Aurora Probability',
          value: Number(maxProbability.toFixed(1)),
          unit: '%',
        },
        {
          id: 'aurora-active-cells',
          label: 'Active Cells',
          value: points.filter((point) => point.probability >= 30).length,
        },
      ],
    };
  },
};

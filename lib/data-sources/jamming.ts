import { cellToLatLng, latLngToCell } from 'h3-js';

import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert, makePointFeature } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface OpenSkyResponse {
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

interface CellStats {
  good: number;
  bad: number;
}

export const jammingSource: DataSource = {
  id: 'jamming',
  name: 'GPS Jamming Detection',
  category: 'transport',
  pollInterval: 5 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const response = await fetchJson<OpenSkyResponse>(
      'https://opensky-network.org/api/states/all?lamin=20&lomin=20&lamax=60&lomax=70',
      undefined,
      20_000,
    );

    const cells = new Map<string, CellStats>();

    for (const state of response.states ?? []) {
      const lat = toNumber(state[6], Number.NaN);
      const lng = toNumber(state[5], Number.NaN);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const altitude = toNumber(state[13], toNumber(state[7], 0));
      const velocity = toNumber(state[9], 0);

      const cell = latLngToCell(lat, lng, 6);
      const current = cells.get(cell) ?? { good: 0, bad: 0 };

      const poorSignal = altitude < 2000 && velocity > 180;
      if (poorSignal) {
        current.bad += 1;
      } else {
        current.good += 1;
      }

      cells.set(cell, current);
    }

    const features = [...cells.entries()].map(([cell, stats]) => {
      const [lat, lng] = cellToLatLng(cell);
      const ratio = stats.bad / Math.max(1, stats.good + stats.bad);
      const classification = ratio > 0.1 ? 'red' : ratio > 0.02 ? 'yellow' : 'green';

      return makePointFeature(`jamming-${cell}`, lng, lat, {
        layerId: 'jamming',
        sourceId: 'jamming',
        cell,
        good: stats.good,
        bad: stats.bad,
        badRatio: ratio,
        classification,
        color: classification === 'red' ? '#ef4444' : classification === 'yellow' ? '#f59e0b' : '#22c55e',
      });
    });

    const redCells = features.filter((feature) => feature.properties?.classification === 'red').length;

    const alerts = redCells
      ? [
          makeAlert({
            id: 'jamming-red-cells',
            severity: redCells >= 5 ? 'high' : 'medium',
            title: 'GPS interference hotspots',
            description: `${redCells} red jamming cells detected in monitored airspace.`,
            source: 'Jamming Model',
          }),
        ]
      : [];

    return {
      source: 'Jamming Model',
      timestamp: nowIso(),
      data: {
        cells: cells.size,
        redCells,
      },
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'jamming-red-cells',
          label: 'Red Cells',
          value: redCells,
        },
        {
          id: 'jamming-monitored-cells',
          label: 'Monitored Cells',
          value: cells.size,
        },
      ],
    };
  },
};

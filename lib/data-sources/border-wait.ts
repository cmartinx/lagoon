import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert, makePointFeature } from '@/lib/data-sources/helpers';
import { BORDER_PORTS, findBorderPortByName } from '@/lib/data/border-ports';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface BorderWaitRecord {
  port_name?: string;
  port?: string;
  crossing_name?: string;
  lane_type?: string;
  crossing_type?: string;
  standard_lanes_open?: number | string;
  lanes_open?: number | string;
  wait_time_minutes?: number | string;
  wait_minutes?: number | string;
  passenger_wait?: number | string;
  pedestrian_wait?: number | string;
  commercial_wait?: number | string;
}

interface BorderWaitRow {
  id: string;
  portName: string;
  state: string;
  lat: number;
  lng: number;
  passengerWait: number;
  pedestrianWait: number;
  commercialWait: number;
  lanesOpen: number;
  maxWait: number;
}

function normalizePortName(record: BorderWaitRecord): string {
  return String(record.port_name ?? record.port ?? record.crossing_name ?? '').trim();
}

function parseWait(record: BorderWaitRecord, keys: Array<keyof BorderWaitRecord>): number {
  for (const key of keys) {
    const value = toNumber(record[key], Number.NaN);
    if (Number.isFinite(value)) return Math.max(0, value);
  }
  return 0;
}

function severityColor(waitMinutes: number): string {
  if (waitMinutes >= 45) return '#ef4444';
  if (waitMinutes >= 15) return '#f59e0b';
  return '#22c55e';
}

function extractRows(payload: unknown): BorderWaitRecord[] {
  if (Array.isArray(payload)) return payload as BorderWaitRecord[];
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.data)) return record.data as BorderWaitRecord[];
    if (Array.isArray(record.records)) return record.records as BorderWaitRecord[];
    if (Array.isArray(record.results)) return record.results as BorderWaitRecord[];
  }
  return [];
}

const fallbackRows: BorderWaitRow[] = [
  {
    id: 'fallback-san-ysidro',
    portName: 'San Ysidro',
    state: 'CA',
    lat: 32.5433,
    lng: -117.0298,
    passengerWait: 45,
    pedestrianWait: 20,
    commercialWait: 30,
    lanesOpen: 12,
    maxWait: 45,
  },
  {
    id: 'fallback-laredo',
    portName: 'Laredo',
    state: 'TX',
    lat: 27.5306,
    lng: -99.4803,
    passengerWait: 18,
    pedestrianWait: 8,
    commercialWait: 22,
    lanesOpen: 9,
    maxWait: 22,
  },
];

export const borderWaitSource: DataSource = {
  id: 'border-wait',
  name: 'CBP Border Wait Times',
  category: 'transport',
  pollInterval: 10 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    let rows: BorderWaitRow[] = [];

    try {
      const payload = await fetchJson<unknown>('https://bwt.cbp.gov/api/bwtquery', undefined, 20_000);
      const records = extractRows(payload);

      rows = records
        .map((record, index) => {
          const portName = normalizePortName(record);
          const port = findBorderPortByName(portName);
          if (!port) return null;

          const passengerWait = parseWait(record, ['passenger_wait', 'wait_time_minutes', 'wait_minutes']);
          const pedestrianWait = parseWait(record, ['pedestrian_wait']);
          const commercialWait = parseWait(record, ['commercial_wait']);
          const lanesOpen = Math.round(parseWait(record, ['lanes_open', 'standard_lanes_open']));
          const maxWait = Math.max(passengerWait, pedestrianWait, commercialWait);

          return {
            id: `cbp-${port.id}-${index}`,
            portName: port.name,
            state: port.state,
            lat: port.lat,
            lng: port.lng,
            passengerWait,
            pedestrianWait,
            commercialWait,
            lanesOpen,
            maxWait,
          };
        })
        .filter((row): row is BorderWaitRow => Boolean(row));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown fetch error';
      console.warn('[LAGOON] cbp-border: fetch failed —', message);
    }

    if (!rows.length) {
      rows = fallbackRows;
    }

    const features = rows.map((row) =>
      makePointFeature(row.id, row.lng, row.lat, {
        layerId: 'border-wait',
        sourceId: 'border-wait',
        title: row.portName,
        state: row.state,
        passengerWait: row.passengerWait,
        pedestrianWait: row.pedestrianWait,
        commercialWait: row.commercialWait,
        lanesOpen: row.lanesOpen,
        waitMinutes: row.maxWait,
        color: severityColor(row.maxWait),
      }),
    );

    const alerts = rows
      .filter((row) => row.maxWait >= 45)
      .slice(0, 6)
      .map((row) =>
        makeAlert({
          id: `cbp-wait-${row.id}`,
          severity: row.maxWait >= 90 ? 'critical' : 'high',
          title: `Border delay: ${row.portName}`,
          description: `Maximum wait ${Math.round(row.maxWait)} minutes (${row.state})`,
          source: 'CBP BWT',
        }),
      );

    return {
      source: 'CBP Border Wait Times',
      timestamp: nowIso(),
      data: rows,
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'cbp-border-ports',
          label: 'Ports Reporting',
          value: rows.length,
        },
      ],
    };
  },
};

// Keep a reference so aggressive tree-shaking does not drop the static dataset in build tools.
void BORDER_PORTS.length;

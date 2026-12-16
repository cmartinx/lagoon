import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { makeAlert } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso } from '@/lib/utils';

interface FaaAirportStatus {
  iata?: string;
  icao?: string;
  airportName?: string;
  delayStatus?: string;
  reason?: string;
  avgDelay?: string;
  groundStop?: boolean;
  status?: string;
  [key: string]: unknown;
}

export const faaSource: DataSource = {
  id: 'faa',
  name: 'FAA NASSTATUS',
  category: 'transport',
  pollInterval: 5 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const payload = await fetchJson<unknown>(
      'https://nasstatus.faa.gov/api/airport-status-information',
      undefined,
      20_000,
    );

    const airports: FaaAirportStatus[] = Array.isArray(payload)
      ? payload
      : Array.isArray((payload as { data?: unknown[] })?.data)
        ? (((payload as { data?: unknown[] }).data ?? []) as FaaAirportStatus[])
        : [];

    const impacted = airports.filter((airport) => {
      const statusText = `${airport.delayStatus ?? ''} ${airport.status ?? ''}`.toLowerCase();
      return airport.groundStop || statusText.includes('ground stop') || statusText.includes('delay');
    });

    const groundStops = impacted.filter((airport) => {
      const statusText = `${airport.delayStatus ?? ''} ${airport.status ?? ''}`.toLowerCase();
      return airport.groundStop || statusText.includes('ground stop');
    });

    const alerts = groundStops.slice(0, 5).map((airport, idx) =>
      makeAlert({
        id: `faa-ground-stop-${airport.iata ?? airport.icao ?? idx}`,
        severity: 'high',
        title: `Ground stop: ${airport.iata ?? airport.icao ?? 'Unknown'}`,
        description: `${airport.airportName ?? 'Airport'} ${airport.reason ? `(${airport.reason})` : ''}`,
        source: 'FAA NASSTATUS',
      }),
    );

    return {
      source: 'FAA NASSTATUS',
      timestamp: nowIso(),
      data: airports,
      alerts,
      metrics: [
        {
          id: 'faa-impacted-airports',
          label: 'Impacted Airports',
          value: impacted.length,
        },
        {
          id: 'faa-ground-stops',
          label: 'Ground Stops',
          value: groundStops.length,
        },
      ],
    };
  },
};

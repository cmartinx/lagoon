import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { makeAlert } from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

type KpRow = [string, string];

interface SwpcAlert {
  message?: string;
}

export const spaceWeatherSource: DataSource = {
  id: 'space-weather',
  name: 'Space Weather',
  category: 'natural',
  pollInterval: 5 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const [kpData, xrayData, alertsData] = await Promise.allSettled([
      fetchJson<KpRow[]>('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'),
      fetchJson<Array<{ flux?: number; observed_flux?: number; energy?: string; time_tag?: string }>>(
        'https://services.swpc.noaa.gov/json/goes/primary/xrays-7-day.json',
      ),
      fetchJson<SwpcAlert[]>('https://services.swpc.noaa.gov/products/alerts.json'),
    ]);

    const kpRows = kpData.status === 'fulfilled' ? kpData.value : [];
    const kpValue = kpRows.length > 1 ? toNumber(kpRows[kpRows.length - 1]?.[1], 0) : 0;

    const xrayRows = xrayData.status === 'fulfilled' ? xrayData.value : [];
    const xrayPeak = xrayRows.reduce((acc, row) => Math.max(acc, toNumber(row.observed_flux ?? row.flux, 0)), 0);

    const alerts = (alertsData.status === 'fulfilled' ? alertsData.value : [])
      .filter((alert) => String(alert.message ?? '').toLowerCase().includes('warning'))
      .slice(0, 5)
      .map((alert, idx) =>
        makeAlert({
          id: `spacewx-${idx}`,
          severity: kpValue >= 8 ? 'critical' : kpValue >= 7 ? 'high' : 'medium',
          title: 'Space weather advisory',
          description: String(alert.message ?? 'SWPC warning issued'),
          source: 'NOAA SWPC',
        }),
      );

    if (kpValue >= 7) {
      alerts.unshift(
        makeAlert({
          id: 'spacewx-kp-threshold',
          severity: kpValue >= 8 ? 'critical' : 'high',
          title: `Geomagnetic storm Kp ${kpValue.toFixed(1)}`,
          description: 'Elevated geomagnetic storm conditions detected.',
          source: 'NOAA SWPC',
        }),
      );
    }

    return {
      source: 'NOAA SWPC',
      timestamp: nowIso(),
      data: {
        kpValue,
        xrayPeak,
        alerts: alertsData.status === 'fulfilled' ? alertsData.value : [],
      },
      alerts,
      metrics: [
        {
          id: 'spacewx-kp',
          label: 'Kp Index',
          value: Number(kpValue.toFixed(1)),
        },
        {
          id: 'spacewx-xray-peak',
          label: 'X-Ray Peak',
          value: xrayPeak,
        },
      ],
    };
  },
};

'use client';

import { useMemo } from 'react';

import { dedupeFetchJson } from '@/lib/fetch/dedupe-fetch';
import { useDataStore } from '@/lib/store/data-store';

export function useAlerts(pollMs = 15_000) {
  void pollMs;
  const alerts = useDataStore((state) => state.alerts);
  const alertsLastUpdated = useDataStore((state) => state.alertsLastUpdated);
  const setAlerts = useDataStore((state) => state.setAlerts);
  const health = useDataStore((state) => state.sourceHealth.alerts);

  return useMemo(
    () => ({
      alerts,
      loading: alertsLastUpdated === 0,
      error: health?.status === 'down' ? health.error ?? 'Alerts source unavailable' : null,
      refresh: async () => {
        try {
          const payload = await dedupeFetchJson<{ alerts?: typeof alerts }>('alerts-manual', '/api/data/alerts');
          setAlerts(Array.isArray(payload.alerts) ? payload.alerts : []);
        } catch {
          // Keep stale data on manual refresh failure.
        }
      },
    }),
    [alerts, alertsLastUpdated, setAlerts, health?.error, health?.status],
  );
}

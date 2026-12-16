'use client';

import { useMemo } from 'react';

import { useDataStore } from '@/lib/store/data-store';

export function useCanary(pollMs = 60_000) {
  void pollMs;
  const composite = useDataStore((state) => state.canaryComposite);
  const signals = useDataStore((state) => state.canarySignals);
  const history = useDataStore((state) => state.canaryHistory);
  const lastUpdated = useDataStore((state) => state.canaryLastUpdated);
  const health = useDataStore((state) => state.sourceHealth.canary);

  return useMemo(
    () => ({
      data: {
        composite,
        signals,
        history,
      },
      loading: lastUpdated === 0,
      error: health?.status === 'down' ? health.error ?? 'Canary source unavailable' : null,
    }),
    [composite, signals, history, lastUpdated, health?.error, health?.status],
  );
}

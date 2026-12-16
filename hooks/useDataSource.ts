'use client';

import { useMemo } from 'react';

import { dedupeFetchJson } from '@/lib/fetch/dedupe-fetch';
import type { DataSourceResult, SourceHealth } from '@/lib/data-sources/types';
import { useDataStore } from '@/lib/store/data-store';

interface UseDataSourceResult<T = unknown> {
  data: T | null;
  result: DataSourceResult<T> | null;
  status: SourceHealth | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useDataSource<T = unknown>(
  sourceId: string,
  pollMs = 30_000,
): UseDataSourceResult<T> {
  void pollMs;
  const result = useDataStore((state) => state.sourceData[sourceId] as DataSourceResult<T> | null);
  const setSourceData = useDataStore((state) => state.setSourceData);
  const status = useDataStore((state) => state.statusSources.find((source) => source.id === sourceId) ?? null);
  const sourceRuntime = useDataStore((state) => state.sourceHealth[sourceId]);

  return useMemo(
    () => ({
      data: (result?.data as T | null) ?? null,
      result,
      status,
      loading: result === null,
      error: sourceRuntime?.status === 'down' ? sourceRuntime.error ?? 'Source unavailable' : null,
      refresh: async () => {
        try {
          const payload = await dedupeFetchJson<{ result?: DataSourceResult | null }>(
            `source-manual:${sourceId}`,
            `/api/data/${sourceId}`,
          );
          setSourceData(sourceId, payload.result ?? null);
        } catch {
          // Keep stale data on refresh failure.
        }
      },
    }),
    [result, sourceId, setSourceData, status, sourceRuntime?.error, sourceRuntime?.status],
  );
}

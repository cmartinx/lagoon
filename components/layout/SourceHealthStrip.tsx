'use client';

import { useMemo } from 'react';

import { useDataStore } from '@/lib/store/data-store';
import { formatRelativeMinutes } from '@/lib/utils';

const FOCUS_SOURCE_IDS = [
  'usgs-earthquakes',
  'weather-alerts',
  'acled',
  'nasa-firms',
  'cameras',
  'gdelt',
] as const;

const SOURCE_LABELS: Record<string, string> = {
  'usgs-earthquakes': 'USGS',
  'weather-alerts': 'NWS',
  acled: 'ACLED',
  'nasa-firms': 'FIRMS',
  cameras: 'CAMS',
  gdelt: 'GDELT',
};

type DisplayStatus = 'healthy' | 'degraded' | 'stale' | 'down';

function mapSourceStatus(status?: string): DisplayStatus {
  if (status === 'fresh') return 'healthy';
  if (status === 'stale') return 'stale';
  if (status === 'error') return 'down';
  if (status === 'disabled') return 'degraded';
  return 'degraded';
}

export function SourceHealthStrip() {
  const statusSources = useDataStore((state) => state.statusSources);
  const runtimeHealth = useDataStore((state) => state.sourceHealth);

  const items = useMemo(() => {
    const statusById = new Map(statusSources.map((source) => [source.id, source]));

    const selected = FOCUS_SOURCE_IDS.flatMap((id) => {
      const source = statusById.get(id);
      return source ? [source] : [];
    });
    const fallback = statusSources.slice(0, 6);
    const sources = selected.length > 0 ? selected : fallback;

    return sources.map((source) => {
      const runtime = runtimeHealth[source.id];
      let status: DisplayStatus = mapSourceStatus(source.status);

      if (runtime?.status === 'down') {
        status = 'down';
      } else if (runtime?.status === 'degraded') {
        status = 'degraded';
      }

      const runtimeIso = runtime?.lastUpdated ? new Date(runtime.lastUpdated).toISOString() : null;
      const lastUpdateIso = runtimeIso ?? source.lastFetch ?? null;
      const relative = formatRelativeMinutes(lastUpdateIso);
      const title = `${source.name}: ${status} · ${relative}`;

      return {
        id: source.id,
        label: SOURCE_LABELS[source.id] ?? source.name.slice(0, 6).toUpperCase(),
        status,
        title,
      };
    });
  }, [runtimeHealth, statusSources]);

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="source-health-strip" aria-label="Source health">
      <span className="source-health-label">SRC</span>
      {items.map((item) => (
        <span key={item.id} className="source-health-item" title={item.title}>
          <span className={`source-health-dot ${item.status}`} />
          <span>{item.label}</span>
        </span>
      ))}
    </div>
  );
}

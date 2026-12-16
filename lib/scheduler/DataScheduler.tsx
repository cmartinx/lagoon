'use client';

import { useEffect, useRef } from 'react';

import type { Alert, DataSourceResult, SourceHealth } from '@/lib/data-sources/types';
import { dedupeFetchJson } from '@/lib/fetch/dedupe-fetch';
import type { CanaryCompositeState, CanarySignalState } from '@/lib/store/data-store';
import { useDataStore } from '@/lib/store/data-store';

type Priority = 'critical' | 'high' | 'normal' | 'low';

interface ScheduledJob {
  sourceId: string;
  key: string;
  url: string;
  intervalMs: number;
  priority: Priority;
  nextRun: number;
  running: boolean;
  consecutiveFailures: number;
  onData: (payload: unknown) => void;
}

interface AlertsPayload {
  alerts?: Alert[];
}

interface CanaryPayload {
  composite?: CanaryCompositeState;
  signals?: CanarySignalState[];
  history?: Array<{ timestamp: string; score: number; status: 'green' | 'yellow' | 'orange' | 'red' }>;
}

interface RadarPayload {
  host?: string;
  generated?: number;
  radar?: {
    past?: Array<{ time: number; path: string }>;
    nowcast?: Array<{ time: number; path: string }>;
  };
}

interface StatusPayload {
  sources?: SourceHealth[];
}

interface BriefPayload {
  timestamp?: string;
  brief?: string;
  cached?: boolean;
}

interface SourcePayload {
  result?: DataSourceResult | null;
}

const PRIORITY_ORDER: Record<Priority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
  low: 3,
};

const MAX_CONCURRENT = 4;

function jitter(maxMs: number): number {
  return Math.floor(Math.random() * maxMs);
}

function backoff(intervalMs: number, failures: number): number {
  if (failures <= 0) return intervalMs;
  return Math.min(intervalMs * 2 ** failures, 10 * 60_000);
}

function asFeatureCollection(payload: unknown): GeoJSON.FeatureCollection {
  if (
    payload &&
    typeof payload === 'object' &&
    (payload as { type?: string }).type === 'FeatureCollection' &&
    Array.isArray((payload as { features?: unknown[] }).features)
  ) {
    return payload as GeoJSON.FeatureCollection;
  }
  return { type: 'FeatureCollection', features: [] };
}

export function DataScheduler() {
  const jobsRef = useRef<ScheduledJob[]>([]);
  const activeCountRef = useRef(0);

  useEffect(() => {
    const now = Date.now();

    jobsRef.current = [
      {
        sourceId: 'alerts',
        key: 'alerts',
        url: '/api/data/alerts',
        intervalMs: 12_000,
        priority: 'critical',
        nextRun: now,
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          const parsed = payload as AlertsPayload;
          useDataStore.getState().setAlerts(Array.isArray(parsed.alerts) ? parsed.alerts : []);
        },
      },
      {
        sourceId: 'canary',
        key: 'canary',
        url: '/api/canary',
        intervalMs: 30_000,
        priority: 'critical',
        nextRun: now + jitter(500),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          const parsed = payload as CanaryPayload;
          useDataStore.getState().setCanary({
            composite: parsed.composite ?? useDataStore.getState().canaryComposite,
            signals: Array.isArray(parsed.signals) ? parsed.signals : [],
            history: Array.isArray(parsed.history) ? parsed.history : [],
          });
        },
      },
      {
        sourceId: 'map-geo',
        key: 'map-geo',
        url: '/api/data/geo?category=all',
        intervalMs: 20_000,
        priority: 'critical',
        nextRun: now + jitter(800),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setMapGeo(asFeatureCollection(payload));
        },
      },
      {
        sourceId: 'usgs-earthquakes',
        key: 'usgs-earthquakes',
        url: '/api/data/usgs-earthquakes',
        intervalMs: 120_000,
        priority: 'critical',
        nextRun: now + jitter(900),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setSourceData('usgs-earthquakes', (payload as SourcePayload).result ?? null);
        },
      },
      {
        sourceId: 'acled',
        key: 'acled',
        url: '/api/data/acled',
        intervalMs: 8 * 60_000,
        priority: 'high',
        nextRun: now + jitter(1400),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setSourceData('acled', (payload as SourcePayload).result ?? null);
        },
      },
      {
        sourceId: 'gdelt',
        key: 'gdelt',
        url: '/api/data/gdelt',
        intervalMs: 5 * 60_000,
        priority: 'high',
        nextRun: now + jitter(1200),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setSourceData('gdelt', (payload as SourcePayload).result ?? null);
        },
      },
      {
        sourceId: 'rss-feeds',
        key: 'rss-feeds',
        url: '/api/data/rss-feeds',
        intervalMs: 5 * 60_000,
        priority: 'normal',
        nextRun: now + jitter(1500),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setSourceData('rss-feeds', (payload as SourcePayload).result ?? null);
        },
      },
      {
        sourceId: 'space-weather',
        key: 'space-weather',
        url: '/api/data/space-weather',
        intervalMs: 5 * 60_000,
        priority: 'high',
        nextRun: now + jitter(1300),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setSourceData('space-weather', (payload as SourcePayload).result ?? null);
        },
      },
      {
        sourceId: 'opensky',
        key: 'opensky',
        url: '/api/data/opensky',
        intervalMs: 35_000,
        priority: 'high',
        nextRun: now + jitter(1000),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setSourceData('opensky', (payload as SourcePayload).result ?? null);
        },
      },
      {
        sourceId: 'radar',
        key: 'radar',
        url: '/api/radar',
        intervalMs: 5 * 60_000,
        priority: 'high',
        nextRun: now + jitter(1500),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          const parsed = payload as RadarPayload;
          const host = parsed.host ?? 'https://tilecache.rainviewer.com';
          const past = Array.isArray(parsed.radar?.past) ? parsed.radar?.past : [];
          const nowcast = Array.isArray(parsed.radar?.nowcast) ? parsed.radar?.nowcast : [];
          useDataStore.getState().setRadar({
            host,
            generated: parsed.generated,
            frames: [...past, ...nowcast].slice(-16),
          });
        },
      },
      {
        sourceId: 'aqi',
        key: 'aqi',
        url: '/api/air-quality?summary=true',
        intervalMs: 15 * 60_000,
        priority: 'normal',
        nextRun: now + jitter(2000),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setAqiGeo(asFeatureCollection(payload));
        },
      },
      {
        sourceId: 'radiation',
        key: 'radiation',
        url: '/api/radiation?summary=true',
        intervalMs: 30 * 60_000,
        priority: 'low',
        nextRun: now + jitter(2500),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setRadiationGeo(asFeatureCollection(payload));
        },
      },
      {
        sourceId: 'scanners',
        key: 'scanners',
        url: '/api/scanner?summary=true',
        intervalMs: 60_000,
        priority: 'normal',
        nextRun: now + jitter(1200),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setScannerGeo(asFeatureCollection(payload));
        },
      },
      {
        sourceId: 'flood',
        key: 'flood',
        url: '/api/water-gauges?summary=true',
        intervalMs: 15 * 60_000,
        priority: 'normal',
        nextRun: now + jitter(1800),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setFloodGeo(asFeatureCollection(payload));
        },
      },
      {
        sourceId: 'power',
        key: 'power',
        url: '/api/power-outages?summary=true',
        intervalMs: 10 * 60_000,
        priority: 'normal',
        nextRun: now + jitter(1800),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setPowerGeo(asFeatureCollection(payload));
        },
      },
      {
        sourceId: 'dot-cameras',
        key: 'camera-catalog',
        url: '/api/cameras/catalog?summary=true',
        intervalMs: 6 * 60 * 60_000,
        priority: 'low',
        nextRun: now + jitter(2200),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          useDataStore.getState().setDotCameraGeo(asFeatureCollection(payload));
        },
      },
      {
        sourceId: 'status',
        key: 'status',
        url: '/api/status',
        intervalMs: 15_000,
        priority: 'high',
        nextRun: now + jitter(600),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          const parsed = payload as StatusPayload;
          useDataStore.getState().setStatusSources(Array.isArray(parsed.sources) ? parsed.sources : []);
        },
      },
      {
        sourceId: 'brief',
        key: 'brief',
        url: '/api/brief',
        intervalMs: 5 * 60_000,
        priority: 'normal',
        nextRun: now + jitter(1000),
        running: false,
        consecutiveFailures: 0,
        onData: (payload) => {
          const parsed = payload as BriefPayload;
          if (typeof parsed.timestamp !== 'string' || typeof parsed.brief !== 'string') {
            useDataStore.getState().setAiBrief(null);
            return;
          }

          useDataStore.getState().setAiBrief({
            timestamp: parsed.timestamp,
            brief: parsed.brief,
            cached: Boolean(parsed.cached),
          });
        },
      },
    ];

    const tick = window.setInterval(() => {
      const nowTick = Date.now();
      const hidden = document.hidden;
      const dueJobs = jobsRef.current
        .filter((job) => !job.running && nowTick >= job.nextRun)
        .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);

      for (const job of dueJobs) {
        if (activeCountRef.current >= MAX_CONCURRENT) break;

        if (hidden && job.priority !== 'critical') {
          job.nextRun = nowTick + 30_000;
          continue;
        }

        job.running = true;
        activeCountRef.current += 1;

        dedupeFetchJson<unknown>(job.key, job.url)
          .then((payload) => {
            job.consecutiveFailures = 0;
            job.onData(payload);
            useDataStore.getState().updateSourceHealth(job.sourceId, {
              status: 'healthy',
              lastUpdated: Date.now(),
            });
          })
          .catch((error) => {
            job.consecutiveFailures += 1;
            useDataStore.getState().updateSourceHealth(job.sourceId, {
              status: job.consecutiveFailures >= 3 ? 'down' : 'degraded',
              lastUpdated: Date.now(),
              error: error instanceof Error ? error.message : 'Unknown fetch error',
            });
          })
          .finally(() => {
            job.running = false;
            activeCountRef.current -= 1;
            job.nextRun = Date.now() + backoff(job.intervalMs, job.consecutiveFailures);
          });
      }
    }, 1000);

    return () => {
      clearInterval(tick);
    };
  }, []);

  return null;
}

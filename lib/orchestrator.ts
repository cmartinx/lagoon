import { aggregateAlerts } from '@/lib/alerts';
import { defaultSources } from '@/lib/data-sources';
import bases from '@/lib/infrastructure/military-bases.json';
import cables from '@/lib/infrastructure/undersea-cables.json';
import nuclear from '@/lib/infrastructure/nuclear-facilities.json';
import pipelines from '@/lib/infrastructure/pipelines.json';
import type {
  CachedSourceState,
  DataSource,
  DataSourceResult,
  SourceHealth,
  SourceStatus,
} from '@/lib/data-sources/types';
import { ageInMs, nowIso } from '@/lib/utils';

function withLayerId(
  collection: GeoJSON.FeatureCollection,
  layerId: string,
  sourceId: string,
): GeoJSON.Feature[] {
  return collection.features.map((feature) => ({
    ...feature,
    properties: {
      ...(feature.properties ?? {}),
      layerId,
      sourceId,
    },
  }));
}

class DataOrchestrator {
  private sources = new Map<string, DataSource>();
  private state = new Map<string, CachedSourceState>();
  private inFlight = new Map<string, Promise<DataSourceResult | null>>();

  register(source: DataSource): void {
    this.sources.set(source.id, source);
    if (!this.state.has(source.id)) {
      this.state.set(source.id, {
        result: null,
        expiresAt: 0,
        fetchedAt: 0,
        status: source.status,
      });
    }
  }

  registerDefaults(): void {
    defaultSources.forEach((source) => this.register(source));
  }

  async fetchSource(sourceId: string, force = false): Promise<DataSourceResult | null> {
    const source = this.sources.get(sourceId);
    if (!source) {
      return null;
    }

    const state = this.state.get(sourceId);
    if (!force && state && Date.now() < state.expiresAt && state.result) {
      return state.result;
    }

    // Share one upstream request between concurrent callers instead of hitting the source once per request.
    const pending = this.inFlight.get(sourceId);
    if (pending) {
      return pending;
    }

    const run = this.runFetch(source, sourceId).finally(() => {
      this.inFlight.delete(sourceId);
    });
    this.inFlight.set(sourceId, run);
    return run;
  }

  private async runFetch(source: DataSource, sourceId: string): Promise<DataSourceResult | null> {
    try {
      const result = await source.fetch();
      const timestamp = result.timestamp ?? nowIso();
      source.lastFetch = timestamp;
      source.status = 'fresh';

      this.state.set(sourceId, {
        result: {
          ...result,
          timestamp,
        },
        fetchedAt: Date.now(),
        expiresAt: Date.now() + source.pollInterval,
        status: 'fresh',
      });

      // Hand the fresh result to the research recorder. It must never be able to break a data fetch,
      // so it runs detached and swallows its own errors.
      void import('@/lib/research/recorder')
        .then(({ recordSourceResult }) => recordSourceResult(sourceId, result.geoFeatures?.features))
        .catch((recordError) => {
          console.warn('[LAGOON] recorder:', recordError instanceof Error ? recordError.message : recordError);
        });

      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown fetch error';
      const previous = this.state.get(sourceId);
      const fallbackStatus: SourceStatus = previous?.result ? 'stale' : 'error';

      source.status = fallbackStatus;

      this.state.set(sourceId, {
        result: previous?.result ?? null,
        fetchedAt: previous?.fetchedAt ?? 0,
        expiresAt: Date.now() + Math.max(source.pollInterval / 2, 30_000),
        status: fallbackStatus,
        error: message,
      });

      return previous?.result ?? null;
    }
  }

  async ensureFresh(sourceId?: string): Promise<void> {
    if (sourceId) {
      await this.fetchSource(sourceId);
      return;
    }

    await Promise.allSettled(
      [...this.sources.values()].map((source) => {
        const existing = this.state.get(source.id);
        const stale = !existing?.result || ageInMs(existing.result.timestamp) > source.pollInterval;
        if (stale) {
          return this.fetchSource(source.id);
        }
        return Promise.resolve(existing.result);
      }),
    );
  }

  getSourceIds(): string[] {
    return [...this.sources.keys()];
  }

  getData(sourceId: string): DataSourceResult | null {
    return this.state.get(sourceId)?.result ?? null;
  }

  getAllData(): Record<string, DataSourceResult | null> {
    const output: Record<string, DataSourceResult | null> = {};
    for (const sourceId of this.sources.keys()) {
      output[sourceId] = this.getData(sourceId);
    }
    return output;
  }

  getStatus(): SourceHealth[] {
    return [...this.sources.values()].map((source) => {
      const snapshot = this.state.get(source.id);
      const timestamp = snapshot?.result?.timestamp ?? source.lastFetch;
      const age = ageInMs(timestamp);
      const staleThreshold = source.pollInterval * 2;

      let status: SourceStatus = snapshot?.status ?? source.status;
      if (status === 'fresh' && age > staleThreshold) {
        status = 'stale';
      }

      return {
        id: source.id,
        name: source.name,
        category: source.category,
        pollInterval: source.pollInterval,
        status,
        lastFetch: timestamp,
        lastError: snapshot?.error,
        nextPollAt:
          snapshot?.fetchedAt && Number.isFinite(snapshot.fetchedAt)
            ? new Date(snapshot.fetchedAt + source.pollInterval).toISOString()
            : undefined,
      };
    });
  }

  getAlerts() {
    return aggregateAlerts([...this.sources.keys()].map((sourceId) => this.getData(sourceId)));
  }

  getGeoFeatures(): GeoJSON.FeatureCollection {
    const dynamicFeatures = [...this.sources.keys()].flatMap(
      (sourceId) => this.getData(sourceId)?.geoFeatures?.features ?? [],
    );
    const staticFeatures = [
      ...withLayerId(bases as GeoJSON.FeatureCollection, 'bases', 'military-bases'),
      ...withLayerId(cables as GeoJSON.FeatureCollection, 'cables', 'undersea-cables'),
      ...withLayerId(nuclear as GeoJSON.FeatureCollection, 'nuclear', 'nuclear-facilities'),
      ...withLayerId(pipelines as GeoJSON.FeatureCollection, 'pipelines', 'pipelines'),
    ];

    return {
      type: 'FeatureCollection',
      features: [...dynamicFeatures, ...staticFeatures],
    };
  }

  getMapLayers(category?: string): GeoJSON.FeatureCollection {
    const merged = this.getGeoFeatures();
    if (!category || category === 'all') {
      return merged;
    }

    return {
      type: 'FeatureCollection',
      features: merged.features.filter((feature) => {
        return String(feature.properties?.layerId ?? '').includes(category);
      }),
    };
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __lagoonOrchestrator: DataOrchestrator | undefined;
}

export function getOrchestrator(): DataOrchestrator {
  if (!global.__lagoonOrchestrator) {
    const orchestrator = new DataOrchestrator();
    orchestrator.registerDefaults();
    global.__lagoonOrchestrator = orchestrator;
  }

  return global.__lagoonOrchestrator;
}

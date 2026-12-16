import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { ensureFeatureCollection, makeAlert, makePointFeature } from '@/lib/data-sources/helpers';
import { getCountryCentroidByCode } from '@/lib/data/country-centroids';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface OutageSignal {
  code: string;
  country: string;
  latest: number;
  baseline: number;
  dropPercent: number;
  startedAt?: string;
  samples: number;
}

const IODA_COUNTRIES = ['US', 'CN', 'RU', 'IR', 'UA', 'SY', 'MM', 'SD', 'ET', 'PK', 'IN', 'BR', 'TR', 'EG', 'NG'];

interface CloudflareOutageResponse {
  result?: {
    annotations?: Array<{
      id?: string;
      countryCode?: string;
      description?: string;
      startedAt?: string;
      name?: string;
    }>;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function pushIfFinite(target: number[], value: unknown) {
  const parsed = toNumber(value, Number.NaN);
  if (Number.isFinite(parsed)) target.push(parsed);
}

function collectSeriesValues(input: unknown, out: number[]) {
  if (Array.isArray(input)) {
    for (const item of input) {
      if (Array.isArray(item) && item.length >= 2) {
        pushIfFinite(out, item[item.length - 1]);
      } else if (isRecord(item)) {
        if ('value' in item) pushIfFinite(out, item.value);
        if ('signal' in item) pushIfFinite(out, item.signal);
        if ('score' in item) pushIfFinite(out, item.score);
        if ('mean' in item) pushIfFinite(out, item.mean);
      } else {
        pushIfFinite(out, item);
      }
    }
    return;
  }

  if (!isRecord(input)) return;

  for (const [key, value] of Object.entries(input)) {
    if (key.toLowerCase().includes('time')) continue;
    if (Array.isArray(value) || isRecord(value)) {
      collectSeriesValues(value, out);
    } else {
      pushIfFinite(out, value);
    }
  }
}

function extractStartedAt(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined;
  const keys = ['from', 'start', 'startedAt', 'since', 'startTime', 'firstObserved'];
  for (const key of keys) {
    const raw = input[key];
    if (typeof raw !== 'string') continue;
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return undefined;
}

async function fetchIodaCountrySignal(code: string): Promise<OutageSignal | null> {
  const centroid = getCountryCentroidByCode(code);
  if (!centroid) return null;

  const endpoint = `https://ioda.inetintelligence.org/api/v2/signals/raw/country/${code}?from=-24h&until=now`;
  const payload = await fetchJson<unknown>(endpoint, undefined, 20_000);

  const samples: number[] = [];
  collectSeriesValues(payload, samples);

  const clean = samples.filter((value) => Number.isFinite(value) && value > 0);
  if (clean.length < 6) {
    return null;
  }

  const latest = clean[clean.length - 1];
  const baselineSlice = clean.slice(0, Math.max(1, clean.length - 6));
  const baseline = baselineSlice.reduce((acc, value) => acc + value, 0) / baselineSlice.length;
  if (!Number.isFinite(baseline) || baseline <= 0) return null;

  const dropPercent = ((baseline - latest) / baseline) * 100;

  return {
    code,
    country: centroid.country,
    latest,
    baseline,
    dropPercent,
    startedAt: extractStartedAt(payload),
    samples: clean.length,
  };
}

async function fallbackCloudflareOutages(): Promise<OutageSignal[]> {
  const payload = await fetchJson<CloudflareOutageResponse>(
    'https://radar.cloudflare.com/api/v1/annotations/outages?dateRange=1d',
    undefined,
    20_000,
  );

  const annotations = payload.result?.annotations ?? [];

  return annotations
    .map((item) => {
      const centroid = getCountryCentroidByCode(item.countryCode ?? '');
      if (!centroid) return null;
      return {
        code: centroid.code,
        country: centroid.country,
        latest: 0,
        baseline: 100,
        dropPercent: 30,
        startedAt: item.startedAt,
        samples: 0,
      } as OutageSignal;
    })
    .filter((entry): entry is OutageSignal => Boolean(entry));
}

export const internetOutagesSource: DataSource = {
  id: 'internet-outages',
  name: 'IODA Internet Outages',
  category: 'infrastructure',
  pollInterval: 10 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const settled = await Promise.allSettled(IODA_COUNTRIES.map((code) => fetchIodaCountrySignal(code)));

    const parsed: OutageSignal[] = [];

    for (const result of settled) {
      if (result.status !== 'fulfilled' || !result.value) continue;
      parsed.push(result.value);
    }

    const activeOutages = parsed.filter((entry) => entry.dropPercent >= 25);
    let usedFallback = false;

    if (!activeOutages.length) {
      try {
        const fallback = await fallbackCloudflareOutages();
        if (fallback.length) {
          activeOutages.push(...fallback);
          usedFallback = true;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown fetch error';
        console.warn('[LAGOON] internet-outages: fallback fetch failed —', message);
      }
    }

    const features = activeOutages.map((entry, index) => {
      const centroid = getCountryCentroidByCode(entry.code);
      return makePointFeature(`ioda-${entry.code}-${index}`, centroid?.lng ?? 0, centroid?.lat ?? 0, {
        layerId: 'internet-outages',
        sourceId: 'internet-outages',
        title: 'Internet outage detected',
        country: entry.country,
        countryCode: entry.code,
        dropPercent: Number(entry.dropPercent.toFixed(1)),
        baseline: Number(entry.baseline.toFixed(2)),
        latest: Number(entry.latest.toFixed(2)),
        startedAt: entry.startedAt ?? nowIso(),
        color: '#ef4444',
      });
    });

    const alerts = activeOutages.slice(0, 10).map((entry) =>
      makeAlert({
        id: `ioda-${entry.code}`,
        severity: entry.dropPercent >= 50 ? 'critical' : 'high',
        title: 'Internet outage detected',
        description: `${entry.country} — ${Math.round(entry.dropPercent)}% connectivity drop`,
        source: usedFallback ? 'Cloudflare Radar' : 'IODA',
        timestamp: entry.startedAt ?? nowIso(),
      }),
    );

    return {
      source: usedFallback ? 'Cloudflare Radar (fallback)' : 'IODA',
      timestamp: nowIso(),
      data: activeOutages,
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'internet-outage-countries',
          label: 'Active Outages',
          value: activeOutages.length,
        },
      ],
    };
  },
};

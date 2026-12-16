import { NextRequest } from 'next/server';

import { boundingBoxFromPoint, inBoundingBox } from '@/lib/geo';
import { TTLCache } from '@/lib/cache';
import { fetchJson, toNumber } from '@/lib/utils';

export const runtime = 'nodejs';

interface UsgsSeries {
  sourceInfo?: {
    siteName?: string;
    siteCode?: Array<{ value?: string }>;
    geoLocation?: {
      geogLocation?: {
        latitude?: number;
        longitude?: number;
      };
    };
  };
  variable?: {
    variableCode?: Array<{ value?: string }>;
    variableName?: string;
  };
  values?: Array<{
    value?: Array<{ value?: string; dateTime?: string }>;
  }>;
}

interface UsgsResponse {
  value?: {
    timeSeries?: UsgsSeries[];
  };
}

const cache = new TTLCache<UsgsSeries[]>();

function floodStatus(gageFt: number) {
  if (gageFt >= 30) return 'major';
  if (gageFt >= 20) return 'minor';
  if (gageFt >= 12) return 'watch';
  return 'normal';
}

function floodColor(status: string) {
  if (status === 'major') return '#dc2626';
  if (status === 'minor') return '#f97316';
  if (status === 'watch') return '#facc15';
  return '#22c55e';
}

function parseSeries(seriesList: UsgsSeries[]) {
  const bySite = new Map<string, {
    id: string;
    name: string;
    lat: number;
    lng: number;
    gageFt: number;
    dischargeCfs: number;
    timestamp?: string;
  }>();

  for (const series of seriesList) {
    const siteId = String(series.sourceInfo?.siteCode?.[0]?.value ?? 'unknown');
    const lat = toNumber(series.sourceInfo?.geoLocation?.geogLocation?.latitude, Number.NaN);
    const lng = toNumber(series.sourceInfo?.geoLocation?.geogLocation?.longitude, Number.NaN);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const value = toNumber(series.values?.[0]?.value?.[0]?.value, 0);
    const code = String(series.variable?.variableCode?.[0]?.value ?? '');

    if (!bySite.has(siteId)) {
      bySite.set(siteId, {
        id: siteId,
        name: String(series.sourceInfo?.siteName ?? 'USGS Gauge'),
        lat,
        lng,
        gageFt: 0,
        dischargeCfs: 0,
        timestamp: series.values?.[0]?.value?.[0]?.dateTime,
      });
    }

    const entry = bySite.get(siteId);
    if (!entry) continue;

    if (code === '00065') {
      entry.gageFt = value;
    }

    if (code === '00060') {
      entry.dischargeCfs = value;
    }

    entry.timestamp = series.values?.[0]?.value?.[0]?.dateTime ?? entry.timestamp;
  }

  return [...bySite.values()];
}

function toFeatureCollection(items: ReturnType<typeof parseSeries>) {
  return {
    type: 'FeatureCollection',
    features: items.map((item) => {
      const status = floodStatus(item.gageFt);
      return {
        type: 'Feature' as const,
        id: `gauge-${item.id}`,
        geometry: {
          type: 'Point' as const,
          coordinates: [item.lng, item.lat],
        },
        properties: {
          layerId: 'flood',
          sourceId: 'usgs-water',
          title: item.name,
          gageFt: item.gageFt,
          dischargeCfs: item.dischargeCfs,
          status,
          color: floodColor(status),
          timestamp: item.timestamp,
        },
      };
    }),
  };
}

async function fetchGaugesGlobalUs() {
  const cached = cache.get('us-gauges');
  if (cached) return cached;

  const payload = await fetchJson<UsgsResponse>(
    'https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=-125,24,-66,49&parameterCd=00065,00060&siteStatus=active',
    undefined,
    20_000,
  );

  const timeSeries = payload.value?.timeSeries ?? [];
  cache.set('us-gauges', timeSeries, 15 * 60_000);
  return timeSeries;
}

export async function GET(request: NextRequest) {
  const lat = toNumber(request.nextUrl.searchParams.get('lat'), Number.NaN);
  const lng = toNumber(request.nextUrl.searchParams.get('lng'), Number.NaN);
  const radius = toNumber(request.nextUrl.searchParams.get('radius'), 120);
  const summary = request.nextUrl.searchParams.get('summary') === 'true';

  let series = await fetchGaugesGlobalUs().catch((error: unknown) => {
    // Upstream down: serve an empty layer instead of a 500 that breaks the dashboard request.
    console.error('[LAGOON] water-gauges: upstream failed —', error instanceof Error ? error.message : error);
    return [];
  });
  let items = parseSeries(series);

  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    const bbox = boundingBoxFromPoint(lat, lng, radius);
    items = items.filter((item) => inBoundingBox({ lat: item.lat, lng: item.lng }, bbox));
  }

  if (summary) {
    return Response.json(toFeatureCollection(items), {
      headers: {
        'Cache-Control': 'public, max-age=120, stale-while-revalidate=240',
      },
    });
  }

  return Response.json({
    timestamp: new Date().toISOString(),
    gauges: items,
    metrics: {
      major: items.filter((item) => floodStatus(item.gageFt) === 'major').length,
      minor: items.filter((item) => floodStatus(item.gageFt) === 'minor').length,
    },
  });
}

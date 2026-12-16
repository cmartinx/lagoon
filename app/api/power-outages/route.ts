import { NextRequest } from 'next/server';

import { boundingBoxFromPoint, inBoundingBox } from '@/lib/geo';
import { TTLCache } from '@/lib/cache';
import { fetchJson, toNumber } from '@/lib/utils';

export const runtime = 'nodejs';

interface OdinRecord {
  fips?: string;
  county?: string;
  state?: string;
  utility?: string;
  customers_tracked?: number | string;
  customers_out?: number | string;
  geo_point?: { lat?: number; lon?: number };
  geo_point_2d?: { lat?: number; lon?: number };
  latitude?: number;
  longitude?: number;
  recorded_date_time?: string;
}

interface OdinResponse {
  results?: OdinRecord[];
}

const cache = new TTLCache<OdinRecord[]>();

function outagePercent(record: OdinRecord) {
  const tracked = toNumber(record.customers_tracked, 0);
  const out = toNumber(record.customers_out, 0);
  if (!tracked) return 0;
  return (out / tracked) * 100;
}

function statusForPercent(percent: number) {
  if (percent >= 20) return 'severe';
  if (percent >= 5) return 'high';
  if (percent >= 1) return 'moderate';
  if (percent >= 0.1) return 'minor';
  return 'normal';
}

function colorForStatus(status: string) {
  if (status === 'severe') return '#7f1d1d';
  if (status === 'high') return '#dc2626';
  if (status === 'moderate') return '#f97316';
  if (status === 'minor') return '#facc15';
  return '#22c55e';
}

function extractLatLng(record: OdinRecord) {
  const lat = toNumber(
    record.geo_point_2d?.lat ?? record.geo_point?.lat ?? record.latitude,
    Number.NaN,
  );
  const lng = toNumber(
    record.geo_point_2d?.lon ?? record.geo_point?.lon ?? record.longitude,
    Number.NaN,
  );
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function toFeatureCollection(records: OdinRecord[]) {
  const features = records
    .map((record, index) => {
      const point = extractLatLng(record);
      if (!point) return null;

      const percent = outagePercent(record);
      const status = statusForPercent(percent);

      return {
        type: 'Feature' as const,
        id: `power-${record.fips ?? index}`,
        geometry: {
          type: 'Point' as const,
          coordinates: [point.lng, point.lat],
        },
        properties: {
          layerId: 'power',
          sourceId: 'odin',
          title: `${record.county ?? 'County'}, ${record.state ?? ''}`,
          county: record.county,
          state: record.state,
          utility: record.utility,
          customersOut: toNumber(record.customers_out, 0),
          customersTracked: toNumber(record.customers_tracked, 0),
          outagePercent: Number(percent.toFixed(2)),
          status,
          color: colorForStatus(status),
          recordedAt: record.recorded_date_time,
        },
      };
    })
    .filter(Boolean) as GeoJSON.Feature[];

  return {
    type: 'FeatureCollection',
    features,
  };
}

async function fetchOutages() {
  const cached = cache.get('odin');
  if (cached) return cached;

  const payload = await fetchJson<OdinResponse>(
    'https://ornl.opendatasoft.com/api/explore/v2.1/catalog/datasets/odin-real-time-outages-county/records?limit=1000&offset=0',
    undefined,
    15_000,
  );

  const records = payload.results ?? [];
  cache.set('odin', records, 10 * 60_000);
  return records;
}

export async function GET(request: NextRequest) {
  const summary = request.nextUrl.searchParams.get('summary') === 'true';
  const lat = toNumber(request.nextUrl.searchParams.get('lat'), Number.NaN);
  const lng = toNumber(request.nextUrl.searchParams.get('lng'), Number.NaN);
  const radius = toNumber(request.nextUrl.searchParams.get('radius'), 120);

  let records = await fetchOutages().catch((error: unknown) => {
    // Upstream down: serve an empty layer instead of a 500 that breaks the dashboard request.
    console.error('[LAGOON] power-outages: upstream failed —', error instanceof Error ? error.message : error);
    return [];
  });

  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    const bbox = boundingBoxFromPoint(lat, lng, radius);
    records = records.filter((record) => {
      const point = extractLatLng(record);
      if (!point) return false;
      return inBoundingBox(point, bbox);
    });
  }

  if (summary) {
    return Response.json(toFeatureCollection(records), {
      headers: {
        'Cache-Control': 'public, max-age=120, stale-while-revalidate=240',
      },
    });
  }

  return Response.json({
    timestamp: new Date().toISOString(),
    outages: records.map((record) => ({
      ...record,
      outagePercent: Number(outagePercent(record).toFixed(2)),
      status: statusForPercent(outagePercent(record)),
    })),
  });
}

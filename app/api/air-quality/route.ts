import { NextRequest } from 'next/server';

import { TTLCache } from '@/lib/cache';
import { boundingBoxFromPoint, inBoundingBox, withinRadiusKm } from '@/lib/geo';
import { fetchJson, toNumber } from '@/lib/utils';

export const runtime = 'nodejs';
// Live data: without this Next.js prerenders the route once at build time and serves that frozen copy.
export const dynamic = 'force-dynamic';

interface WaqiPoint {
  lat?: number;
  lon?: number;
  uid?: number;
  aqi?: number | string;
  station?: {
    name?: string;
  };
}

interface WaqiMapResponse {
  status?: string;
  data?: WaqiPoint[] | string;
}

interface WaqiGeoResponse {
  status?: string;
  data?: {
    aqi?: number | string;
    idx?: number;
    city?: { name?: string; geo?: [number, number] };
    dominentpol?: string;
    iaqi?: Record<string, { v?: number | string }>;
    time?: { s?: string };
  };
}

const cache = new TTLCache<WaqiPoint[]>();

function aqiColor(aqi: number) {
  if (aqi <= 50) return '#22c55e';
  if (aqi <= 100) return '#facc15';
  if (aqi <= 150) return '#f59e0b';
  if (aqi <= 200) return '#ef4444';
  if (aqi <= 300) return '#a855f7';
  return '#7f1d1d';
}

function classifyAqi(aqi: number) {
  if (aqi <= 50) return 'good';
  if (aqi <= 100) return 'moderate';
  if (aqi <= 150) return 'usg';
  if (aqi <= 200) return 'unhealthy';
  if (aqi <= 300) return 'very-unhealthy';
  return 'hazardous';
}

function toFeatureCollection(points: WaqiPoint[]) {
  const features = points
    .map((point) => {
      const lat = toNumber(point.lat, Number.NaN);
      const lng = toNumber(point.lon, Number.NaN);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

      const aqi = Math.max(0, toNumber(point.aqi, 0));

      return {
        type: 'Feature' as const,
        id: `aqi-${point.uid ?? `${lat}-${lng}`}`,
        geometry: {
          type: 'Point' as const,
          coordinates: [lng, lat],
        },
        properties: {
          layerId: 'aqi',
          sourceId: 'waqi',
          title: point.station?.name ?? 'AQI Station',
          aqi,
          category: classifyAqi(aqi),
          color: aqiColor(aqi),
        },
      };
    })
    .filter(Boolean) as GeoJSON.Feature[];

  return {
    type: 'FeatureCollection',
    features,
  };
}

async function fetchGlobalMap(token: string) {
  const cached = cache.get('global');
  if (cached) return cached;

  const payload = await fetchJson<WaqiMapResponse>(
    `https://api.waqi.info/v2/map/bounds/?latlng=-60,-170,80,180&networks=all&token=${encodeURIComponent(token)}`,
    undefined,
    15_000,
  );

  const points = Array.isArray(payload.data) ? payload.data : [];
  const sliced = points.slice(0, 3000);
  cache.set('global', sliced, 15 * 60_000);
  return sliced;
}

export async function GET(request: NextRequest) {
  const token = process.env.WAQI_API_TOKEN;
  if (!token) {
    return Response.json(
      { error: 'WAQI_API_TOKEN missing', stations: [] },
      {
        status: 200,
      },
    );
  }

  const lat = toNumber(request.nextUrl.searchParams.get('lat'), Number.NaN);
  const lng = toNumber(request.nextUrl.searchParams.get('lng'), Number.NaN);
  const radius = toNumber(request.nextUrl.searchParams.get('radius'), 100);
  const summary = request.nextUrl.searchParams.get('summary') === 'true';

  if (Number.isFinite(lat) && Number.isFinite(lng) && !summary) {
    const payload = await fetchJson<WaqiGeoResponse>(
      `https://api.waqi.info/feed/geo:${lat};${lng}/?token=${encodeURIComponent(token)}`,
      undefined,
      12_000,
    );

    return Response.json({
      timestamp: new Date().toISOString(),
      station: payload.data ?? null,
    });
  }

  const points = await fetchGlobalMap(token);

  let filtered = points;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    filtered = points.filter((point) =>
      withinRadiusKm(
        { lat, lng },
        {
          lat: toNumber(point.lat, 0),
          lng: toNumber(point.lon, 0),
        },
        radius,
      ),
    );
  } else if (summary) {
    const bbox = boundingBoxFromPoint(30, 0, 12000);
    filtered = points.filter((point) =>
      inBoundingBox(
        { lat: toNumber(point.lat, 0), lng: toNumber(point.lon, 0) },
        bbox,
      ),
    );
  }

  if (summary) {
    return Response.json(toFeatureCollection(filtered), {
      headers: {
        'Cache-Control': 'public, max-age=180, stale-while-revalidate=300',
      },
    });
  }

  return Response.json({
    timestamp: new Date().toISOString(),
    stations: filtered.map((point) => ({
      id: point.uid,
      lat: point.lat,
      lng: point.lon,
      aqi: toNumber(point.aqi, 0),
      name: point.station?.name,
    })),
  });
}

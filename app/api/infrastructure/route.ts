import { NextRequest } from 'next/server';

import { TTLCache } from '@/lib/cache';
import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { toNumber } from '@/lib/utils';

export const runtime = 'nodejs';

interface OverpassResponse {
  elements?: Array<{
    id?: number;
    type?: 'node' | 'way' | 'relation';
    lat?: number;
    lon?: number;
    center?: { lat?: number; lon?: number };
    tags?: Record<string, string>;
  }>;
}

const cache = new TTLCache<unknown[]>();

function queryFor(lat: number, lng: number, radius: number) {
  return `[out:json][timeout:25];(
    node["amenity"="hospital"](around:${radius},${lat},${lng});
    node["amenity"="fire_station"](around:${radius},${lat},${lng});
    node["amenity"="police"](around:${radius},${lat},${lng});
    node["amenity"="fuel"](around:${radius},${lat},${lng});
    node["amenity"="pharmacy"](around:${radius},${lat},${lng});
    node["power"="plant"](around:${radius},${lat},${lng});
    node["man_made"="water_tower"](around:${radius},${lat},${lng});
    node["telecom"="exchange"](around:${radius},${lat},${lng});
    way["amenity"="hospital"](around:${radius},${lat},${lng});
    way["amenity"="fire_station"](around:${radius},${lat},${lng});
    way["amenity"="police"](around:${radius},${lat},${lng});
  );out center;`;
}

export async function GET(request: NextRequest) {
  const lat = toNumber(request.nextUrl.searchParams.get('lat'), Number.NaN);
  const lng = toNumber(request.nextUrl.searchParams.get('lng'), Number.NaN);
  const radius = toNumber(request.nextUrl.searchParams.get('radius'), 25000);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return Response.json({ error: 'lat and lng are required' }, {
      status: 400,
      headers: {
        'Cache-Control': getEdgeCacheHeader('public-ops', 'public, s-maxage=30, stale-while-revalidate=60'),
      },
    });
  }

  const key = `${lat.toFixed(3)}:${lng.toFixed(3)}:${Math.round(radius)}`;
  const cached = cache.get(key);
  if (cached) {
    return Response.json({
      timestamp: new Date().toISOString(),
      facilities: cached,
      cached: true,
    }, {
      headers: {
        'Cache-Control': getEdgeCacheHeader('infrastructure', 'public, s-maxage=86400, stale-while-revalidate=172800'),
      },
    });
  }

  const query = queryFor(lat, lng, radius);

  const upstream = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    body: `data=${encodeURIComponent(query)}`,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Lagoon/1.0 (Global Intelligence Platform)',
    },
  });

  if (!upstream.ok) {
    return Response.json({ error: `Overpass request failed (${upstream.status})` }, {
      status: 502,
      headers: {
        'Cache-Control': getEdgeCacheHeader('public-ops', 'public, s-maxage=30, stale-while-revalidate=60'),
      },
    });
  }

  const payload = (await upstream.json()) as OverpassResponse;

  const facilities = (payload.elements ?? [])
    .map((element) => {
      const pointLat = element.lat ?? element.center?.lat;
      const pointLng = element.lon ?? element.center?.lon;
      if (!Number.isFinite(pointLat) || !Number.isFinite(pointLng)) return null;

      const tags = element.tags ?? {};
      const type = tags.amenity ?? tags.power ?? tags.man_made ?? tags.telecom ?? 'unknown';

      return {
        id: String(element.id ?? `${pointLat}-${pointLng}`),
        type,
        name: tags.name ?? type,
        lat: Number(pointLat),
        lng: Number(pointLng),
        phone: tags.phone,
        website: tags.website,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  cache.set(key, facilities, 24 * 60 * 60_000);

  return Response.json({
    timestamp: new Date().toISOString(),
    facilities,
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('infrastructure', 'public, s-maxage=86400, stale-while-revalidate=172800'),
    },
  });
}

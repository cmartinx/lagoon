import { NextRequest } from 'next/server';

import { boundingBoxFromPoint, inBoundingBox, withinRadiusKm } from '@/lib/geo';
import { TTLCache } from '@/lib/cache';
import { fetchJson, toNumber } from '@/lib/utils';

export const runtime = 'nodejs';

interface SafecastMeasurement {
  id?: number;
  value?: number | string;
  unit?: string;
  latitude?: number | string;
  longitude?: number | string;
  captured_at?: string;
  location_name?: string;
}

interface RadiationPoint {
  id: string;
  lat: number;
  lng: number;
  usvh: number;
  severity: 'normal' | 'elevated' | 'warning' | 'critical';
  capturedAt: string | undefined;
  locationName: string | undefined;
}

function isDefined<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

const cache = new TTLCache<SafecastMeasurement[]>();

const hotspots = [
  { lat: 37.421, lng: 141.032, radius: 200 },
  { lat: 51.276, lng: 30.221, radius: 220 },
  { lat: 35.6895, lng: 139.6917, radius: 180 },
  { lat: 48.8566, lng: 2.3522, radius: 180 },
  { lat: 40.4168, lng: -3.7038, radius: 180 },
  { lat: 34.0522, lng: -118.2437, radius: 180 },
];

function toUsvh(value: number, unit?: string) {
  const normalized = (unit ?? '').toLowerCase();
  if (normalized.includes('usv')) return value;
  if (normalized === 'cpm') return value * 0.0057;
  return value;
}

function severity(usvh: number): 'normal' | 'elevated' | 'warning' | 'critical' {
  if (usvh > 2) return 'critical';
  if (usvh > 0.5) return 'warning';
  if (usvh > 0.2) return 'elevated';
  return 'normal';
}

function toFeatureCollection(items: RadiationPoint[]) {
  const features = items
    .map((item) => ({
      type: 'Feature' as const,
      id: `rad-${item.id}`,
      geometry: {
        type: 'Point' as const,
        coordinates: [item.lng, item.lat],
      },
      properties: {
        layerId: 'radiation',
        sourceId: 'safecast',
        title: item.locationName ?? 'Radiation Reading',
        usvh: Number(item.usvh.toFixed(3)),
        severity: item.severity,
        capturedAt: item.capturedAt,
      },
    }))
    .filter(Boolean) as GeoJSON.Feature[];

  return {
    type: 'FeatureCollection',
    features,
  };
}

async function fetchHotspotMeasurements() {
  const cached = cache.get('hotspots');
  if (cached) return cached;

  const responses = await Promise.allSettled(
    hotspots.map((point) =>
      fetchJson<SafecastMeasurement[]>(
        `https://api.safecast.org/measurements.json?latitude=${point.lat}&longitude=${point.lng}&distance=${point.radius}&limit=120`,
        undefined,
        12_000,
      ),
    ),
  );

  const merged = responses.flatMap((entry) => (entry.status === 'fulfilled' ? entry.value : []));
  cache.set('hotspots', merged, 30 * 60_000);
  return merged;
}

export async function GET(request: NextRequest) {
  const lat = toNumber(request.nextUrl.searchParams.get('lat'), Number.NaN);
  const lng = toNumber(request.nextUrl.searchParams.get('lng'), Number.NaN);
  const radius = toNumber(request.nextUrl.searchParams.get('radius'), 100);
  const summary = request.nextUrl.searchParams.get('summary') === 'true';

  let measurements: SafecastMeasurement[] = [];

  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    measurements = await fetchJson<SafecastMeasurement[]>(
      `https://api.safecast.org/measurements.json?latitude=${lat}&longitude=${lng}&distance=${radius}&limit=200`,
      undefined,
      12_000,
    );
  } else {
    measurements = await fetchHotspotMeasurements();
  }

  const mapped = measurements
    .map((item) => {
      const pointLat = toNumber(item.latitude, Number.NaN);
      const pointLng = toNumber(item.longitude, Number.NaN);
      if (!Number.isFinite(pointLat) || !Number.isFinite(pointLng)) return null;

      const usvh = toUsvh(toNumber(item.value, 0), item.unit);
      return {
        id: String(item.id ?? `${pointLat}-${pointLng}`),
        lat: pointLat,
        lng: pointLng,
        usvh: Number(usvh.toFixed(3)),
        severity: severity(usvh),
        capturedAt: item.captured_at,
        locationName: item.location_name,
      };
    })
    .filter(isDefined);

  let filtered = mapped;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    filtered = mapped.filter((item) => withinRadiusKm({ lat, lng }, { lat: item.lat, lng: item.lng }, radius));
  } else if (summary) {
    const bbox = boundingBoxFromPoint(34, 15, 12000);
    filtered = mapped.filter((item) => inBoundingBox({ lat: item.lat, lng: item.lng }, bbox));
  }

  if (summary) {
    return Response.json(toFeatureCollection(filtered), {
      headers: {
        'Cache-Control': 'public, max-age=120, stale-while-revalidate=300',
      },
    });
  }

  return Response.json({
    timestamp: new Date().toISOString(),
    measurements: filtered,
    metrics: {
      elevated: filtered.filter((item) => item.usvh > 0.3).length,
      maxUsvh: filtered.reduce((max, item) => Math.max(max, item.usvh), 0),
    },
  });
}

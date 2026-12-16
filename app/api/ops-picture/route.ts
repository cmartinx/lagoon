import { NextRequest } from 'next/server';

import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { withinRadiusKm } from '@/lib/geo';
import { toNumber } from '@/lib/utils';

export const runtime = 'nodejs';

interface OpsRequest {
  lat: number;
  lng: number;
  radius: number;
}

function parsePointParams(request: NextRequest): OpsRequest {
  const lat = toNumber(request.nextUrl.searchParams.get('lat'), Number.NaN);
  const lng = toNumber(request.nextUrl.searchParams.get('lng'), Number.NaN);
  const radius = toNumber(request.nextUrl.searchParams.get('radius'), 25);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error('lat and lng are required');
  }

  return { lat, lng, radius };
}

function extractResult(result: PromiseSettledResult<unknown>) {
  if (result.status === 'fulfilled') return result.value;
  return { error: result.reason instanceof Error ? result.reason.message : 'Source unavailable', data: null };
}

async function fetchJsonValue(url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${url}`);
  }
  return response.json();
}

function filterByRadius<T extends { lat: number; lng: number }>(items: T[], center: { lat: number; lng: number }, radius: number) {
  return items.filter((item) => withinRadiusKm(center, item, radius));
}

async function fetchGdeltNear(lat: number, lng: number, radius: number) {
  const query = encodeURIComponent(`near:${lat}:${lng}:${radius}`);
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${query}&mode=ArtList&maxrecords=30&format=json&timespan=24h&sort=DateDesc`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Lagoon/1.0 (Global Intelligence Platform)',
    },
  });

  if (!response.ok) {
    throw new Error(`GDELT query failed (${response.status})`);
  }

  const payload = (await response.json()) as { articles?: unknown[] };
  return payload.articles ?? [];
}

export async function GET(request: NextRequest) {
  let params: OpsRequest;
  try {
    params = parsePointParams(request);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Invalid request' }, { status: 400 });
  }

  const baseUrl = new URL(request.url);
  const origin = `${baseUrl.protocol}//${baseUrl.host}`;
  const query = `lat=${params.lat}&lng=${params.lng}&radius=${params.radius}`;

  const [
    cameras,
    dotCameras,
    scannerFeeds,
    atcFeeds,
    weather,
    radar,
    radiation,
    airQuality,
    flights,
    conflicts,
    news,
    infrastructure,
    quakes,
    fires,
    waterGauges,
    powerOutages,
    internetStatus,
    gpsJamming,
    satellite,
  ] = await Promise.allSettled([
    fetchJsonValue(`${origin}/api/cameras?summary=true`),
    fetchJsonValue(`${origin}/api/dot-cameras?${query}`),
    fetchJsonValue(`${origin}/api/scanner?${query}`),
    fetchJsonValue(`${origin}/api/atc?${query}`),
    fetchJsonValue(`${origin}/api/weather`),
    fetchJsonValue(`${origin}/api/radar`),
    fetchJsonValue(`${origin}/api/radiation?${query}`),
    fetchJsonValue(`${origin}/api/air-quality?${query}`),
    fetchJsonValue(`${origin}/api/flights`),
    fetchJsonValue(`${origin}/api/conflicts?summary=true`),
    fetchGdeltNear(params.lat, params.lng, params.radius),
    fetchJsonValue(`${origin}/api/infrastructure?lat=${params.lat}&lng=${params.lng}&radius=${Math.round(params.radius * 1000)}`),
    fetchJsonValue(`${origin}/api/quakes?summary=true`),
    fetchJsonValue(`${origin}/api/fires?summary=true`),
    fetchJsonValue(`${origin}/api/water-gauges?${query}`),
    fetchJsonValue(`${origin}/api/power-outages?${query}`),
    fetchJsonValue(`${origin}/api/data/internet-outages`),
    fetchJsonValue(`${origin}/api/jamming`),
    fetchJsonValue(`${origin}/api/satellite`),
  ]);

  const cameraSummary = extractResult(cameras) as Array<{ lat: number; lng: number }> | { error: string; data: null };
  const conflictsSummary = extractResult(conflicts) as
    | Array<{ id: string; lat: number; lng: number; eventType?: string; fatalities?: number; country?: string }>
    | { error: string; data: null };
  const quakesSummary = extractResult(quakes) as Array<{ lat: number; lng: number }> | { error: string; data: null };
  const firesSummary = extractResult(fires) as Array<{ lat: number; lng: number }> | { error: string; data: null };

  const cameraItems = Array.isArray(cameraSummary) ? filterByRadius(cameraSummary, params, params.radius) : cameraSummary;
  const quakeItems = Array.isArray(quakesSummary) ? filterByRadius(quakesSummary, params, params.radius) : quakesSummary;
  const fireItems = Array.isArray(firesSummary) ? filterByRadius(firesSummary, params, params.radius) : firesSummary;

  const conflictItems = Array.isArray(conflictsSummary)
    ? conflictsSummary
        .filter((item) => withinRadiusKm(params, { lat: item.lat, lng: item.lng }, params.radius))
        .map((item) => ({
          id: item.id,
          lat: item.lat,
          lng: item.lng,
          eventType: item.eventType ?? 'Conflict',
          fatalities: toNumber(item.fatalities, 0),
          country: item.country ?? '',
        }))
    : conflictsSummary;

  const flightPayload = extractResult(flights) as { result?: { geoFeatures?: GeoJSON.FeatureCollection } } | { error: string; data: null };
  const flightItems =
    flightPayload && 'result' in flightPayload
      ? (flightPayload.result?.geoFeatures?.features ?? [])
          .filter((feature) => feature.geometry.type === 'Point')
          .map((feature) => {
            const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
            return {
              id: String(feature.id ?? `${lat}-${lng}`),
              lat,
              lng,
              callsign: String(feature.properties?.callsign ?? ''),
              altitudeMeters: toNumber(feature.properties?.altitude, 0),
              velocityMps: toNumber(feature.properties?.velocity, 0),
            };
          })
          .filter((flight) => withinRadiusKm(params, { lat: flight.lat, lng: flight.lng }, params.radius))
      : flightPayload;

  return Response.json({
    location: {
      lat: params.lat,
      lng: params.lng,
      radiusKm: params.radius,
    },
    timestamp: new Date().toISOString(),
    cameras: cameraItems,
    dotCameras: extractResult(dotCameras),
    scannerFeeds: extractResult(scannerFeeds),
    atcFeeds: extractResult(atcFeeds),
    weather: extractResult(weather),
    radar: extractResult(radar),
    radiation: extractResult(radiation),
    airQuality: extractResult(airQuality),
    flights: flightItems,
    conflicts: conflictItems,
    news: extractResult(news),
    infrastructure: extractResult(infrastructure),
    quakes: quakeItems,
    fires: fireItems,
    waterGauges: extractResult(waterGauges),
    powerOutages: extractResult(powerOutages),
    internetStatus: extractResult(internetStatus),
    gpsJamming: extractResult(gpsJamming),
    satellite: extractResult(satellite),
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('public-ops', 'public, s-maxage=30, stale-while-revalidate=60'),
    },
  });
}

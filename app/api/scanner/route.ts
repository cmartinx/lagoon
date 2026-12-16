import { NextRequest } from 'next/server';

import { boundingBoxFromPoint, inBoundingBox, withinRadiusKm } from '@/lib/geo';
import { TTLCache } from '@/lib/cache';
import { fetchJson, toNumber } from '@/lib/utils';

export const runtime = 'nodejs';

interface ScannerFeed {
  feedId: string;
  name: string;
  county?: string;
  state?: string;
  genre: string;
  listeners: number;
  status: 'online' | 'offline';
  lat: number;
  lng: number;
  streamUrl?: string;
  anomalyScore?: number;
}

interface BroadcastifyFeed {
  feedId?: string;
  descr?: string;
  county?: string;
  stateId?: string;
  genre?: string;
  listeners?: string | number;
  status?: string | number;
  lat?: string | number;
  lng?: string | number;
  feedUrl?: string;
}

const fallbackFeeds: ScannerFeed[] = [
  {
    feedId: 'nyc-fire-main',
    name: 'New York City Fire Dispatch',
    county: 'New York',
    state: 'NY',
    genre: 'public_safety',
    listeners: 318,
    status: 'online',
    lat: 40.7128,
    lng: -74.006,
    streamUrl: 'https://broadcastify.cdnstream1.com/placeholder_nyc',
    anomalyScore: 1.1,
  },
  {
    feedId: 'la-police-main',
    name: 'Los Angeles Police Dispatch',
    county: 'Los Angeles',
    state: 'CA',
    genre: 'public_safety',
    listeners: 276,
    status: 'online',
    lat: 34.0522,
    lng: -118.2437,
    streamUrl: 'https://broadcastify.cdnstream1.com/placeholder_la',
    anomalyScore: 1.05,
  },
  {
    feedId: 'chicago-fire-main',
    name: 'Chicago Fire Main',
    county: 'Cook',
    state: 'IL',
    genre: 'public_safety',
    listeners: 184,
    status: 'online',
    lat: 41.8781,
    lng: -87.6298,
    streamUrl: 'https://broadcastify.cdnstream1.com/placeholder_chi',
    anomalyScore: 1,
  },
  {
    feedId: 'houston-ems',
    name: 'Houston EMS Dispatch',
    county: 'Harris',
    state: 'TX',
    genre: 'public_safety',
    listeners: 121,
    status: 'online',
    lat: 29.7604,
    lng: -95.3698,
    streamUrl: 'https://broadcastify.cdnstream1.com/placeholder_hou',
    anomalyScore: 0.95,
  },
];

const cache = new TTLCache<ScannerFeed[]>();

function normalizeGenre(value?: string) {
  switch (value) {
    case '1':
      return 'public_safety';
    case '2':
      return 'aircraft';
    case '3':
      return 'rail';
    case '4':
      return 'ham';
    case '5':
      return 'marine';
    default:
      return 'other';
  }
}

function toFeatures(feeds: ScannerFeed[]) {
  return {
    type: 'FeatureCollection',
    features: feeds.map((feed) => ({
      type: 'Feature' as const,
      id: `scanner-${feed.feedId}`,
      geometry: {
        type: 'Point' as const,
        coordinates: [feed.lng, feed.lat],
      },
      properties: {
        layerId: 'scanners',
        sourceId: 'scanner',
        title: feed.name,
        listeners: feed.listeners,
        status: feed.status,
        genre: feed.genre,
        county: feed.county,
        state: feed.state,
        streamUrl: feed.streamUrl,
        anomalyScore: feed.anomalyScore ?? 1,
      },
    })),
  };
}

async function fetchScannerFeeds(): Promise<ScannerFeed[]> {
  const cached = cache.get('scanner-feeds');
  if (cached) return cached;

  const apiKey = process.env.BROADCASTIFY_API_KEY;
  if (!apiKey) {
    cache.set('scanner-feeds', fallbackFeeds, 60_000);
    return fallbackFeeds;
  }

  try {
    const payload = await fetchJson<BroadcastifyFeed[]>(
      `https://api.broadcastify.com/audio/?a=top&type=json&key=${encodeURIComponent(apiKey)}`,
      undefined,
      12_000,
    );

    const feeds = (Array.isArray(payload) ? payload : [])
      .map((feed) => {
        const lat = toNumber(feed.lat, Number.NaN);
        const lng = toNumber(feed.lng, Number.NaN);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        const listeners = toNumber(feed.listeners, 0);
        const baseline = Math.max(20, listeners * 0.6);
        const anomalyScore = Number((listeners / baseline).toFixed(2));

        return {
          feedId: String(feed.feedId ?? `${lat}-${lng}`),
          name: String(feed.descr ?? 'Scanner Feed'),
          county: feed.county,
          state: feed.stateId,
          genre: normalizeGenre(String(feed.genre ?? '')),
          listeners,
          status: String(feed.status ?? '1') === '1' ? 'online' : 'offline',
          lat,
          lng,
          streamUrl: feed.feedUrl,
          anomalyScore,
        } as ScannerFeed;
      })
      .filter((feed): feed is ScannerFeed => Boolean(feed));

    const result = feeds.length ? feeds : fallbackFeeds;
    cache.set('scanner-feeds', result, 60_000);
    return result;
  } catch {
    cache.set('scanner-feeds', fallbackFeeds, 60_000);
    return fallbackFeeds;
  }
}

export async function GET(request: NextRequest) {
  const feeds = await fetchScannerFeeds();

  const lat = toNumber(request.nextUrl.searchParams.get('lat'), Number.NaN);
  const lng = toNumber(request.nextUrl.searchParams.get('lng'), Number.NaN);
  const radiusKm = toNumber(request.nextUrl.searchParams.get('radius'), 100);

  let filtered = feeds;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    filtered = feeds.filter((feed) => withinRadiusKm({ lat, lng }, { lat: feed.lat, lng: feed.lng }, radiusKm));
  } else {
    const south = toNumber(request.nextUrl.searchParams.get('south'), Number.NaN);
    const west = toNumber(request.nextUrl.searchParams.get('west'), Number.NaN);
    const north = toNumber(request.nextUrl.searchParams.get('north'), Number.NaN);
    const east = toNumber(request.nextUrl.searchParams.get('east'), Number.NaN);

    if ([south, west, north, east].every((value) => Number.isFinite(value))) {
      filtered = feeds.filter((feed) => inBoundingBox({ lat: feed.lat, lng: feed.lng }, { south, west, north, east }));
    } else if (request.nextUrl.searchParams.get('summary') === 'true') {
      const bbox = boundingBoxFromPoint(39, -97, 6000);
      filtered = feeds.filter((feed) => inBoundingBox({ lat: feed.lat, lng: feed.lng }, bbox));
    }
  }

  if (request.nextUrl.searchParams.get('summary') === 'true') {
    return Response.json(toFeatures(filtered), {
      headers: {
        'Cache-Control': 'public, max-age=20, stale-while-revalidate=40',
      },
    });
  }

  return Response.json({
    timestamp: new Date().toISOString(),
    feeds: filtered,
    metrics: {
      online: filtered.filter((feed) => feed.status === 'online').length,
      highAnomaly: filtered.filter((feed) => (feed.anomalyScore ?? 1) >= 3).length,
    },
  });
}

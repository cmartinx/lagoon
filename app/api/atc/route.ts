import { NextRequest } from 'next/server';

import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { withinRadiusKm } from '@/lib/geo';
import { toNumber } from '@/lib/utils';

export const runtime = 'nodejs';

interface AtcAirport {
  icao: string;
  name: string;
  lat: number;
  lng: number;
  feeds: Array<{ code: string; label: string }>;
}

const atcFeeds: AtcAirport[] = [
  {
    icao: 'KLAX',
    name: 'Los Angeles International',
    lat: 33.9425,
    lng: -118.4081,
    feeds: [
      { code: 'klax_twr', label: 'Tower' },
      { code: 'klax_app_s', label: 'Approach South' },
      { code: 'klax_gnd', label: 'Ground' },
    ],
  },
  {
    icao: 'KJFK',
    name: 'John F. Kennedy International',
    lat: 40.6413,
    lng: -73.7781,
    feeds: [
      { code: 'kjfk_twr', label: 'Tower' },
      { code: 'kjfk_app', label: 'Approach' },
    ],
  },
  {
    icao: 'EGLL',
    name: 'London Heathrow',
    lat: 51.47,
    lng: -0.4543,
    feeds: [
      { code: 'egll_twr', label: 'Tower' },
      { code: 'egll_n_app', label: 'Approach North' },
    ],
  },
  {
    icao: 'RJTT',
    name: 'Tokyo Haneda',
    lat: 35.5494,
    lng: 139.7798,
    feeds: [{ code: 'rjtt_twr', label: 'Tower' }],
  },
  {
    icao: 'OMDB',
    name: 'Dubai International',
    lat: 25.2532,
    lng: 55.3657,
    feeds: [{ code: 'omdb_twr', label: 'Tower' }],
  },
];

export async function GET(request: NextRequest) {
  const lat = toNumber(request.nextUrl.searchParams.get('lat'), Number.NaN);
  const lng = toNumber(request.nextUrl.searchParams.get('lng'), Number.NaN);
  const radius = toNumber(request.nextUrl.searchParams.get('radius'), 150);

  let airports = atcFeeds;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    airports = atcFeeds.filter((airport) => withinRadiusKm({ lat, lng }, { lat: airport.lat, lng: airport.lng }, radius));
  }

  const output = airports.map((airport) => ({
    ...airport,
    feeds: airport.feeds.map((feed) => ({
      ...feed,
      streamUrl: `https://www.liveatc.net/hlisten.php?mount=${feed.code}&icao=${airport.icao}`,
    })),
  }));

  return Response.json({
    timestamp: new Date().toISOString(),
    airports: output,
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('scanners'),
    },
  });
}

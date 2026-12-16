import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import {
  ensureFeatureCollection,
  makeAlert,
  makePointFeature,
} from '@/lib/data-sources/helpers';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface AcledEvent {
  event_id_cnty?: string;
  event_date?: string;
  event_type?: string;
  sub_event_type?: string;
  actor1?: string;
  actor2?: string;
  country?: string;
  location?: string;
  latitude?: string;
  longitude?: string;
  fatalities?: string;
  notes?: string;
}

interface AcledResponse {
  data?: AcledEvent[];
}

interface GdeltGeoResponse {
  features?: Array<{
    id?: string | number;
    geometry?: {
      type?: string;
      coordinates?: unknown[];
    };
    properties?: Record<string, unknown>;
  }>;
}

const GDELT_CONFLICT_FALLBACK_ENDPOINT =
  'https://api.gdeltproject.org/api/v2/geo/geo?query=conflict+OR+attack+OR+military&mode=pointdata&format=geojson&timespan=1d';
const GDELT_CONFLICT_FALLBACK_DOC_ENDPOINT =
  'https://api.gdeltproject.org/api/v2/doc/doc?query=conflict+OR+attack+OR+military&mode=PointData&format=GeoJSON&timespan=1d&maxrecords=250';

interface StaticConflictHotspot {
  id: string;
  lat: number;
  lng: number;
  eventType: string;
  country: string;
  location: string;
}

const STATIC_CONFLICT_HOTSPOTS: StaticConflictHotspot[] = [
  { id: 'ua-donetsk', lat: 48.0159, lng: 37.8029, eventType: 'Conflict hotspot', country: 'Ukraine', location: 'Donetsk' },
  { id: 'sd-khartoum', lat: 15.5007, lng: 32.5599, eventType: 'Conflict hotspot', country: 'Sudan', location: 'Khartoum' },
  { id: 'mm-myawaddy', lat: 16.6891, lng: 98.5089, eventType: 'Conflict hotspot', country: 'Myanmar', location: 'Myawaddy' },
  { id: 'ps-gaza', lat: 31.5018, lng: 34.4668, eventType: 'Conflict hotspot', country: 'Palestine', location: 'Gaza Strip' },
  { id: 'sy-idlib', lat: 35.9306, lng: 36.6339, eventType: 'Conflict hotspot', country: 'Syria', location: 'Idlib' },
  { id: 'cd-nkivu', lat: -1.6792, lng: 29.2228, eventType: 'Conflict hotspot', country: 'DR Congo', location: 'North Kivu' },
];

function severityForEventType(eventType: string): string {
  if (eventType === 'Battles') return '#dc2626';
  if (eventType === 'Explosions/Remote violence') return '#f97316';
  if (eventType === 'Violence against civilians') return '#a855f7';
  if (eventType === 'Protests') return '#3b82f6';
  if (eventType === 'Riots') return '#f59e0b';
  return '#34d399';
}

function buildAcledResult(events: AcledEvent[]): DataSourceResult {
  const features = events
    .map((event) => {
      const lat = toNumber(event.latitude, Number.NaN);
      const lng = toNumber(event.longitude, Number.NaN);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return null;
      }

      const eventType = event.event_type ?? 'Unknown';
      return makePointFeature(event.event_id_cnty ?? `${lng}-${lat}-${event.event_date}`, lng, lat, {
        layerId: 'conflicts',
        sourceId: 'acled',
        eventType,
        subEventType: event.sub_event_type,
        actor1: event.actor1,
        actor2: event.actor2,
        country: event.country,
        location: event.location,
        fatalities: toNumber(event.fatalities, 0),
        notes: event.notes,
        date: event.event_date,
        color: severityForEventType(eventType),
      });
    })
    .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

  const fatalityEvents = features.filter((feature) => toNumber(feature.properties?.fatalities, 0) > 0);

  const alerts = fatalityEvents.slice(0, 8).map((feature) => {
    const fatalities = toNumber(feature.properties?.fatalities, 0);
    return makeAlert({
      id: `acled-fatalities-${feature.id}`,
      severity: fatalities >= 25 ? 'critical' : fatalities >= 10 ? 'high' : 'medium',
      title: `Conflict fatalities reported (${fatalities})`,
      description: `${String(feature.properties?.eventType)} in ${String(feature.properties?.country ?? 'unknown location')}`,
      source: 'ACLED',
      location: {
        lng: (feature.geometry as GeoJSON.Point).coordinates[0],
        lat: (feature.geometry as GeoJSON.Point).coordinates[1],
      },
    });
  });

  return {
    source: 'ACLED',
    timestamp: nowIso(),
    data: events,
    geoFeatures: ensureFeatureCollection(features),
    alerts,
    metrics: [
      {
        id: 'acled-events',
        label: '7d Events',
        value: features.length,
      },
      {
        id: 'acled-fatality-events',
        label: 'Fatality Events',
        value: fatalityEvents.length,
      },
    ],
  };
}

function buildStaticConflictFallback(reason: string): DataSourceResult {
  console.warn(`[LAGOON] conflicts-static: returned fallback hotspots — ${reason}`);

  const features = STATIC_CONFLICT_HOTSPOTS.map((spot) =>
    makePointFeature(spot.id, spot.lng, spot.lat, {
      layerId: 'conflicts',
      sourceId: 'conflicts-static',
      eventType: spot.eventType,
      fatalities: 0,
      country: spot.country,
      location: spot.location,
      notes: `Fallback hotspot (${reason})`,
      color: '#ef4444',
    }),
  );

  return {
    source: 'Static Conflict Hotspots (Fallback)',
    timestamp: nowIso(),
    data: features.map((feature) => feature.properties ?? {}),
    geoFeatures: ensureFeatureCollection(features),
    alerts: [
      makeAlert({
        id: 'conflicts-static-fallback',
        severity: 'low',
        title: 'Conflict feed fallback active',
        description: 'Using built-in hotspots because live conflict feeds are unavailable.',
        source: 'LAGOON',
      }),
    ],
    metrics: [
      {
        id: 'conflicts-static-count',
        label: 'Fallback Hotspots',
        value: features.length,
      },
    ],
  };
}

async function fetchGdeltConflictFallback(reason: string): Promise<DataSourceResult> {
  console.warn(`[LAGOON] acled: ${reason}; falling back to GDELT conflict feed`);

  const fallbackEndpoints = [GDELT_CONFLICT_FALLBACK_ENDPOINT, GDELT_CONFLICT_FALLBACK_DOC_ENDPOINT];

  for (const endpoint of fallbackEndpoints) {
    try {
      const payload = await fetchJson<GdeltGeoResponse>(endpoint, undefined, 20_000);
      const features = (payload.features ?? [])
        .map((feature, index) => {
          const coordinates = feature.geometry?.coordinates ?? [];
          const lng = toNumber(coordinates[0], Number.NaN);
          const lat = toNumber(coordinates[1], Number.NaN);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
            return null;
          }

          const properties = feature.properties ?? {};
          const eventType = String(properties.name ?? properties.title ?? 'Conflict event');

          return makePointFeature(String(feature.id ?? `gdelt-conflict-${index}`), lng, lat, {
            layerId: 'conflicts',
            sourceId: 'gdelt-conflicts',
            eventType,
            fatalities: 0,
            country: String(properties.sourcecountry ?? properties.country ?? ''),
            location: String(properties.name ?? properties.title ?? ''),
            notes: String(properties.url ?? ''),
            color: '#ef4444',
          });
        })
        .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

      if (features.length === 0) {
        console.warn('[LAGOON] gdelt-conflicts: returned 0 results — check API key or endpoint');
        continue;
      }

      return {
        source: 'GDELT (ACLED fallback)',
        timestamp: nowIso(),
        data: features.map((feature) => feature.properties ?? {}),
        geoFeatures: ensureFeatureCollection(features),
        alerts: [],
        metrics: [
          {
            id: 'gdelt-conflict-events',
            label: '24h Events',
            value: features.length,
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown fetch error';
      console.error('[LAGOON] gdelt-conflicts: fetch failed —', message);
    }
  }

  console.warn('[LAGOON] gdelt-conflicts: returned 0 results — check API key or endpoint');
  return buildStaticConflictFallback('GDELT unavailable');
}

export const acledSource: DataSource = {
  id: 'acled',
  name: 'ACLED',
  category: 'conflict',
  pollInterval: 6 * 60 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const key = process.env.ACLED_API_KEY;
    const email = process.env.ACLED_EMAIL;

    if (!key || !email) {
      console.warn('[LAGOON] acled: returned 0 results — check API key or endpoint');
      return fetchGdeltConflictFallback('missing ACLED_API_KEY or ACLED_EMAIL');
    }

    const now = new Date();
    const start = new Date(now.getTime() - 7 * 24 * 60 * 60_000);

    const toDate = (value: Date) => value.toISOString().slice(0, 10);

    const endpoint =
      'https://api.acleddata.com/acled/read' +
      `?key=${encodeURIComponent(key)}` +
      `&email=${encodeURIComponent(email)}` +
      '&limit=500&event_date_where=BETWEEN' +
      `&event_date=${toDate(start)}|${toDate(now)}`;

    try {
      const payload = await fetchJson<AcledResponse>(endpoint, undefined, 20_000);
      const events = payload.data ?? [];
      if (events.length === 0) {
        console.warn('[LAGOON] acled: returned 0 results — check API key or endpoint');
        return fetchGdeltConflictFallback('ACLED returned 0 events');
      }
      return buildAcledResult(events);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown fetch error';
      console.error('[LAGOON] acled: fetch failed —', message);
      return fetchGdeltConflictFallback(message);
    }
  },
};

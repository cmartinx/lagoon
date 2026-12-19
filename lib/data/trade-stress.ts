import { CHOKEPOINTS, COMMODITY_BY_ID, TRADE_ROUTES, type Chokepoint, type TradeRoute } from '@/lib/data/trade-routes';

// A deliberately simple pressure reading for each chokepoint: how many live conflict-type events are
// currently reported close to it. It is a tripwire for "look here", not a risk model.

export type StressLevel = 'calm' | 'watch' | 'disrupted';

export interface NearbyEvent {
  title: string;
  layerId: string;
  km: number;
  lat: number;
  lng: number;
}

export interface ChokepointStatus {
  chokepoint: Chokepoint;
  level: StressLevel;
  score: number;
  eventCount: number;
  // Threat coverage in the news relative to this chokepoint's usual level, when that reading is in.
  news?: { ratio: number; matched: number; level: StressLevel; title: string };
  vesselCount: number;
  events: NearbyEvent[];
  routes: TradeRoute[];
}

export const STRESS_RADIUS_KM = 400;
export const VESSEL_RADIUS_KM = 150;
const ROUTE_MATCH_KM = 120;
const WATCH_THRESHOLD = 1;
const DISRUPTED_THRESHOLD = 5;

const CONFLICT_LAYERS = new Set(['conflicts', 'gdelt-conflict', 'gdelt-unrest']);

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function normalizeLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

// Which lanes pass through each chokepoint. Fixed geometry, so computed once.
const ROUTES_BY_CHOKEPOINT: Record<string, TradeRoute[]> = Object.fromEntries(
  CHOKEPOINTS.map((point) => [
    point.id,
    TRADE_ROUTES.filter((route) =>
      route.path.some(([lng, lat]) => haversineKm(point.lat, point.lng, lat, normalizeLng(lng)) <= ROUTE_MATCH_KM),
    ),
  ]),
);

const RANK: Record<StressLevel, number> = { calm: 0, watch: 1, disrupted: 2 };

export function levelForScore(score: number): StressLevel {
  if (score >= DISRUPTED_THRESHOLD) return 'disrupted';
  if (score >= WATCH_THRESHOLD) return 'watch';
  return 'calm';
}

export function computeChokepointStatus(features: GeoJSON.Feature[]): ChokepointStatus[] {
  const events: Array<{ lat: number; lng: number; layerId: string; title: string }> = [];
  const vessels: Array<{ lat: number; lng: number }> = [];
  const news = new Map<string, NonNullable<ChokepointStatus['news']>>();

  for (const feature of features) {
    if (feature.geometry?.type !== 'Point') continue;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const layerId = String(props.layerId ?? '');
    const [lng, lat] = feature.geometry.coordinates;

    if (layerId === 'maritime') {
      // Built-in demo vessels are not evidence of real traffic.
      if (!props.sample) vessels.push({ lat, lng });
      continue;
    }

    if (layerId === 'chokepoint-news') {
      const level = props.level === 'disrupted' || props.level === 'watch' ? props.level : 'calm';
      news.set(String(props.chokepointId ?? ''), { ratio: Number(props.ratio ?? 0), matched: Number(props.matched ?? 0), level, title: String(props.title ?? '') });
      continue;
    }

    if (!CONFLICT_LAYERS.has(layerId)) continue;
    // Built-in sample hotspots must never raise a real-world stress reading.
    if (props.sourceId === 'conflicts-static') continue;

    events.push({
      lat,
      lng,
      layerId,
      title: String(props.title ?? props.eventType ?? props.location ?? 'Reported event'),
    });
  }

  return CHOKEPOINTS.map((chokepoint) => {
    const nearby = events
      .map((event) => ({ ...event, km: haversineKm(chokepoint.lat, chokepoint.lng, event.lat, event.lng) }))
      .filter((event) => event.km <= STRESS_RADIUS_KM)
      .sort((a, b) => a.km - b.km);

    const vesselCount = vessels.filter(
      (vessel) => haversineKm(chokepoint.lat, chokepoint.lng, vessel.lat, vessel.lng) <= VESSEL_RADIUS_KM,
    ).length;

    const pressure = news.get(chokepoint.id);
    const fromEvents = levelForScore(nearby.length);
    // Whichever reading is more alarmed wins. The score is the event count when there is one, otherwise
    // the news ratio in tenths, so a change in either shows up.
    const level = pressure && RANK[pressure.level] > RANK[fromEvents] ? pressure.level : fromEvents;

    return {
      chokepoint,
      level,
      news: pressure,
      score: nearby.length > 0 ? nearby.length : Math.round((pressure?.ratio ?? 0) * 10),
      eventCount: nearby.length,
      vesselCount,
      events: nearby.slice(0, 6),
      routes: ROUTES_BY_CHOKEPOINT[chokepoint.id] ?? [],
    };
  });
}

export const STRESS_COLOR: Record<StressLevel, string> = {
  calm: '#34d399',
  watch: '#fbbf24',
  disrupted: '#ef4444',
};

// GeoJSON for the map, with stress folded into each chokepoint and each lane that runs through one.
export function tradeGeoWithStress(statuses: ChokepointStatus[]): {
  routes: GeoJSON.FeatureCollection;
  chokepoints: GeoJSON.FeatureCollection;
} {
  const rank: Record<StressLevel, number> = { calm: 0, watch: 1, disrupted: 2 };
  const worstByRoute = new Map<string, StressLevel>();

  for (const status of statuses) {
    for (const route of status.routes) {
      const current = worstByRoute.get(route.id) ?? 'calm';
      if (rank[status.level] > rank[current]) worstByRoute.set(route.id, status.level);
    }
  }

  const commodityOrder = Object.keys(COMMODITY_BY_ID);

  return {
    routes: {
      type: 'FeatureCollection',
      features: TRADE_ROUTES.map((route, index) => ({
        type: 'Feature' as const,
        id: index + 1,
        geometry: { type: 'LineString' as const, coordinates: route.path },
        properties: {
          routeId: route.id,
          commodity: route.commodity,
          commodityLabel: COMMODITY_BY_ID[route.commodity].label,
          color: COMMODITY_BY_ID[route.commodity].color,
          lane: commodityOrder.indexOf(route.commodity),
          from: route.from,
          to: route.to,
          stress: worstByRoute.get(route.id) ?? 'calm',
        },
      })),
    },
    chokepoints: {
      type: 'FeatureCollection',
      features: statuses.map((status, index) => ({
        type: 'Feature' as const,
        id: index + 1,
        geometry: { type: 'Point' as const, coordinates: [status.chokepoint.lng, status.chokepoint.lat] },
        properties: {
          chokepointId: status.chokepoint.id,
          name: status.chokepoint.name,
          note: status.chokepoint.note,
          stress: status.level,
          stressColor: STRESS_COLOR[status.level],
          eventCount: status.eventCount,
          vesselCount: status.vesselCount,
        },
      })),
    },
  };
}

import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { getDb } from '@/lib/research/db';
import type { DailyClose, StudyEvent } from '@/lib/research/event-study';

export interface EventFilter {
  layer: string;
  minMagnitude?: number;
  nearChokepoint?: string;
  radiusKm?: number;
  includeBackfilled?: boolean;
}

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function loadEvents(filter: EventFilter): StudyEvent[] {
  const db = getDb();

  // Chokepoint status changes are stored separately; expose them as their own event type.
  if (filter.layer.startsWith('chokepoint-')) {
    const level = filter.layer.replace('chokepoint-', '');
    const rows = db
      .prepare('SELECT id, chokepoint, level, score, at FROM chokepoint_status WHERE level = ? ORDER BY at')
      .all(level) as Array<{ id: number; chokepoint: string; level: string; score: number; at: number }>;
    return rows
      .filter((row) => !filter.nearChokepoint || row.chokepoint === filter.nearChokepoint)
      .map((row) => ({
        id: `status-${row.id}`,
        title: `${CHOKEPOINTS.find((point) => point.id === row.chokepoint)?.name ?? row.chokepoint} → ${row.level}`,
        time: row.at,
        magnitude: row.score,
      }));
  }

  const rows = db
    .prepare(
      `SELECT id, title, lat, lng, magnitude, first_seen AS firstSeen, backfilled
       FROM events
       WHERE layer = ? AND (? IS NULL OR magnitude >= ?) AND (? = 1 OR backfilled = 0)
       ORDER BY first_seen`,
    )
    .all(filter.layer, filter.minMagnitude ?? null, filter.minMagnitude ?? null, filter.includeBackfilled === false ? 0 : 1) as Array<{
    id: string;
    title: string;
    lat: number | null;
    lng: number | null;
    magnitude: number | null;
    firstSeen: number;
  }>;

  const point = filter.nearChokepoint ? CHOKEPOINTS.find((item) => item.id === filter.nearChokepoint) : undefined;
  const radius = filter.radiusKm ?? 600;

  return rows
    .filter((row) => {
      if (!point) return true;
      if (row.lat === null || row.lng === null) return false;
      return haversineKm(point.lat, point.lng, row.lat, row.lng) <= radius;
    })
    .map((row) => ({ id: row.id, title: row.title, time: row.firstSeen, magnitude: row.magnitude }));
}

export function loadPrices(symbol: string): DailyClose[] {
  return getDb().prepare('SELECT day, close FROM prices WHERE symbol = ? ORDER BY day').all(symbol) as DailyClose[];
}

export interface StoreSummary {
  layers: Array<{ layer: string; count: number; live: number; backfilled: number; from: number; to: number }>;
  statusChanges: Array<{ level: string; count: number }>;
  symbols: Array<{ symbol: string; days: number; from: string; to: string }>;
  ticks: number;
  newsTopics: number;
  series: Array<{ name: string; days: number; from: string; to: string }>;
}

export function loadSummary(): StoreSummary {
  const db = getDb();
  return {
    layers: db
      .prepare(
        `SELECT layer, COUNT(*) AS count, SUM(backfilled = 0) AS live, SUM(backfilled = 1) AS backfilled,
                MIN(first_seen) AS "from", MAX(first_seen) AS "to"
         FROM events GROUP BY layer ORDER BY count DESC`,
      )
      .all() as StoreSummary['layers'],
    statusChanges: db
      .prepare('SELECT level, COUNT(*) AS count FROM chokepoint_status GROUP BY level')
      .all() as StoreSummary['statusChanges'],
    symbols: db
      .prepare('SELECT symbol, COUNT(*) AS days, MIN(day) AS "from", MAX(day) AS "to" FROM prices GROUP BY symbol ORDER BY symbol')
      .all() as StoreSummary['symbols'],
    ticks: (db.prepare('SELECT COUNT(*) AS count FROM price_ticks').get() as { count: number }).count,
    newsTopics: (db.prepare("SELECT COUNT(DISTINCT name) AS count FROM series WHERE name LIKE 'news:%'").get() as { count: number }).count,
    series: listSeries(),
  };
}

export function loadSeries(name: string): Array<{ day: string; value: number }> {
  return getDb().prepare('SELECT day, value FROM series WHERE name = ? ORDER BY day').all(name) as Array<{ day: string; value: number }>;
}

export function listSeries(): Array<{ name: string; days: number; from: string; to: string }> {
  return getDb()
    .prepare('SELECT name, COUNT(*) AS days, MIN(day) AS "from", MAX(day) AS "to" FROM series GROUP BY name ORDER BY name')
    .all() as Array<{ name: string; days: number; from: string; to: string }>;
}

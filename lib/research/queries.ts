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

  // Point in time: with a magnitude threshold, an event counts from the moment Lagoon first saw a version of
  // it that met the threshold. A quake first reported as M6.1 and revised to M6.8 an hour later enters an
  // M6.5+ study at the revision time, not at first sight.
  const min = filter.minMagnitude ?? null;
  const rows = (
    db
      .prepare(
        `SELECT id, title, lat, lng, magnitude, backfilled,
                CASE
                  WHEN ? IS NULL OR magnitude >= ? THEN first_seen
                  ELSE (SELECT MIN(seen_at) FROM event_revisions r WHERE r.event_id = events.id AND r.magnitude >= ?)
                END AS knownAt
         FROM events
         WHERE layer = ? AND (? = 1 OR backfilled = 0)`,
      )
      .all(min, min, min, filter.layer, filter.includeBackfilled === false ? 0 : 1) as Array<{
      id: string;
      title: string;
      lat: number | null;
      lng: number | null;
      magnitude: number | null;
      backfilled: number;
      knownAt: number | null;
    }>
  )
    .filter((row): row is typeof row & { knownAt: number } => row.knownAt !== null)
    .sort((a, b) => a.knownAt - b.knownAt);

  const point = filter.nearChokepoint ? CHOKEPOINTS.find((item) => item.id === filter.nearChokepoint) : undefined;
  const radius = filter.radiusKm ?? 600;

  return rows
    .filter((row) => {
      if (!point) return true;
      if (row.lat === null || row.lng === null) return false;
      return haversineKm(point.lat, point.lng, row.lat, row.lng) <= radius;
    })
    .map((row) => ({ id: row.id, title: row.title, time: row.knownAt, magnitude: row.magnitude, backfilled: row.backfilled === 1 }));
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

// ── Event log ────────────────────────────────────────────────────────────────────────────────────────

export interface LogEvent {
  id: string;
  layer: string;
  source: string;
  title: string;
  magnitude: number | null;
  eventTime: number;
  firstSeen: number;
  lastSeen: number | null;
  backfilled: boolean;
  revisions: number;
}

export interface LogCoverage {
  // First live pass ever logged: the moment point-in-time history begins.
  loggingSince: number | null;
  lastPass: number | null;
  passes: number;
  // Hours in each UTC day (most recent last) in which at least one recorder pass ran.
  days: Array<{ day: string; hours: number; added: number; revised: number }>;
  sources: Array<{ source: string; passes: number; lastPass: number; added: number; revised: number }>;
  revisionsTotal: number;
}

export function loadEventLog(options: { layer?: string; search?: string; liveOnly?: boolean; limit?: number; offset?: number }): LogEvent[] {
  const limit = Math.min(500, Math.max(1, options.limit ?? 100));
  const rows = getDb()
    .prepare(
      `SELECT e.id, e.layer, e.source, e.title, e.magnitude, e.event_time AS eventTime, e.first_seen AS firstSeen,
              e.last_seen AS lastSeen, e.backfilled,
              (SELECT COUNT(*) FROM event_revisions r WHERE r.event_id = e.id) AS revisions
       FROM events e
       WHERE (? IS NULL OR e.layer = ?)
         AND (? IS NULL OR e.title LIKE ?)
         AND (? = 0 OR e.backfilled = 0)
       ORDER BY e.first_seen DESC, e.id
       LIMIT ? OFFSET ?`,
    )
    .all(
      options.layer ?? null,
      options.layer ?? null,
      options.search ? 1 : null,
      options.search ? `%${options.search}%` : null,
      options.liveOnly ? 1 : 0,
      limit,
      Math.max(0, options.offset ?? 0),
    ) as Array<Omit<LogEvent, 'backfilled'> & { backfilled: number }>;
  return rows.map((row) => ({ ...row, backfilled: row.backfilled === 1 }));
}

export function loadRevisions(eventId: string): Array<{ seenAt: number; title: string; magnitude: number | null }> {
  return getDb()
    .prepare('SELECT seen_at AS seenAt, title, magnitude FROM event_revisions WHERE event_id = ? ORDER BY seen_at')
    .all(eventId) as Array<{ seenAt: number; title: string; magnitude: number | null }>;
}

export function loadCoverage(now = Date.now(), dayCount = 14): LogCoverage {
  const db = getDb();
  const totals = db.prepare('SELECT MIN(at) AS since, MAX(at) AS last, COUNT(*) AS passes FROM ingest_log').get() as {
    since: number | null;
    last: number | null;
    passes: number;
  };
  const start = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()) - (dayCount - 1) * 86_400_000;
  const byDay = db
    .prepare(
      `SELECT strftime('%Y-%m-%d', at / 1000, 'unixepoch') AS day,
              COUNT(DISTINCT strftime('%H', at / 1000, 'unixepoch')) AS hours,
              SUM(added) AS added, SUM(revised) AS revised
       FROM ingest_log WHERE at >= ? GROUP BY day`,
    )
    .all(start) as Array<{ day: string; hours: number; added: number; revised: number }>;
  const lookup = new Map(byDay.map((row) => [row.day, row]));
  const days: LogCoverage['days'] = [];
  for (let i = 0; i < dayCount; i += 1) {
    const key = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    days.push(lookup.get(key) ?? { day: key, hours: 0, added: 0, revised: 0 });
  }
  return {
    loggingSince: totals.since,
    lastPass: totals.last,
    passes: totals.passes,
    days,
    sources: db
      .prepare(
        `SELECT source, COUNT(*) AS passes, MAX(at) AS lastPass, SUM(added) AS added, SUM(revised) AS revised
         FROM ingest_log GROUP BY source ORDER BY source`,
      )
      .all() as LogCoverage['sources'],
    revisionsTotal: (db.prepare('SELECT COUNT(*) AS count FROM event_revisions').get() as { count: number }).count,
  };
}

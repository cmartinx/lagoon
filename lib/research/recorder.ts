import { getDb } from '@/lib/research/db';
import { computeChokepointStatus } from '@/lib/data/trade-stress';

// Writes what Lagoon sees into the store. The rule that matters: an event's first_seen is set once,
// the first time it appears, and never updated. Research built on this can only use information as
// of the moment Lagoon actually had it.

// Layers worth keeping for research. High-volume, low-signal layers (fire hotspots, flights, cameras)
// are left out on purpose.
const RECORDED_LAYERS = new Set([
  'earthquakes',
  'conflicts',
  'gdelt-conflict',
  'gdelt-unrest',
  'gdelt-disaster',
  'gdelt-breaking',
  'volcanoes',
  'gdacs-disasters',
  'outbreaks',
  'internet-outages',
]);

const CONFLICT_LAYERS = new Set(['conflicts', 'gdelt-conflict', 'gdelt-unrest']);
// Readings that feed chokepoint status without being events themselves.
const STATUS_LAYERS = new Set([...CONFLICT_LAYERS, 'chokepoint-news']);
const MIN_RECORDED_MAGNITUDE = 4.5;

export interface EventRow {
  id: string;
  layer: string;
  source: string;
  title: string;
  lat: number | null;
  lng: number | null;
  magnitude: number | null;
  eventTime: number;
  firstSeen: number;
  backfilled?: boolean;
  props?: Record<string, unknown>;
}

function parseTime(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Seconds vs milliseconds.
    return value < 1e11 ? value * 1000 : value;
  }
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export function featureToEvent(feature: GeoJSON.Feature, now: number): EventRow | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const layer = String(props.layerId ?? '');
  if (!RECORDED_LAYERS.has(layer)) return null;
  // Built-in sample data is never history.
  if (props.sample || props.sourceId === 'conflicts-static') return null;

  const magnitude = typeof props.magnitude === 'number' ? props.magnitude : null;
  if (layer === 'earthquakes' && (magnitude ?? 0) < MIN_RECORDED_MAGNITUDE) return null;

  if (layer === 'volcanoes') return volcanoToEvent(feature, props, now);

  const rawId = feature.id ?? props.id ?? props.url ?? props.title;
  if (rawId === undefined || rawId === null || rawId === '') return null;

  const point = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
  const eventTime =
    parseTime(props.time) ?? parseTime(props.timestamp) ?? parseTime(props.date) ?? parseTime(props.updated) ?? now;

  return {
    id: `${layer}:${String(rawId)}`.slice(0, 300),
    layer,
    source: String(props.sourceId ?? props.source ?? 'unknown'),
    title: String(props.title ?? props.place ?? props.eventType ?? layer).slice(0, 300),
    lat: point ? point[1] : null,
    lng: point ? point[0] : null,
    magnitude,
    // A source can report a future or garbage time; never let an event predate reality by being "after now".
    eventTime: Math.min(eventTime, now),
    firstSeen: now,
    props,
  };
}

// The volcano feed is two things at once: the whole Smithsonian catalogue (about 1,200 volcanoes that
// simply exist) and the short USGS list of volcanoes at a raised alert level. Only the second is news.
// The feed numbers its alerts by position in the list, so the id is built from the volcano's name
// instead; otherwise a volcano would change identity whenever the list above it changed. The alert level
// is stored as the magnitude (1 advisory, 2 watch, 3 warning), so a change of level is logged as a
// revision and a "watch or higher" study counts from the moment the volcano first reached watch.
// Limit: a volcano that calms down and is raised again months later is still the same event here.
const VOLCANO_LEVELS: Record<string, number> = { ADVISORY: 1, WATCH: 2, WARNING: 3 };

function volcanoToEvent(feature: GeoJSON.Feature, props: Record<string, unknown>, now: number): EventRow | null {
  const level = String(props.alertLevel ?? '').toUpperCase();
  const magnitude = VOLCANO_LEVELS[level];
  const name = String(props.name ?? '').trim();
  if (!magnitude || !name) return null;
  const point = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return {
    id: `volcanoes:usgs:${slug}`.slice(0, 300),
    layer: 'volcanoes',
    source: String(props.sourceId ?? 'volcanoes'),
    title: `${name}: ${level.toLowerCase()} alert`.slice(0, 300),
    lat: point ? point[1] : null,
    lng: point ? point[0] : null,
    magnitude,
    eventTime: now,
    firstSeen: now,
    props,
  };
}

const sameMagnitude = (a: number | null, b: number | null) =>
  a === b || (a !== null && b !== null && Math.abs(a - b) < 0.005);

// The live path. New events are inserted with first_seen = now. Events already known keep their first_seen
// and their original title and magnitude; if the source now says something different, the new version is
// appended to event_revisions with the time Lagoon saw it.
export function recordObservations(rows: EventRow[], now: number): { added: number; revised: number } {
  if (rows.length === 0) return { added: 0, revised: 0 };
  const db = getDb();
  const find = db.prepare('SELECT title, magnitude, first_seen AS firstSeen FROM events WHERE id = ?');
  const latest = db.prepare('SELECT title, magnitude FROM event_revisions WHERE event_id = ? ORDER BY seen_at DESC, id DESC LIMIT 1');
  const touch = db.prepare('UPDATE events SET last_seen = ? WHERE id = ?');
  const revise = db.prepare('INSERT INTO event_revisions (event_id, seen_at, title, magnitude) VALUES (?, ?, ?, ?)');
  let added = 0;
  let revised = 0;

  db.transaction(() => {
    const fresh: EventRow[] = [];
    for (const row of rows) {
      const known = find.get(row.id) as { title: string; magnitude: number | null; firstSeen: number } | undefined;
      if (!known) {
        fresh.push(row);
        continue;
      }
      touch.run(now, row.id);
      const current = (latest.get(row.id) as { title: string; magnitude: number | null } | undefined) ?? known;
      if (current.title === row.title && sameMagnitude(current.magnitude, row.magnitude)) continue;
      revise.run(row.id, now, row.title, row.magnitude);
      revised += 1;
    }
    added = insertEvents(fresh);
  })();

  return { added, revised };
}

export function insertEvents(rows: EventRow[]): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  // OR IGNORE is the point: a row that already exists keeps its original first_seen.
  const insert = db.prepare(
    `INSERT OR IGNORE INTO events (id, layer, source, title, lat, lng, magnitude, event_time, first_seen, last_seen, backfilled, props)
     VALUES (@id, @layer, @source, @title, @lat, @lng, @magnitude, @eventTime, @firstSeen, @firstSeen, @backfilled, @props)`,
  );
  let added = 0;
  db.transaction((batch: EventRow[]) => {
    for (const row of batch) {
      added += insert.run({
        ...row,
        backfilled: row.backfilled ? 1 : 0,
        props: row.props ? JSON.stringify(row.props).slice(0, 4000) : null,
      }).changes;
    }
  })(rows);
  return added;
}

// Latest conflict features per source, kept in memory so chokepoint status can be recomputed
// from the full picture whenever any one conflict source refreshes.
const latestConflictFeatures = new Map<string, GeoJSON.Feature[]>();

const LEVEL_RANK: Record<string, number> = { calm: 0, watch: 1, disrupted: 2 };

function recordChokepointChanges(now: number) {
  const db = getDb();
  const all = [...latestConflictFeatures.values()].flat();
  const last = db.prepare('SELECT level FROM chokepoint_status WHERE chokepoint = ? ORDER BY at DESC, id DESC LIMIT 1');
  const insert = db.prepare('INSERT INTO chokepoint_status (chokepoint, level, score, at) VALUES (?, ?, ?, ?)');

  for (const status of computeChokepointStatus(all)) {
    const previous = last.get(status.chokepoint.id) as { level: string } | undefined;
    // Store transitions only, so the table reads as a history of status changes.
    if (previous?.level === status.level) continue;
    // A fresh process hears from its sources one at a time. Until the news reading is in, a lower level
    // may only mean "not heard yet", and logging it would turn every restart into a false all-clear
    // followed by a false alarm.
    if (previous && LEVEL_RANK[status.level] < LEVEL_RANK[previous.level] && !latestConflictFeatures.has('chokepoint-news')) continue;
    if (!previous && status.level === 'calm') continue;
    insert.run(status.chokepoint.id, status.level, status.score, now);
  }
}

export function recordSourceResult(sourceId: string, features: GeoJSON.Feature[] | undefined, now = Date.now()): number {
  if (!features) return 0;

  const rows = features.map((feature) => featureToEvent(feature, now)).filter((row): row is EventRow => row !== null);
  const { added, revised } = recordObservations(rows, now);
  // Every pass is logged, empty ones too: the log is how gaps in coverage are found later.
  getDb()
    .prepare('INSERT INTO ingest_log (source, at, seen, recorded, added, revised) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sourceId, now, features.length, rows.length, added, revised);

  const conflictFeatures = features.filter((feature) => STATUS_LAYERS.has(String(feature.properties?.layerId ?? '')));
  if (conflictFeatures.length > 0) {
    latestConflictFeatures.set(sourceId, conflictFeatures);
    recordChokepointChanges(now);
  }

  return added;
}

export function recordPriceTicks(quotes: Array<{ symbol: string; price: number }>, now = Date.now()) {
  if (quotes.length === 0) return;
  const db = getDb();
  const insert = db.prepare('INSERT OR IGNORE INTO price_ticks (symbol, at, price) VALUES (?, ?, ?)');
  db.transaction(() => {
    for (const quote of quotes) insert.run(quote.symbol, now, quote.price);
  })();
}

export function upsertDailyPrices(symbol: string, rows: Array<{ day: string; close: number }>): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const insert = db.prepare(
    'INSERT INTO prices (symbol, day, close) VALUES (?, ?, ?) ON CONFLICT(symbol, day) DO UPDATE SET close = excluded.close',
  );
  db.transaction(() => {
    for (const row of rows) insert.run(symbol, row.day, row.close);
  })();
  return rows.length;
}

export function upsertSeries(name: string, rows: Array<{ day: string; value: number }>): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const insert = db.prepare(
    'INSERT INTO series (name, day, value) VALUES (?, ?, ?) ON CONFLICT(name, day) DO UPDATE SET value = excluded.value',
  );
  db.transaction(() => {
    for (const row of rows) insert.run(name, row.day, row.value);
  })();
  return rows.length;
}

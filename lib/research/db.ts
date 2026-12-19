import fs from 'node:fs';
import path from 'node:path';

import Database from 'better-sqlite3';

// Lagoon's memory: a local SQLite file holding every event it has seen, chokepoint status changes and
// prices. Server-side only. The file lives in ./data by default and is not committed.

let db: Database.Database | null = null;

export function dbPath(): string {
  return process.env.LAGOON_DB_PATH || path.join(process.cwd(), 'data', 'lagoon.db');
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS events (
    id          TEXT PRIMARY KEY,
    layer       TEXT NOT NULL,
    source      TEXT NOT NULL,
    title       TEXT NOT NULL,
    lat         REAL,
    lng         REAL,
    magnitude   REAL,
    event_time  INTEGER NOT NULL,   -- when it happened (ms since epoch), as reported by the source
    first_seen  INTEGER NOT NULL,   -- when Lagoon first had it; the earliest moment it could be acted on
    backfilled  INTEGER NOT NULL DEFAULT 0, -- 1 = loaded from an archive, so first_seen is an estimate
    props       TEXT
  );
  CREATE INDEX IF NOT EXISTS events_layer_time ON events (layer, event_time);

  CREATE TABLE IF NOT EXISTS chokepoint_status (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    chokepoint  TEXT NOT NULL,
    level       TEXT NOT NULL,
    score       INTEGER NOT NULL,
    at          INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS chokepoint_status_time ON chokepoint_status (chokepoint, at);

  CREATE TABLE IF NOT EXISTS prices (
    symbol  TEXT NOT NULL,
    day     TEXT NOT NULL,          -- trading day, YYYY-MM-DD
    close   REAL NOT NULL,
    PRIMARY KEY (symbol, day)
  );

  -- Any other daily series worth comparing with prices, e.g. how much news coverage a topic received.
  CREATE TABLE IF NOT EXISTS series (
    name    TEXT NOT NULL,
    day     TEXT NOT NULL,
    value   REAL NOT NULL,
    PRIMARY KEY (name, day)
  );

  -- The point-in-time log. One row per recorder pass over a source: when Lagoon looked, how much it saw
  -- and how much was new. Gaps in this table are periods when Lagoon was not watching, so events from
  -- those periods were either missed or only picked up late.
  CREATE TABLE IF NOT EXISTS ingest_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    source    TEXT NOT NULL,
    at        INTEGER NOT NULL,
    seen      INTEGER NOT NULL,   -- features the source returned
    recorded  INTEGER NOT NULL,   -- of those, kinds Lagoon keeps
    added     INTEGER NOT NULL,   -- first sightings
    revised   INTEGER NOT NULL    -- known events whose title or magnitude changed
  );
  CREATE INDEX IF NOT EXISTS ingest_log_time ON ingest_log (at);

  -- Append-only history of what an event looked like each time it changed (e.g. a quake's magnitude
  -- being revised). Lets a backtest use the version that was known at the time, not the final one.
  CREATE TABLE IF NOT EXISTS event_revisions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id    TEXT NOT NULL,
    seen_at     INTEGER NOT NULL,
    title       TEXT NOT NULL,
    magnitude   REAL
  );
  CREATE INDEX IF NOT EXISTS event_revisions_event ON event_revisions (event_id, seen_at);

  -- Written-down trading ideas. The rule is frozen at creation; changing it means a new version.
  CREATE TABLE IF NOT EXISTS hypotheses (
    id          TEXT PRIMARY KEY,
    created_at  INTEGER NOT NULL,
    parent_id   TEXT,
    title       TEXT NOT NULL,
    rationale   TEXT NOT NULL DEFAULT '',
    spec        TEXT NOT NULL,      -- JSON HypothesisSpec
    status      TEXT NOT NULL DEFAULT 'untested',
    notes       TEXT NOT NULL DEFAULT ''
  );

  -- Every test ever run, kept, so the number of attempts behind a result is visible.
  CREATE TABLE IF NOT EXISTS hypothesis_runs (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    hypothesis_id  TEXT NOT NULL,
    ran_at         INTEGER NOT NULL,
    result         TEXT NOT NULL    -- JSON HypothesisTest
  );
  CREATE INDEX IF NOT EXISTS hypothesis_runs_h ON hypothesis_runs (hypothesis_id, ran_at);

  -- ── Paper trading. Nothing here is a real order: no broker is involved and no money moves. ──
  CREATE TABLE IF NOT EXISTS paper_account (
    id                INTEGER PRIMARY KEY CHECK (id = 1),
    opened_at         INTEGER NOT NULL,
    starting_capital  REAL NOT NULL,
    trade_notional    REAL NOT NULL     -- dollars put on each rule-driven trade
  );

  -- A hypothesis starts paper trading at enrolled_at. Only events first known after that moment trade.
  CREATE TABLE IF NOT EXISTS paper_enrollments (
    hypothesis_id  TEXT PRIMARY KEY,
    enrolled_at    INTEGER NOT NULL,
    ended_at       INTEGER
  );

  -- Current state of each paper trade. The history of how it got there is in paper_ledger.
  CREATE TABLE IF NOT EXISTS paper_trades (
    id                  TEXT PRIMARY KEY,
    source              TEXT NOT NULL,      -- hypothesis | manual
    hypothesis_id       TEXT,
    event_id            TEXT,
    title               TEXT NOT NULL,
    instrument          TEXT NOT NULL,
    symbol              TEXT NOT NULL,
    direction           TEXT NOT NULL,      -- long | short
    notional            REAL NOT NULL,
    cost_bps            REAL NOT NULL,      -- round trip; half is charged at entry, half at exit
    horizon_days        INTEGER,            -- trading days held; NULL = until closed by hand
    signal_at           INTEGER NOT NULL,   -- when the reason to trade was known
    status              TEXT NOT NULL,      -- pending | open | closed | skipped | cancelled
    entry_day           TEXT,
    entry_price         REAL,
    close_requested_at  INTEGER,
    exit_day            TEXT,
    exit_price          REAL,
    pnl                 REAL,               -- realized, after costs
    reason              TEXT NOT NULL DEFAULT '',
    UNIQUE (hypothesis_id, event_id)
  );
  CREATE INDEX IF NOT EXISTS paper_trades_status ON paper_trades (status);

  -- Append-only. Rows are never updated or deleted; equity is the sum of amount plus open positions.
  CREATE TABLE IF NOT EXISTS paper_ledger (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        INTEGER NOT NULL,             -- when the row was written
    day       TEXT,                         -- the daily close it was priced at, if any
    trade_id  TEXT,
    kind      TEXT NOT NULL,                -- deposit | enroll | unenroll | signal | entry | exit | skip | cancel | close-request
    amount    REAL NOT NULL DEFAULT 0,
    detail    TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS paper_ledger_trade ON paper_ledger (trade_id);

  -- Equity at each pass, for the curve.
  CREATE TABLE IF NOT EXISTS paper_marks (
    day          TEXT PRIMARY KEY,
    at           INTEGER NOT NULL,
    equity       REAL NOT NULL,
    realized     REAL NOT NULL,
    unrealized   REAL NOT NULL,
    exposure     REAL NOT NULL,
    open_trades  INTEGER NOT NULL
  );

  -- One row per pass of the paper engine, so days it did not run are visible.
  CREATE TABLE IF NOT EXISTS paper_ticks (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    at             INTEGER NOT NULL,
    signals        INTEGER NOT NULL,
    entries        INTEGER NOT NULL,
    exits          INTEGER NOT NULL,
    skipped        INTEGER NOT NULL,
    prices_ok      INTEGER NOT NULL,
    prices_failed  TEXT NOT NULL DEFAULT ''
  );

  -- ── Discovery: mined patterns and the checks that decide whether one is believed. ──
  -- Small settings and bookkeeping (verification criteria, the locked holdout date, weather sources).
  CREATE TABLE IF NOT EXISTS research_meta (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  INTEGER NOT NULL
  );

  -- Every change to the verification criteria, kept: moving the goalposts after seeing results is
  -- itself a way to fool yourself, so the history stays visible.
  CREATE TABLE IF NOT EXISTS discovery_criteria_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        INTEGER NOT NULL,
    criteria  TEXT NOT NULL
  );

  -- One row per finding ever checked against the locked holdout. Append-only: each look makes the bar
  -- higher for every later one, and a finding's holdout answer is never recomputed.
  CREATE TABLE IF NOT EXISTS discovery_holdout_looks (
    key     TEXT PRIMARY KEY,   -- condition > outcome @ window
    at      INTEGER NOT NULL,
    look    INTEGER NOT NULL,   -- 1 for the first finding ever checked, 2 for the second, ...
    result  TEXT NOT NULL       -- JSON HoldoutResult
  );

  -- Why a condition might plausibly move an outcome, as judged by a person.
  CREATE TABLE IF NOT EXISTS discovery_mechanisms (
    key   TEXT PRIMARY KEY,     -- condition > outcome
    tag   TEXT NOT NULL,        -- plausible | none
    note  TEXT NOT NULL DEFAULT '',
    at    INTEGER NOT NULL
  );

  -- Findings promoted to the hypothesis tracker. Each gets its own event type (layer) whose events are
  -- the days the condition held, so the tracker and the paper ledger treat it like any other rule.
  CREATE TABLE IF NOT EXISTS discovery_patterns (
    layer          TEXT PRIMARY KEY,
    key            TEXT NOT NULL UNIQUE,
    condition      TEXT NOT NULL,
    label          TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    hypothesis_id  TEXT,
    snapshot       TEXT NOT NULL  -- JSON Finding as it stood when promoted
  );

  CREATE TABLE IF NOT EXISTS price_ticks (
    symbol  TEXT NOT NULL,
    at      INTEGER NOT NULL,
    price   REAL NOT NULL,
    PRIMARY KEY (symbol, at)
  );
`;

export function getDb(): Database.Database {
  if (db) return db;

  const file = dbPath();
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });

  db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 4000');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

// Columns added after the first release. CREATE TABLE IF NOT EXISTS leaves older files untouched,
// so add them here.
function migrate(database: Database.Database) {
  const columns = new Set((database.prepare('PRAGMA table_info(events)').all() as Array<{ name: string }>).map((c) => c.name));
  if (!columns.has('last_seen')) {
    database.exec('ALTER TABLE events ADD COLUMN last_seen INTEGER');
    database.exec('UPDATE events SET last_seen = first_seen WHERE last_seen IS NULL');
  }
  database.exec('CREATE INDEX IF NOT EXISTS events_first_seen ON events (first_seen)');
  // Earlier versions recorded the whole volcano catalogue, and alerts under ids that shifted, as events.
  // Nothing is deleted: those rows are moved to their own type so they stay out of volcano studies.
  database.exec("UPDATE events SET layer = 'volcano-catalogue' WHERE layer = 'volcanoes' AND id NOT LIKE 'volcanoes:usgs:%'");
}

export function closeDb() {
  db?.close();
  db = null;
}

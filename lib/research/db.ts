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
  return db;
}

export function closeDb() {
  db?.close();
  db = null;
}

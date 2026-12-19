import type Database from 'better-sqlite3';

import { getDb } from '@/lib/research/db';

// Player props keep their own tables in Lagoon's database. Everything in them comes from Kalshi's public
// market data: which props were listed, what they cost shortly before tip-off, and how they settled.

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS props_games (
    game_key    TEXT PRIMARY KEY,     -- 26DEC18OKCCHA
    day         TEXT NOT NULL,        -- the date in the ticker (US date of the game)
    away        TEXT NOT NULL,
    home        TEXT NOT NULL,
    tip         INTEGER,              -- scheduled tip-off, ms: the start time on Kalshi's game record, else its game market's expected expiry minus three hours
    tip_source  TEXT,                 -- 'milestone' once the start time has been read from the game record
    home_checked INTEGER,             -- 1 if the game record names the second team in the ticker as host, 0 if it names the first
    home_score  INTEGER,
    away_score  INTEGER
  );

  CREATE TABLE IF NOT EXISTS props_markets (
    ticker      TEXT PRIMARY KEY,
    stat        TEXT NOT NULL,        -- pts | reb | ast
    game_key    TEXT NOT NULL,
    team        TEXT NOT NULL,
    player_id   TEXT NOT NULL,
    player      TEXT NOT NULL,
    strike      REAL NOT NULL,        -- YES pays if the player records more than this
    open_time   INTEGER NOT NULL,
    close_time  INTEGER,
    tip         INTEGER,
    result      TEXT,                 -- yes | no | anything else (void, settled at a fair price)
    value       REAL,                 -- the stat Kalshi settled on, where it publishes one
    volume      REAL,
    archived    INTEGER NOT NULL DEFAULT 0,
    pre_bid     REAL,                 -- best YES bid at the last look before tip-off
    pre_ask     REAL,
    pre_at      INTEGER,              -- when that look was (end of the candle), ms
    pre_grain   INTEGER,              -- candle length in minutes: 1 or 60
    candle_state INTEGER NOT NULL DEFAULT 0  -- 0 not asked, 1 have a quote, 2 asked and nothing there
  );
  CREATE INDEX IF NOT EXISTS props_markets_game ON props_markets (game_key, stat);

  CREATE TABLE IF NOT EXISTS props_team_ids (
    id    TEXT PRIMARY KEY,           -- Kalshi's id for a team
    code  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS props_runs (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    at      INTEGER NOT NULL,
    result  TEXT NOT NULL
  );

  -- Pretend positions only. Append-only: a settlement is an update of the same row's outcome columns,
  -- never a rewrite of what was bought or at what price.
  CREATE TABLE IF NOT EXISTS props_paper_rules (
    key         TEXT PRIMARY KEY,
    label       TEXT NOT NULL,
    side        TEXT NOT NULL,
    enrolled_at INTEGER NOT NULL,
    stake       REAL NOT NULL,
    active      INTEGER NOT NULL DEFAULT 1,
    snapshot    TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS props_paper_trades (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_key    TEXT NOT NULL,
    ticker      TEXT NOT NULL,
    label       TEXT NOT NULL,
    side        TEXT NOT NULL,
    at          INTEGER NOT NULL,
    tip         INTEGER,
    price       REAL NOT NULL,
    contracts   INTEGER NOT NULL,
    fee         REAL NOT NULL,
    result      TEXT,
    settled_at  INTEGER,
    pnl         REAL,
    UNIQUE (rule_key, ticker)
  );
`;

let ready: Database.Database | null = null;

export function propsDb(): Database.Database {
  const db = getDb();
  if (ready !== db) {
    db.exec(SCHEMA);
    ready = db;
  }
  return db;
}

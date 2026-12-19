// Loads NBA player-prop history from Kalshi's public market data. READ-ONLY: no account, no orders.
//
// Why Kalshi and nothing else: it is the venue the props would be traded on, so its own archive holds
// both the price that was actually on offer before tip-off and how each prop settled. NBA.com's
// statistics may not be used "in connection with any gambling activity" under its terms of use, so no
// NBA.com feed is read here. The cost is thinner context: Kalshi knows who played whom, where, when and
// the final score, but not minutes, positions or injuries.

import { SEASONS } from '@/lib/props/analysis';
import { propsDb } from '@/lib/props/db';
import { parseGameKey, TEAMS } from '@/lib/props/teams';

const BASE = 'https://api.elections.kalshi.com/trade-api/v2';
export const STAT_SERIES: Record<string, 'pts' | 'reb' | 'ast'> = { KXNBAPTS: 'pts', KXNBAREB: 'reb', KXNBAAST: 'ast' };
export const GAME_SERIES = 'KXNBAGAME';
const TIP_BEFORE_EXPIRY_MS = 3 * 3_600_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Returns null for "not found" so a caller can try the other archive.
async function kalshi<T>(path: string): Promise<T | null> {
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(30_000), headers: { Accept: 'application/json' } });
    } catch (error) {
      if (attempt >= 5) throw error;
      await pause(1500 * (attempt + 1));
      continue;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 8) {
      await pause(700 * (attempt + 1));
      continue;
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Kalshi returned ${response.status} for ${path.slice(0, 80)}`);
    return (await response.json()) as T;
  }
}

interface RawMarket {
  ticker: string;
  event_ticker: string;
  yes_sub_title?: string;
  title?: string;
  floor_strike?: number;
  open_time?: string;
  close_time?: string;
  expected_expiration_time?: string;
  result?: string;
  expiration_value?: string;
  volume_fp?: string;
  custom_strike?: { basketball_player?: string; basketball_team?: string };
  yes_bid_dollars?: string;
  yes_ask_dollars?: string;
  yes_bid_size_fp?: string;
  yes_ask_size_fp?: string;
  status?: string;
}

async function pageMarkets(query: string, archived: boolean, onPage: (markets: RawMarket[]) => void, log?: (line: string) => void): Promise<number> {
  let cursor = '';
  let total = 0;
  for (let page = 0; page < 400; page += 1) {
    const path = `${archived ? '/historical/markets?' : '/markets?'}${query}&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const payload = await kalshi<{ markets?: RawMarket[]; cursor?: string }>(path);
    const markets = payload?.markets ?? [];
    onPage(markets);
    total += markets.length;
    cursor = payload?.cursor ?? '';
    if (page % 10 === 9) log?.(`  ${total} markets so far`);
    if (!cursor || markets.length === 0) break;
    await pause(150);
  }
  return total;
}

const time = (value: string | undefined) => (value ? Date.parse(value) : NaN);

export function parsePropMarket(raw: RawMarket, stat: string) {
  const parts = raw.ticker.split('-');
  if (parts.length < 4) return null;
  const game = parseGameKey(parts[1]);
  const team = parts[2].slice(0, 3);
  if (!game || !TEAMS[game.away] || !TEAMS[game.home] || (team !== game.away && team !== game.home)) return null;
  const strike = Number(raw.floor_strike);
  const open = time(raw.open_time);
  const expiry = time(raw.expected_expiration_time);
  const player = (raw.yes_sub_title ?? raw.title ?? '').split(':')[0].trim();
  if (!Number.isFinite(strike) || !Number.isFinite(open) || !player) return null;
  const value = raw.expiration_value !== undefined && raw.expiration_value !== '' ? Number(raw.expiration_value) : NaN;
  return {
    ticker: raw.ticker,
    stat,
    game_key: parts[1],
    team,
    player_id: raw.custom_strike?.basketball_player || `${team}:${player}`,
    team_id: raw.custom_strike?.basketball_team ?? null,
    player,
    strike,
    open_time: open,
    close_time: Number.isFinite(time(raw.close_time)) ? time(raw.close_time) : null,
    tip: Number.isFinite(expiry) ? expiry - TIP_BEFORE_EXPIRY_MS : null,
    result: raw.result || null,
    value: Number.isFinite(value) ? value : null,
    volume: Number(raw.volume_fp ?? 0) || 0,
  };
}

// Step 1: every settled prop market and every game result.
export async function loadMarkets(log: (line: string) => void = () => {}): Promise<{ markets: number; games: number; skipped: number }> {
  const db = propsDb();
  const upsert = db.prepare(`
    INSERT INTO props_markets (ticker, stat, game_key, team, player_id, player, strike, open_time, close_time, tip, result, value, volume, archived)
    VALUES (@ticker, @stat, @game_key, @team, @player_id, @player, @strike, @open_time, @close_time, @tip, @result, @value, @volume, @archived)
    ON CONFLICT (ticker) DO UPDATE SET result = excluded.result, value = excluded.value, volume = excluded.volume, close_time = excluded.close_time, archived = excluded.archived
  `);
  const teamIds = db.prepare('INSERT OR IGNORE INTO props_team_ids (id, code) VALUES (?, ?)');
  let markets = 0;
  let skipped = 0;
  for (const [series, stat] of Object.entries(STAT_SERIES)) {
    for (const archived of [true, false]) {
      log(`${series} ${archived ? 'archive' : 'recent'}`);
      await pageMarkets(`series_ticker=${series}${archived ? '' : '&status=settled'}`, archived, (page) => {
        db.transaction(() => {
          for (const raw of page) {
            const row = parsePropMarket(raw, stat);
            if (!row) {
              skipped += 1;
              continue;
            }
            const { team_id: teamId, ...columns } = row;
            if (teamId) teamIds.run(teamId, row.team);
            upsert.run({ ...columns, archived: archived ? 1 : 0 });
            markets += 1;
          }
        })();
      }, log);
    }
  }

  // Games: the full schedule and scores, including games that had no props listed.
  const gameUpsert = db.prepare(`
    INSERT INTO props_games (game_key, day, away, home, tip, home_score, away_score) VALUES (@game_key, @day, @away, @home, @tip, @home_score, @away_score)
    ON CONFLICT (game_key) DO UPDATE SET tip = CASE WHEN tip_source = 'milestone' THEN tip ELSE COALESCE(excluded.tip, tip) END, home_score = COALESCE(excluded.home_score, home_score), away_score = COALESCE(excluded.away_score, away_score)
  `);
  let games = 0;
  for (const archived of [true, false]) {
    log(`${GAME_SERIES} ${archived ? 'archive' : 'recent'}`);
    await pageMarkets(`series_ticker=${GAME_SERIES}${archived ? '' : '&status=settled'}`, archived, (page) => {
      db.transaction(() => {
        for (const raw of page) {
          const key = raw.ticker.split('-')[1] ?? '';
          const game = parseGameKey(key);
          if (!game || !TEAMS[game.away] || !TEAMS[game.home]) continue;
          // Kalshi writes the score home-first ("121-109" for a visitor-first ticker): checked against
          // which side's market paid out when the history is verified.
          const score = /^(\d+)-(\d+)$/.exec(raw.expiration_value ?? '');
          const expiry = time(raw.expected_expiration_time);
          gameUpsert.run({
            game_key: key,
            ...game,
            tip: Number.isFinite(expiry) ? expiry - TIP_BEFORE_EXPIRY_MS : null,
            home_score: score ? Number(score[1]) : null,
            away_score: score ? Number(score[2]) : null,
          });
          games += 1;
        }
      })();
    }, log);
  }
  // A game with props but no winner market still belongs on the schedule.
  db.exec(`
    INSERT OR IGNORE INTO props_games (game_key, day, away, home, tip)
    SELECT game_key, '', '', '', MAX(tip) FROM props_markets GROUP BY game_key
  `);
  const fill = db.prepare('UPDATE props_games SET day = ?, away = ?, home = ? WHERE game_key = ?');
  for (const row of db.prepare("SELECT game_key FROM props_games WHERE day = ''").all() as Array<{ game_key: string }>) {
    const game = parseGameKey(row.game_key);
    if (game) fill.run(game.day, game.away, game.home, row.game_key);
  }
  db.exec('UPDATE props_games SET tip = (SELECT MIN(tip) FROM props_markets m WHERE m.game_key = props_games.game_key) WHERE tip IS NULL');
  return { markets, games: Math.round(games / 2), skipped };
}

// Step 1b: the real start time of each game. A prop market's own expiry is not a reliable clock (in
// autumn 2026 it ran up to three hours late), and a price taken after the real tip would let the result
// leak into the "pregame" quote. Kalshi keeps a record per game with its scheduled start and which side
// is the host; this reads it, corrects the tip, and throws away any price that was read against the
// wrong one.
export async function loadGameTimes(options: { workers?: number; log?: (line: string) => void } = {}): Promise<{ asked: number; found: number; moved: number; hostMismatch: number }> {
  const db = propsDb();
  const todo = db.prepare("SELECT game_key, away, home, tip FROM props_games WHERE tip_source IS NULL AND game_key IN (SELECT DISTINCT game_key FROM props_markets)").all() as Array<{ game_key: string; away: string; home: string; tip: number | null }>;
  const teamOf = new Map((db.prepare('SELECT id, code FROM props_team_ids').all() as Array<{ id: string; code: string }>).map((row) => [row.id, row.code]));
  const save = db.prepare("UPDATE props_games SET tip = ?, tip_source = 'milestone', home_checked = ? WHERE game_key = ?");
  let next = 0;
  let found = 0;
  let hostMismatch = 0;
  const worker = async () => {
    while (next < todo.length) {
      const game = todo[next];
      next += 1;
      try {
        let payload = await kalshi<{ milestones?: Array<{ start_date?: string; type?: string; details?: { home_team_id?: string } }> }>(`/milestones?limit=5&related_event_ticker=${GAME_SERIES}-${game.game_key}`);
        if (!payload?.milestones?.length) payload = await kalshi(`/milestones?limit=5&related_event_ticker=KXNBAPTS-${game.game_key}`);
        const record = payload?.milestones?.find((item) => item.type === 'basketball_game' && item.start_date);
        if (!record) continue;
        const host = teamOf.get(record.details?.home_team_id ?? '');
        const checked = host === game.home ? 1 : host === game.away ? 0 : null;
        if (checked === 0) hostMismatch += 1;
        save.run(Date.parse(record.start_date!), checked, game.game_key);
        found += 1;
      } catch (error) {
        options.log?.(`  ${game.game_key}: ${error instanceof Error ? error.message : error}`);
      }
    }
  };
  await Promise.all(Array.from({ length: options.workers ?? 6 }, worker));
  // Markets carry their game's tip. Where it moved, the price read against the old one is discarded.
  const moved = db
    .prepare(
      `UPDATE props_markets SET candle_state = 0, pre_bid = NULL, pre_ask = NULL, pre_at = NULL, pre_grain = NULL,
              tip = (SELECT tip FROM props_games g WHERE g.game_key = props_markets.game_key)
       WHERE tip IS NOT (SELECT tip FROM props_games g WHERE g.game_key = props_markets.game_key)`,
    )
    .run().changes;
  return { asked: todo.length, found, moved, hostMismatch };
}

interface Candle {
  end_period_ts: number;
  yes_bid?: { close?: string | null; close_dollars?: string | null };
  yes_ask?: { close?: string | null; close_dollars?: string | null };
}

const quote = (side: Candle['yes_bid']) => {
  const raw = side?.close_dollars ?? side?.close;
  const value = raw === null || raw === undefined ? NaN : Number(raw);
  return Number.isFinite(value) ? value : null;
};

// The last candle that ended at or before `before`, with both sides quoted.
function lastQuote(candles: Candle[], before: number) {
  let best: { bid: number; ask: number; at: number } | null = null;
  for (const candle of candles) {
    const at = candle.end_period_ts * 1000;
    const bid = quote(candle.yes_bid);
    const ask = quote(candle.yes_ask);
    if (at > before || bid === null || ask === null) continue;
    if (!best || at > best.at) best = { bid, ask, at };
  }
  return best;
}

async function archivedCandles(ticker: string, from: number, to: number, minutes: 1 | 60): Promise<Candle[]> {
  const payload = await kalshi<{ candlesticks?: Candle[] }>(
    `/historical/markets/${ticker}/candlesticks?start_ts=${Math.floor(from / 1000)}&end_ts=${Math.floor(to / 1000)}&period_interval=${minutes}`,
  );
  return payload?.candlesticks ?? [];
}

// Up to 100 markets in one request. Kalshi serves this for markets settled in roughly the last two
// months; older ones come back empty and have to be asked for one at a time from the archive.
async function batchCandles(tickers: string[], from: number, to: number): Promise<Map<string, Candle[]>> {
  const payload = await kalshi<{ markets?: Array<{ market_ticker?: string; candlesticks?: Candle[] }> }>(
    `/markets/candlesticks?market_tickers=${encodeURIComponent(tickers.join(','))}&start_ts=${Math.floor(from / 1000)}&end_ts=${Math.floor(to / 1000)}&period_interval=1`,
  );
  const out = new Map<string, Candle[]>();
  for (const market of payload?.markets ?? []) if (market.market_ticker && market.candlesticks?.length) out.set(market.market_ticker, market.candlesticks);
  return out;
}

// Step 2: what each prop cost just before tip-off. This is the slow step (one request per market for
// anything older than about two months); it resumes where it stopped. Each archive answer takes over a second, so many are kept in flight. The quote is the close of the
// one-minute candle ending five minutes before the scheduled tip: late enough to include most lineup
// news, early enough to still trade. Where the archive has no one-minute candle there, the last hourly
// close before tip is used and marked as such.
export const PRE_TIP_MS = 5 * 60_000;
const LOOK_BACK_MS = 20 * 60_000;

export async function loadPregameQuotes(options: { workers?: number; limit?: number; log?: (line: string) => void } = {}): Promise<{ asked: number; quoted: number }> {
  const db = propsDb();
  const todo = db
    .prepare(
      `SELECT ticker, archived, tip, game_key FROM props_markets
       WHERE candle_state = 0 AND tip IS NOT NULL AND open_time < tip - 600000 AND result IN ('yes', 'no')
       ORDER BY (SELECT day FROM props_games g WHERE g.game_key = props_markets.game_key) BETWEEN ? AND ? DESC, tip DESC, game_key LIMIT ?`,
    )
    // Regular-season games first: they are the ones analysed, so an interrupted load is still useful.
    .all(SEASONS[0].from, SEASONS[0].to, options.limit ?? 1_000_000) as Array<{ ticker: string; archived: number; tip: number; game_key: string }>;
  const save = db.prepare('UPDATE props_markets SET pre_bid = ?, pre_ask = ?, pre_at = ?, pre_grain = ?, candle_state = ? WHERE ticker = ?');
  let quoted = 0;
  let asked = 0;
  const started = Date.now();
  const progress = () => {
    asked += 1;
    if (asked % 5000 === 0) options.log?.(`  ${asked}/${todo.length} asked, ${quoted} quoted, ${Math.round((Date.now() - started) / 1000)}s`);
  };

  // Recent markets, a game at a time.
  const groups = new Map<string, typeof todo>();
  for (const item of todo) {
    if (item.archived === 1) continue;
    groups.set(`${item.game_key}:${item.tip}`, [...(groups.get(`${item.game_key}:${item.tip}`) ?? []), item]);
  }
  for (const group of groups.values()) {
    for (let start = 0; start < group.length; start += 100) {
      const chunk = group.slice(start, start + 100);
      const cutoff = chunk[0].tip - PRE_TIP_MS;
      let found = new Map<string, Candle[]>();
      try {
        found = await batchCandles(chunk.map((item) => item.ticker), cutoff - LOOK_BACK_MS, cutoff);
      } catch (error) {
        options.log?.(`  ${chunk[0].game_key}: ${error instanceof Error ? error.message : error}`);
        continue;
      }
      db.transaction(() => {
        for (const item of chunk) {
          const best = lastQuote(found.get(item.ticker) ?? [], cutoff);
          if (best) {
            save.run(best.bid, best.ask, best.at, 1, 1, item.ticker);
            quoted += 1;
          } else save.run(null, null, null, null, 2, item.ticker);
          progress();
        }
      })();
      await pause(120);
    }
  }

  // Archived markets can only be asked for one at a time, and the archive answers about five a second
  // however many are in flight. So the ladder is not read whole: prices fall as the strike rises, so a
  // binary search finds the two strikes either side of 50¢ (the only ones that can be "the line") in two
  // or three requests instead of five. Strikes it never needed are marked as skipped (state 3).
  const fetchOne = async (item: { ticker: string; tip: number }) => {
    const cutoff = item.tip - PRE_TIP_MS;
    let grain: 1 | 60 = 1;
    let best = lastQuote(await archivedCandles(item.ticker, cutoff - LOOK_BACK_MS, cutoff, 1), cutoff);
    if (!best) {
      grain = 60;
      best = lastQuote(await archivedCandles(item.ticker, item.tip - 4 * 3_600_000, item.tip, 60), item.tip);
    }
    if (best) {
      save.run(best.bid, best.ask, best.at, grain, 1, item.ticker);
      quoted += 1;
    } else save.run(null, null, null, null, 2, item.ticker);
    progress();
    return best ? (best.bid + best.ask) / 2 : null;
  };
  const ladderRows = db.prepare(
    `SELECT ticker, tip, strike, candle_state AS state, pre_bid AS bid, pre_ask AS ask FROM props_markets
     WHERE archived = 1 AND game_key = ? AND player_id = ? AND stat = ? AND tip IS NOT NULL AND open_time < tip - 600000 AND result IN ('yes', 'no') ORDER BY strike`,
  );
  const skip = db.prepare('UPDATE props_markets SET candle_state = 3 WHERE ticker = ? AND candle_state = 0');
  const ladders = db
    .prepare(
      `SELECT DISTINCT m.game_key AS gameKey, m.player_id AS playerId, m.stat FROM props_markets m
       WHERE m.archived = 1 AND m.candle_state = 0 AND m.tip IS NOT NULL AND m.open_time < m.tip - 600000 AND m.result IN ('yes', 'no')
       ORDER BY (SELECT day FROM props_games g WHERE g.game_key = m.game_key) BETWEEN ? AND ? DESC, m.tip DESC`,
    )
    .all(SEASONS[0].from, SEASONS[0].to) as Array<{ gameKey: string; playerId: string; stat: string }>;
  let next = 0;
  const worker = async () => {
    while (next < ladders.length && asked < (options.limit ?? Infinity)) {
      const ladder = ladders[next];
      next += 1;
      try {
        const rows = ladderRows.all(ladder.gameKey, ladder.playerId, ladder.stat) as Array<{ ticker: string; tip: number; strike: number; state: number; bid: number | null; ask: number | null }>;
        const midOf = async (row: (typeof rows)[number]) => {
          if (row.state === 0) {
            const mid = await fetchOne(row);
            row.state = mid === null ? 2 : 1;
            return mid;
          }
          return row.state === 1 && row.bid !== null && row.ask !== null ? (row.bid + row.ask) / 2 : null;
        };
        let low = 0;
        let high = rows.length - 1;
        while (low <= high) {
          const middle = (low + high) >> 1;
          const mid = await midOf(rows[middle]);
          // A strike with no quote tells nothing about which way to go: read the whole ladder instead.
          if (mid === null) {
            for (const row of rows) await midOf(row);
            break;
          }
          if (mid > 0.5) low = middle + 1;
          else high = middle - 1;
        }
        for (const row of rows) if (row.state === 0) skip.run(row.ticker);
      } catch (error) {
        options.log?.(`  ${ladder.gameKey} ${ladder.stat}: ${error instanceof Error ? error.message : error}`);
      }
    }
  };
  await Promise.all(Array.from({ length: options.workers ?? 24 }, worker));
  return { asked, quoted };
}

// Props listed right now for games that have not started, with live quotes.
export interface OpenProp {
  ticker: string;
  stat: 'pts' | 'reb' | 'ast';
  gameKey: string;
  team: string;
  playerId: string;
  player: string;
  strike: number;
  tip: number | null;
  bid: number;
  ask: number;
  bidSize: number;
  askSize: number;
}

export async function fetchOpenProps(): Promise<OpenProp[]> {
  const out: OpenProp[] = [];
  for (const [series, stat] of Object.entries(STAT_SERIES)) {
    await pageMarkets(`series_ticker=${series}&status=open`, false, (page) => {
      for (const raw of page) {
        const row = parsePropMarket(raw, stat);
        const bid = Number(raw.yes_bid_dollars);
        const ask = Number(raw.yes_ask_dollars);
        if (!row || !Number.isFinite(bid) || !Number.isFinite(ask)) continue;
        out.push({
          ticker: row.ticker,
          stat,
          gameKey: row.game_key,
          team: row.team,
          playerId: row.player_id,
          player: row.player,
          strike: row.strike,
          tip: row.tip,
          bid,
          ask,
          bidSize: Number(raw.yes_bid_size_fp ?? 0) || 0,
          askSize: Number(raw.yes_ask_size_fp ?? 0) || 0,
        });
      }
    });
  }
  return out;
}

async function gameStart(gameKey: string): Promise<number | null> {
  const payload = await kalshi<{ milestones?: Array<{ start_date?: string; type?: string }> }>(`/milestones?limit=5&related_event_ticker=${GAME_SERIES}-${gameKey}`);
  const start = payload?.milestones?.find((item) => item.type === 'basketball_game' && item.start_date)?.start_date;
  return start ? Date.parse(start) : null;
}

// Games on Kalshi's board that have not settled: the upcoming schedule, with each game's scheduled
// start from its game record (falling back to the winner market's expected expiry minus three hours).
export async function fetchOpenGames(): Promise<Array<{ gameKey: string; day: string; away: string; home: string; tip: number | null }>> {
  const seen = new Map<string, { gameKey: string; day: string; away: string; home: string; tip: number | null }>();
  await pageMarkets(`series_ticker=${GAME_SERIES}&status=open`, false, (page) => {
    for (const raw of page) {
      const key = raw.ticker.split('-')[1] ?? '';
      const game = parseGameKey(key);
      if (!game || !TEAMS[game.away] || !TEAMS[game.home]) continue;
      const expiry = time(raw.expected_expiration_time);
      seen.set(key, { gameKey: key, ...game, tip: Number.isFinite(expiry) ? expiry - TIP_BEFORE_EXPIRY_MS : null });
    }
  });
  for (const game of seen.values()) {
    try {
      game.tip = (await gameStart(game.gameKey)) ?? game.tip;
    } catch {
      // keep the fallback
    }
  }
  return [...seen.values()];
}

export async function fetchSettled(tickers: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let start = 0; start < tickers.length; start += 80) {
    const payload = await kalshi<{ markets?: RawMarket[] }>(`/markets?limit=200&tickers=${encodeURIComponent(tickers.slice(start, start + 80).join(','))}`);
    for (const market of payload?.markets ?? []) if (market.result) out.set(market.ticker, market.result);
  }
  return out;
}

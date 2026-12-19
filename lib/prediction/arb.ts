import { feeTerms, priceLock, type LockQuote } from '@/lib/prediction/fees';
import { fetchKalshiBook, fetchKalshiByTicker, fetchKalshiMarkets, fetchKalshiSeriesFee, parseKalshiMarket, type BookLevel } from '@/lib/prediction/kalshi';
import { matchMarkets } from '@/lib/prediction/match';
import { fetchPolymarketBook, fetchPolymarketById, fetchPolymarketMarkets, parseGammaFor } from '@/lib/prediction/polymarket';
import { checkSportsRules, matchSports } from '@/lib/prediction/sports';
import { checkRules, type RuleCheck, type RuleVerdict } from '@/lib/prediction/rules';
import type { PredictionMarket } from '@/lib/prediction/types';
import { getDb } from '@/lib/research/db';

// The Kalshi / Polymarket arbitrage tracker. READ-ONLY: it reads public prices and writes to Lagoon's
// own database. Nothing in this file can place, change or cancel an order on either venue, and it
// holds no account credentials.
//
// Each pass:
//   1. (every few hours) reads every open market on both venues and pairs up matching questions;
//   2. re-reads the quotes for every tracked pair, and the full order book where a spread is close;
//   3. prices "buy YES on one venue, NO on the other" in both directions, net of each venue's fees;
//   4. logs one row per pair, and opens or closes an "opportunity" when a spread clears costs.
//
// A spread counts only in a direction the two venues' resolution rules support (see rules.ts).

export const ARB_SETTINGS = {
  // A pair is flagged when it nets at least this much per $1 pair after both venues' fees...
  minNet: Number(process.env.LAGOON_ARB_MIN_NET ?? 0.005),
  // ...on at least this many contracts.
  minDepth: Number(process.env.LAGOON_ARB_MIN_DEPTH ?? 10),
  // Money in a pair is stuck until the question resolves. A flagged pair that earns less than this a
  // year is marked "thin": it clears fees but not the cost of tying the money up.
  hurdle: Number(process.env.LAGOON_ARB_HURDLE ?? 0.05),
  // Read the full order books when the top-of-book spread is within this of break-even before fees.
  bookWithin: 0.01,
  maxBooksPerPass: 60,
  // A spread that can absorb less than this many dollars before it closes is marked as a thin book.
  thinDollars: 100,
  rediscoverAfterMs: 6 * 3_600_000,
};

export type Direction = 'yes-polymarket' | 'yes-kalshi';
export type Tier = 'actionable' | 'thin' | 'unverified' | 'blocked' | 'none';
export type ReviewVerdict = 'same' | 'wider-polymarket' | 'wider-kalshi' | 'different';

export function ensureArbSchema() {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS arb_pairs (
      id             TEXT PRIMARY KEY,          -- <polymarket id>:<kalshi ticker>
      pm_id          TEXT NOT NULL,
      ks_ticker      TEXT NOT NULL,
      pm_title       TEXT NOT NULL,
      ks_title       TEXT NOT NULL,
      pm_url         TEXT,
      ks_url         TEXT,
      pm_token       TEXT,
      ks_series      TEXT,
      pm_rules       TEXT,
      ks_rules       TEXT,
      similarity     REAL NOT NULL,
      first_seen     INTEGER NOT NULL,
      last_matched   INTEGER NOT NULL,          -- last discovery pass that still paired them
      closes_at      INTEGER,                   -- the later of the two closing times
      pm_fee_rate    REAL,
      pm_fee_exp     REAL,
      ks_fee_mult    REAL,
      auto_verdict   TEXT NOT NULL,
      auto_wider     TEXT,
      auto_checks    TEXT NOT NULL,             -- JSON RuleCheck[]
      review_verdict TEXT,                      -- a person's (or reviewing Claude's) reading of both rule texts
      review_note    TEXT,
      reviewed_at    INTEGER,
      reviewed_by    TEXT,
      active         INTEGER NOT NULL DEFAULT 1
    );

    -- Append-only: one row per tracked pair per pass.
    CREATE TABLE IF NOT EXISTS arb_quotes (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      pair_id   TEXT NOT NULL,
      at        INTEGER NOT NULL,
      pm_bid    REAL, pm_ask REAL, ks_bid REAL, ks_ask REAL,
      direction TEXT,                 -- the better direction the rules allow, or the better raw one if none is allowed
      allowed   INTEGER NOT NULL,     -- 1 = the rules support that direction
      gross     REAL,                 -- per $1 pair at the best prices, before fees
      fee_pm    REAL,
      fee_ks    REAL,
      net       REAL,                 -- gross minus both fees
      depth     REAL,                 -- pairs available while each still nets above zero
      profit    REAL,                 -- dollars locked across that depth
      cost      REAL,
      annualized REAL,                -- net / cost, scaled to a year by days to resolution
      from_book INTEGER NOT NULL,     -- 1 = priced from full order books, 0 = from top-of-book quotes
      tier      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS arb_quotes_pair ON arb_quotes (pair_id, at);
    CREATE INDEX IF NOT EXISTS arb_quotes_at ON arb_quotes (at);

    -- One row per pass, so hours the tracker did not run are visible.
    CREATE TABLE IF NOT EXISTS arb_passes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      at          INTEGER NOT NULL,
      discovered  INTEGER NOT NULL,   -- 1 = this pass re-read every market and re-matched
      pm_markets  INTEGER,
      ks_markets  INTEGER,
      pairs       INTEGER NOT NULL,
      quoted      INTEGER NOT NULL,
      books       INTEGER NOT NULL,
      flagged     INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      errors      TEXT NOT NULL DEFAULT ''
    );

    -- A stretch of passes during which a pair stayed flagged. This is what an alert points at.
    CREATE TABLE IF NOT EXISTS arb_opportunities (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      pair_id    TEXT NOT NULL,
      direction  TEXT NOT NULL,
      tier       TEXT NOT NULL,       -- best tier reached
      opened_at  INTEGER NOT NULL,
      last_at    INTEGER NOT NULL,
      closed_at  INTEGER,
      passes     INTEGER NOT NULL,
      first_net  REAL NOT NULL,
      peak_net   REAL NOT NULL,
      peak_at    INTEGER NOT NULL,
      peak_depth REAL NOT NULL,
      peak_profit REAL NOT NULL,
      last_net   REAL NOT NULL,
      alerted_at INTEGER              -- when a person was told; NULL = not yet
    );
    CREATE INDEX IF NOT EXISTS arb_opps_pair ON arb_opportunities (pair_id, closed_at);
  `);
  // Added with sports: what kind of pair it is, when the game starts, and whether the automatic rules
  // reading rests on templates that have been read (so it counts without a pair-by-pair review).
  const columns = new Set((getDb().prepare('PRAGMA table_info(arb_pairs)').all() as Array<{ name: string }>).map((column) => column.name));
  if (!columns.has('kind')) getDb().exec("ALTER TABLE arb_pairs ADD COLUMN kind TEXT NOT NULL DEFAULT 'question'");
  if (!columns.has('starts_at')) getDb().exec('ALTER TABLE arb_pairs ADD COLUMN starts_at INTEGER');
  if (!columns.has('league')) getDb().exec('ALTER TABLE arb_pairs ADD COLUMN league TEXT');
  if (!columns.has('auto_trusted')) getDb().exec('ALTER TABLE arb_pairs ADD COLUMN auto_trusted INTEGER NOT NULL DEFAULT 0');
}

interface PairRow {
  id: string;
  pm_id: string;
  ks_ticker: string;
  pm_title: string;
  ks_title: string;
  pm_url: string | null;
  ks_url: string | null;
  pm_token: string | null;
  ks_series: string | null;
  pm_rules: string | null;
  ks_rules: string | null;
  similarity: number;
  first_seen: number;
  last_matched: number;
  closes_at: number | null;
  pm_fee_rate: number | null;
  pm_fee_exp: number | null;
  ks_fee_mult: number | null;
  auto_verdict: RuleVerdict;
  auto_wider: 'polymarket' | 'kalshi' | null;
  auto_checks: string;
  review_verdict: ReviewVerdict | null;
  review_note: string | null;
  reviewed_at: number | null;
  reviewed_by: string | null;
  active: number;
  kind: 'question' | 'sports';
  starts_at: number | null;
  league: string | null;
  auto_trusted: number;
}

// Which directions do the rules support? A review, where there is one, replaces the automatic reading.
export function allowedDirections(pair: Pick<PairRow, 'auto_verdict' | 'auto_wider' | 'review_verdict'> & { auto_trusted?: number | null }): { directions: Direction[]; verified: boolean } {
  const trusted = Boolean(pair.auto_trusted);
  if (pair.review_verdict) {
    if (pair.review_verdict === 'different') return { directions: [], verified: true };
    if (pair.review_verdict === 'wider-polymarket') return { directions: ['yes-polymarket'], verified: true };
    if (pair.review_verdict === 'wider-kalshi') return { directions: ['yes-kalshi'], verified: true };
    return { directions: ['yes-polymarket', 'yes-kalshi'], verified: true };
  }
  if (pair.auto_verdict === 'different') return { directions: [], verified: false };
  if (pair.auto_verdict === 'one-way') return { directions: [pair.auto_wider === 'kalshi' ? 'yes-kalshi' : 'yes-polymarket'], verified: trusted };
  return { directions: ['yes-polymarket', 'yes-kalshi'], verified: trusted };
}

export interface PassResult {
  at: number;
  discovered: boolean;
  polymarketCount: number | null;
  kalshiCount: number | null;
  pairs: number;
  quoted: number;
  books: number;
  flagged: number;
  opened: OpportunityView[];
  closed: number;
  newPairs: string[];
  errors: string[];
  durationMs: number;
}

const running = globalThis as typeof globalThis & { __lagoonArbPass?: Promise<PassResult> };

export function arbPass(options: { discover?: boolean | 'auto' } = {}): Promise<PassResult> {
  if (running.__lagoonArbPass) return running.__lagoonArbPass;
  running.__lagoonArbPass = runPass(options).finally(() => {
    running.__lagoonArbPass = undefined;
  });
  return running.__lagoonArbPass;
}

function top(price: number | null, size: number | null | undefined): BookLevel[] {
  // Size unknown (Polymarket's listing gives none): assume a token amount so depth is not overstated.
  return price === null ? [] : [{ price, size: size && size > 0 ? size : 1 }];
}

async function runPass(options: { discover?: boolean | 'auto' }): Promise<PassResult> {
  ensureArbSchema();
  const db = getDb();
  const started = Date.now();
  const errors: string[] = [];
  const newPairs: string[] = [];

  const lastDiscovery = (db.prepare('SELECT MAX(at) AS at FROM arb_passes WHERE discovered = 1').get() as { at: number | null }).at;
  const discover = options.discover === true || (options.discover !== false && (!lastDiscovery || started - lastDiscovery > ARB_SETTINGS.rediscoverAfterMs));

  let polymarketCount: number | null = null;
  let kalshiCount: number | null = null;
  const fresh = new Map<string, { polymarket: PredictionMarket; kalshi: PredictionMarket }>();

  if (discover) {
    const [pm, ks] = await Promise.allSettled([fetchPolymarketMarkets(), fetchKalshiMarkets()]);
    if (pm.status === 'rejected') errors.push(`Polymarket listing: ${pm.reason instanceof Error ? pm.reason.message : 'unavailable'}`);
    if (ks.status === 'rejected') errors.push(`Kalshi listing: ${ks.reason instanceof Error ? ks.reason.message : 'unavailable'}`);
    if (pm.status === 'fulfilled' && ks.status === 'fulfilled') {
      polymarketCount = pm.value.length;
      kalshiCount = ks.value.length;
      const upsert = db.prepare(`
        INSERT INTO arb_pairs (id, pm_id, ks_ticker, pm_title, ks_title, pm_url, ks_url, pm_token, ks_series, pm_rules, ks_rules, similarity,
          first_seen, last_matched, closes_at, pm_fee_rate, pm_fee_exp, auto_verdict, auto_wider, auto_checks, active, kind, starts_at, league, auto_trusted)
        VALUES (@id, @pm_id, @ks_ticker, @pm_title, @ks_title, @pm_url, @ks_url, @pm_token, @ks_series, @pm_rules, @ks_rules, @similarity,
          @at, @at, @closes_at, @pm_fee_rate, @pm_fee_exp, @auto_verdict, @auto_wider, @auto_checks, 1, @kind, @starts_at, @league, @auto_trusted)
        ON CONFLICT (id) DO UPDATE SET pm_title = excluded.pm_title, ks_title = excluded.ks_title, pm_url = excluded.pm_url, ks_url = excluded.ks_url,
          pm_token = excluded.pm_token, ks_series = excluded.ks_series, pm_rules = excluded.pm_rules, ks_rules = excluded.ks_rules,
          similarity = excluded.similarity, last_matched = excluded.last_matched, closes_at = excluded.closes_at, pm_fee_rate = excluded.pm_fee_rate,
          pm_fee_exp = excluded.pm_fee_exp, auto_verdict = excluded.auto_verdict, auto_wider = excluded.auto_wider, auto_checks = excluded.auto_checks, active = 1,
          kind = excluded.kind, starts_at = excluded.starts_at, league = excluded.league, auto_trusted = excluded.auto_trusted
      `);
      const exists = db.prepare('SELECT 1 FROM arb_pairs WHERE id = ?');
      // Questions are paired on wording; games on teams, side and start time.
      const matched = matchMarkets(pm.value.filter((market) => !market.sport), ks.value.filter((market) => !market.sport), { limit: 400 });
      const games = matchSports(pm.value, ks.value)
        // Once a game starts the two venues' prices are read seconds apart while both are moving, so only games still to start are tracked.
        .filter((pair) => (pair.polymarket.sport?.startsAt ?? 0) > started + 5 * 60_000)
        .map((pair) => ({ ...pair, report: checkSportsRules(pair.polymarket, pair.kalshi, pair) }));
      db.transaction(() => {
        for (const pair of [...matched.map((item) => ({ ...item, report: null as null | ReturnType<typeof checkSportsRules> })), ...games]) {
          const id = `${pair.polymarket.id}:${pair.kalshi.id}`;
          const sport = pair.report ? pair.polymarket.sport : undefined;
          const report = pair.report ?? checkRules(pair.polymarket, pair.kalshi);
          if (!exists.get(id)) newPairs.push(id);
          const closes = [pair.polymarket.closesAt, pair.kalshi.closesAt].filter((value): value is number => value !== null);
          upsert.run({
            id,
            pm_id: pair.polymarket.id,
            ks_ticker: pair.kalshi.id,
            pm_title: pair.polymarket.title,
            ks_title: pair.kalshi.title,
            pm_url: pair.polymarket.url ?? null,
            ks_url: pair.kalshi.url ?? null,
            pm_token: pair.polymarket.historyKey ?? null,
            ks_series: pair.kalshi.seriesTicker ?? null,
            pm_rules: pair.polymarket.rules ?? null,
            ks_rules: pair.kalshi.rules ?? null,
            similarity: pair.similarity,
            at: started,
            // A game pays out soon after it ends, well before either market's listed closing time.
            closes_at: sport?.startsAt ? sport.startsAt + 6 * 3_600_000 : closes.length ? Math.max(...closes) : null,
            kind: sport ? 'sports' : 'question',
            starts_at: sport?.startsAt ?? null,
            league: sport ? pair.kalshi.sport?.league ?? sport.league ?? null : null,
            auto_trusted: pair.report?.recognised ? 1 : 0,
            pm_fee_rate: pair.polymarket.feeRate ?? null,
            pm_fee_exp: pair.polymarket.feeExponent ?? null,
            auto_verdict: report.verdict,
            auto_wider: report.widerYes,
            auto_checks: JSON.stringify(report.checks),
          });
          fresh.set(id, { polymarket: pair.polymarket, kalshi: pair.kalshi });
        }
        // A pair the matcher no longer finds has usually closed on one venue. Keep its history, stop quoting it.
        db.prepare('UPDATE arb_pairs SET active = 0 WHERE last_matched < ? AND active = 1').run(started);
      })();
    }
  }

  // Games that have started since the last look.
  db.prepare("UPDATE arb_pairs SET active = 0 WHERE kind = 'sports' AND active = 1 AND starts_at IS NOT NULL AND starts_at <= ?").run(started);
  const pairs = db.prepare('SELECT * FROM arb_pairs WHERE active = 1').all() as PairRow[];

  // Kalshi's fee multiplier hangs off the series; read it once per series.
  const setFee = db.prepare('UPDATE arb_pairs SET ks_fee_mult = ? WHERE ks_series = ?');
  const knownFee = db.prepare('SELECT ks_fee_mult AS multiplier FROM arb_pairs WHERE ks_series = ? AND ks_fee_mult IS NOT NULL LIMIT 1');
  for (const series of new Set(pairs.filter((pair) => pair.ks_fee_mult === null && pair.ks_series).map((pair) => pair.ks_series as string))) {
    try {
      const fee = (knownFee.get(series) as { multiplier: number } | undefined) ?? (await fetchKalshiSeriesFee(series));
      setFee.run(fee.multiplier, series);
      for (const pair of pairs) if (pair.ks_series === series) pair.ks_fee_mult = fee.multiplier;
    } catch (error) {
      errors.push(`Kalshi fee for ${series}: ${error instanceof Error ? error.message : 'unavailable'}`);
    }
  }

  // Quotes: from the listing just read, or re-read for the tracked markets only.
  const quotes = new Map<string, { polymarket: PredictionMarket; kalshi: PredictionMarket }>(fresh);
  const stale = pairs.filter((pair) => !quotes.has(pair.id));
  if (stale.length > 0) {
    const [pm, ks] = await Promise.allSettled([fetchPolymarketById(stale.map((pair) => pair.pm_id)), fetchKalshiByTicker(stale.map((pair) => pair.ks_ticker))]);
    if (pm.status === 'rejected') errors.push(`Polymarket quotes: ${pm.reason instanceof Error ? pm.reason.message : 'unavailable'}`);
    if (ks.status === 'rejected') errors.push(`Kalshi quotes: ${ks.reason instanceof Error ? ks.reason.message : 'unavailable'}`);
    if (pm.status === 'fulfilled' && ks.status === 'fulfilled') {
      const retire = db.prepare('UPDATE arb_pairs SET active = 0 WHERE id = ?');
      for (const pair of stale) {
        const rawPm = pm.value.get(pair.pm_id.split('#')[0]);
        const rawKs = ks.value.get(pair.ks_ticker);
        const polymarket = rawPm ? parseGammaFor(pair.pm_id, rawPm) : null;
        const kalshi = rawKs ? parseKalshiMarket(rawKs) : null;
        if (polymarket && kalshi) quotes.set(pair.id, { polymarket, kalshi });
        // Closed or delisted on a venue: nothing left to track.
        else if ((rawPm && !polymarket) || (rawKs && !kalshi)) retire.run(pair.id);
      }
    }
  }

  const insert = db.prepare(`
    INSERT INTO arb_quotes (pair_id, at, pm_bid, pm_ask, ks_bid, ks_ask, direction, allowed, gross, fee_pm, fee_ks, net, depth, profit, cost, annualized, from_book, tier)
    VALUES (@pair_id, @at, @pm_bid, @pm_ask, @ks_bid, @ks_ask, @direction, @allowed, @gross, @fee_pm, @fee_ks, @net, @depth, @profit, @cost, @annualized, @from_book, @tier)
  `);

  let books = 0;
  let quoted = 0;
  let flagged = 0;
  const opened: number[] = [];
  let closed = 0;

  // Order books are rationed per pass, so read them for the widest top-of-book spreads first.
  const roughGross = (pair: PairRow): number => {
    const quote = quotes.get(pair.id);
    if (!quote) return -9;
    const { polymarket: p, kalshi: k } = quote;
    const a = p.yesAsk !== null && k.yesBid !== null ? k.yesBid - p.yesAsk : -9;
    const b = k.yesAsk !== null && p.yesBid !== null ? p.yesBid - k.yesAsk : -9;
    return Math.max(a, b);
  };
  // Pairs the rules rule out come last: their spreads are logged but never acted on.
  const usable = (pair: PairRow) => (allowedDirections(pair).directions.length > 0 ? 1 : 0);
  // Then pairs whose rules have been read, so unreviewed look-alikes cannot use up the ration.
  const checked = (pair: PairRow) => (allowedDirections(pair).verified ? 1 : 0);
  pairs.sort((a, b) => usable(b) - usable(a) || checked(b) - checked(a) || roughGross(b) - roughGross(a));

  for (const pair of pairs) {
    const quote = quotes.get(pair.id);
    if (!quote) continue;
    const { polymarket, kalshi } = quote;
    const fees = feeTerms({ kalshiMultiplier: pair.ks_fee_mult, polymarketRate: polymarket.feeRate ?? pair.pm_fee_rate, polymarketExponent: polymarket.feeExponent ?? pair.pm_fee_exp });
    const { directions, verified } = allowedDirections(pair);

    // Top of book first. Buying NO costs one minus the best YES bid.
    let pmBook = { yes: top(polymarket.yesAsk, null), no: top(polymarket.yesBid === null ? null : 1 - polymarket.yesBid, null) };
    let ksBook = { yes: top(kalshi.yesAsk, kalshi.yesAskSize), no: top(kalshi.yesBid === null ? null : 1 - kalshi.yesBid, kalshi.yesBidSize) };
    const price = () => ({
      'yes-polymarket': priceLock('polymarket', pmBook.yes, ksBook.no, fees),
      'yes-kalshi': priceLock('kalshi', ksBook.yes, pmBook.no, fees),
    });
    let priced = price();
    let fromBook = false;

    const near = Object.values(priced).some((lock) => lock !== null && lock.gross > -ARB_SETTINGS.bookWithin);
    if (near && pair.pm_token && books < ARB_SETTINGS.maxBooksPerPass) {
      try {
        // Polymarket's listing lags its order book by a tick or two, so the book is the price that counts.
        [pmBook, ksBook] = await Promise.all([fetchPolymarketBook(pair.pm_token), fetchKalshiBook(pair.ks_ticker)]);
        priced = price();
        fromBook = true;
        books += 1;
      } catch (error) {
        errors.push(`Order book for ${pair.ks_ticker}: ${error instanceof Error ? error.message : 'unavailable'}`);
      }
    }

    const better = (candidates: Direction[]): Direction | null =>
      candidates.filter((direction) => priced[direction] !== null).sort((a, b) => (priced[b] as LockQuote).net - (priced[a] as LockQuote).net)[0] ?? null;
    const allowedBest = better(directions);
    const direction = allowedBest ?? better(['yes-polymarket', 'yes-kalshi']);
    const lock = direction ? priced[direction] : null;
    const allowed = allowedBest !== null;

    const days = pair.closes_at ? Math.max(1, (pair.closes_at - started) / 86_400_000) : null;
    const perDollar = lock && lock.depth > 0 && lock.cost > 0 ? lock.profit / lock.cost : null;
    const annualized = perDollar !== null && days !== null ? perDollar * (365 / days) : null;

    let tier: Tier = 'none';
    const clears = lock !== null && lock.net >= ARB_SETTINGS.minNet && fromBook && lock.depth >= ARB_SETTINGS.minDepth;
    if (clears) {
      if (!allowed) tier = 'blocked';
      else if (!verified) tier = 'unverified';
      else tier = annualized !== null && annualized >= ARB_SETTINGS.hurdle ? 'actionable' : 'thin';
    }

    insert.run({
      pair_id: pair.id,
      at: started,
      pm_bid: polymarket.yesBid,
      pm_ask: fromBook ? pmBook.yes[0]?.price ?? null : polymarket.yesAsk,
      ks_bid: kalshi.yesBid,
      ks_ask: kalshi.yesAsk,
      direction,
      allowed: allowed ? 1 : 0,
      gross: lock?.gross ?? null,
      fee_pm: lock ? (direction === 'yes-polymarket' ? lock.feeYes : lock.feeNo) : null,
      fee_ks: lock ? (direction === 'yes-polymarket' ? lock.feeNo : lock.feeYes) : null,
      net: lock?.net ?? null,
      depth: lock && fromBook ? lock.depth : null,
      profit: lock && fromBook ? lock.profit : null,
      cost: lock && fromBook ? lock.cost : null,
      annualized,
      from_book: fromBook ? 1 : 0,
      tier,
    });
    quoted += 1;

    // Opportunities: a blocked spread is logged in arb_quotes but is not one.
    const open = db.prepare('SELECT * FROM arb_opportunities WHERE pair_id = ? AND closed_at IS NULL').get(pair.id) as
      | { id: number; direction: string; tier: Tier; peak_net: number }
      | undefined;
    const live = tier === 'actionable' || tier === 'thin' || tier === 'unverified';
    if (live && lock && direction) {
      flagged += 1;
      if (open && open.direction === direction) {
        const rank: Record<string, number> = { actionable: 3, thin: 2, unverified: 1 };
        db.prepare(
          `UPDATE arb_opportunities SET last_at = @at, passes = passes + 1, last_net = @net, tier = @tier,
             peak_net = MAX(peak_net, @net), peak_at = CASE WHEN @net > peak_net THEN @at ELSE peak_at END,
             peak_depth = CASE WHEN @net > peak_net THEN @depth ELSE peak_depth END,
             peak_profit = MAX(peak_profit, @profit) WHERE id = @id`,
        ).run({ at: started, net: lock.net, depth: lock.depth, profit: lock.profit, id: open.id, tier: (rank[tier] ?? 0) > (rank[open.tier] ?? 0) ? tier : open.tier });
      } else {
        if (open) {
          db.prepare('UPDATE arb_opportunities SET closed_at = ? WHERE id = ?').run(started, open.id);
          closed += 1;
        }
        const row = db
          .prepare(
            `INSERT INTO arb_opportunities (pair_id, direction, tier, opened_at, last_at, passes, first_net, peak_net, peak_at, peak_depth, peak_profit, last_net)
             VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
          )
          .run(pair.id, direction, tier, started, started, lock.net, lock.net, started, lock.depth, lock.profit, lock.net);
        opened.push(Number(row.lastInsertRowid));
      }
    } else if (open) {
      db.prepare('UPDATE arb_opportunities SET closed_at = ? WHERE id = ?').run(started, open.id);
      closed += 1;
    }
  }

  const durationMs = Date.now() - started;
  db.prepare(
    'INSERT INTO arb_passes (at, discovered, pm_markets, ks_markets, pairs, quoted, books, flagged, duration_ms, errors) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(started, polymarketCount !== null ? 1 : 0, polymarketCount, kalshiCount, pairs.length, quoted, books, flagged, durationMs, errors.join(' | '));

  const view = arbView();
  return {
    at: started,
    discovered: polymarketCount !== null,
    polymarketCount,
    kalshiCount,
    pairs: pairs.length,
    quoted,
    books,
    flagged,
    opened: view.opportunities.filter((item) => opened.includes(item.id)),
    closed,
    newPairs,
    errors,
    durationMs,
  };
}

// A person's reading of both rule texts. It replaces the automatic verdict from the next pass on.
export function reviewPair(input: { pairId: string; verdict: ReviewVerdict | 'clear'; note?: string; by?: string }): string | true {
  ensureArbSchema();
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM arb_pairs WHERE id = ?').get(input.pairId)) return 'No such pair.';
  if (input.verdict === 'clear') {
    db.prepare('UPDATE arb_pairs SET review_verdict = NULL, review_note = NULL, reviewed_at = NULL, reviewed_by = NULL WHERE id = ?').run(input.pairId);
    return true;
  }
  if (!['same', 'wider-polymarket', 'wider-kalshi', 'different'].includes(input.verdict)) return 'Unknown verdict.';
  db.prepare('UPDATE arb_pairs SET review_verdict = ?, review_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?').run(
    input.verdict,
    (input.note ?? '').slice(0, 1000),
    Date.now(),
    (input.by ?? 'you').slice(0, 40),
    input.pairId,
  );
  return true;
}

export function markAlerted(ids: number[]) {
  ensureArbSchema();
  const mark = getDb().prepare('UPDATE arb_opportunities SET alerted_at = ? WHERE id = ? AND alerted_at IS NULL');
  for (const id of ids) mark.run(Date.now(), id);
}

export interface PairView {
  id: string;
  polymarket: { id: string; title: string; url: string | null; rules: string | null; bid: number | null; ask: number | null; feeRate: number | null };
  kalshi: { ticker: string; title: string; url: string | null; rules: string | null; bid: number | null; ask: number | null; feeMultiplier: number | null };
  similarity: number;
  firstSeen: number;
  closesAt: number | null;
  active: boolean;
  kind: 'question' | 'sports';
  startsAt: number | null;
  league: string | null;
  autoTrusted: boolean; // the automatic reading rests on rule templates that have been read
  thinBook: boolean; // the spread closes after less than ARB_SETTINGS.thinDollars
  autoVerdict: RuleVerdict;
  autoWider: 'polymarket' | 'kalshi' | null;
  checks: RuleCheck[];
  review: { verdict: ReviewVerdict; note: string; at: number; by: string } | null;
  latest: {
    at: number;
    direction: Direction | null;
    allowed: boolean;
    gross: number | null;
    feePolymarket: number | null;
    feeKalshi: number | null;
    net: number | null;
    depth: number | null;
    profit: number | null;
    cost: number | null;
    annualized: number | null;
    fromBook: boolean;
    tier: Tier;
  } | null;
  history: Array<{ at: number; net: number | null; gross: number | null; tier: Tier }>;
}

export interface OpportunityView {
  id: number;
  pairId: string;
  title: string;
  direction: Direction;
  tier: Tier;
  openedAt: number;
  lastAt: number;
  closedAt: number | null;
  passes: number;
  firstNet: number;
  peakNet: number;
  peakDepth: number;
  peakProfit: number;
  lastNet: number;
  alertedAt: number | null;
}

export interface ArbView {
  asOf: number;
  settings: typeof ARB_SETTINGS;
  pairs: PairView[];
  opportunities: OpportunityView[];
  passes: Array<{ at: number; discovered: boolean; pmMarkets: number | null; ksMarkets: number | null; pairs: number; quoted: number; books: number; flagged: number; durationMs: number; errors: string }>;
  totals: { tracked: number; flaggedNow: number; actionableNow: number; reviewed: number; different: number; passes: number; firstPass: number | null; lastPass: number | null; quotes: number };
}

const HISTORY_POINTS = 120;

export function arbView(): ArbView {
  ensureArbSchema();
  const db = getDb();
  // Finished games pile up by the hundred a day; keep only the ones that were ever flagged.
  const rows = db
    .prepare("SELECT * FROM arb_pairs WHERE kind != 'sports' OR active = 1 OR id IN (SELECT pair_id FROM arb_opportunities) ORDER BY first_seen")
    .all() as PairRow[];
  const latest = db.prepare('SELECT * FROM arb_quotes WHERE pair_id = ? ORDER BY at DESC LIMIT ?');

  const flaggedOnce = new Set((db.prepare('SELECT DISTINCT pair_id FROM arb_opportunities').all() as Array<{ pair_id: string }>).map((item) => item.pair_id));

  const pairs: PairView[] = rows.map((row) => {
    // Hundreds of games are tracked at once and most never open a spread, so they carry a short trail.
    const quotes = latest.all(row.id, row.kind === 'sports' && !flaggedOnce.has(row.id) ? 12 : HISTORY_POINTS) as Array<Record<string, number | string | null>>;
    const last = quotes[0];
    return {
      id: row.id,
      polymarket: { id: row.pm_id, title: row.pm_title, url: row.pm_url, rules: row.pm_rules, bid: (last?.pm_bid as number | null) ?? null, ask: (last?.pm_ask as number | null) ?? null, feeRate: row.pm_fee_rate },
      kalshi: { ticker: row.ks_ticker, title: row.ks_title, url: row.ks_url, rules: row.ks_rules, bid: (last?.ks_bid as number | null) ?? null, ask: (last?.ks_ask as number | null) ?? null, feeMultiplier: row.ks_fee_mult },
      similarity: row.similarity,
      firstSeen: row.first_seen,
      closesAt: row.closes_at,
      active: row.active === 1,
      kind: row.kind,
      startsAt: row.starts_at,
      league: row.league,
      autoTrusted: row.auto_trusted === 1,
      thinBook: last?.from_book === 1 && typeof last.cost === 'number' && last.cost < ARB_SETTINGS.thinDollars,
      autoVerdict: row.auto_verdict,
      autoWider: row.auto_wider,
      checks: JSON.parse(row.auto_checks) as RuleCheck[],
      review: row.review_verdict ? { verdict: row.review_verdict, note: row.review_note ?? '', at: row.reviewed_at ?? 0, by: row.reviewed_by ?? '' } : null,
      latest: last
        ? {
            at: last.at as number,
            direction: last.direction as Direction | null,
            allowed: last.allowed === 1,
            gross: last.gross as number | null,
            feePolymarket: last.fee_pm as number | null,
            feeKalshi: last.fee_ks as number | null,
            net: last.net as number | null,
            depth: last.depth as number | null,
            profit: last.profit as number | null,
            cost: last.cost as number | null,
            annualized: last.annualized as number | null,
            fromBook: last.from_book === 1,
            tier: last.tier as Tier,
          }
        : null,
      history: quotes.map((quote) => ({ at: quote.at as number, net: quote.net as number | null, gross: quote.gross as number | null, tier: quote.tier as Tier })).reverse(),
    };
  });

  const titles = new Map(rows.map((row) => [row.id, row.pm_title]));
  const opportunities = (db.prepare('SELECT * FROM arb_opportunities ORDER BY closed_at IS NOT NULL, opened_at DESC LIMIT 200').all() as Array<Record<string, number | string | null>>).map(
    (row): OpportunityView => ({
      id: row.id as number,
      pairId: row.pair_id as string,
      title: titles.get(row.pair_id as string) ?? (row.pair_id as string),
      direction: row.direction as Direction,
      tier: row.tier as Tier,
      openedAt: row.opened_at as number,
      lastAt: row.last_at as number,
      closedAt: row.closed_at as number | null,
      passes: row.passes as number,
      firstNet: row.first_net as number,
      peakNet: row.peak_net as number,
      peakDepth: row.peak_depth as number,
      peakProfit: row.peak_profit as number,
      lastNet: row.last_net as number,
      alertedAt: row.alerted_at as number | null,
    }),
  );

  const passes = (db.prepare('SELECT * FROM arb_passes ORDER BY at DESC LIMIT 400').all() as Array<Record<string, number | string | null>>).map((row) => ({
    at: row.at as number,
    discovered: row.discovered === 1,
    pmMarkets: row.pm_markets as number | null,
    ksMarkets: row.ks_markets as number | null,
    pairs: row.pairs as number,
    quoted: row.quoted as number,
    books: row.books as number,
    flagged: row.flagged as number,
    durationMs: row.duration_ms as number,
    errors: row.errors as string,
  }));
  const span = db.prepare('SELECT COUNT(*) AS n, MIN(at) AS first, MAX(at) AS last FROM arb_passes').get() as { n: number; first: number | null; last: number | null };
  const quoteCount = (db.prepare('SELECT COUNT(*) AS n FROM arb_quotes').get() as { n: number }).n;
  const active = pairs.filter((pair) => pair.active);
  const liveTier = (pair: PairView) => (pair.latest && pair.latest.at === span.last ? pair.latest.tier : 'none');

  return {
    asOf: Date.now(),
    settings: ARB_SETTINGS,
    pairs,
    opportunities,
    passes,
    totals: {
      tracked: active.length,
      flaggedNow: active.filter((pair) => ['actionable', 'thin', 'unverified'].includes(liveTier(pair))).length,
      actionableNow: active.filter((pair) => liveTier(pair) === 'actionable').length,
      reviewed: active.filter((pair) => pair.review).length,
      different: active.filter((pair) => allowedDirections({ auto_verdict: pair.autoVerdict, auto_wider: pair.autoWider, review_verdict: pair.review?.verdict ?? null, auto_trusted: pair.autoTrusted ? 1 : 0 }).directions.length === 0).length,
      passes: span.n,
      firstPass: span.first,
      lastPass: span.last,
      quotes: quoteCount,
    },
  };
}

// Given one market, the same question on the other venue, if the tracker has paired them. `safe` says
// whether the rules support treating the two as the same bet in at least one direction.
export function twinsFor(venue: 'polymarket' | 'kalshi', marketId: string): Array<{ pairId: string; venue: 'polymarket' | 'kalshi'; marketId: string; title: string; url: string | null; safe: boolean; verified: boolean }> {
  ensureArbSchema();
  const rows = getDb()
    .prepare(`SELECT * FROM arb_pairs WHERE ${venue === 'polymarket' ? 'pm_id' : 'ks_ticker'} = ? ORDER BY active DESC, similarity DESC`)
    .all(marketId) as PairRow[];
  return rows.map((row) => {
    const { directions, verified } = allowedDirections(row);
    return venue === 'polymarket'
      ? { pairId: row.id, venue: 'kalshi' as const, marketId: row.ks_ticker, title: row.ks_title, url: row.ks_url, safe: directions.length > 0, verified }
      : { pairId: row.id, venue: 'polymarket' as const, marketId: row.pm_id, title: row.pm_title, url: row.pm_url, safe: directions.length > 0, verified };
  });
}

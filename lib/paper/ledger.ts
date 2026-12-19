// Paper trading: a ledger of pretend trades, priced with the same delayed public data the rest of Lagoon
// reads. No broker, no orders, no money. It exists to answer one question honestly: had this rule been
// followed from the day it was written down, what would have happened?
//
// The rules, kept deliberately the same as the hypothesis tester so the two can be compared:
//   - A trade enters at the first daily close after its reason was known (an hour's notice before the
//     close is required), and only at a close that is final. A bar still forming is never used.
//   - A rule-driven trade leaves at the close a fixed number of trading days later.
//   - Half the round-trip cost is charged on the way in and half on the way out.
//   - A hypothesis only trades events first known after it was enrolled. Nothing is backdated.
//   - No leverage: a trade that would take open exposure above equity is skipped and logged.
//
// What it does not model: contract sizes, margin, futures rolls, dividends, borrow costs, slippage beyond
// the flat cost, and intraday prices. Profit is the instrument's percentage move times the dollars put on.

import { nanoid } from 'nanoid';

import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { INSTRUMENT_BY_ID, type Instrument } from '@/lib/markets/instruments';
import { getDb } from '@/lib/research/db';
import { firstCloseOnOrAfter, firstTradableDayKey, utcDay, type DailyClose } from '@/lib/research/event-study';
import type { Direction, HypothesisSpec } from '@/lib/research/hypothesis';
import { loadEvents, loadPrices } from '@/lib/research/queries';

export const DEFAULT_CAPITAL = 100_000;
export const DEFAULT_TRADE_NOTIONAL = 5_000;
export const MANUAL_COST_BPS = 10;

export type PaperStatus = 'pending' | 'open' | 'closed' | 'skipped' | 'cancelled';

export interface PaperAccount {
  openedAt: number;
  startingCapital: number;
  tradeNotional: number;
}

export interface PaperTrade {
  id: string;
  source: 'hypothesis' | 'manual';
  hypothesisId: string | null;
  eventId: string | null;
  title: string;
  instrument: string;
  symbol: string;
  direction: Direction;
  notional: number;
  costBps: number;
  horizonDays: number | null;
  signalAt: number;
  status: PaperStatus;
  entryDay: string | null;
  entryPrice: number | null;
  closeRequestedAt: number | null;
  exitDay: string | null;
  exitPrice: number | null;
  pnl: number | null;
  reason: string;
}

export interface TickResult {
  at: number;
  signals: number;
  entries: number;
  exits: number;
  skipped: number;
}

const TRADE_COLUMNS = `id, source, hypothesis_id AS hypothesisId, event_id AS eventId, title, instrument, symbol, direction,
  notional, cost_bps AS costBps, horizon_days AS horizonDays, signal_at AS signalAt, status, entry_day AS entryDay,
  entry_price AS entryPrice, close_requested_at AS closeRequestedAt, exit_day AS exitDay, exit_price AS exitPrice, pnl, reason`;

const DAY_MS = 86_400_000;
// Daily bars are treated as struck at 21:00 UTC (see event-study.ts). Allow an hour for the source to
// settle before a weekday bar counts as final. Markets that never close finish their day at midnight UTC.
const FINAL_HOUR_UTC = 22;

export function isFinalBar(day: string, now: number, continuous = false): boolean {
  const start = Date.parse(`${day}T00:00:00Z`);
  return now >= start + (continuous ? 24 : FINAL_HOUR_UTC) * 3_600_000;
}

export function finalCloses(instrument: Pick<Instrument, 'symbol' | 'continuous'>, now: number): DailyClose[] {
  return loadPrices(instrument.symbol).filter((row) => row.close > 0 && isFinalBar(row.day, now, instrument.continuous));
}

const money = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const px = (value: number) => String(Number(value.toPrecision(7)));
const sign = (direction: Direction) => (direction === 'long' ? 1 : -1);

function write(at: number, kind: string, detail: string, options: { tradeId?: string; day?: string; amount?: number } = {}) {
  getDb()
    .prepare('INSERT INTO paper_ledger (at, day, trade_id, kind, amount, detail) VALUES (?, ?, ?, ?, ?, ?)')
    .run(at, options.day ?? null, options.tradeId ?? null, kind, options.amount ?? 0, detail);
}

export function getAccount(now = Date.now()): PaperAccount {
  const db = getDb();
  const read = () =>
    db.prepare('SELECT opened_at AS openedAt, starting_capital AS startingCapital, trade_notional AS tradeNotional FROM paper_account WHERE id = 1').get() as
      | PaperAccount
      | undefined;
  const existing = read();
  if (existing) return existing;
  const capital = Number(process.env.LAGOON_PAPER_CAPITAL) > 0 ? Number(process.env.LAGOON_PAPER_CAPITAL) : DEFAULT_CAPITAL;
  db.transaction(() => {
    db.prepare('INSERT INTO paper_account (id, opened_at, starting_capital, trade_notional) VALUES (1, ?, ?, ?)').run(
      now,
      capital,
      Math.min(DEFAULT_TRADE_NOTIONAL, capital),
    );
    write(now, 'deposit', `Paper account opened with ${money(capital)} of pretend money.`, { amount: capital });
  })();
  return read()!;
}

export function setTradeNotional(value: number, now = Date.now()): PaperAccount | string {
  const account = getAccount(now);
  if (!Number.isFinite(value) || value < 100 || value > account.startingCapital) return `Size per trade must be between $100 and ${money(account.startingCapital)}.`;
  getDb().prepare('UPDATE paper_account SET trade_notional = ? WHERE id = 1').run(value);
  write(now, 'settings', `Size per rule-driven trade set to ${money(value)}. Trades already made keep their size.`);
  return getAccount(now);
}

// Oldest signal first, so a pass deals with trades in the order their reasons became known.
export function listTrades(status?: PaperStatus | PaperStatus[], limit = 500, newestFirst = false): PaperTrade[] {
  const wanted = status === undefined ? ['pending', 'open', 'closed', 'skipped', 'cancelled'] : Array.isArray(status) ? status : [status];
  const order = newestFirst ? "COALESCE(exit_day, entry_day, '9999') DESC, signal_at DESC" : 'signal_at, id';
  return getDb()
    .prepare(`SELECT ${TRADE_COLUMNS} FROM paper_trades WHERE status IN (${wanted.map(() => '?').join(', ')}) ORDER BY ${order} LIMIT ?`)
    .all(...wanted, Math.max(1, limit)) as PaperTrade[];
}

export function getTrade(id: string): PaperTrade | null {
  return (getDb().prepare(`SELECT ${TRADE_COLUMNS} FROM paper_trades WHERE id = ?`).get(id) as PaperTrade | undefined) ?? null;
}

function insertTrade(trade: Omit<PaperTrade, 'status' | 'entryDay' | 'entryPrice' | 'closeRequestedAt' | 'exitDay' | 'exitPrice' | 'pnl' | 'reason'>): boolean {
  return (
    getDb()
      .prepare(
        `INSERT OR IGNORE INTO paper_trades (id, source, hypothesis_id, event_id, title, instrument, symbol, direction, notional, cost_bps, horizon_days, signal_at, status)
         VALUES (@id, @source, @hypothesisId, @eventId, @title, @instrument, @symbol, @direction, @notional, @costBps, @horizonDays, @signalAt, 'pending')`,
      )
      .run(trade).changes > 0
  );
}

// ── Orders placed by hand ────────────────────────────────────────────────────────────────────────────

export interface ManualOrder {
  instrument: string;
  direction: Direction;
  notional: number;
  horizonDays?: number | null;
  note?: string;
}

export function placeManualOrder(order: ManualOrder, now = Date.now()): PaperTrade | string {
  const account = getAccount(now);
  const instrument = INSTRUMENT_BY_ID[order.instrument];
  if (!instrument) return 'Unknown instrument.';
  if (order.direction !== 'long' && order.direction !== 'short') return 'Direction must be long or short.';
  if (!Number.isFinite(order.notional) || order.notional < 100 || order.notional > account.startingCapital * 10) return 'Size must be at least $100.';
  const horizon = order.horizonDays === undefined || order.horizonDays === null ? null : Math.round(order.horizonDays);
  if (horizon !== null && (horizon < 1 || horizon > 250)) return 'Holding period must be 1 to 250 trading days, or blank to hold until closed.';
  const note = (order.note ?? '').trim().slice(0, 200);
  const id = nanoid(10);
  const title = note || `Manual ${order.direction} ${instrument.name}`;
  getDb().transaction(() => {
    insertTrade({
      id,
      source: 'manual',
      hypothesisId: null,
      eventId: null,
      title,
      instrument: instrument.id,
      symbol: instrument.symbol,
      direction: order.direction,
      notional: order.notional,
      costBps: MANUAL_COST_BPS,
      horizonDays: horizon,
      signalAt: now,
    });
    write(now, 'signal', `Manual order: ${order.direction} ${money(order.notional)} of ${instrument.name}. Fills at the next final daily close.`, { tradeId: id });
  })();
  return getTrade(id)!;
}

// A pending trade is cancelled outright. An open one is marked to leave at the next final close.
export function requestClose(id: string, now = Date.now()): PaperTrade | string {
  const trade = getTrade(id);
  if (!trade) return 'Unknown trade.';
  const db = getDb();
  if (trade.status === 'pending') {
    db.transaction(() => {
      db.prepare("UPDATE paper_trades SET status = 'cancelled', reason = 'Cancelled before it filled.' WHERE id = ?").run(id);
      write(now, 'cancel', `Cancelled before it filled: ${trade.title}.`, { tradeId: id });
    })();
    return getTrade(id)!;
  }
  if (trade.status !== 'open') return 'That trade is already finished.';
  if (trade.closeRequestedAt) return trade;
  db.transaction(() => {
    db.prepare('UPDATE paper_trades SET close_requested_at = ? WHERE id = ?').run(now, id);
    write(now, 'close-request', `Close requested: ${trade.title}. Leaves at the next final daily close.`, { tradeId: id });
  })();
  return getTrade(id)!;
}

// ── The engine ───────────────────────────────────────────────────────────────────────────────────────

interface EnrolledHypothesis {
  id: string;
  title: string;
  spec: HypothesisSpec;
  enrolledAt: number;
}

function syncEnrollments(now: number): EnrolledHypothesis[] {
  const db = getDb();
  const paper = db.prepare("SELECT id, title, spec FROM hypotheses WHERE status = 'paper'").all() as Array<{ id: string; title: string; spec: string }>;
  const enrolled = new Map(
    (db.prepare('SELECT hypothesis_id AS id, enrolled_at AS enrolledAt, ended_at AS endedAt FROM paper_enrollments').all() as Array<{
      id: string;
      enrolledAt: number;
      endedAt: number | null;
    }>).map((row) => [row.id, row]),
  );
  const active: EnrolledHypothesis[] = [];
  const paperIds = new Set(paper.map((row) => row.id));

  for (const row of paper) {
    const existing = enrolled.get(row.id);
    let enrolledAt = existing?.enrolledAt ?? now;
    if (!existing) {
      db.prepare('INSERT INTO paper_enrollments (hypothesis_id, enrolled_at) VALUES (?, ?)').run(row.id, now);
      write(now, 'enroll', `Started paper trading "${row.title}". Only events first known from now on will trade.`);
    } else if (existing.endedAt !== null) {
      // Back after a pause: the clock restarts, so nothing from the gap is traded with hindsight.
      enrolledAt = now;
      db.prepare('UPDATE paper_enrollments SET enrolled_at = ?, ended_at = NULL WHERE hypothesis_id = ?').run(now, row.id);
      write(now, 'enroll', `Resumed paper trading "${row.title}". Events from the pause are not traded.`);
    }
    active.push({ id: row.id, title: row.title, spec: JSON.parse(row.spec) as HypothesisSpec, enrolledAt });
  }
  for (const [id, row] of enrolled) {
    if (paperIds.has(id) || row.endedAt !== null) continue;
    db.prepare('UPDATE paper_enrollments SET ended_at = ? WHERE hypothesis_id = ?').run(now, id);
    const title = (db.prepare('SELECT title FROM hypotheses WHERE id = ?').get(id) as { title: string } | undefined)?.title ?? id;
    write(now, 'unenroll', `Stopped paper trading "${title}". Open trades run to their planned exit; no new ones start.`);
  }
  return active;
}

function raiseSignals(hypothesis: EnrolledHypothesis, account: PaperAccount, now: number): number {
  const { spec } = hypothesis;
  const instrument = INSTRUMENT_BY_ID[spec.instrument];
  if (!instrument) return 0;
  const db = getDb();
  const events = loadEvents({ layer: spec.layer, minMagnitude: spec.minMagnitude, nearChokepoint: spec.near, includeBackfilled: false }).filter(
    (event) => event.time >= hypothesis.enrolledAt && event.time <= now,
  );
  const taken = db.prepare('SELECT 1 FROM paper_trades WHERE hypothesis_id = ? AND event_id = ?');
  let last = (db.prepare('SELECT MAX(signal_at) AS at FROM paper_trades WHERE hypothesis_id = ?').get(hypothesis.id) as { at: number | null }).at;
  let raised = 0;

  for (const event of events) {
    if (taken.get(hypothesis.id, event.id)) continue;
    // Same folding as the tester: a burst of events is one signal, taken at its first member.
    if (last !== null && event.time > last && event.time - last < spec.clusterDays * DAY_MS) continue;
    if (last !== null && event.time <= last) continue;
    const id = nanoid(10);
    const added = insertTrade({
      id,
      source: 'hypothesis',
      hypothesisId: hypothesis.id,
      eventId: event.id,
      title: event.title,
      instrument: instrument.id,
      symbol: instrument.symbol,
      direction: spec.direction,
      notional: account.tradeNotional,
      costBps: spec.costBps,
      horizonDays: Math.max(1, Math.round(spec.horizonDays)),
      signalAt: event.time,
    });
    if (!added) continue;
    write(now, 'signal', `"${hypothesis.title}" triggered by: ${event.title} (known ${new Date(event.time).toISOString().slice(0, 16)}Z). ${spec.direction} ${instrument.name}, ${money(account.tradeNotional)}.`, {
      tradeId: id,
    });
    last = event.time;
    raised += 1;
  }
  return raised;
}

function realizedTotal(): number {
  return (getDb().prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM paper_ledger').get() as { total: number }).total;
}

interface Valuation {
  equity: number;
  realized: number; // everything booked so far, including the opening deposit
  unrealized: number;
  exposure: number;
  open: Array<
    PaperTrade & {
      lastDay: string | null;
      lastPrice: number | null;
      unrealized: number | null;
      daysHeld: number | null;
      path: number[]; // settled closes from entry to the latest, for the sparkline
    }
  >;
}

export function valuation(now = Date.now()): Valuation {
  const series = new Map<string, DailyClose[]>();
  const closesFor = (trade: PaperTrade) => {
    if (!series.has(trade.symbol)) series.set(trade.symbol, finalCloses(INSTRUMENT_BY_ID[trade.instrument] ?? { symbol: trade.symbol }, now));
    return series.get(trade.symbol)!;
  };
  let unrealized = 0;
  let exposure = 0;
  const open = listTrades('open').map((trade) => {
    const closes = closesFor(trade);
    const last = closes[closes.length - 1];
    exposure += trade.notional;
    // Never mark a position with a price from before it was opened.
    if (!last || !trade.entryPrice || !trade.entryDay || last.day < trade.entryDay) return { ...trade, lastDay: null, lastPrice: null, unrealized: null, daysHeld: null, path: [] };
    const gain = trade.notional * sign(trade.direction) * (last.close / trade.entryPrice - 1);
    unrealized += gain;
    const entryIndex = firstCloseOnOrAfter(closes.map((row) => row.day), trade.entryDay);
    return { ...trade, lastDay: last.day, lastPrice: last.close, unrealized: gain, daysHeld: closes.length - 1 - entryIndex, path: closes.slice(entryIndex).map((row) => row.close) };
  });
  const realized = realizedTotal();
  return { equity: realized + unrealized, realized, unrealized, exposure, open };
}

// One pass. Safe to run as often as you like: every step only acts on closes that are final and on
// trades that have not been dealt with, so running it twice changes nothing the second time.
export function runPaperPass(now = Date.now(), prices: { ok: number; failed: string[] } = { ok: 0, failed: [] }): TickResult {
  const db = getDb();
  const account = getAccount(now);
  const result: TickResult = { at: now, signals: 0, entries: 0, exits: 0, skipped: 0 };

  db.transaction(() => {
    for (const hypothesis of syncEnrollments(now)) result.signals += raiseSignals(hypothesis, account, now);

    const series = new Map<string, { days: string[]; closes: number[] }>();
    const closesFor = (trade: PaperTrade) => {
      if (!series.has(trade.symbol)) {
        const rows = finalCloses(INSTRUMENT_BY_ID[trade.instrument] ?? { symbol: trade.symbol }, now);
        series.set(trade.symbol, { days: rows.map((row) => row.day), closes: rows.map((row) => row.close) });
      }
      return series.get(trade.symbol)!;
    };

    // Exits first, so money that came back today can be counted before new trades are sized against it.
    for (const trade of listTrades('open')) {
      const { days, closes } = closesFor(trade);
      if (!trade.entryDay || !trade.entryPrice) continue;
      const entryIndex = firstCloseOnOrAfter(days, trade.entryDay);
      const planned = trade.horizonDays === null ? Infinity : entryIndex + trade.horizonDays;
      const asked = trade.closeRequestedAt === null ? Infinity : Math.max(entryIndex, firstCloseOnOrAfter(days, firstTradableDayKey(trade.closeRequestedAt)));
      const exitIndex = Math.min(planned, asked);
      if (exitIndex >= closes.length) continue;
      const gross = trade.notional * sign(trade.direction) * (closes[exitIndex] / trade.entryPrice - 1);
      const cost = (trade.notional * trade.costBps) / 20_000;
      const pnl = gross - 2 * cost;
      db.prepare("UPDATE paper_trades SET status = 'closed', exit_day = ?, exit_price = ?, pnl = ?, reason = ? WHERE id = ?").run(
        days[exitIndex],
        closes[exitIndex],
        pnl,
        asked < planned ? 'Closed by hand.' : `Held ${trade.horizonDays} trading day${trade.horizonDays === 1 ? '' : 's'}.`,
        trade.id,
      );
      write(now, 'exit', `Closed ${trade.direction} ${trade.symbol} at ${px(closes[exitIndex])} (${days[exitIndex]} close), entered at ${px(trade.entryPrice)}. ${money(gross)} before the ${money(cost)} exit cost; ${money(pnl)} overall.`, {
        tradeId: trade.id,
        day: days[exitIndex],
        amount: gross - cost,
      });
      result.exits += 1;
    }

    for (const trade of listTrades('pending')) {
      const { days, closes } = closesFor(trade);
      const wanted = firstTradableDayKey(trade.signalAt);
      const index = firstCloseOnOrAfter(days, wanted);
      if (index >= closes.length) continue; // the close it needs has not happened, or prices are not in yet
      const state = valuation(now);
      if (state.exposure + trade.notional > state.equity + 1e-6) {
        const reason = `Skipped: ${money(trade.notional)} more would take open exposure (${money(state.exposure)}) above equity (${money(state.equity)}). No leverage.`;
        db.prepare("UPDATE paper_trades SET status = 'skipped', reason = ? WHERE id = ?").run(reason, trade.id);
        write(now, 'skip', `${trade.title}. ${reason}`, { tradeId: trade.id });
        result.skipped += 1;
        continue;
      }
      const cost = (trade.notional * trade.costBps) / 20_000;
      const late = (Date.parse(days[index]) - Date.parse(wanted)) / DAY_MS > 4;
      db.prepare("UPDATE paper_trades SET status = 'open', entry_day = ?, entry_price = ?, reason = ? WHERE id = ?").run(
        days[index],
        closes[index],
        late ? `Filled late: the first close on file after the signal was ${days[index]}, not ${wanted}.` : '',
        trade.id,
      );
      write(now, 'entry', `Opened ${trade.direction} ${money(trade.notional)} of ${trade.symbol} at ${px(closes[index])} (${days[index]} close). Entry cost ${money(cost)}.${late ? ' Filled late: prices were missing.' : ''}`, {
        tradeId: trade.id,
        day: days[index],
        amount: -cost,
      });
      result.entries += 1;
    }

    const state = valuation(now);
    db.prepare(
      `INSERT INTO paper_marks (day, at, equity, realized, unrealized, exposure, open_trades) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET at = excluded.at, equity = excluded.equity, realized = excluded.realized,
         unrealized = excluded.unrealized, exposure = excluded.exposure, open_trades = excluded.open_trades`,
    ).run(utcDay(now), now, state.equity, state.realized, state.unrealized, state.exposure, state.open.length);
    db.prepare('INSERT INTO paper_ticks (at, signals, entries, exits, skipped, prices_ok, prices_failed) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      now,
      result.signals,
      result.entries,
      result.exits,
      result.skipped,
      prices.ok,
      prices.failed.join(', '),
    );
  })();

  return result;
}

// Instruments whose closes the engine needs next: anything enrolled, waiting or open.
export function instrumentsInPlay(): Instrument[] {
  const db = getDb();
  const ids = new Set<string>();
  for (const row of db.prepare("SELECT DISTINCT instrument FROM paper_trades WHERE status IN ('pending', 'open')").all() as Array<{ instrument: string }>) ids.add(row.instrument);
  for (const row of db.prepare("SELECT spec FROM hypotheses WHERE status = 'paper'").all() as Array<{ spec: string }>) {
    ids.add((JSON.parse(row.spec) as HypothesisSpec).instrument);
  }
  return [...ids].map((id) => INSTRUMENT_BY_ID[id]).filter((item): item is Instrument => Boolean(item));
}

// ── What the screen and the report show ──────────────────────────────────────────────────────────────

export interface PaperScore {
  hypothesisId: string;
  title: string;
  status: string;
  enrolledAt: number;
  endedAt: number | null;
  closed: number;
  open: number;
  pending: number;
  skipped: number;
  pnl: number;
  meanReturn: number | null; // after costs, per closed trade
  hitRate: number | null;
}

export interface PaperPlace {
  tradeId: string;
  lat: number;
  lng: number;
  status: PaperStatus;
  label: string;
  direction: Direction;
  pnl: number | null;
}

function tradePlaces(): PaperPlace[] {
  const db = getDb();
  const trades = listTrades(['pending', 'open', 'closed'], 300, true).filter((trade) => trade.eventId);
  const event = db.prepare('SELECT lat, lng FROM events WHERE id = ?');
  const status = db.prepare('SELECT chokepoint FROM chokepoint_status WHERE id = ?');
  const places: PaperPlace[] = [];
  for (const trade of trades) {
    let at: { lat: number | null; lng: number | null } | undefined;
    if (trade.eventId!.startsWith('status-')) {
      const row = status.get(Number(trade.eventId!.slice(7))) as { chokepoint: string } | undefined;
      const point = CHOKEPOINTS.find((item) => item.id === row?.chokepoint);
      at = point ? { lat: point.lat, lng: point.lng } : undefined;
    } else {
      at = event.get(trade.eventId) as { lat: number | null; lng: number | null } | undefined;
    }
    if (!at || at.lat === null || at.lng === null) continue;
    places.push({
      tradeId: trade.id,
      lat: at.lat,
      lng: at.lng,
      status: trade.status,
      label: `${trade.direction} ${INSTRUMENT_BY_ID[trade.instrument]?.name ?? trade.symbol}`,
      direction: trade.direction,
      pnl: trade.pnl,
    });
  }
  return places;
}

export interface PaperView {
  account: PaperAccount;
  asOf: number;
  equity: number;
  realizedPnl: number;
  unrealized: number;
  exposure: number;
  open: Valuation['open'];
  pending: PaperTrade[];
  closed: PaperTrade[];
  skipped: PaperTrade[];
  scores: PaperScore[];
  marks: Array<{ day: string; equity: number; exposure: number }>;
  // Where each rule-driven trade's trigger happened, for drawing trades on the globe.
  places: PaperPlace[];
  ledger: Array<{ id: number; at: number; day: string | null; tradeId: string | null; kind: string; amount: number; detail: string }>;
  lastTick: { at: number; pricesOk: number; pricesFailed: string } | null;
  ticks: number;
}

export function paperView(now = Date.now()): PaperView {
  const db = getDb();
  const account = getAccount(now);
  const state = valuation(now);
  const scores = (
    db
      .prepare(
        `SELECT e.hypothesis_id AS hypothesisId, COALESCE(h.title, e.hypothesis_id) AS title, COALESCE(h.status, 'deleted') AS status,
                e.enrolled_at AS enrolledAt, e.ended_at AS endedAt,
                COALESCE(SUM(t.status = 'closed'), 0) AS closed, COALESCE(SUM(t.status = 'open'), 0) AS open,
                COALESCE(SUM(t.status = 'pending'), 0) AS pending, COALESCE(SUM(t.status = 'skipped'), 0) AS skipped,
                COALESCE(SUM(CASE WHEN t.status = 'closed' THEN t.pnl END), 0) AS pnl,
                AVG(CASE WHEN t.status = 'closed' THEN t.pnl / t.notional END) AS meanReturn,
                AVG(CASE WHEN t.status = 'closed' THEN t.pnl > 0 END) AS hitRate
         FROM paper_enrollments e
         LEFT JOIN hypotheses h ON h.id = e.hypothesis_id
         LEFT JOIN paper_trades t ON t.hypothesis_id = e.hypothesis_id
         GROUP BY e.hypothesis_id ORDER BY e.enrolled_at DESC`,
      )
      .all() as PaperScore[]
  );
  const lastTick = db.prepare('SELECT at, prices_ok AS pricesOk, prices_failed AS pricesFailed FROM paper_ticks ORDER BY at DESC, id DESC LIMIT 1').get() as
    | PaperView['lastTick']
    | undefined;
  return {
    account,
    asOf: now,
    equity: state.equity,
    realizedPnl: state.realized - account.startingCapital,
    unrealized: state.unrealized,
    exposure: state.exposure,
    open: state.open,
    pending: listTrades('pending'),
    closed: listTrades('closed', 100, true),
    skipped: listTrades(['skipped', 'cancelled'], 30, true),
    scores,
    marks: db.prepare('SELECT day, equity, exposure FROM paper_marks ORDER BY day').all() as PaperView['marks'],
    places: tradePlaces(),
    ledger: db.prepare('SELECT id, at, day, trade_id AS tradeId, kind, amount, detail FROM paper_ledger ORDER BY id DESC LIMIT 120').all() as PaperView['ledger'],
    lastTick: lastTick ?? null,
    ticks: (db.prepare('SELECT COUNT(*) AS n FROM paper_ticks').get() as { n: number }).n,
  };
}

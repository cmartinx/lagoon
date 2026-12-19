// Checks for the paper trading ledger: run with `npm run test:paper`. Everything here is made-up data in
// an in-memory database.
import assert from 'node:assert/strict';

process.env.LAGOON_DB_PATH = ':memory:';

import { getDb } from '@/lib/research/db';
import { createHypothesis, updateHypothesis } from '@/lib/research/hypothesis-store';
import type { HypothesisSpec } from '@/lib/research/hypothesis';
import { insertEvents, upsertDailyPrices, type EventRow } from '@/lib/research/recorder';
import { getAccount, isFinalBar, listTrades, paperView, placeManualOrder, requestClose, runPaperPass, setTradeNotional } from '@/lib/paper/ledger';

const at = (stamp: string) => Date.parse(`${stamp}:00Z`);
const near = (actual: number, expected: number, message: string) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`);

// A month of weekday closes is already in the store, including days "in the future" of each pass. The
// engine must never use a bar that was not final at the time of the pass.
const closes: Record<string, number> = {};
{
  let price = 5000;
  for (let day = 1; day <= 30; day += 1) {
    const date = new Date(Date.UTC(2026, 0, day));
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    price *= 1 + ((day * 7) % 5 - 2) * 0.004;
    closes[date.toISOString().slice(0, 10)] = price;
  }
  const rows = Object.entries(closes).map(([day, close]) => ({ day, close }));
  upsertDailyPrices('^GSPC', rows);
  upsertDailyPrices('GC=F', rows.map((row) => ({ day: row.day, close: row.close / 2 })));
}

const quake = (id: string, firstSeen: number): EventRow => ({
  id: `earthquakes:${id}`,
  layer: 'earthquakes',
  source: 'test',
  title: `M6.4 test quake ${id}`,
  lat: 0,
  lng: 0,
  magnitude: 6.4,
  eventTime: firstSeen - 600_000,
  firstSeen,
});

const spec: HypothesisSpec = {
  layer: 'earthquakes',
  minMagnitude: 6,
  instrument: 'spx',
  direction: 'long',
  horizonDays: 3,
  costBps: 10,
  clusterDays: 2,
  splitDate: '2025-01-01',
  liveOnly: true,
};

assert.equal(isFinalBar('2026-01-06', at('2026-01-06T21:30')), false);
assert.equal(isFinalBar('2026-01-06', at('2026-01-06T22:00')), true);
assert.equal(isFinalBar('2026-01-06', at('2026-01-06T23:30'), true), false);
assert.equal(isFinalBar('2026-01-06', at('2026-01-07T00:00'), true), true);

// An event seen before the rule was enrolled must never trade.
insertEvents([quake('before', at('2026-01-02T10:00'))]);
const hypothesis = createHypothesis({ title: 'Big quakes lift the S&P', rationale: '', spec, now: at('2026-01-01T00:00') });
updateHypothesis(hypothesis.id, { status: 'paper' });

let pass = runPaperPass(at('2026-01-05T12:00'));
assert.equal(pass.signals, 0);
assert.equal(getAccount().startingCapital, 100_000);
near(paperView(at('2026-01-05T12:00')).equity, 100_000, 'opening equity');
console.log('ok  enrolment: starts the clock, earlier events are not traded');

// Known Tuesday 15:00 UTC: tradable at Tuesday's close, but not until that close is final.
insertEvents([quake('b', at('2026-01-06T15:00'))]);
pass = runPaperPass(at('2026-01-06T16:00'));
assert.deepEqual([pass.signals, pass.entries], [1, 0]);
assert.equal(listTrades('pending').length, 1);
pass = runPaperPass(at('2026-01-06T22:30'));
assert.deepEqual([pass.signals, pass.entries], [0, 1]);
const opened = listTrades('open')[0];
assert.equal(opened.entryDay, '2026-01-06');
near(opened.entryPrice!, closes['2026-01-06'], 'entry price');
near(paperView(at('2026-01-06T22:30')).equity, 100_000 - 5000 * 0.0005, 'equity after entry cost');
console.log('ok  entry: waits for a final close, fills at it, charges half the cost');

// A second quake inside the folding window is the same burst.
insertEvents([quake('c', at('2026-01-07T10:00'))]);
pass = runPaperPass(at('2026-01-08T23:00'));
assert.equal(pass.signals, 0);
const marked = paperView(at('2026-01-08T23:00'));
near(marked.unrealized, 5000 * (closes['2026-01-08'] / closes['2026-01-06'] - 1), 'unrealized at Thursday close');
assert.equal(marked.open[0].daysHeld, 2);

// Known Friday 21:30 UTC: too late for Friday's close, so Monday's.
insertEvents([quake('d', at('2026-01-09T21:30'))]);
pass = runPaperPass(at('2026-01-09T23:00'));
assert.deepEqual([pass.signals, pass.entries, pass.exits], [1, 0, 1]);
const closed = listTrades('closed')[0];
assert.equal(closed.exitDay, '2026-01-09');
const expected = 5000 * (closes['2026-01-09'] / closes['2026-01-06'] - 1) - 5000 * 0.001;
near(closed.pnl!, expected, 'realized after the full round-trip cost');
near(paperView(at('2026-01-09T23:00')).equity, 100_000 + expected, 'equity after exit');
console.log('ok  exit: leaves after the holding period, bursts folded, profit matches the closes');

// Running again changes nothing.
const before = getDb().prepare('SELECT COUNT(*) AS n FROM paper_ledger').get() as { n: number };
pass = runPaperPass(at('2026-01-09T23:05'));
assert.deepEqual([pass.signals, pass.entries, pass.exits, pass.skipped], [0, 0, 0, 0]);
assert.equal((getDb().prepare('SELECT COUNT(*) AS n FROM paper_ledger').get() as { n: number }).n, before.n);

pass = runPaperPass(at('2026-01-12T23:00'));
assert.equal(pass.entries, 1);
assert.equal(listTrades('open')[0].entryDay, '2026-01-12');
console.log('ok  repeat passes add nothing; a late-Friday signal fills on Monday');

// Manual orders: sized freely, but never past equity.
assert.equal(typeof placeManualOrder({ instrument: 'nope', direction: 'long', notional: 1000 }), 'string');
const first = placeManualOrder({ instrument: 'gold', direction: 'short', notional: 60_000, note: 'Test short' }, at('2026-01-13T10:00'));
const second = placeManualOrder({ instrument: 'gold', direction: 'long', notional: 60_000 }, at('2026-01-13T10:01'));
const third = placeManualOrder({ instrument: 'gold', direction: 'long', notional: 1000 }, at('2026-01-13T10:02'));
assert.ok(typeof first !== 'string' && typeof second !== 'string' && typeof third !== 'string');
assert.equal((requestClose(third.id, at('2026-01-13T10:03')) as { status: string }).status, 'cancelled');
pass = runPaperPass(at('2026-01-13T23:00'));
assert.deepEqual([pass.entries, pass.skipped], [1, 1]);
assert.ok(listTrades('skipped')[0].reason.includes('No leverage'));

requestClose(first.id, at('2026-01-14T10:00'));
pass = runPaperPass(at('2026-01-14T23:00'));
assert.equal(pass.exits, 1);
const short = listTrades('closed').find((trade) => trade.id === first.id)!;
near(short.pnl!, -60_000 * (closes['2026-01-14'] / closes['2026-01-13'] - 1) - 60_000 * 0.001, 'short profit');
assert.equal(short.reason, 'Closed by hand.');
console.log('ok  manual orders: fill at the next close, leverage refused, close on request, cancel while pending');

// Stopping a rule lets its open trade finish but starts no new ones.
updateHypothesis(hypothesis.id, { status: 'retired' });
insertEvents([quake('e', at('2026-01-15T10:00'))]);
pass = runPaperPass(at('2026-01-15T23:00'));
assert.deepEqual([pass.signals, pass.exits], [0, 1]);

// The ledger adds up: equity is exactly the sum of its rows once nothing is open.
const view = paperView(at('2026-01-15T23:00'));
assert.equal(view.open.length, 0);
const total = (getDb().prepare('SELECT SUM(amount) AS total FROM paper_ledger').get() as { total: number }).total;
const pnl = listTrades('closed').reduce((sum, trade) => sum + trade.pnl!, 0);
near(view.equity, total, 'equity equals the ledger');
near(view.equity, 100_000 + pnl, 'equity equals capital plus closed trades');
const score = view.scores[0];
assert.deepEqual([score.closed, score.open, score.pending], [2, 0, 0]);
assert.ok(score.endedAt !== null);
assert.equal(typeof setTradeNotional(50), 'string');
assert.equal(view.marks.length, 8);
console.log('ok  retiring a rule stops new trades; the ledger sums to equity');

console.log('\nall paper ledger checks passed');

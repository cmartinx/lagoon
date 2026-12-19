// Checks for the arbitrage tracker's arithmetic and rule reading. No network: every input is written here.
//   npm run test:arb
import assert from 'node:assert/strict';

import { feeTerms, kalshiFee, kalshiFeePer, polymarketFeePer, priceLock } from '@/lib/prediction/fees';
import { tokens, matchMarkets } from '@/lib/prediction/match';
import { checkRules, comparator } from '@/lib/prediction/rules';
import type { PredictionMarket } from '@/lib/prediction/types';

const near = (actual: number, expected: number, message: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} vs ${expected}`);
const market = (venue: 'polymarket' | 'kalshi', title: string, extra: Partial<PredictionMarket> = {}): PredictionMarket => ({
  venue, id: `${venue}-${title.length}`, title, yesBid: 0.4, yesAsk: 0.42, last: 0.41, volume24h: 1000, liquidity: 5000, closesAt: Date.UTC(2027, 0, 1), rules: 'Resolves per the CDC.', ...extra,
});

// Fees, against each venue's published formula.
near(kalshiFeePer(0.5), 0.0175, 'Kalshi charges 1.75 cents a contract at 50 cents');
assert.equal(kalshiFee(0.76, 100), 1.28, 'Kalshi rounds the order fee up to the cent (1.2768 becomes 1.28)');
assert.equal(kalshiFee(0.5, 100, 0), 0, 'a zero multiplier series is free');
near(polymarketFeePer(0.21, 0.01), 0.001659, 'Polymarket: rate times price times one minus price');
assert.equal(feeTerms({ polymarketRate: null }).polymarketAssumed, true, 'an unknown Polymarket fee is assumed, and says so');
assert.equal(feeTerms({ polymarketRate: null }).polymarketRate, 0.05, 'and assumed at the top of the schedule, never zero');
assert.equal(feeTerms({ polymarketRate: 0 }).polymarketAssumed, false, 'a stated zero fee is not an assumption');
console.log('ok  fees match the published schedules');

// The El-Sayed example read live on Dec 18, 2026: Polymarket YES 37 at 21c then 130 at 22c; Kalshi NO 240 at 76c.
{
  const lock = priceLock('polymarket', [{ price: 0.21, size: 37 }, { price: 0.22, size: 130 }], [{ price: 0.76, size: 240 }], feeTerms({ polymarketRate: 0.01 }))!;
  near(lock.gross, 0.03, 'gross at the best prices');
  near(lock.net, 0.03 - 0.07 * 0.76 * 0.24 - 0.01 * 0.21 * 0.79, 'net at the best prices');
  assert.equal(lock.depth, 167, 'both Polymarket levels still make money');
  assert.ok(lock.profit > 0 && lock.profit < 167 * lock.net, 'profit shrinks as the book is walked');
  const none = priceLock('polymarket', [{ price: 0.5, size: 10 }], [{ price: 0.51, size: 10 }], feeTerms({ polymarketRate: 0 }))!;
  assert.equal(none.depth, 0, 'a pair costing more than a dollar has no profitable size');
  assert.ok(none.net < 0);
  assert.equal(priceLock('kalshi', [], [{ price: 0.5, size: 1 }], feeTerms({})), null, 'no quote, no price');
}
console.log('ok  locks are priced through the order book, net of both fees');

// Rule reading.
assert.equal(comparator('Will it score at least 39?'), 'gte');
assert.equal(comparator('Above 39'), 'gt');
{
  const wide = checkRules(market('polymarket', 'Will there be at least 7000 measles cases in the U.S. in 2027?'), market('kalshi', 'Measles cases in 2027? — Will there be more than 7000 measles cases in 2027? — Above 7000'));
  assert.equal(wide.verdict, 'one-way');
  assert.equal(wide.widerYes, 'polymarket', '"at least" covers the exact threshold, "above" does not');

  const primary = checkRules(market('polymarket', 'Will Marco Rubio win the 2028 Republican presidential nomination?'), market('kalshi', 'New York Republican presidential primary winner? — Will Marco Rubio win the 2028 New York Republican primary?'));
  assert.equal(primary.verdict, 'different', 'a state primary is not the nomination');

  const country = checkRules(market('polymarket', 'US recession by end of 2027?'), market('kalshi', 'Which countries will have a recession before 2027? — United Kingdom'));
  assert.equal(country.verdict, 'different', 'different countries');

  const exact = checkRules(market('polymarket', 'Will the Bank of England increase the Bank Rate by 25 bps at the February meeting?'), market('kalshi', 'Bank of England rate decision in February — Will the Bank of England hike more than 25bps? — Hike more than 25bps'));
  assert.equal(exact.verdict, 'different', 'exactly 25 is not more than 25');

  const deadline = checkRules(market('polymarket', 'Starship Flight 16 launch by December 20, 2026?'), market('kalshi', 'Will SpaceX launch another Starship before Dec 20, 2026?'));
  assert.equal(deadline.widerYes, 'polymarket', '"by" includes the day, "before" does not');

  const norules = checkRules(market('polymarket', 'Will X happen in 2027?', { rules: undefined }), market('kalshi', 'Will X happen in 2027?'));
  assert.notEqual(norules.verdict, 'same', 'missing rules text is never a clean pass');
}
console.log('ok  rule checks catch thresholds, contests, countries and deadlines');

// Matching.
assert.deepEqual(tokens('Hike 25bps'), tokens('increase 25 bps'), 'venue wording is normalised');
{
  const pairs = matchMarkets(
    [market('polymarket', 'Will the Fed increase interest rates by 25 bps after the March 2027 meeting?', { id: 'p1' }), market('polymarket', 'Will the Fed increase interest rates by 50 bps after the March 2027 meeting?', { id: 'p2' })],
    [market('kalshi', 'Fed decision in Mar 2027? — Will the Federal Reserve Hike rates by 25bps at their March 2027 meeting? — Hike 25bps', { id: 'k1' })],
  );
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].polymarket.id, 'p1', 'the 50 bp question must not pair with the 25 bp one');
}
console.log('ok  matching pairs like with like and keeps numbers apart');

console.log('\nall arbitrage tracker checks passed');

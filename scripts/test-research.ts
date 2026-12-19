// Checks for the research engine: run with `npm run test:research`.
import { parseKalshiMarket } from '@/lib/prediction/kalshi';
import { buildPair, matchMarkets } from '@/lib/prediction/match';
import { parseGammaMarket } from '@/lib/prediction/polymarket';
import { parseKalshiCandles, parsePolymarketHistory } from '@/lib/prediction/history';
import { listTracked, oddsSeriesName, pickTracked, trackMarkets } from '@/lib/prediction/tracked';
import type { PredictionMarket } from '@/lib/prediction/types';
import { loadAllSeries } from '@/lib/research/series-loader';
import { upsertSeries } from '@/lib/research/recorder';
import assert from 'node:assert/strict';
import { dailyChange } from '@/lib/markets/quotes';

process.env.LAGOON_DB_PATH = ':memory:';

import { runEventStudy, type DailyClose, type StudyEvent } from '@/lib/research/event-study';
import { getDb } from '@/lib/research/db';
import { featureToEvent, insertEvents, recordSourceResult, upsertDailyPrices } from '@/lib/research/recorder';
import { loadEvents, loadPrices, loadSummary } from '@/lib/research/queries';
import { alignToCalendar, falseDiscoveryAdjust, lagProfile, scanCorrelations, tradingCalendar, transform, type NamedSeries } from '@/lib/research/correlation';
import { STREAMS, STREAM_BY_ID, knownOn } from '@/lib/streams/catalog';
import { parseCoinbaseCandles, parseCotRows, parseEia, parseFredCsv, parseTreasuryCash } from '@/lib/streams/sources';
import { scanDislocations } from '@/lib/research/dislocation';
import { testHypothesis, type HypothesisSpec } from '@/lib/research/hypothesis';
import { createHypothesis, runHypothesis, updateHypothesis } from '@/lib/research/hypothesis-store';
import { loadCoverage, loadEventLog, loadRevisions } from '@/lib/research/queries';

function rng(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

// Weekday closes following a random walk with no drift.
function randomWalk(days: number, seed: number): DailyClose[] {
  const random = rng(seed);
  const out: DailyClose[] = [];
  let price = 100;
  const date = new Date(Date.UTC(2020, 0, 1));
  while (out.length < days) {
    const weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      const shock = (random() + random() + random() + random() - 2) * 0.012;
      price *= 1 + shock;
      out.push({ day: date.toISOString().slice(0, 10), close: price });
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return out;
}

function eventsEvery(prices: DailyClose[], step: number, hourUtc: number): StudyEvent[] {
  const events: StudyEvent[] = [];
  for (let i = 30; i < prices.length - 30; i += step) {
    events.push({ id: `e${i}`, title: `event ${i}`, time: Date.parse(`${prices[i].day}T${String(hourUtc).padStart(2, '0')}:00:00Z`) });
  }
  return events;
}

// 1. No planted effect: nothing should look significant.
{
  const prices = randomWalk(1500, 7);
  const result = runEventStudy(eventsEvery(prices, 23, 10), prices, { clusterDays: 0 });
  assert.ok(result.eventsUsed >= 50, 'enough events');
  for (const row of [...result.reaction, ...result.tradable]) {
    assert.ok((row.placeboP ?? 1) > 0.01, `null case flagged at horizon ${row.horizon}: p=${row.placeboP}`);
  }
  console.log('ok  null case stays quiet');
}

// 2. A same-day jump shows up as a reaction but leaves nothing to trade afterwards.
{
  const prices = randomWalk(1500, 11);
  const events = eventsEvery(prices, 23, 10);
  const dayIndex = new Map(prices.map((row, index) => [row.day, index]));
  for (const event of events) {
    const index = dayIndex.get(new Date(event.time).toISOString().slice(0, 10))!;
    // +3% on the event day's close, carried forward.
    for (let i = index; i < prices.length; i += 1) prices[i] = { ...prices[i], close: prices[i].close * 1.03 };
  }
  const result = runEventStudy(events, prices, { clusterDays: 0 });
  const reaction1 = result.reaction.find((row) => row.horizon === 1)!;
  const tradable5 = result.tradable.find((row) => row.horizon === 5)!;
  assert.ok(reaction1.meanAbnormal > 0.02 && (reaction1.placeboP ?? 1) < 0.01, 'reaction detected');
  assert.ok(Math.abs(tradable5.meanAbnormal) < 0.01, `no tradable leftover, got ${tradable5.meanAbnormal}`);
  console.log('ok  instant jump: seen as reaction, not as tradable');
}

// 3. A slow drift after the event is tradable and detected.
{
  const prices = randomWalk(1500, 19);
  const events = eventsEvery(prices, 23, 10);
  const dayIndex = new Map(prices.map((row, index) => [row.day, index]));
  for (const event of events) {
    const index = dayIndex.get(new Date(event.time).toISOString().slice(0, 10))!;
    for (let step = 1; step <= 5; step += 1) {
      for (let i = index + step; i < prices.length; i += 1) prices[i] = { ...prices[i], close: prices[i].close * 1.006 };
    }
  }
  const result = runEventStudy(events, prices, { clusterDays: 0 });
  const tradable5 = result.tradable.find((row) => row.horizon === 5)!;
  assert.ok(tradable5.meanAbnormal > 0.02 && (tradable5.placeboP ?? 1) < 0.01, `drift detected, got ${tradable5.meanAbnormal}`);
  console.log('ok  post-event drift: detected as tradable');
}

// 4. An event after the close cannot use that day's close.
{
  const prices = randomWalk(200, 3);
  const day = prices[100].day;
  const before = runEventStudy([{ id: 'a', title: 'a', time: Date.parse(`${day}T10:00:00Z`) }], prices);
  const after = runEventStudy([{ id: 'b', title: 'b', time: Date.parse(`${day}T22:30:00Z`) }], prices);
  assert.equal(before.sample[0].entryDay, prices[100].day);
  assert.equal(after.sample[0].entryDay, prices[101].day);
  console.log('ok  late events enter at the next close');
}

// 5. Clustering and small-sample warning.
{
  const prices = randomWalk(300, 5);
  const base = Date.parse(`${prices[100].day}T10:00:00Z`);
  const result = runEventStudy(
    [0, 1, 2, 40].map((offset, index) => ({ id: `c${index}`, title: 'c', time: base + offset * 86_400_000 })),
    prices,
    { clusterDays: 5 },
  );
  assert.equal(result.eventsClustered, 2);
  assert.equal(result.eventsUsed, 2);
  assert.ok(result.warnings.some((warning) => warning.startsWith('Only 2 events')));
  console.log('ok  bursts are folded, small samples are flagged');
}

// 6. Store: first_seen is written once and never moved; samples are refused.
{
  getDb();
  const quake = (id: string, magnitude: number): GeoJSON.Feature => ({
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [56.4, 26.5] },
    properties: { layerId: 'earthquakes', sourceId: 'usgs-earthquakes', title: `M${magnitude}`, magnitude, time: 1_700_000_000_000 },
  });
  assert.equal(recordSourceResult('usgs-earthquakes', [quake('q1', 6.1), quake('q2', 3.0)], 1_700_000_600_000), 1);
  assert.equal(recordSourceResult('usgs-earthquakes', [quake('q1', 6.1)], 1_800_000_000_000), 0);
  const stored = loadEvents({ layer: 'earthquakes' });
  assert.equal(stored.length, 1);
  assert.equal(stored[0].time, 1_700_000_600_000, 'first_seen unchanged by a later sighting');

  const sample: GeoJSON.Feature = {
    type: 'Feature',
    id: 's1',
    geometry: { type: 'Point', coordinates: [0, 0] },
    properties: { layerId: 'conflicts', sourceId: 'conflicts-static', title: 'sample' },
  };
  assert.equal(featureToEvent(sample, Date.now()), null);

  // Six conflict reports beside Hormuz flip it to disrupted exactly once.
  const reports: GeoJSON.Feature[] = Array.from({ length: 6 }, (_, index) => ({
    type: 'Feature',
    id: `g${index}`,
    geometry: { type: 'Point', coordinates: [56.4 + index * 0.05, 26.5] },
    properties: { layerId: 'gdelt-conflict', sourceId: 'gdelt', title: `report ${index}` },
  }));
  recordSourceResult('gdelt', reports, 1_700_001_000_000);
  recordSourceResult('gdelt', reports, 1_700_002_000_000);
  const changes = loadEvents({ layer: 'chokepoint-disrupted' });
  assert.equal(changes.length, 1);
  assert.equal(loadEvents({ layer: 'earthquakes', nearChokepoint: 'hormuz' }).length, 1);
  assert.equal(loadEvents({ layer: 'earthquakes', nearChokepoint: 'panama' }).length, 0);

  insertEvents([{ id: 'earthquakes:old', layer: 'earthquakes', source: 'usgs-archive', title: 'old', lat: 0, lng: 0, magnitude: 7, eventTime: 1, firstSeen: 1, backfilled: true }]);
  assert.equal(loadEvents({ layer: 'earthquakes', includeBackfilled: false }).length, 1);
  assert.equal(loadEvents({ layer: 'earthquakes' }).length, 2);

  upsertDailyPrices('BZ=F', [{ day: '2026-01-02', close: 70 }, { day: '2026-01-02', close: 71 }]);
  assert.deepEqual(loadPrices('BZ=F'), [{ day: '2026-01-02', close: 71 }]);
  assert.equal(loadSummary().layers.find((row) => row.layer === 'earthquakes')?.count, 2);
  console.log('ok  store keeps first-seen, refuses samples, tracks status changes');
}

// 7. Correlation scan: unrelated series produce no surviving results.
{
  const series: NamedSeries[] = Array.from({ length: 8 }, (_, index) => ({
    id: `p${index}`,
    label: `Price ${index}`,
    kind: 'price' as const,
    points: randomWalk(900, 100 + index).map((row) => ({ day: row.day, value: row.close })),
  }));
  const result = scanCorrelations(series);
  assert.ok(result.tested > 100, 'many relationships tested');
  assert.equal(result.leads.length, 0, `false leads: ${result.leads.length}`);
  assert.equal(result.sameDay.length, 0, `false same-day: ${result.sameDay.length}`);
  console.log(`ok  ${result.tested} unrelated relationships tested, none survive`);
}

// 8. A planted two-day lead from news attention to a price is found, with the right direction and lag.
{
  const base = randomWalk(900, 301);
  const random = rng(77);
  const attention = base.map((row) => ({ day: row.day, value: Math.exp((random() + random() + random() - 1.5) * 0.9) * 0.001 }));
  const logs = attention.map((point) => Math.log(point.value));
  let price = 100;
  const follower = base.map((row, index) => {
    const push = index >= 22 ? (logs[index - 2] - logs.slice(index - 22, index - 2).reduce((a, b) => a + b, 0) / 20) * 0.006 : 0;
    price *= 1 + push + (random() - 0.5) * 0.012;
    return { day: row.day, value: price };
  });
  const series: NamedSeries[] = [
    { id: 'news:x', label: 'Topic X coverage', kind: 'attention', points: attention },
    { id: 'follower', label: 'Follower', kind: 'price', points: follower },
    ...Array.from({ length: 5 }, (_, index) => ({
      id: `noise${index}`,
      label: `Noise ${index}`,
      kind: 'price' as const,
      points: randomWalk(900, 500 + index).map((row) => ({ day: row.day, value: row.close })),
    })),
  ];
  const result = scanCorrelations(series);
  const top = result.leads[0];
  assert.ok(top, 'a lead is reported');
  assert.equal(top.a, 'news:x');
  assert.equal(top.b, 'follower');
  assert.equal(top.lag, 2);
  assert.ok(top.r > 0.15 && top.stable);
  assert.ok(result.leads.every((row) => row.a === 'news:x' && row.b === 'follower'), 'no other leads invented');
  const profile = lagProfile(series[0], series[1], 5);
  const best = profile.reduce((x, y) => (Math.abs(y.r) > Math.abs(x.r) ? y : x));
  assert.equal(best.lag, 2);
  console.log(`ok  planted lead found: attention leads price by ${top.lag} days (r=${top.r.toFixed(2)})`);
}

// 9. False-discovery adjustment behaves.
{
  const q = falseDiscoveryAdjust([0.001, 0.01, 0.03, 0.5]);
  assert.ok(Math.abs(q[0] - 0.004) < 1e-9 && Math.abs(q[1] - 0.02) < 1e-9 && Math.abs(q[2] - 0.04) < 1e-9 && q[3] === 0.5);
  console.log('ok  false-discovery adjustment');
}

// 10. Dislocations: a related pair pushed apart is flagged; an unrelated pair is never listed.
{
  const base = randomWalk(700, 901);
  const random = rng(5);
  let wobble = 0;
  const twin = base.map((row, index) => {
    wobble = wobble * 0.9 + (random() - 0.5) * 0.004;
    // Diverges by 6% over the final fortnight.
    const push = index > base.length - 10 ? (index - (base.length - 10)) * 0.006 : 0;
    return { day: row.day, value: row.close * 0.8 * Math.exp(wobble + push) };
  });
  const result = scanDislocations([
    { id: 'a', label: 'A', points: twin },
    { id: 'b', label: 'B', points: base.map((row) => ({ day: row.day, value: row.close })) },
    { id: 'c', label: 'C', points: randomWalk(700, 999).map((row) => ({ day: row.day, value: row.close })) },
  ]);
  assert.equal(result.pairsTested, 3);
  assert.equal(result.results.length, 1, 'only the related pair is listed');
  assert.ok(result.results[0].correlation > 0.8);
  assert.ok(result.results[0].z > 2, `stretched: z=${result.results[0].z}`);
  console.log(`ok  dislocation flagged at ${result.results[0].z.toFixed(1)} standard deviations; unrelated pairs ignored`);
}

// 11. Prediction markets: both venues' formats are read, and the same question is paired across them.
{
  const pm = [
    parseGammaMarket({ id: 1, question: 'Will the Fed cut rates in March 2027?', outcomes: '["Yes","No"]', outcomePrices: '["0.41","0.59"]', bestBid: 0.4, bestAsk: 0.42, liquidityNum: 50000, endDate: '2027-03-17T00:00:00Z', events: [{ slug: 'fed-march' }] }),
    parseGammaMarket({ id: 2, question: 'Will Bitcoin close above $150,000 on December 31, 2026?', outcomes: '["Yes","No"]', outcomePrices: '["0.2","0.8"]', bestBid: 0.19, bestAsk: 0.21, liquidityNum: 90000, endDate: '2026-12-31T00:00:00Z' }),
    parseGammaMarket({ id: 3, question: 'Who wins the match?', outcomes: '["Lakers","Celtics"]', outcomePrices: '["0.5","0.5"]' }),
    parseGammaMarket({ id: 4, question: 'Will a ceasefire be declared in Sudan before July 2027?', outcomes: ['Yes', 'No'], outcomePrices: ['0.1', '0.9'], bestBid: 0.09, bestAsk: 0.11, liquidityNum: 20000 }),
  ];
  assert.equal(pm[2], null, 'non yes/no markets are left out');
  const polymarket = pm.filter((market): market is NonNullable<typeof market> => market !== null);
  assert.equal(polymarket[0].url, 'https://polymarket.com/event/fed-march');

  const event = { title: 'Fed decision in March 2027', category: 'Economics' };
  const kalshi = [
    parseKalshiMarket({ ticker: 'KXFED-27MAR-CUT', title: 'Will the Fed cut rates in March 2027?', market_type: 'binary', status: 'active', yes_bid_dollars: '0.3300', yes_ask_dollars: '0.3500', volume_24h_fp: '4000.00', close_time: '2027-03-17T18:00:00Z' }, event),
    // Older cents format, and a different threshold that must not pair with the 150,000 question.
    parseKalshiMarket({ ticker: 'KXBTC-140', title: 'Will Bitcoin close above $140,000 on December 31, 2026?', status: 'active', yes_bid: 30, yes_ask: 32, volume_24h: 900 }),
    parseKalshiMarket({ ticker: 'KXRAIN', title: 'Will it rain in Seattle tomorrow?', status: 'active', yes_bid: 60, yes_ask: 64, volume_24h: 100 }),
    parseKalshiMarket({ ticker: 'KXCLOSED', title: 'Will the Fed cut rates in March 2027?', status: 'settled', yes_bid: 99, yes_ask: 100 }),
  ];
  assert.equal(kalshi[3], null, 'settled markets are left out');
  const ks = kalshi.filter((market): market is NonNullable<typeof market> => market !== null);
  assert.equal(ks[0].yesBid, 0.33);
  assert.equal(ks[1].yesAsk, 0.32, 'cents are converted');

  const pairs = matchMarkets(polymarket, ks);
  assert.equal(pairs.length, 1, 'only the matching question pairs up');
  const pair = pairs[0];
  assert.equal(pair.kalshi.id, 'KXFED-27MAR-CUT');
  assert.ok(Math.abs((pair.midGap ?? 0) - 0.07) < 1e-9);
  // YES on Kalshi at 0.35 plus NO on Polymarket at 1 - 0.40 = 0.60 costs 0.95.
  assert.ok(Math.abs((pair.lockedSpread ?? 0) - 0.05) < 1e-9);
  assert.equal(pair.buyYesOn, 'kalshi');

  // Venues that agree show no locked spread.
  const agreed = buildPair(polymarket[0], { ...ks[0], yesBid: 0.4, yesAsk: 0.42 }, 1);
  assert.ok((agreed.lockedSpread ?? 0) < 0);
  console.log('ok  prediction markets: formats read, same question paired, different thresholds kept apart');
}

// 12. Public data streams: each source's format is read, and gaps and junk are dropped.
{
  const fred = parseFredCsv('observation_date,DGS10\n2026-12-14,4.21\n2026-12-15,.\n2026-12-16,\n2026-12-17,4.25\n');
  assert.deepEqual(fred, [{ day: '2026-12-14', value: 4.21 }, { day: '2026-12-17', value: 4.25 }]);

  const cot = parseCotRows([
    { cftc_contract_market_code: '067651', report_date_as_yyyy_mm_dd: '2026-12-15T00:00:00.000', open_interest_all: '2000000', noncomm_positions_long_all: '400000', noncomm_positions_short_all: '100000' },
    { cftc_contract_market_code: '067651', report_date_as_yyyy_mm_dd: '2026-12-08T00:00:00.000', open_interest_all: '2000000', noncomm_positions_long_all: '100000', noncomm_positions_short_all: '300000' },
    { cftc_contract_market_code: '067651', report_date_as_yyyy_mm_dd: '2026-12-01T00:00:00.000', open_interest_all: '0', noncomm_positions_long_all: '1', noncomm_positions_short_all: '1' },
  ]);
  assert.equal(cot.length, 2, 'a week with no open interest is dropped');
  assert.equal(cot[0].day, '2026-12-08', 'oldest first');
  assert.equal(cot[0].netPct, -10);
  assert.equal(cot[1].netPct, 15);

  // Both layouts of the Daily Treasury Statement.
  const cash = parseTreasuryCash([
    { record_date: '2021-06-01', account_type: 'Federal Reserve Account', open_today_bal: '700000', close_today_bal: '690000' },
    { record_date: '2026-12-16', account_type: 'Treasury General Account (TGA) Opening Balance', open_today_bal: '800000', close_today_bal: 'null' },
    { record_date: '2026-12-16', account_type: 'Treasury General Account (TGA) Closing Balance', open_today_bal: '812345', close_today_bal: 'null' },
  ]);
  assert.deepEqual(cash, [{ day: '2021-06-01', value: 690000 }, { day: '2026-12-16', value: 812345 }]);

  const candles = parseCoinbaseCandles([[1797465600, 1, 2, 1.5, 1.8, 10], [1797379200, 1, 2, 1.5, 1.6, 10], ['bad']]);
  assert.deepEqual(candles.map((row) => row.value), [1.6, 1.8], 'oldest first');
  assert.equal(candles[1].day, new Date(1797465600_000).toISOString().slice(0, 10));

  assert.deepEqual(parseEia({ response: { data: [{ period: '2026-12-11', value: '421000' }, { period: '2026-12-04', value: null }] } }), [{ day: '2026-12-11', value: 421000 }]);
  assert.deepEqual(parseEia({ error: 'bad key' }), []);
  console.log('ok  public data streams: FRED, CFTC, Treasury, Coinbase and EIA formats read');
}

// 13. Streams are filed under the day they were published, not the day they describe.
{
  const cot = STREAMS.find((stream) => stream.source === 'cftc')!;
  assert.equal(knownOn(cot, '2026-12-15'), '2026-12-18', 'Tuesday positions are known on Friday');
  assert.equal(knownOn(STREAM_BY_ID['treasury:tga'], '2026-12-18'), '2026-12-22', 'a Friday statement skips the weekend');
  assert.equal(knownOn(STREAM_BY_ID['fred:DGS10'], '2026-12-17'), '2026-12-17', 'a market yield is known the day it trades');
  assert.equal(new Set(STREAMS.map((stream) => stream.id)).size, STREAMS.length, 'stream ids are unique');
  console.log('ok  streams are dated by publication');
}

// 14. Rates, weekly reports and weekend markets in the correlation scan.
{
  const base = randomWalk(900, 41);
  const random = rng(123);

  // A yield that wanders through zero: log returns would be undefined, plain changes are not.
  let level = 0;
  const walk = base.map((row) => {
    level += (random() + random() - 1) * 0.06;
    return { day: row.day, value: level };
  });
  const middle = walk.reduce((total, point) => total + point.value, 0) / walk.length;
  const yieldPoints = walk.map((point) => ({ day: point.day, value: point.value - middle }));
  assert.ok(yieldPoints.some((point) => point.value < 0), 'test yield goes negative');
  const changes = transform({ id: 'y', label: 'Yield', kind: 'rate', points: yieldPoints });
  assert.equal(changes.size, yieldPoints.length - 1);

  // A price that follows the yield's change one day later.
  let price = 100;
  const follower = base.map((row, index) => {
    const push = index >= 2 ? (yieldPoints[index - 1].value - yieldPoints[index - 2].value) * 0.08 : 0;
    price *= Math.exp(push + (random() - 0.5) * 0.012);
    return { day: row.day, value: price };
  });

  // A weekly report, published on Fridays, whose change is followed by a price the next trading day.
  const fridays = base.filter((row) => new Date(`${row.day}T00:00:00Z`).getUTCDay() === 5).map((row) => row.day);
  let net = 5;
  const report = fridays.map((day) => {
    net += (random() + random() - 1) * 6;
    return { day, value: net };
  });
  const reportChange = new Map(report.slice(1).map((point, index) => [point.day, point.value - report[index].value]));
  const dayIndex = new Map(base.map((row, index) => [row.day, index]));
  const mondayPush = new Map<number, number>();
  for (const [day, change] of reportChange) mondayPush.set(dayIndex.get(day)! + 1, change * 0.004);
  let second = 50;
  const reportFollower = base.map((row, index) => {
    second *= Math.exp((mondayPush.get(index) ?? 0) + (random() - 0.5) * 0.01);
    return { day: row.day, value: second };
  });

  // The same walk as noise0, but with a quote every calendar day, as crypto has.
  const weekday = randomWalk(900, 600);
  const everyDay: Array<{ day: string; value: number }> = [];
  for (let i = 0; i < weekday.length; i += 1) {
    everyDay.push({ day: weekday[i].day, value: weekday[i].close });
    if (i + 1 < weekday.length) {
      const next = new Date(`${weekday[i].day}T00:00:00Z`);
      for (next.setUTCDate(next.getUTCDate() + 1); next.toISOString().slice(0, 10) < weekday[i + 1].day; next.setUTCDate(next.getUTCDate() + 1)) {
        everyDay.push({ day: next.toISOString().slice(0, 10), value: weekday[i].close * 1.5 });
      }
    }
  }

  const series: NamedSeries[] = [
    { id: 'yield', label: 'Yield', kind: 'rate', points: yieldPoints },
    { id: 'follower', label: 'Follower', kind: 'price', points: follower },
    { id: 'report', label: 'Weekly report', kind: 'report', points: report },
    { id: 'report-follower', label: 'Report follower', kind: 'price', points: reportFollower },
    { id: 'always-open', label: 'Always open', kind: 'price', continuous: true, points: everyDay },
    ...Array.from({ length: 3 }, (_, index) => ({
      id: `noise${index}`,
      label: `Noise ${index}`,
      kind: 'price' as const,
      points: randomWalk(900, 600 + index).map((row) => ({ day: row.day, value: row.close })),
    })),
  ];

  const calendar = tradingCalendar(series);
  assert.equal(calendar.length, 900, 'weekend quotes do not widen the trading calendar');
  const aligned = transform(alignToCalendar(series[4], calendar));
  const plain = transform(series[5]);
  assert.equal(aligned.size, plain.size);
  for (const [day, value] of plain) assert.ok(Math.abs((aligned.get(day) ?? 9) - value) < 1e-12, 'weekend quotes are skipped, so Monday spans Friday to Monday');

  const result = scanCorrelations(series);
  const yieldLead = result.leads.find((row) => row.a === 'yield' && row.b === 'follower');
  assert.ok(yieldLead && yieldLead.lag === 1 && yieldLead.r > 0.15, 'yield change leads the price by a day');
  const reportLead = result.leads.find((row) => row.a === 'report' && row.b === 'report-follower');
  assert.ok(reportLead && reportLead.lag === 1 && reportLead.r > 0.3, `report change leads by a day, got ${reportLead?.r}`);
  assert.ok(result.leads.every((row) => row.bKind === 'price' || row.bKind === 'rate'), 'only tradable things are led');
  assert.ok(!result.leads.some((row) => row.b === 'report'), 'nothing is said to predict a report');
  const twin = result.sameDay.find((row) => [row.a, row.b].includes('always-open') && [row.a, row.b].includes('noise0'));
  assert.ok(twin && twin.r > 0.999, 'the always-open copy matches its weekday twin');
  assert.equal(result.leads.length, 2, `no other leads invented: ${result.leads.map((row) => `${row.a}>${row.b}@${row.lag}`).join(' ')}`);

  const focused = scanCorrelations(series, { focus: 'report' });
  assert.equal(focused.tested, result.tested, 'a focus does not shrink the correction');
  assert.ok(focused.leads.length === 1 && focused.leads[0].a === 'report');

  // A report published on a market holiday rolls to the next trading day rather than vanishing.
  const holiday = alignToCalendar({ id: 'h', label: 'h', kind: 'report', points: [{ day: '2020-01-04', value: 1 }] }, calendar);
  assert.deepEqual(holiday.points, [{ day: '2020-01-06', value: 1 }]);

  // A curve spread is not compared with its own legs.
  const curve = scanCorrelations([
    { id: 'ten', label: '10y', kind: 'rate', points: yieldPoints },
    { id: 'curve', label: 'Curve', kind: 'rate', derived: true, points: yieldPoints.map((point) => ({ day: point.day, value: point.value - 0.3 })) },
  ]);
  assert.equal(curve.tested, 0);
  console.log(`ok  rates, weekly reports and weekend markets: planted leads found (r=${yieldLead.r.toFixed(2)}, ${reportLead.r.toFixed(2)}), nothing else invented`);
}

// 15. Dislocations between yields use the spread, and never pair a yield with a price.
{
  const base = randomWalk(700, 77);
  const random = rng(9);
  let short = -0.2;
  let wobble = 0;
  const two: Array<{ day: string; value: number }> = [];
  const ten: Array<{ day: string; value: number }> = [];
  base.forEach((row, index) => {
    short += (random() + random() - 1) * 0.05;
    wobble = wobble * 0.9 + (random() - 0.5) * 0.02;
    // The long yield sits 1.2 points above, then jumps half a point further in the final week.
    const push = index > base.length - 6 ? 0.5 : 0;
    two.push({ day: row.day, value: short });
    ten.push({ day: row.day, value: short + 1.2 + wobble + push });
  });
  const result = scanDislocations([
    { id: 'ten', label: '10y', kind: 'rate', points: ten },
    { id: 'two', label: '2y', kind: 'rate', points: two },
    { id: 'px', label: 'Price', kind: 'price', points: base.map((row) => ({ day: row.day, value: row.close })) },
  ]);
  assert.equal(result.pairsTested, 1, 'a yield is never paired with a price');
  assert.equal(result.results.length, 1);
  const row = result.results[0];
  assert.equal(row.measure, 'spread');
  assert.ok(row.z > 2, `stretched: z=${row.z}`);
  assert.ok(Math.abs(row.usualRatio - 1.2) < 0.05 && row.ratio > 1.6, `spread ${row.ratio} against usual ${row.usualRatio}`);
  console.log(`ok  yield pair measured as a spread: ${row.ratio.toFixed(2)} pp against a usual ${row.usualRatio.toFixed(2)} pp`);
}

// 16. Prediction-market odds: history formats, which markets get tracked, and how they enter the scans.
{
  const pm = parsePolymarketHistory(
    { data: [{ timestamp: 1797379200, price: 0.74, resolution_seconds: 86400 }, { timestamp: 1797465600, price: 0.785, resolution_seconds: 86400 }, { timestamp: 1797632170, price: 0.825, resolution_seconds: 0 }, { timestamp: 1797552000, price: 7 }] },
    '2026-12-18',
  );
  assert.deepEqual(pm, [{ day: '2026-12-16', value: 0.74 }, { day: '2026-12-17', value: 0.785 }], 'the live point and junk are dropped');
  assert.deepEqual(parsePolymarketHistory({ error: 'retired' }), []);

  const ks = parseKalshiCandles(
    {
      candlesticks: [
        { end_period_ts: 1796014800, price: { close_dollars: '0.1100' }, yes_bid: { close_dollars: '0.1100' }, yes_ask: { close_dollars: '0.1300' } },
        // No trade that day and a one-sided book: fall back to nothing rather than invent a price.
        { end_period_ts: 1796101200, price: {}, yes_bid: { close_dollars: '0.0000' }, yes_ask: { close_dollars: '1.0000' } },
        { end_period_ts: 1796187600, price: { close: 14 }, yes_bid: {}, yes_ask: {} },
      ],
    },
    '2026-12-18',
  );
  assert.equal(ks.length, 2);
  assert.ok(Math.abs(ks[0].value - 0.12) < 1e-9 && ks[0].day === '2026-11-30', 'midpoint of the closing quote');
  assert.equal(ks[1].value, 0.14, 'older cents format');

  const market = (venue: 'polymarket' | 'kalshi', id: string, title: string, price: number, volume: number, historyKey: string | undefined = 'k'): PredictionMarket => ({
    venue, id, title, yesBid: price - 0.01, yesAsk: price + 0.01, last: price, volume24h: volume, liquidity: null, closesAt: null, historyKey,
  });
  const picks = pickTracked([
    market('polymarket', '1', 'Will the Fed decrease interest rates by 25 bps after the January 2027 meeting?', 0.4, 9000),
    market('polymarket', '2', 'Will the Fed increase interest rates by 50+ bps after the January 2027 meeting?', 0.01, 90000), // pinned near zero
    market('polymarket', '3', 'Fed rate cut in March 2027?', 0.5, 20), // nobody trades it
    market('polymarket', '4', 'Will the Fed cut rates twice in 2027?', 0.5, 9000, ''), // no way to fetch history
    market('kalshi', 'KXFED-A', 'Fed decision in January 2027 — Will the Fed cut rates?', 0.42, 7000, 'KXFED'),
    market('kalshi', 'KXWAR', 'Star Wars box office opening weekend above $100m?', 0.5, 9000), // "war" in the wrong sense
    market('polymarket', '5', 'Russia x Ukraine ceasefire by June 30, 2027?', 0.2, 5000),
    market('polymarket', '6', 'Will it rain in Seattle tomorrow?', 0.5, 9000),
  ]);
  assert.deepEqual(picks.map((pick) => `${pick.topic.id}:${pick.market.id}`), ['fed:1', 'fed:KXFED-A', 'conflict:5']);

  assert.equal(trackMarkets(picks, 1_000), 3);
  assert.equal(trackMarkets(picks, 2_000), 0, 'tracking is idempotent');
  assert.ok(listTracked().every((row) => row.firstTracked === 1_000), 'first-tracked time is kept');

  // Two venues quoting the same question, a few points apart, then pulled wide apart at the end.
  const base = randomWalk(700, 31);
  const random = rng(8);
  let odds = 0.4;
  let wobble = 0;
  const a: Array<{ day: string; value: number }> = [];
  const b: Array<{ day: string; value: number }> = [];
  base.forEach((row, index) => {
    odds = Math.min(0.9, Math.max(0.1, odds + (random() + random() - 1) * 0.03));
    wobble = wobble * 0.8 + (random() - 0.5) * 0.008;
    a.push({ day: row.day, value: odds });
    b.push({ day: row.day, value: odds - 0.02 + wobble - (index > base.length - 5 ? 0.08 : 0) });
  });
  upsertSeries(oddsSeriesName('polymarket', '1'), a);
  upsertSeries(oddsSeriesName('kalshi', 'KXFED-A'), b);
  const loaded = loadAllSeries().filter((item) => item.kind === 'odds');
  assert.equal(loaded.length, 2, 'only tracked markets with stored history are loaded');
  assert.ok(loaded[0].label.startsWith('Odds: ') && loaded.some((item) => item.label.endsWith('(Kalshi)')));

  const gaps = scanDislocations(loaded.map((item) => ({ ...item, kind: 'odds' as const })));
  assert.equal(gaps.results.length, 1);
  assert.equal(gaps.results[0].kind, 'odds');
  assert.ok(Math.abs(gaps.results[0].z) > 2 && Math.abs(Math.abs(gaps.results[0].ratio) - 0.1) < 0.03, `venues pulled apart: ${gaps.results[0].ratio}`);
  console.log(`ok  prediction-market odds: histories read, markets picked by topic, cross-venue gap of ${Math.abs(gaps.results[0].ratio * 100).toFixed(0)} points flagged`);
}

// 17. Quote changes: measured against the previous session, withheld when stale or implausible.
{
  const day = 86_400;
  const bars = [100, 101, 102, 103, 104, 105, 106].map((close, i) => ({ time: 1_700_000_000 + i * day, close }));
  const now = 1_700_000_000 + 7 * day;
  // Session open: the last bar is the live price, so compare with the bar before it.
  assert.ok(Math.abs(dailyChange(bars, 106, now).changePct! - (106 / 105 - 1) * 100) < 1e-9);
  // Today's bar missing: the last bar is yesterday's close. This used to report a two-day change.
  assert.ok(Math.abs(dailyChange(bars, 107, now).changePct! - (107 / 106 - 1) * 100) < 1e-9);
  assert.ok(Math.abs(dailyChange(bars, 107, now).weekChangePct! - (107 / 102 - 1) * 100) < 1e-9);
  // A thin contract whose last close is weeks old has no daily change to speak of.
  assert.equal(dailyChange(bars, 107, now + 30 * day).changePct, null);
  // An 80% one-day jump in a commodity is a bad print, not a move; a volatility index can do it.
  const jump = dailyChange(bars, 190, now);
  assert.equal(jump.changePct, null);
  assert.equal(jump.suspect, true);
  assert.ok(dailyChange(bars, 190, now, { volatile: true }).changePct! > 79);
  console.log('ok  quotes: change against the previous session; stale and implausible changes withheld');
}

// 18. Point-in-time log: revisions are appended, not overwritten; passes are logged; thresholds use the revision time.
{
  const quake = (magnitude: number, title: string): GeoJSON.Feature => ({
    type: 'Feature',
    id: 'rev1',
    geometry: { type: 'Point', coordinates: [140, 35] },
    properties: { layerId: 'earthquakes', sourceId: 'usgs-earthquakes', title, magnitude, time: 1_750_000_000_000 },
  });
  assert.equal(recordSourceResult('usgs-earthquakes', [quake(6.1, 'M6.1 off Japan')], 1_750_000_100_000), 1);
  assert.equal(recordSourceResult('usgs-earthquakes', [quake(6.1, 'M6.1 off Japan')], 1_750_000_400_000), 0);
  recordSourceResult('usgs-earthquakes', [quake(6.8, 'M6.8 off Japan')], 1_750_000_700_000);
  recordSourceResult('usgs-earthquakes', [quake(6.8, 'M6.8 off Japan')], 1_750_001_000_000);
  recordSourceResult('usgs-earthquakes', [], 1_750_001_300_000);

  const revs = loadRevisions('earthquakes:rev1');
  assert.equal(revs.length, 1, 'one revision, not one per sighting');
  assert.equal(revs[0].magnitude, 6.8);
  const logged = loadEventLog({ search: 'off Japan' });
  assert.equal(logged[0].title, 'M6.1 off Japan', 'the stored row keeps the version first seen');
  assert.equal(logged[0].firstSeen, 1_750_000_100_000);
  assert.equal(logged[0].lastSeen, 1_750_001_000_000);
  assert.equal(logged[0].revisions, 1);

  const m65 = loadEvents({ layer: 'earthquakes', minMagnitude: 6.5 }).find((event) => event.id === 'earthquakes:rev1');
  assert.equal(m65?.time, 1_750_000_700_000, 'counts from when it first met the threshold');
  const m6 = loadEvents({ layer: 'earthquakes', minMagnitude: 6 }).find((event) => event.id === 'earthquakes:rev1');
  assert.equal(m6?.time, 1_750_000_100_000);

  const coverage = loadCoverage(1_750_001_300_000, 3);
  assert.ok(coverage.passes >= 5, 'every pass is logged, empty ones too');
  assert.equal(coverage.days.length, 3);
  assert.ok(coverage.revisionsTotal >= 1);

  // Volcanoes: the catalogue is not news; an alert is, keyed by name so it survives the list reordering.
  const volcano = (id: string, extra: Record<string, unknown>): GeoJSON.Feature => ({
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [-155.3, 19.4] },
    properties: { layerId: 'volcanoes', sourceId: 'volcanoes', ...extra },
  });
  const catalogue = volcano('E3WebApp_HoloceneVolcanoes.1', { VOLCANO_NAME: 'Kilauea' });
  assert.equal(recordSourceResult('volcanoes', [catalogue, volcano('usgs-volcano-0', { name: 'Kilauea', alertLevel: 'ADVISORY' })], 1_750_002_000_000), 1);
  // Same volcano, now second in the list and raised to watch: a revision, not a new event.
  assert.equal(recordSourceResult('volcanoes', [catalogue, volcano('usgs-volcano-1', { name: 'Kilauea', alertLevel: 'WATCH' })], 1_750_002_300_000), 0);
  const watch = loadEvents({ layer: 'volcanoes', minMagnitude: 2 });
  assert.equal(watch.length, 1);
  assert.equal(watch[0].id, 'volcanoes:usgs:kilauea');
  assert.equal(watch[0].time, 1_750_002_300_000, 'counts from when it reached watch');
  assert.equal(loadEvents({ layer: 'volcanoes' }).length, 1, 'catalogue entries are not events');
  console.log('ok  event log: first sighting frozen, revisions appended with their own time, passes logged; volcano catalogue left out');
}

// 19. Hypotheses: held-out judging, costs, small-sample flags, attempt counting.
{
  const prices = randomWalk(1500, 77);
  const dayTime = (index: number) => Date.parse(`${prices[index].day}T12:00:00Z`);
  // A planted effect: after each event the price rises 3% over the next five closes.
  const eventIdx: number[] = [];
  for (let i = 30; i < 1450; i += 25) eventIdx.push(i);
  const boosted = new Set(eventIdx.flatMap((index) => [1, 2, 3, 4, 5].map((k) => index + k)));
  const planted: DailyClose[] = [{ ...prices[0] }];
  for (let k = 1; k < prices.length; k += 1) {
    const base = prices[k].close / prices[k - 1].close;
    planted.push({ day: prices[k].day, close: planted[k - 1].close * base * (boosted.has(k) ? 1.006 : 1) });
  }
  const events: StudyEvent[] = eventIdx.map((index) => ({ id: `e${index}`, title: `event ${index}`, time: dayTime(index) - 10 * 3_600_000 }));
  const split = prices[700].day;
  const spec: HypothesisSpec = {
    layer: 'test', instrument: 'spx', direction: 'long', horizonDays: 5, costBps: 10, clusterDays: 5, splitDate: split, liveOnly: false,
  };
  const createdAt = dayTime(1300);
  const result = testHypothesis(events, planted, spec, createdAt, { now: dayTime(1499), placeboRuns: 400 });
  assert.ok(result.periods.inSample.n > 20 && result.periods.outOfSample.n > 20 && result.periods.forward.n > 0);
  assert.ok(result.periods.outOfSample.meanNet > 0.02, 'planted effect found after costs');
  assert.ok(Math.abs(result.periods.outOfSample.meanGross - result.periods.outOfSample.meanNet - 0.001) < 1e-9, 'cost subtracted');
  assert.equal(result.verdict, 'holds');
  assert.ok(result.flags.some((flag) => flag.startsWith('Forward rests on')), 'thin forward sample flagged');

  // No effect: the same rule on a plain random walk should not "hold".
  const noise = testHypothesis(events, prices, spec, createdAt, { now: dayTime(1499), placeboRuns: 400 });
  assert.notEqual(noise.verdict, 'holds');

  // Shorting the planted effect fails.
  assert.equal(testHypothesis(events, planted, { ...spec, direction: 'short' }, createdAt, { placeboRuns: 100 }).verdict, 'fails');

  // Everything in-sample: nothing held out, so no verdict.
  const allIn = testHypothesis(events, planted, { ...spec, splitDate: '2099-01-01' }, dayTime(1499) + 86_400_000 * 30, { placeboRuns: 50 });
  assert.equal(allIn.verdict, 'too-few');
  assert.ok(allIn.flags.some((flag) => flag.includes('No out-of-sample trades')));

  // Huge costs eat a small edge.
  const costly = testHypothesis(events, planted, { ...spec, costBps: 400 }, createdAt, { placeboRuns: 50 });
  assert.ok(costly.flags.some((flag) => flag.includes('used up by the 400 bp')));

  // A few events only.
  const few = testHypothesis(events.slice(0, 3), planted, spec, createdAt, { placeboRuns: 50 });
  assert.ok(few.flags.some((flag) => flag.includes('an anecdote')));

  // Store: rule frozen, runs counted across versions.
  const first = createHypothesis({ title: 'Quakes lift SPX', rationale: '', spec: { ...spec, layer: 'earthquakes' } });
  runHypothesis(first.id);
  runHypothesis(first.id);
  const second = createHypothesis({ title: 'Quakes lift SPX v2', rationale: '', spec: { ...spec, layer: 'earthquakes', horizonDays: 3 }, parentId: first.id });
  const tested = runHypothesis(second.id)!;
  assert.equal(tested.version, 2);
  assert.equal(tested.runs, 1);
  assert.equal(tested.familyRuns, 3);
  assert.ok(tested.lastTest!.flags.some((flag) => flag.includes('tested 3 times')));
  assert.equal(tested.status, 'testing');
  assert.equal(updateHypothesis(second.id, { status: 'rejected', notes: 'n' })!.status, 'rejected');
  console.log('ok  hypotheses: judged held-out after costs, planted edge found, noise rejected, thin samples and retries flagged');
}

console.log('\nall research checks passed');

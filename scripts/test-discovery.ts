// Checks for the discovery engine and its verification layer: run with `npm run test:discovery`.
// Everything here is made-up data in an in-memory database: random-walk prices, a synthetic climate, and
// one effect planted on purpose so there is something real to find.
import assert from 'node:assert/strict';

process.env.LAGOON_DB_PATH = ':memory:';

import { runPaperPass, listTrades } from '@/lib/paper/ledger';
import { DEFAULT_CRITERIA, buildContext, checkHoldout, normalizeCriteria, parseFindingKey, patternTriggerDays, runDiscovery, weatherKnownAt, type OutcomeInput, type WeatherInput } from '@/lib/research/discovery';
import { discoveryState, getHoldoutLock, holdoutLooks, lookAtHoldout, promoteFinding, refreshPatternEvents, runScan, saveCriteria, setMechanism } from '@/lib/research/discovery-store';
import { mulberry32, firstTradableDayKey } from '@/lib/research/event-study';
import { loadEvents } from '@/lib/research/queries';
import { buildStrategy } from '@/lib/research/strategy';
import { upsertDailyPrices, upsertSeries } from '@/lib/research/recorder';
import { parseGhcnCsv, parseOpenMeteo, precipSeries, setResearchMeta, tmaxSeries } from '@/lib/research/weather';

const DAY = 86_400_000;
const random = mulberry32(7);
const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

// ── Synthetic world: 2018-07-02 to 2026-06-30 ──
const START = Date.UTC(2018, 6, 2);
const END = Date.UTC(2026, 5, 30);
const allDays: string[] = [];
for (let time = START; time <= END; time += DAY) allDays.push(iso(time));
const weekdays = allDays.filter((day) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()));

// Chicago: a seasonal cycle plus a daily anomaly. "Cold snap" = 8°F or more below the seasonal value.
const anomalies = new Map<string, number>();
const chicago: WeatherInput = { id: 'chicago', label: 'Chicago', utcOffset: -6, tmaxF: [], precipMm: [] };
for (const day of allDays) {
  const doy = (Date.parse(`${day}T00:00:00Z`) - Date.UTC(Number(day.slice(0, 4)), 0, 1)) / DAY;
  const anomaly = gauss() * 9;
  anomalies.set(day, anomaly);
  chicago.tmaxF.push({ day, value: 60 - 25 * Math.cos((2 * Math.PI * (doy - 20)) / 365) + anomaly });
  chicago.precipMm.push({ day, value: random() < 0.3 ? 4 : 0 });
}

function walk(volatility: number, planted?: (day: string, index: number) => number): Array<{ day: string; value: number }> {
  let price = 100;
  return weekdays.map((day, index) => {
    price *= 1 + gauss() * volatility + (planted ? planted(day, index) : 0);
    return { day, value: price };
  });
}

// The planted effect: the session after a Chicago cold snap is known, natural gas gains an extra 0.9%.
// A cold snap on day D is known the next morning (Chicago is behind UTC), so the trade goes in at the
// close of the first trading day after D and the extra return lands on the session after that.
const plantedDays = new Set<string>();
weekdays.forEach((day, index) => {
  if ((anomalies.get(day) as number) <= -8 && index + 2 < weekdays.length) plantedDays.add(weekdays[index + 2]);
});
const gas = walk(0.012, (day) => (plantedDays.has(day) ? 0.009 : 0));
const outcomes: OutcomeInput[] = [
  { id: 'henry-hub', label: 'US natural gas', kind: 'price', group: 'energy', points: gas },
  { id: 'spx', label: 'S&P 500', kind: 'price', group: 'risk', points: walk(0.01) },
  { id: 'gold', label: 'Gold', kind: 'price', group: 'risk', points: walk(0.008) },
];
const HOLDOUT = '2025-07-01';

// ── Pure engine ──
{
  const ctx = buildContext({ outcomes, cities: [chicago], holdoutStart: HOLDOUT });
  assert.equal(ctx.days[ctx.split], HOLDOUT, 'the split lands on the first holdout weekday');
  const result = runDiscovery(ctx, DEFAULT_CRITERIA, { seed: 1 });
  assert.ok(result.tested > 1000, `a real search: ${result.tested} tests`);
  assert.equal(result.noise.runs, DEFAULT_CRITERIA.shuffles);

  const top = result.findings[0];
  assert.equal(top.verdict, 'candidate', 'the planted effect passes everything but the holdout');
  assert.equal(top.outcomeId, 'henry-hub');
  assert.equal(top.window, 'next');
  assert.match(top.condition, /^wx:chicago:anom<-\d+$/, `found as the plain cold-snap condition, got ${top.condition}`);
  assert.equal(top.direction, 'long');
  assert.ok(top.mean > 0.005 && top.mean < 0.013, `effect size recovered: ${top.mean}`);
  assert.ok(top.checks.every((check) => check.id === 'holdout' ? check.status === 'pending' : check.status === 'pass'), JSON.stringify(top.checks.filter((c) => c.status !== 'pass')));
  assert.equal(top.mechanism.tag, 'plausible', 'cold in Chicago and gas has a built-in reason');
  assert.ok(top.noiseShare >= 0.95);
  // Conjunctions that merely contain the planted condition are flagged as adding nothing.
  const child = result.findings.find((finding) => finding.outcomeId === 'henry-hub' && finding.window === 'next' && finding.atoms.length > 1 && finding.condition.includes('anom<'));
  if (child) assert.ok(child.simpler, 'a narrower version of the same effect points back to the simpler one');
  // Nothing else may reach "candidate": every survivor involves gas after the cold snap is known.
  for (const finding of result.findings.filter((item) => item.verdict !== 'invalid')) {
    assert.equal(finding.instrumentId, 'henry-hub', `unexpected survivor: ${finding.key}`);
  }
  // The naive count is what makes the page worth reading: plenty of noise "looks significant".
  const medianNoise = [...result.noise.lookSignificant].sort((a, b) => a - b)[Math.floor(result.noise.runs / 2)];
  assert.ok(medianNoise > result.tested * 0.03, `shuffled noise still produces ${medianNoise} look-significant results`);
  // The false-discovery cut is doing its job when most shuffled runs clear it with nothing at all.
  assert.ok(result.noise.clearFalseDiscovery.filter((value) => value > 0).length <= result.noise.runs * 0.25, 'most shuffled runs clear the false-discovery cut with nothing');

  // The same-day version of a weather condition can never be traded from observations.
  const sameDay = runDiscovery(ctx, DEFAULT_CRITERIA, { seed: 1, limit: 4000 }).findings.find((finding) => finding.window === 'day' && finding.atoms.some((atom) => atom.kind === 'weather'));
  assert.ok(sameDay);
  assert.equal(sameDay.checks.find((check) => check.id === 'timing')?.status, 'fail');
  assert.equal(sameDay.promotable, false);
  assert.equal(sameDay.verdict, 'invalid');

  // No leak: wrecking every holdout price changes nothing the search computed.
  const wrecked = outcomes.map((outcome) => ({ ...outcome, points: outcome.points.map((point) => (point.day >= HOLDOUT ? { ...point, value: point.value * (1 + random()) } : point)) }));
  const again = runDiscovery(buildContext({ outcomes: wrecked, cities: [chicago], holdoutStart: HOLDOUT }), DEFAULT_CRITERIA, { seed: 1 });
  assert.equal(again.tested, result.tested);
  assert.equal(again.findings[0].t, top.t, 'discovery statistics do not depend on holdout prices');
  assert.deepEqual(again.noise.strongest, result.noise.strongest);

  // Holdout: the planted effect holds; the bar rises with every look.
  const first = checkHoldout(ctx, top.key, 'long', DEFAULT_CRITERIA, 1)!;
  assert.ok(first.pass, first.reason);
  assert.ok(first.n > 20);
  const hundredth = checkHoldout(ctx, top.key, 'long', DEFAULT_CRITERIA, 100)!;
  assert.equal(hundredth.threshold, DEFAULT_CRITERIA.holdoutAlpha / 100);
  assert.equal(checkHoldout(ctx, top.key, 'short', DEFAULT_CRITERIA, 1)!.pass, false, 'the wrong direction fails');

  // Pure noise: no planted effect, nothing survives.
  const flat = runDiscovery(buildContext({ outcomes: [{ ...outcomes[0], points: walk(0.012) }, outcomes[1], outcomes[2]], cities: [chicago], holdoutStart: HOLDOUT }), DEFAULT_CRITERIA, { seed: 2 });
  assert.equal(flat.candidates + flat.valid, 0, 'noise alone yields no candidates');
  assert.ok(flat.lookSignificant > 40, 'yet plenty looks significant taken one at a time');

  // Criteria are adjustable, and they decide validity.
  const lenient = normalizeCriteria({ ...DEFAULT_CRITERIA, required: { ...DEFAULT_CRITERIA.required, holdout: false } });
  assert.equal(runDiscovery(ctx, lenient, { seed: 1 }).findings[0].verdict, 'valid', 'with the holdout not required, the same finding is valid outright');
  const strict = normalizeCriteria({ ...DEFAULT_CRITERIA, minSample: 500 });
  assert.equal(runDiscovery(ctx, strict, { seed: 1 }).findings.find((finding) => finding.key === top.key)?.verdict, 'invalid', 'raise the sample floor and it fails');
  const costly = normalizeCriteria({ ...DEFAULT_CRITERIA, costBps: 150 });
  assert.equal(runDiscovery(ctx, costly, { seed: 1 }).findings.find((finding) => finding.key === top.key)?.checks.find((check) => check.id === 'costs')?.status, 'fail');
  assert.equal(normalizeCriteria({ minSample: -5, shuffles: 1e9, maxFalseDiscovery: 'x' }).minSample, 12);
  assert.equal(normalizeCriteria({ shuffles: 1e9 }).shuffles, 400);
  assert.equal(normalizeCriteria({ maxFalseDiscovery: 'x' }).maxFalseDiscovery, DEFAULT_CRITERIA.maxFalseDiscovery);

  // "Second Monday of the month" exists as a condition and reads properly.
  const secondMonday = runDiscovery(ctx, DEFAULT_CRITERIA, { seed: 1, limit: 4000 }).findings.find((finding) => finding.condition === 'nth:2&dow:1');
  assert.equal(secondMonday?.conditionText, 'On the second Monday of the month');
  for (const trigger of patternTriggerDays('nth:2&dow:1', ctx)) {
    const date = Number(trigger.day.slice(8, 10));
    assert.ok(date >= 8 && date <= 14 && new Date(`${trigger.day}T00:00:00Z`).getUTCDay() === 1, trigger.day);
  }

  // Strategy card: only for findings that pass, sized by risk and capped by a quarter of Kelly.
  assert.equal(buildStrategy(sameDay, DEFAULT_CRITERIA), null, 'no strategy for an invalid finding');
  const card = buildStrategy(top, DEFAULT_CRITERIA, 100_000)!;
  assert.equal(card.status, 'awaiting holdout');
  assert.equal(card.paperReady, false);
  assert.ok(card.expressions.some((item) => item.kind === 'futures') && card.expressions.some((item) => item.kind === 'ETF'));
  assert.ok(Math.abs(card.expected.net - (top.mean - 0.001)) < 1e-9, 'net is the average move less the round-trip cost');
  assert.ok(card.sizing.notional > 0 && card.sizing.notional <= 100_000);
  assert.ok(Math.abs(card.sizing.notional - Math.min((500 * card.reliability) / (2 * top.spread), card.sizing.kellyCap, 100_000)) < 1e-6);
  assert.match(card.entry, /^Buy at the first market close after the weather/);
  assert.match(card.disclaimer, /not advice/);
  const verified = buildStrategy({ ...top, verdict: 'valid' }, DEFAULT_CRITERIA)!;
  assert.equal(verified.paperReady, true);
  assert.equal(verified.kind, 'directional');
  assert.ok(verified.reliability > card.reliability, 'a confirmed pattern is sized larger than one awaiting its holdout');
  // A size-of-move finding becomes an options sketch and never reaches the paper ledger.
  const wide = runDiscovery(ctx, DEFAULT_CRITERIA, { seed: 1, limit: 4000 }).findings.find((finding) => finding.measure === 'range' && finding.direction === 'long')!;
  assert.ok(wide.outcomeId.endsWith('~range') && wide.mean > 0 && wide.promotable === false);
  assert.equal(wide.checks.find((check) => check.id === 'costs')?.status, 'na');
  const straddle = buildStrategy({ ...wide, verdict: 'valid' }, DEFAULT_CRITERIA)!;
  assert.equal(straddle.kind, 'volatility');
  assert.equal(straddle.paperReady, false);
  assert.ok(straddle.expressions.every((item) => item.kind === 'options'));

  // Timing. Chicago's day ends at 06:00 UTC, so Monday's weather is tradable at Tuesday's close.
  assert.equal(firstTradableDayKey(weatherKnownAt('2024-01-08', -6)), '2024-01-09');
  // Tokyo's day ends at 15:00 UTC, before the US close the same day.
  assert.equal(firstTradableDayKey(weatherKnownAt('2024-01-08', 9)), '2024-01-08');
  // A calendar condition is known ahead: a Monday counts as known at noon the Friday before.
  const mondays = patternTriggerDays('dow:1', ctx);
  assert.equal(iso(mondays[5].knownAt), iso(Date.parse(`${mondays[5].day}T00:00:00Z`) - 3 * DAY));
  assert.deepEqual(parseFindingKey('dow:1&wx:chicago:tmax<40>henry-hub@next5'), { condition: 'dow:1&wx:chicago:tmax<40', outcomeId: 'henry-hub', window: 'next5' });
}

// ── Weather parsing ──
{
  const csv = ['ID,DATE,ELEMENT,DATA_VALUE,M_FLAG,Q_FLAG,S_FLAG,OBS_TIME', 'X,20240101,TMAX,100,,,S,', 'X,20240101,PRCP,25,,,S,', 'X,20240102,TMAX,-50,,I,S,', 'X,20240103,TMAX,0,,,S,', 'X,20231231,TMAX,50,,,S,'].join('\n');
  const rows = parseGhcnCsv(csv, '2024-01-01');
  assert.deepEqual(rows, [
    { day: '2024-01-01', tmaxF: 50, precipMm: 2.5 },
    { day: '2024-01-03', tmaxF: 32, precipMm: null },
  ], 'tenths of °C become °F; a reading that failed quality control is dropped');
  assert.deepEqual(parseOpenMeteo({ daily: { time: ['2024-01-01', '2024-01-02'], temperature_2m_max: [41.5, null], precipitation_sum: [0, 1.2] } }), [
    { day: '2024-01-01', tmaxF: 41.5, precipMm: 0 },
    { day: '2024-01-02', tmaxF: null, precipMm: 1.2 },
  ]);
}

// ── Stored flow: scan → holdout look → promote → paper trade ──
async function storedFlow() {
  const now = Date.parse('2026-07-01T23:00:00Z');
  upsertDailyPrices('NG=F', gas.map((point) => ({ day: point.day, close: point.value })));
  upsertDailyPrices('^GSPC', outcomes[1].points.map((point) => ({ day: point.day, close: point.value })));
  upsertDailyPrices('GC=F', outcomes[2].points.map((point) => ({ day: point.day, close: point.value })));
  upsertSeries(tmaxSeries('chicago'), chicago.tmaxF);
  upsertSeries(precipSeries('chicago'), chicago.precipMm);
  setResearchMeta('weather:chicago', { source: 'noaa-ghcn' }, now);

  assert.equal(typeof lookAtHoldout('dow:1>spx@day', now), 'string', 'no holdout look before a scan');
  const scan = runScan(now);
  assert.notEqual(typeof scan, 'string');
  const lock = getHoldoutLock()!;
  assert.equal(lock.start, '2025-06-30', 'the first scan seals the last twelve months');
  const state = discoveryState();
  const candidate = state.result!.findings[0];
  assert.equal(candidate.verdict, 'candidate');
  assert.equal(candidate.outcomeId, 'henry-hub');

  // Criteria changes are logged, and the holdout length cannot be moved once sealed.
  const changed = saveCriteria({ ...state.criteria, minSample: 40, holdoutMonths: 3 }, now);
  assert.equal(changed.holdoutMonths, 12);
  assert.equal(discoveryState().criteriaChanges.count, 1);
  assert.equal(discoveryState().stale, true, 'the scan on screen predates the new criteria');
  saveCriteria(state.criteria, now);

  // An invalid finding gets no look and no promotion.
  const loser = state.result!.findings.find((finding) => finding.verdict === 'invalid')!;
  assert.equal(typeof lookAtHoldout(loser.key, now), 'string');
  assert.equal(typeof promoteFinding(loser.key, { now }), 'string');
  assert.equal(typeof promoteFinding(candidate.key, { now }), 'string', 'a candidate is not promotable until the holdout is passed');
  assert.equal(holdoutLooks().length, 0);

  const looked = lookAtHoldout(candidate.key, now);
  assert.notEqual(typeof looked, 'string');
  if (typeof looked !== 'string') {
    assert.equal(looked.verdict, 'valid');
    assert.equal(looked.holdout?.look, 1);
  }
  lookAtHoldout(candidate.key, now + 1000);
  assert.equal(holdoutLooks().length, 1, 'asking twice does not spend a second look');
  assert.equal(discoveryState().result!.valid, 1);
  // A fresh scan keeps the recorded answer.
  const rescan = runScan(now);
  assert.ok(typeof rescan !== 'string' && rescan.findings[0].verdict === 'valid');

  // Mechanism notes are a person's call and need a written reason.
  assert.equal(typeof setMechanism(loser.key, 'plausible', 'ok', now), 'string');
  const tagged = setMechanism(loser.key, 'plausible', 'Storm season moves insurance flows into gold.', now);
  assert.ok(typeof tagged !== 'string' && tagged.mechanism.by === 'you' && tagged.checks.find((check) => check.id === 'mechanism')?.status === 'pass');
  assert.ok(typeof tagged !== 'string' && tagged.verdict === 'invalid', 'a reason alone does not rescue a finding that fails the statistics');

  // Promote to the hypothesis tracker and enrol in paper trading.
  const promoted = promoteFinding(candidate.key, { paper: true, now });
  assert.notEqual(typeof promoted, 'string');
  if (typeof promoted === 'string') throw new Error(promoted);
  const { hypothesis } = promoted;
  assert.equal(hypothesis.status, 'paper');
  assert.match(hypothesis.spec.layer, /^pattern-[0-9a-f]{10}$/);
  assert.equal(hypothesis.spec.instrument, 'henry-hub');
  assert.equal(hypothesis.spec.horizonDays, 1);
  assert.equal(hypothesis.spec.splitDate, lock.start);
  assert.ok(promoted.events > 300, `trigger days written as events: ${promoted.events}`);
  const test = hypothesis.lastTest!;
  assert.ok(test.periods.inSample.n > 250 && test.periods.outOfSample.n > 20, 'the tracker re-tests it with its own machinery');
  // The tracker enters at the same close the engine measured from, so it sees the same edge.
  assert.ok(Math.abs(test.periods.inSample.meanGross - candidate.mean) < 0.0015, `tracker ${test.periods.inSample.meanGross} vs engine ${candidate.mean}`);
  assert.ok(test.periods.outOfSample.meanNet > 0);
  assert.equal(typeof promoteFinding(candidate.key, { now }), 'string', 'no duplicate hypotheses');
  assert.equal(loadEvents({ layer: hypothesis.spec.layer, includeBackfilled: false }).length <= 3, true, 'history is filed as archived, not as seen live');

  // Paper trading: enrol at one pass, then a new cold snap arrives and triggers a pretend trade.
  runPaperPass(now);
  const fresh = ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05'];
  upsertSeries(tmaxSeries('chicago'), fresh.map((day, index) => ({ day, value: index === 2 ? 58 : 86 }))); // July 3: far below a normal high
  let price = gas[gas.length - 1].value;
  upsertDailyPrices('NG=F', ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-06', '2026-07-07', '2026-07-08'].map((day) => ({ day, close: (price *= 1.002) })));
  const later = Date.parse('2026-07-06T23:00:00Z');
  const refreshed = await refreshPatternEvents(later, { fetchWeather: false });
  assert.equal(refreshed.patterns, 1);
  assert.equal(refreshed.added, 1, 'exactly the new cold day became an event');
  const live = loadEvents({ layer: hypothesis.spec.layer, includeBackfilled: false }).filter((event) => event.id.endsWith('2026-07-03'));
  assert.equal(live.length, 1);
  assert.equal(live[0].time, later, 'first seen when Lagoon actually had it, not when it could have');
  const pass = runPaperPass(later);
  assert.equal(pass.signals, 1);
  const trade = listTrades().find((item) => item.hypothesisId === hypothesis.id)!;
  assert.equal(trade.direction, 'long');
  assert.equal(trade.instrument, 'henry-hub');
  const filled = runPaperPass(Date.parse('2026-07-08T23:00:00Z'));
  assert.ok(filled.entries + filled.exits >= 1, 'the pretend trade fills at a settled close');
  assert.equal(listTrades().find((item) => item.id === trade.id)!.entryDay, '2026-07-07');
}

storedFlow()
  .then(() => console.log('discovery: all checks passed'))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

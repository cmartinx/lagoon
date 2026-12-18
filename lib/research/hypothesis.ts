// Hypothesis testing: a written-down trading rule, tested the honest way. Pure functions over events and
// daily closes, so they can be checked without a database.
//
// Three periods, fixed when the hypothesis is written:
//   in-sample     events before the split date. Usually where the idea came from, so it proves little.
//   out-of-sample events from the split date until the hypothesis was written. Held out from fitting.
//   forward       events after the hypothesis was written. The only data that cannot have shaped the idea.
//
// Every trade enters at the first close after the event was known (first_seen), holds a fixed number of
// trading days, and pays a round-trip cost.

import {
  firstCloseOnOrAfter,
  firstTradableDayKey,
  mean,
  median,
  mulberry32,
  stdev,
  utcDay,
  type DailyClose,
  type StudyEvent,
} from '@/lib/research/event-study';

export type Direction = 'long' | 'short';

export interface HypothesisSpec {
  layer: string;
  minMagnitude?: number;
  near?: string;
  instrument: string; // instrument id
  direction: Direction;
  horizonDays: number; // trading days held
  costBps: number; // round trip, in basis points
  clusterDays: number;
  splitDate: string; // YYYY-MM-DD: in-sample before, out-of-sample on or after
  liveOnly: boolean;
}

export type Period = 'inSample' | 'outOfSample' | 'forward';

export interface PeriodResult {
  n: number;
  meanGross: number;
  meanNet: number; // after costs
  medianNet: number;
  hitRate: number; // share of trades positive after costs
  tStat: number | null;
  // Average net return of the same trade entered on random days, for comparison.
  randomEntryNet: number;
  // Share of random entry sets (same size) with a mean net return at least as good. Small = unusual.
  placeboP: number | null;
  worst: number | null;
  best: number | null;
  backfilledShare: number;
}

export interface HypothesisTrade {
  eventId: string;
  title: string;
  knownDay: string;
  entryDay: string;
  exitDay: string | null;
  net: number | null; // null while still open
  period: Period;
  backfilled: boolean;
}

export type Verdict = 'untested' | 'too-few' | 'fails' | 'inconclusive' | 'holds';

export interface HypothesisTest {
  ranAt: number;
  createdAt: number;
  splitDate: string;
  periods: Record<Period, PeriodResult>;
  openTrades: number;
  skipped: number; // outside the price history
  clustered: number;
  verdict: Verdict;
  verdictReason: string;
  flags: string[];
  trades: HypothesisTrade[]; // most recent first, capped
}

export const MIN_EVENTS = 20;
export const ANECDOTE_EVENTS = 5;

function periodOf(time: number, splitDate: string, createdAt: number): Period {
  if (time >= createdAt) return 'forward';
  return utcDay(time) >= splitDate ? 'outOfSample' : 'inSample';
}

function emptyPeriod(): PeriodResult {
  return {
    n: 0,
    meanGross: 0,
    meanNet: 0,
    medianNet: 0,
    hitRate: 0,
    tStat: null,
    randomEntryNet: 0,
    placeboP: null,
    worst: null,
    best: null,
    backfilledShare: 0,
  };
}

function summarize(
  trades: Array<{ gross: number; net: number; backfilled: boolean }>,
  randomNets: number[],
  placeboRuns: number,
  random: () => number,
): PeriodResult {
  const n = trades.length;
  if (n === 0) return { ...emptyPeriod(), randomEntryNet: randomNets.length ? mean(randomNets) : 0 };
  const nets = trades.map((trade) => trade.net);
  const meanNet = mean(nets);
  const spread = stdev(nets);

  let asGood = 0;
  if (randomNets.length > 0) {
    for (let run = 0; run < placeboRuns; run += 1) {
      let total = 0;
      for (let i = 0; i < n; i += 1) total += randomNets[Math.floor(random() * randomNets.length)];
      if (total / n >= meanNet) asGood += 1;
    }
  }

  return {
    n,
    meanGross: mean(trades.map((trade) => trade.gross)),
    meanNet,
    medianNet: median(nets),
    hitRate: nets.filter((value) => value > 0).length / n,
    tStat: n >= 2 && spread > 0 ? meanNet / (spread / Math.sqrt(n)) : null,
    randomEntryNet: randomNets.length ? mean(randomNets) : 0,
    placeboP: randomNets.length > 0 && placeboRuns > 0 ? (asGood + 1) / (placeboRuns + 1) : null,
    worst: Math.min(...nets),
    best: Math.max(...nets),
    backfilledShare: trades.filter((trade) => trade.backfilled).length / n,
  };
}

export function testHypothesis(
  events: StudyEvent[],
  prices: DailyClose[],
  spec: HypothesisSpec,
  createdAt: number,
  options: { now?: number; placeboRuns?: number; seed?: number } = {},
): HypothesisTest {
  const now = options.now ?? Date.now();
  const placeboRuns = options.placeboRuns ?? 2000;
  const random = mulberry32(options.seed ?? 20261218);
  const sign = spec.direction === 'long' ? 1 : -1;
  const cost = spec.costBps / 10_000;
  const horizon = Math.max(1, Math.round(spec.horizonDays));

  const series = [...prices].filter((row) => row.close > 0).sort((a, b) => a.day.localeCompare(b.day));
  const days = series.map((row) => row.day);
  const closes = series.map((row) => row.close);

  // Fold bursts into their first member (same rule as the event study).
  const ordered = [...events].sort((a, b) => a.time - b.time);
  const kept: StudyEvent[] = [];
  let clustered = 0;
  for (const event of ordered) {
    const previous = kept[kept.length - 1];
    if (previous && event.time - previous.time < spec.clusterDays * 86_400_000) {
      clustered += 1;
      continue;
    }
    kept.push(event);
  }

  const trades: HypothesisTrade[] = [];
  const closed: Record<Period, Array<{ gross: number; net: number; backfilled: boolean }>> = {
    inSample: [],
    outOfSample: [],
    forward: [],
  };
  let skipped = 0;
  let open = 0;

  for (const event of kept) {
    const period = periodOf(event.time, spec.splitDate, createdAt);
    const entry = firstCloseOnOrAfter(days, firstTradableDayKey(event.time));
    const base = {
      eventId: event.id,
      title: event.title,
      knownDay: utcDay(event.time),
      period,
      backfilled: Boolean(event.backfilled),
    };
    if (entry >= closes.length) {
      // Known after the last close on file: either prices need refreshing or the entry is still to come.
      if (period === 'forward') {
        open += 1;
        trades.push({ ...base, entryDay: 'pending', exitDay: null, net: null });
      } else skipped += 1;
      continue;
    }
    if (entry + horizon >= closes.length) {
      open += 1;
      trades.push({ ...base, entryDay: days[entry], exitDay: null, net: null });
      continue;
    }
    if (entry === 0 && days[0] > firstTradableDayKey(event.time)) {
      // Before the price history starts.
      skipped += 1;
      continue;
    }
    const gross = sign * (closes[entry + horizon] / closes[entry] - 1);
    const net = gross - cost;
    closed[period].push({ gross, net, backfilled: base.backfilled });
    trades.push({ ...base, entryDay: days[entry], exitDay: days[entry + horizon], net });
  }

  // The same trade entered on every day in each period: what the rule must beat.
  const randomNetsFor = (period: Period) => {
    const values: number[] = [];
    for (let i = 0; i + horizon < closes.length; i += 1) {
      // Entry at close i is roughly an event known on day i.
      const time = Date.parse(`${days[i]}T12:00:00Z`);
      if (periodOf(time, spec.splitDate, createdAt) !== period) continue;
      values.push(sign * (closes[i + horizon] / closes[i] - 1) - cost);
    }
    return values;
  };

  const periods: Record<Period, PeriodResult> = {
    inSample: summarize(closed.inSample, randomNetsFor('inSample'), placeboRuns, random),
    outOfSample: summarize(closed.outOfSample, randomNetsFor('outOfSample'), placeboRuns, random),
    forward: summarize(closed.forward, randomNetsFor('forward'), placeboRuns, random),
  };

  // ── Flags: say plainly what the numbers can and cannot carry ──
  const flags: string[] = [];
  const held = [closed.outOfSample, closed.forward].flat();
  const heldN = held.length;
  const inN = periods.inSample.n;

  if (heldN === 0 && inN === 0) {
    flags.push('No completed trades. Load history with the backfill, or loosen the filters.');
  } else if (heldN === 0) {
    flags.push('No out-of-sample trades yet. In-sample results are usually where an idea came from, so on their own they prove nothing.');
  }
  for (const [label, n] of [
    ['In-sample', inN],
    ['Out-of-sample', periods.outOfSample.n],
    ['Forward', periods.forward.n],
  ] as const) {
    if (n > 0 && n < ANECDOTE_EVENTS) flags.push(`${label} rests on ${n} trade${n === 1 ? '' : 's'}: an anecdote, not evidence.`);
    else if (n > 0 && n < MIN_EVENTS) flags.push(`${label} rests on only ${n} trades. Below about ${MIN_EVENTS}, one or two outliers can carry the average.`);
  }
  // Only a meaningful in-sample result can "flip"; a near-zero one has no sign to speak of.
  if (inN >= ANECDOTE_EVENTS && heldN >= ANECDOTE_EVENTS && Math.abs(periods.inSample.tStat ?? 0) >= 1 && Math.sign(periods.inSample.meanNet) !== Math.sign(mean(held.map((t) => t.net)))) {
    flags.push('The sign flips between in-sample and held-out data. The in-sample result was probably noise or overfitting.');
  }
  for (const [label, result] of [
    ['In-sample', periods.inSample],
    ['Held-out', summarize(held, [], 0, random)],
  ] as const) {
    if (result.n >= ANECDOTE_EVENTS && result.meanGross > 0 && result.meanNet <= 0) {
      flags.push(`${label}: the edge before costs (${(result.meanGross * 100).toFixed(2)}%) is used up by the ${spec.costBps} bp round-trip cost.`);
    }
  }
  const allClosed = [closed.inSample, closed.outOfSample, closed.forward].flat();
  const backfilled = allClosed.filter((trade) => trade.backfilled).length;
  if (backfilled > 0) {
    flags.push(
      `${backfilled} of ${allClosed.length} trades use archived events whose first-seen time is an estimate. Only events Lagoon logged live are truly point-in-time.`,
    );
  }
  if (horizon > spec.clusterDays) {
    flags.push(`Holding ${horizon} days but folding events only ${spec.clusterDays} days apart, so trades can overlap and are not fully independent.`);
  }
  if (open > 0) flags.push(`${open} trade${open === 1 ? ' is' : 's are'} still open or waiting for prices and not counted yet.`);

  // ── Verdict, judged on held-out data only (out-of-sample + forward) ──
  const heldResult = summarize(
    held,
    [...randomNetsFor('outOfSample'), ...randomNetsFor('forward')],
    placeboRuns,
    random,
  );
  let verdict: Verdict;
  let verdictReason: string;
  if (heldN === 0) {
    verdict = 'too-few';
    verdictReason = 'No held-out trades yet.';
  } else if (heldN < MIN_EVENTS) {
    verdict = 'too-few';
    verdictReason = `${heldN} held-out trade${heldN === 1 ? '' : 's'}; at least ${MIN_EVENTS} are needed to judge.`;
  } else if (heldResult.meanNet <= 0) {
    verdict = 'fails';
    verdictReason = `Held-out trades lost ${(heldResult.meanNet * 100).toFixed(2)}% on average after costs.`;
  } else if (heldResult.placeboP !== null && heldResult.placeboP < 0.05 && heldResult.meanNet > heldResult.randomEntryNet) {
    verdict = 'holds';
    verdictReason = `Held-out trades made ${(heldResult.meanNet * 100).toFixed(2)}% on average after costs, better than ${(
      (1 - heldResult.placeboP) *
      100
    ).toFixed(0)}% of random entry sets.`;
  } else {
    verdict = 'inconclusive';
    verdictReason = 'Positive after costs on held-out data, but not clearly better than entering on random days.';
  }

  return {
    ranAt: now,
    createdAt,
    splitDate: spec.splitDate,
    periods,
    openTrades: open,
    skipped,
    clustered,
    verdict,
    verdictReason,
    flags,
    trades: trades.slice(-40).reverse(),
  };
}

const LAYER_PATTERN = /^[a-z0-9-]{2,40}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Validates and normalizes a spec from a request body. Returns an error message instead when invalid.
export function parseSpec(input: unknown, known: { instruments: string[]; chokepoints: string[] }): HypothesisSpec | string {
  if (!input || typeof input !== 'object') return 'Missing rule.';
  const raw = input as Record<string, unknown>;
  const layer = String(raw.layer ?? '');
  if (!LAYER_PATTERN.test(layer)) return 'Unknown event type.';
  const instrument = String(raw.instrument ?? '');
  if (!known.instruments.includes(instrument)) return 'Unknown instrument.';
  const near = raw.near ? String(raw.near) : undefined;
  if (near && !known.chokepoints.includes(near)) return 'Unknown chokepoint.';
  const direction = raw.direction === 'short' ? 'short' : raw.direction === 'long' ? 'long' : null;
  if (!direction) return 'Direction must be long or short.';
  const horizonDays = Number(raw.horizonDays);
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 60) return 'Holding period must be 1 to 60 trading days.';
  const costBps = Number(raw.costBps);
  if (!Number.isFinite(costBps) || costBps < 0 || costBps > 500) return 'Cost must be 0 to 500 basis points.';
  const clusterDays = Number(raw.clusterDays ?? 5);
  if (!Number.isFinite(clusterDays) || clusterDays < 0 || clusterDays > 60) return 'Folding window must be 0 to 60 days.';
  const splitDate = String(raw.splitDate ?? '');
  if (!DAY_PATTERN.test(splitDate) || Number.isNaN(Date.parse(splitDate))) return 'Split date must be YYYY-MM-DD.';
  const minMagnitude = raw.minMagnitude === undefined || raw.minMagnitude === '' ? undefined : Number(raw.minMagnitude);
  if (minMagnitude !== undefined && (!Number.isFinite(minMagnitude) || minMagnitude < 0)) return 'Bad minimum magnitude.';

  return {
    layer,
    minMagnitude,
    near,
    instrument,
    direction,
    horizonDays,
    costBps,
    clusterDays,
    splitDate,
    liveOnly: Boolean(raw.liveOnly),
  };
}

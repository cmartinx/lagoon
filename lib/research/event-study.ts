// Event study: when a kind of event happened, what did an instrument do afterwards, compared with what
// it normally does? Pure functions over daily closes, so they can be tested without a database.

export interface DailyClose {
  day: string; // YYYY-MM-DD
  close: number;
}

export interface StudyEvent {
  id: string;
  title: string;
  // The earliest moment the event could be acted on (first_seen), ms since epoch.
  time: number;
  magnitude?: number | null;
  // Loaded from an archive, so `time` is an estimate of when it was first knowable.
  backfilled?: boolean;
}

export interface HorizonResult {
  horizon: number; // trading days
  n: number;
  meanAbnormal: number; // mean return minus the instrument's usual return over the same span
  median: number;
  hitRate: number; // share of events followed by an above-usual return
  tStat: number | null;
  // Share of random date sets (same size) whose mean move was at least this extreme. Small = unusual.
  placeboP: number | null;
}

export interface StudyResult {
  eventsUsed: number;
  eventsSkipped: number; // no price history around them
  eventsClustered: number; // folded into an earlier event inside the cluster window
  baselineDays: number;
  // "reaction": measured from the close BEFORE the event. Describes how the market moved, but includes
  // the first move, which nobody acting on the news could have captured.
  reaction: HorizonResult[];
  // "tradable": measured from the first close AFTER the event was known. What was left to capture.
  tradable: HorizonResult[];
  // Average cumulative abnormal return by trading day relative to the event (day 0 = first close after).
  path: Array<{ offset: number; mean: number; n: number }>;
  warnings: string[];
  sample: Array<{ id: string; title: string; day: string; entryDay: string; fiveDay: number | null }>;
}

export interface StudyOptions {
  horizons?: number[];
  clusterDays?: number;
  placeboRuns?: number;
  seed?: number;
}

const DEFAULT_HORIZONS = [1, 3, 5, 10];
const PATH_BEFORE = 5;
const PATH_AFTER = 10;
const MIN_RELIABLE_EVENTS = 20;

export function mean(values: number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function stdev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(values.reduce((total, value) => total + (value - m) ** 2, 0) / (values.length - 1));
}

// Small deterministic generator so a study gives the same answer every time it is run.
export function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function utcDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

// Daily closes are treated as struck at 21:00 UTC (the US cash close; approximate for instruments that
// settle elsewhere). An event must be known at least an hour before that to count as tradable at that
// day's close; otherwise the first usable close is the next trading day's.
const CLOSE_CUTOFF_HOUR_UTC = 20;

export function firstTradableDayKey(time: number): string {
  return utcDay(time + (24 - CLOSE_CUTOFF_HOUR_UTC) * 3_600_000);
}

// Index of the first trading day on or after the given day key.
export function firstCloseOnOrAfter(days: string[], dayKey: string): number {
  let low = 0;
  let high = days.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (days[mid] < dayKey) low = mid + 1;
    else high = mid;
  }
  return low;
}

function summarize(
  horizon: number,
  eventReturns: number[],
  baselineReturns: number[],
  placeboRuns: number,
  random: () => number,
): HorizonResult {
  const n = eventReturns.length;
  if (n === 0 || baselineReturns.length === 0) {
    return { horizon, n, meanAbnormal: 0, median: 0, hitRate: 0, tStat: null, placeboP: null };
  }

  const usual = mean(baselineReturns);
  const abnormal = eventReturns.map((value) => value - usual);
  const meanAbnormal = mean(abnormal);
  const spread = stdev(abnormal);

  // Placebo: how often does a random set of n dates look at least this unusual?
  let asExtreme = 0;
  for (let run = 0; run < placeboRuns; run += 1) {
    let total = 0;
    for (let i = 0; i < n; i += 1) {
      total += baselineReturns[Math.floor(random() * baselineReturns.length)];
    }
    if (Math.abs(total / n - usual) >= Math.abs(meanAbnormal)) asExtreme += 1;
  }

  return {
    horizon,
    n,
    meanAbnormal,
    median: median(abnormal),
    hitRate: abnormal.filter((value) => value > 0).length / n,
    tStat: n >= 2 && spread > 0 ? meanAbnormal / (spread / Math.sqrt(n)) : null,
    placeboP: placeboRuns > 0 ? (asExtreme + 1) / (placeboRuns + 1) : null,
  };
}

export function runEventStudy(events: StudyEvent[], prices: DailyClose[], options: StudyOptions = {}): StudyResult {
  const horizons = options.horizons ?? DEFAULT_HORIZONS;
  const clusterDays = options.clusterDays ?? 5;
  const placeboRuns = options.placeboRuns ?? 2000;
  const random = mulberry32(options.seed ?? 20261218);
  const warnings: string[] = [];

  const series = [...prices].filter((row) => row.close > 0).sort((a, b) => a.day.localeCompare(b.day));
  const days = series.map((row) => row.day);
  const closes = series.map((row) => row.close);

  // Fold bursts of events into their first member, so one crisis is not counted many times.
  const ordered = [...events].sort((a, b) => a.time - b.time);
  const kept: StudyEvent[] = [];
  let clustered = 0;
  for (const event of ordered) {
    const previous = kept[kept.length - 1];
    if (previous && event.time - previous.time < clusterDays * 86_400_000) {
      clustered += 1;
      continue;
    }
    kept.push(event);
  }

  const maxHorizon = Math.max(...horizons, PATH_AFTER);
  const usable: Array<{ event: StudyEvent; entry: number }> = [];
  let skipped = 0;
  for (const event of kept) {
    const entry = firstCloseOnOrAfter(days, firstTradableDayKey(event.time));
    // Need a close before the event (for the reaction measure) and enough closes after it.
    if (entry < 1 || entry + maxHorizon >= closes.length) {
      skipped += 1;
      continue;
    }
    usable.push({ event, entry });
  }

  const baseline = (horizon: number) => {
    const values: number[] = [];
    for (let i = 0; i + horizon < closes.length; i += 1) values.push(closes[i + horizon] / closes[i] - 1);
    return values;
  };

  const reaction: HorizonResult[] = [];
  const tradable: HorizonResult[] = [];
  for (const horizon of horizons) {
    const usual = baseline(horizon);
    reaction.push(
      summarize(
        horizon,
        // From the last close before the event to (horizon - 1) closes after it was known.
        usable.map(({ entry }) => closes[entry - 1 + horizon] / closes[entry - 1] - 1),
        usual,
        placeboRuns,
        random,
      ),
    );
    tradable.push(
      summarize(
        horizon,
        usable.map(({ entry }) => closes[entry + horizon] / closes[entry] - 1),
        usual,
        placeboRuns,
        random,
      ),
    );
  }

  // Average path, anchored at the close before the event, net of the instrument's usual daily drift.
  const dailyDrift = closes.length > 1 ? mean(baseline(1)) : 0;
  const path: StudyResult['path'] = [];
  for (let offset = -PATH_BEFORE; offset <= PATH_AFTER; offset += 1) {
    const values: number[] = [];
    for (const { entry } of usable) {
      const anchor = entry - 1;
      const index = entry + offset;
      if (index < 0 || index >= closes.length) continue;
      values.push(closes[index] / closes[anchor] - 1 - dailyDrift * (index - anchor));
    }
    if (values.length > 0) path.push({ offset, mean: mean(values), n: values.length });
  }

  if (usable.length === 0) {
    warnings.push('No events overlap the price history. Run the backfill, or widen the filters.');
  } else if (usable.length < MIN_RELIABLE_EVENTS) {
    warnings.push(
      `Only ${usable.length} event${usable.length === 1 ? '' : 's'}. Below about ${MIN_RELIABLE_EVENTS}, an average can be driven by one or two cases; treat this as an anecdote, not a finding.`,
    );
  }
  if (clustered > 0) {
    warnings.push(`${clustered} event${clustered === 1 ? ' was' : 's were'} within ${clusterDays} days of an earlier one and folded into it.`);
  }
  if (horizons.length > 1) {
    warnings.push('Several horizons are tested at once, so one looking unusual by chance is expected now and then.');
  }

  return {
    eventsUsed: usable.length,
    eventsSkipped: skipped,
    eventsClustered: clustered,
    baselineDays: closes.length,
    reaction,
    tradable,
    path,
    warnings,
    sample: usable
      .slice(-12)
      .reverse()
      .map(({ event, entry }) => ({
        id: event.id,
        title: event.title,
        day: utcDay(event.time),
        entryDay: days[entry],
        fiveDay: entry + 5 < closes.length ? closes[entry + 5] / closes[entry] - 1 : null,
      })),
  };
}

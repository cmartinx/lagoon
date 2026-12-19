// Finding relationships between daily series: which ones move together, and which ones tend to move
// before others. Pure functions. The hard part is not computing correlations but refusing to be fooled
// by them, so every scan corrects for the number of things it tried and checks each result in two
// separate halves of the history.

export interface DailyPoint {
  day: string;
  value: number;
}

// price:     a traded price or index; compared as daily log returns.
// rate:      a market yield or spread in percent, which can sit at or below zero; compared as daily changes.
// attention: news coverage; compared as a surprise against its own recent average.
// report:    a published figure such as weekly positioning; compared as the change from the previous
//            report, on the day it was published.
// odds:      a prediction market's probability, 0 to 1; compared as daily changes, like a rate.
// sentiment: average tone of social posts, -1 to +1; compared as a surprise against its recent average.
export type SeriesKind = 'price' | 'rate' | 'attention' | 'report' | 'odds' | 'sentiment';

export interface NamedSeries {
  id: string;
  label: string;
  kind: SeriesKind;
  points: DailyPoint[];
  continuous?: boolean; // trades at weekends too; read on the shared trading calendar
  derived?: boolean; // computed from other series in the scan
}

export interface CorrelationRow {
  a: string; // the series that moves first when lag > 0
  b: string;
  aLabel: string;
  bLabel: string;
  aKind: SeriesKind;
  bKind: SeriesKind;
  lag: number; // trading days by which a leads b; 0 = same day
  r: number;
  n: number;
  p: number;
  q: number; // false-discovery-adjusted: expected share of false alarms among results at least this strong
  rFirstHalf: number | null;
  rSecondHalf: number | null;
  stable: boolean; // same direction and non-trivial in both halves
}

export interface ScanResult {
  tested: number;
  seriesUsed: number;
  days: number;
  leads: CorrelationRow[]; // a moved before b: the only kind that could inform a trade
  sameDay: CorrelationRow[];
  warnings: string[];
}

const ATTENTION_WINDOW = 20;
const MIN_OVERLAP = 120;

// Prices become daily log returns; rates and reports become plain changes. Attention becomes a
// "surprise": today's level against its own recent average, so a topic that is always in the news does
// not look permanently elevated. Sentiment (a tone from -1 to +1) gets the same treatment
// without the log: today's tone against its recent average.
export function transform(series: NamedSeries): Map<string, number> {
  const points = [...series.points].filter((point) => Number.isFinite(point.value)).sort((a, b) => a.day.localeCompare(b.day));
  const out = new Map<string, number>();

  if (series.kind === 'price') {
    for (let i = 1; i < points.length; i += 1) {
      if (points[i].value > 0 && points[i - 1].value > 0) out.set(points[i].day, Math.log(points[i].value / points[i - 1].value));
    }
    return out;
  }

  if (series.kind === 'rate' || series.kind === 'report' || series.kind === 'odds') {
    for (let i = 1; i < points.length; i += 1) out.set(points[i].day, points[i].value - points[i - 1].value);
    return out;
  }

  const logs =
    series.kind === 'sentiment' ? points.map((point) => point.value) : points.map((point) => Math.log(Math.max(point.value, 0) + 1e-9));
  for (let i = ATTENTION_WINDOW; i < points.length; i += 1) {
    let total = 0;
    for (let j = i - ATTENTION_WINDOW; j < i; j += 1) total += logs[j];
    out.set(points[i].day, logs[i] - total / ATTENTION_WINDOW);
  }
  return out;
}

export function pearson(x: number[], y: number[]): number {
  const n = x.length;
  if (n < 3) return 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i += 1) {
    sx += x[i];
    sy += y[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  const denominator = Math.sqrt(sxx * syy);
  return denominator > 0 ? sxy / denominator : 0;
}

function lagOneAutocorrelation(x: number[]): number {
  return x.length > 3 ? pearson(x.slice(0, -1), x.slice(1)) : 0;
}

// Two-sided p-value for a correlation, via the Fisher transform and a normal approximation.
export function normalTail(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const density = 0.3989423 * Math.exp((-z * z) / 2);
  const tail = density * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return Math.min(1, 2 * tail);
}

function pValue(r: number, effectiveN: number): number {
  if (effectiveN <= 3) return 1;
  const clipped = Math.max(-0.999999, Math.min(0.999999, r));
  return normalTail(Math.atanh(clipped) * Math.sqrt(effectiveN - 3));
}

// Benjamini-Hochberg: turns p-values from many tests into q-values.
export function falseDiscoveryAdjust(pValues: number[]): number[] {
  const order = pValues.map((p, index) => ({ p, index })).sort((a, b) => a.p - b.p);
  const q = new Array<number>(pValues.length);
  let running = 1;
  for (let rank = order.length; rank >= 1; rank -= 1) {
    const { p, index } = order[rank - 1];
    running = Math.min(running, (p * order.length) / rank);
    q[index] = running;
  }
  return q;
}

// Pairs of values where a is taken `lag` days before b, over the days both have data.
function alignedPairs(days: string[], a: Map<string, number>, b: Map<string, number>, lag: number): { x: number[]; y: number[] } {
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i + lag < days.length; i += 1) {
    const av = a.get(days[i]);
    const bv = b.get(days[i + lag]);
    if (av !== undefined && bv !== undefined) {
      x.push(av);
      y.push(bv);
    }
  }
  return { x, y };
}

// The shared calendar: every day on which an exchange-traded price has a close. Attention exists at
// weekends too, and so does crypto, but most markets can only respond on a trading day.
export function tradingCalendar(input: NamedSeries[]): string[] {
  const days = new Set<string>();
  for (const item of input) {
    if (item.kind === 'price' && !item.continuous) for (const point of item.points) days.add(point.day);
  }
  return [...days].sort();
}

// Puts a series on the shared calendar before it is differenced. Without this, a weekend crypto close
// would make Monday's return a one-day move while everything else spans Friday to Monday, and a report
// published on a market holiday would be dropped.
export function alignToCalendar(item: NamedSeries, calendar: string[]): NamedSeries {
  if (calendar.length === 0 || item.kind === 'attention' || (item.kind === 'price' && !item.continuous)) return item;

  if (item.kind === 'report') {
    // Roll each publication forward to the first trading day on or after it; the latest one wins a tie.
    const byDay = new Map<string, number>();
    for (const point of [...item.points].sort((a, b) => a.day.localeCompare(b.day))) {
      let low = 0;
      let high = calendar.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (calendar[mid] < point.day) low = mid + 1;
        else high = mid;
      }
      if (low < calendar.length) byDay.set(calendar[low], point.value);
    }
    return { ...item, points: [...byDay.entries()].map(([day, value]) => ({ day, value })) };
  }

  const open = new Set(calendar);
  return { ...item, points: item.points.filter((point) => open.has(point.day)) };
}

export interface ScanOptions {
  maxLag?: number;
  maxQ?: number;
  limit?: number;
  focus?: SeriesKind; // list only relationships involving this kind; the correction still counts every test
}

export function scanCorrelations(input: NamedSeries[], options: ScanOptions = {}): ScanResult {
  const maxLag = options.maxLag ?? 5;
  const maxQ = options.maxQ ?? 0.1;
  const limit = options.limit ?? 40;
  const warnings: string[] = [];

  const calendar = tradingCalendar(input);
  const series = input
    .map((item) => ({ item, values: transform(alignToCalendar(item, calendar)) }))
    .filter((entry) => entry.values.size >= MIN_OVERLAP);

  const daySet = new Set<string>(calendar);
  if (daySet.size === 0) for (const entry of series) for (const day of entry.values.keys()) daySet.add(day);
  const days = [...daySet].sort();

  const rows: CorrelationRow[] = [];
  for (let i = 0; i < series.length; i += 1) {
    for (let j = 0; j < series.length; j += 1) {
      if (i === j) continue;
      const a = series[i];
      const b = series[j];
      // A curve spread against one of its own legs is arithmetic, not a finding.
      if (a.item.kind === 'rate' && b.item.kind === 'rate' && (a.item.derived || b.item.derived)) continue;
      // Same-day pairs are symmetric, so test each once. Lagged pairs are directional.
      for (let lag = j > i ? 0 : 1; lag <= maxLag; lag += 1) {
        // Only something tradable can be the thing that responds: "coverage predicts coverage" or
        // "prices predict next week's positioning report" is not a relationship anyone can act on.
        if (lag > 0 && b.item.kind !== 'price' && b.item.kind !== 'rate' && b.item.kind !== 'odds') continue;
        const { x, y } = alignedPairs(days, a.values, b.values, lag);
        if (x.length < MIN_OVERLAP) continue;

        const r = pearson(x, y);
        // Series that trend from one day to the next carry less independent information than their length suggests.
        const persistence = lagOneAutocorrelation(x) * lagOneAutocorrelation(y);
        // Never credit more evidence than there are days: two series that each zigzag would otherwise count for more.
        const effectiveN = Math.min(x.length, Math.max(4, (x.length * (1 - persistence)) / (1 + persistence)));

        const half = Math.floor(x.length / 2);
        const rFirstHalf = pearson(x.slice(0, half), y.slice(0, half));
        const rSecondHalf = pearson(x.slice(half), y.slice(half));

        rows.push({
          a: a.item.id,
          b: b.item.id,
          aLabel: a.item.label,
          bLabel: b.item.label,
          aKind: a.item.kind,
          bKind: b.item.kind,
          lag,
          r,
          n: x.length,
          p: pValue(r, effectiveN),
          q: 1,
          rFirstHalf,
          rSecondHalf,
          stable: Math.sign(rFirstHalf) === Math.sign(rSecondHalf) && Math.min(Math.abs(rFirstHalf), Math.abs(rSecondHalf)) >= Math.abs(r) * 0.4,
        });
      }
    }
  }

  const q = falseDiscoveryAdjust(rows.map((row) => row.p));
  rows.forEach((row, index) => {
    row.q = q[index];
  });

  const inFocus = (row: CorrelationRow) => !options.focus || row.aKind === options.focus || row.bKind === options.focus;
  const survives = (row: CorrelationRow) => row.q <= maxQ && row.stable && inFocus(row);
  const byStrength = (x: CorrelationRow, y: CorrelationRow) => Math.abs(y.r) - Math.abs(x.r);

  const leads = rows.filter((row) => row.lag > 0 && survives(row)).sort(byStrength).slice(0, limit);
  const sameDay = rows.filter((row) => row.lag === 0 && survives(row)).sort(byStrength).slice(0, limit);

  if (series.length < 2) warnings.push('Fewer than two series have enough history. Run the backfill first.');
  if (rows.length > 0) {
    warnings.push(
      `${rows.length.toLocaleString()} relationships were tested. Results are corrected for that, and kept only if they hold in both halves of the history; expect roughly ${Math.round(maxQ * 100)}% of what remains to be chance.`,
    );
  }
  if (leads.length > 0) {
    warnings.push('A lead found in past data is a hypothesis. It has not been tested for costs, and many such leads vanish once noticed.');
  }

  return { tested: rows.length, seriesUsed: series.length, days: days.length, leads, sameDay, warnings };
}

// The full lead/lag profile for one pair, for charting.
export function lagProfile(a: NamedSeries, b: NamedSeries, maxLag = 10, calendar: string[] = []): Array<{ lag: number; r: number; n: number }> {
  const av = transform(alignToCalendar(a, calendar));
  const bv = transform(alignToCalendar(b, calendar));
  const days = calendar.length > 0 ? calendar : [...new Set([...av.keys(), ...bv.keys()])].sort();
  const out: Array<{ lag: number; r: number; n: number }> = [];
  for (let lag = -maxLag; lag <= maxLag; lag += 1) {
    const { x, y } = lag >= 0 ? alignedPairs(days, av, bv, lag) : alignedPairs(days, bv, av, -lag);
    out.push({ lag, r: pearson(x, y), n: x.length });
  }
  return out;
}

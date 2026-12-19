import type { DailyPoint } from '@/lib/research/correlation';
import { pearson } from '@/lib/research/correlation';

// Relative-value dislocations: two instruments that normally move together, whose price ratio is now
// far from its own recent norm. This is NOT arbitrage in the strict sense. Nothing forces the gap to
// close, it can widen, and the relationship itself can break for good.
//
// Yields and credit spreads are compared with each other too, but as a difference in percentage
// points rather than a ratio: a ratio of two rates near zero is meaningless. Prediction-market odds
// pair the same way (stored as 0 to 1), which is how the same question on two venues shows up.

export interface PricedSeries {
  id: string;
  label: string;
  points: DailyPoint[];
  kind?: 'price' | 'rate' | 'odds';
}

export interface Dislocation {
  a: string;
  b: string;
  aLabel: string;
  bLabel: string;
  correlation: number; // of daily returns, whole history
  measure: 'ratio' | 'spread'; // spread = a minus b, in the series' own units
  kind: 'price' | 'rate' | 'odds';
  z: number; // today's log ratio (or spread), in standard deviations from its trailing average
  ratio: number; // the ratio, or the spread when measure is 'spread'
  usualRatio: number;
  days: number;
  // History of the same signal: past times the gap first reached this size, and what happened next.
  episodes: number;
  narrowedShare: number | null; // share of past episodes where the gap was smaller 20 trading days later
  history: Array<{ day: string; z: number }>;
}

const WINDOW = 250;
const HOLD = 20;
const MIN_HISTORY = WINDOW + 60;

function rollingZ(logRatio: number[]): Array<number | null> {
  const out: Array<number | null> = new Array(logRatio.length).fill(null);
  for (let i = WINDOW; i < logRatio.length; i += 1) {
    let total = 0;
    for (let j = i - WINDOW; j < i; j += 1) total += logRatio[j];
    const mean = total / WINDOW;
    let squares = 0;
    for (let j = i - WINDOW; j < i; j += 1) squares += (logRatio[j] - mean) ** 2;
    const deviation = Math.sqrt(squares / (WINDOW - 1));
    out[i] = deviation > 0 ? (logRatio[i] - mean) / deviation : null;
  }
  return out;
}

export function analysePair(a: PricedSeries, b: PricedSeries, threshold: number): Dislocation | null {
  const kind = a.kind ?? 'price';
  // A price against a yield has no natural ratio or spread.
  if (kind !== (b.kind ?? 'price')) return null;
  const spread = kind !== 'price';
  const bByDay = new Map(b.points.map((point) => [point.day, point.value]));
  const days: string[] = [];
  const pa: number[] = [];
  const pb: number[] = [];
  for (const point of [...a.points].sort((x, y) => x.day.localeCompare(y.day))) {
    const other = bByDay.get(point.day);
    if (other !== undefined && (spread || (other > 0 && point.value > 0))) {
      days.push(point.day);
      pa.push(point.value);
      pb.push(other);
    }
  }
  if (days.length < MIN_HISTORY) return null;

  const ra: number[] = [];
  const rb: number[] = [];
  for (let i = 1; i < days.length; i += 1) {
    ra.push(spread ? pa[i] - pa[i - 1] : Math.log(pa[i] / pa[i - 1]));
    rb.push(spread ? pb[i] - pb[i - 1] : Math.log(pb[i] / pb[i - 1]));
  }

  // The quantity whose drift is measured. Named for the price case; for rates it is the plain spread.
  const logRatio = pa.map((value, index) => (spread ? value - pb[index] : Math.log(value / pb[index])));
  const z = rollingZ(logRatio);
  const latest = z[z.length - 1];
  if (latest === null) return null;

  // Past episodes: the first day the gap crossed the threshold after being inside it.
  let episodes = 0;
  let narrowed = 0;
  for (let i = WINDOW + 1; i + HOLD < z.length; i += 1) {
    const now = z[i];
    const before = z[i - 1];
    const later = z[i + HOLD];
    if (now === null || before === null || later === null) continue;
    if (Math.abs(now) >= threshold && Math.abs(before) < threshold) {
      episodes += 1;
      if (Math.abs(later) < Math.abs(now)) narrowed += 1;
    }
  }

  let total = 0;
  for (let j = logRatio.length - 1 - WINDOW; j < logRatio.length - 1; j += 1) total += logRatio[j];

  return {
    a: a.id,
    b: b.id,
    aLabel: a.label,
    bLabel: b.label,
    correlation: pearson(ra, rb),
    measure: spread ? 'spread' : 'ratio',
    kind,
    z: latest,
    ratio: spread ? pa[pa.length - 1] - pb[pb.length - 1] : pa[pa.length - 1] / pb[pb.length - 1],
    usualRatio: spread ? total / WINDOW : Math.exp(total / WINDOW),
    days: days.length,
    episodes,
    narrowedShare: episodes > 0 ? narrowed / episodes : null,
    history: days.slice(-180).map((day, index) => ({ day, z: z[z.length - Math.min(180, days.length) + index] ?? 0 })),
  };
}

export interface DislocationScan {
  pairsTested: number;
  related: number;
  results: Dislocation[];
  warnings: string[];
}

export function scanDislocations(series: PricedSeries[], options: { minCorrelation?: number; threshold?: number } = {}): DislocationScan {
  const minCorrelation = options.minCorrelation ?? 0.5;
  const threshold = options.threshold ?? 2;
  const all: Dislocation[] = [];
  let pairsTested = 0;

  for (let i = 0; i < series.length; i += 1) {
    for (let j = i + 1; j < series.length; j += 1) {
      if ((series[i].kind ?? 'price') !== (series[j].kind ?? 'price')) continue;
      pairsTested += 1;
      const result = analysePair(series[i], series[j], threshold);
      // Only pairs that genuinely move together are candidates; a stretched ratio between unrelated things means nothing.
      if (result && result.correlation >= minCorrelation) all.push(result);
    }
  }

  const warnings: string[] = [];
  if (all.length === 0) {
    warnings.push('No closely related pairs with enough shared history. Run the backfill, or lower the correlation bar.');
  } else {
    warnings.push(
      'These are stretched relationships, not arbitrage. Nothing guarantees a gap closes; it can widen, or the relationship can change for good. Costs and financing are not modelled.',
    );
  }

  return {
    pairsTested,
    related: all.length,
    results: all.sort((x, y) => Math.abs(y.z) - Math.abs(x.z)),
    warnings,
  };
}

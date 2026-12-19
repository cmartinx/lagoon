// Discovery: mine "when this, then that" patterns nobody thought to ask about, then try hard to throw
// them away. Conditions are calendar facts (weekday, quarter, month, turn of the month) and weather in a
// few cities, alone and combined; outcomes are what each market or prediction-market price did next.
//
// Searching tens of thousands of combinations guarantees striking coincidences, so the search is only
// half of this file. The other half is the verification layer: a written set of criteria, each of which
// a finding passes or fails, shown as a scorecard. Pure functions; nothing here touches the database.
//
// How the history is used:
//   discovery  every day before the holdout date. The only data the search may look at.
//   holdout    every day from the holdout date on. Locked: a finding is checked against it once, on
//              request, and each check raises the bar for every later one.

import { falseDiscoveryAdjust, normalTail, type DailyPoint } from '@/lib/research/correlation';
import { firstTradableDayKey, mulberry32 } from '@/lib/research/event-study';

// ── Inputs ───────────────────────────────────────────────────────────────────────────────────────────

export interface WeatherInput {
  id: string;
  label: string;
  utcOffset: number;
  tmaxF: DailyPoint[];
  precipMm: DailyPoint[];
}

export interface OutcomeInput {
  id: string;
  label: string;
  kind: 'price' | 'odds';
  group?: string; // instrument group, used to suggest a mechanism
  points: DailyPoint[];
  // 'return' asks which way it moved; 'range' asks how far, ignoring direction ("moves more than usual").
  // Callers supply returns only: the context adds a range version of every price itself.
  measure?: 'return' | 'range';
  baseId?: string; // for a range outcome, the instrument it is the range of
}

// ── Verification criteria ────────────────────────────────────────────────────────────────────────────

export type CriterionId = 'sample' | 'multiple' | 'noise' | 'simpler' | 'stability' | 'costs' | 'timing' | 'mechanism' | 'holdout';

export interface Criteria {
  minSample: number; // days the condition held in the discovery period
  maxFalseDiscovery: number; // Benjamini-Hochberg q across every test in the scan
  noisePercentile: number; // must be stronger than the strongest finding in this share of shuffled runs
  minYearsConsistent: number; // share of discovery years pointing the same way
  costBps: number; // round trip, charged on every trade
  holdoutMonths: number; // length of the locked holdout; fixed the first time a scan runs
  holdoutAlpha: number; // chance of a false pass allowed across ALL holdout looks together
  minHoldoutSample: number;
  shuffles: number; // shuffled-noise runs
  // A required criterion can make a finding invalid. One that is not required is shown as advice.
  required: Record<CriterionId, boolean>;
}

export const DEFAULT_CRITERIA: Criteria = {
  minSample: 30,
  maxFalseDiscovery: 0.1,
  noisePercentile: 0.95,
  minYearsConsistent: 0.75,
  costBps: 10,
  holdoutMonths: 12,
  holdoutAlpha: 0.05,
  minHoldoutSample: 8,
  shuffles: 100,
  required: { sample: true, multiple: true, noise: true, simpler: true, stability: true, costs: true, timing: true, mechanism: false, holdout: true },
};

export const CRITERION_LABELS: Record<CriterionId, string> = {
  sample: 'Enough examples',
  multiple: 'Survives the multiple-testing penalty',
  noise: 'Beats shuffled noise',
  simpler: 'Not explained by a simpler pattern',
  stability: 'Consistent across years',
  costs: 'Still pays after costs',
  timing: 'Knowable before the trade',
  mechanism: 'Plausible reason',
  holdout: 'Holds on the locked holdout',
};

export const CRITERION_ORDER: CriterionId[] = ['sample', 'multiple', 'noise', 'simpler', 'stability', 'costs', 'timing', 'mechanism', 'holdout'];

const clamp = (value: unknown, low: number, high: number, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(high, Math.max(low, parsed)) : fallback;
};

// Accepts anything (a request body, an old saved row) and returns criteria inside sane bounds.
export function normalizeCriteria(input: unknown): Criteria {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof Criteria, unknown>>;
  const requiredRaw = (raw.required && typeof raw.required === 'object' ? raw.required : {}) as Record<string, unknown>;
  const required = { ...DEFAULT_CRITERIA.required };
  for (const id of CRITERION_ORDER) if (typeof requiredRaw[id] === 'boolean') required[id] = requiredRaw[id] as boolean;
  return {
    minSample: Math.round(clamp(raw.minSample, 12, 500, DEFAULT_CRITERIA.minSample)),
    maxFalseDiscovery: clamp(raw.maxFalseDiscovery, 0.01, 0.5, DEFAULT_CRITERIA.maxFalseDiscovery),
    noisePercentile: clamp(raw.noisePercentile, 0.5, 0.99, DEFAULT_CRITERIA.noisePercentile),
    minYearsConsistent: clamp(raw.minYearsConsistent, 0.5, 1, DEFAULT_CRITERIA.minYearsConsistent),
    costBps: clamp(raw.costBps, 0, 200, DEFAULT_CRITERIA.costBps),
    holdoutMonths: Math.round(clamp(raw.holdoutMonths, 3, 36, DEFAULT_CRITERIA.holdoutMonths)),
    holdoutAlpha: clamp(raw.holdoutAlpha, 0.001, 0.2, DEFAULT_CRITERIA.holdoutAlpha),
    minHoldoutSample: Math.round(clamp(raw.minHoldoutSample, 3, 100, DEFAULT_CRITERIA.minHoldoutSample)),
    shuffles: Math.round(clamp(raw.shuffles, 20, 400, DEFAULT_CRITERIA.shuffles)),
    required,
  };
}

// ── Conditions ───────────────────────────────────────────────────────────────────────────────────────

type AtomKind = 'weekday' | 'nth' | 'season' | 'turn' | 'weather';

interface Atom {
  id: string;
  kind: AtomKind;
  phrase: string; // reads after "On days ..." e.g. "that are Mondays"
  city?: string;
  // Days after the condition day before it is a known fact at a market close: 0 = same day's close.
  knownLag: 0 | 1;
  mask: Uint8Array; // one flag per calendar weekday in the history
}

export type WindowId = 'day' | 'week' | 'next' | 'next5';

export const WINDOW_PHRASES: Record<WindowId, string> = {
  day: 'that session',
  week: 'over the five sessions starting that day',
  next: 'the session after it is known',
  next5: 'over the five sessions after it is known',
};

const WINDOW_HORIZON: Record<WindowId, number> = { day: 1, week: 5, next: 1, next5: 5 };

const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const QUARTERS = ['', 'Q1 (Jan–Mar)', 'Q2 (Apr–Jun)', 'Q3 (Jul–Sep)', 'Q4 (Oct–Dec)'];
const WET_MM = 1;
const DAY_MS = 86_400_000;

const dayTime = (day: string) => Date.parse(`${day}T00:00:00Z`);
const addDays = (day: string, count: number) => new Date(dayTime(day) + count * DAY_MS).toISOString().slice(0, 10);

function quantile(sorted: number[], share: number): number {
  if (sorted.length === 0) return NaN;
  const position = (sorted.length - 1) * share;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

// When a city's weather for a local day is a finished fact: local midnight plus a two-hour margin for
// daylight saving and for the source to publish. Uses the same close cutoff as the rest of research.
export function weatherKnownAt(day: string, utcOffset: number): number {
  return dayTime(day) + (24 - utcOffset + 2) * 3_600_000;
}

// ── Context: everything derived from the inputs once, shared by the scan and by single-pattern checks ──

interface OutcomeArrays {
  input: OutcomeInput;
  // One value per calendar weekday; NaN where there is nothing to measure. Discovery arrays hold only
  // returns that both start and end before the holdout date; holdout arrays hold the rest.
  discovery: Record<string, Float64Array>;
  holdout: Record<string, Float64Array>;
  // Size-of-move outcomes only: the plain ratios behind the tested values, for display.
  raw?: Record<string, Float64Array>;
}

export interface DiscoveryContext {
  days: string[]; // every calendar weekday from the first price to the last
  holdoutStart: string;
  split: number; // index of the first holdout day
  atoms: Map<string, Atom>;
  outcomes: OutcomeArrays[];
  cities: WeatherInput[];
  skippedOutcomes: Array<{ label: string; reason: string }>;
  thresholds: Array<{ city: string; label: string; coldF: number; mildF: number; hotF: number; anomalyColdF: number; anomalyWarmF: number }>;
  // Rebuilds a weather condition from its id (e.g. "tmax<56"), so a promoted pattern keeps its exact
  // threshold even if later data would have suggested a slightly different one.
  weatherFactories: Map<string, (suffix: string) => Atom | null>;
}

const arrayKey = (window: WindowId, lag: 0 | 1) => (window === 'day' || window === 'week' ? window : `${window}:${lag}`);

function buildOutcomeArrays(input: OutcomeInput, days: string[], split: number, holdoutStart: string): OutcomeArrays {
  const points = input.points.filter((point) => Number.isFinite(point.value) && (input.kind === 'odds' || point.value > 0)).sort((a, b) => a.day.localeCompare(b.day));
  const tradingDays = points.map((point) => point.day);
  const values = points.map((point) => point.value);
  const indexOfDay = new Map(tradingDays.map((day, index) => [day, index]));
  const isRange = input.measure === 'range';
  // Size of move: each session's absolute move as a multiple of its own average over the previous dozen
  // sessions that fell on the same weekday. 1.0 is an ordinary day for that market, at that time, on that
  // day of the week, so a wild year, a calm year and the long gap over a weekend are all put on the same
  // footing, and only past data sets the yardstick.
  const relative = new Float64Array(values.length).fill(NaN);
  if (isRange) {
    const history: number[][] = [[], [], [], [], [], [], []];
    for (let index = 1; index < values.length; index += 1) {
      const move = Math.abs(values[index] / values[index - 1] - 1);
      const past = history[new Date(dayTime(tradingDays[index])).getUTCDay()];
      if (past.length >= RANGE_LOOKBACK) {
        let total = 0;
        for (let i = past.length - RANGE_LOOKBACK; i < past.length; i += 1) total += past[i];
        if (total > 0) relative[index] = move / (total / RANGE_LOOKBACK);
      }
      past.push(move);
    }
  }
  const change = (from: number, to: number) => {
    if (isRange) return to - from === 1 ? relative[to] : NaN;
    return input.kind === 'odds' ? values[to] - values[from] : values[to] / values[from] - 1;
  };
  const firstOnOrAfter = (day: string) => {
    let low = 0;
    let high = tradingDays.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (tradingDays[mid] < day) low = mid + 1;
      else high = mid;
    }
    return low;
  };

  const keys = ['day', 'week', 'next:0', 'next:1', 'next5:0', 'next5:1'];
  const discovery: Record<string, Float64Array> = {};
  const holdout: Record<string, Float64Array> = {};
  const raw: Record<string, Float64Array> = {};
  for (const key of keys) {
    discovery[key] = new Float64Array(days.length).fill(NaN);
    holdout[key] = new Float64Array(days.length).fill(NaN);
    if (isRange) raw[key] = new Float64Array(days.length).fill(NaN);
  }
  const put = (key: string, index: number, entry: number, exit: number) => {
    if (entry < 0 || exit >= values.length) return;
    const measured = change(entry, exit);
    if (measured !== measured) return;
    // Ratios of moves have a long right tail, which fools a comparison of averages in small samples.
    // The two-thirds power makes them close to bell-shaped; the plain ratio is kept for display.
    const value = isRange ? Math.pow(measured, 2 / 3) : measured;
    if (index >= split) holdout[key][index] = value;
    // A return that begins in discovery but ends inside the holdout would leak holdout prices: dropped.
    else if (tradingDays[exit] < holdoutStart) discovery[key][index] = value;
    else return;
    if (isRange) raw[key][index] = measured;
  };

  days.forEach((day, index) => {
    // "That session": in at the close before the day, out at its own close. Needs the day to trade.
    const at = indexOfDay.get(day);
    if (at !== undefined && at > 0) {
      put('day', index, at - 1, at);
      put('week', index, at - 1, at + 4);
    }
    // "After it is known": in at the first close once the condition is a fact, held 1 or 5 sessions.
    for (const lag of [0, 1] as const) {
      const entry = firstOnOrAfter(lag === 0 ? day : addDays(day, 1));
      if (entry >= values.length) continue;
      // An entry more than four days late (a long closure) is not the same trade.
      if (dayTime(tradingDays[entry]) - dayTime(day) > 4 * DAY_MS) continue;
      put(`next:${lag}`, index, entry, entry + 1);
      put(`next5:${lag}`, index, entry, entry + 5);
    }
  });
  return isRange ? { input, discovery, holdout, raw } : { input, discovery, holdout };
}

function weatherAtoms(city: WeatherInput, days: string[], split: number, ctx: Pick<DiscoveryContext, 'thresholds' | 'weatherFactories'>): Atom[] {
  const tmax = new Map(city.tmaxF.map((point) => [point.day, point.value]));
  const precip = new Map(city.precipMm.map((point) => [point.day, point.value]));
  const discoveryDays = days.slice(0, split).filter((day) => tmax.has(day));
  if (discoveryDays.length < 250) return [];
  const boundary = days[split] ?? '9999-12-31';

  // Seasonal normal: the average high within a week either side of the same date, from discovery years only.
  const sums = new Float64Array(366);
  const counts = new Float64Array(366);
  const doy = (day: string) => Math.min(365, Math.floor((dayTime(day) - Date.UTC(Number(day.slice(0, 4)), 0, 1)) / DAY_MS));
  for (const point of city.tmaxF) {
    if (point.day >= boundary || !Number.isFinite(point.value)) continue;
    sums[doy(point.day)] += point.value;
    counts[doy(point.day)] += 1;
  }
  const normal = new Float64Array(366);
  for (let d = 0; d < 366; d += 1) {
    let total = 0;
    let n = 0;
    for (let offset = -7; offset <= 7; offset += 1) {
      const at = (d + offset + 366) % 366;
      total += sums[at];
      n += counts[at];
    }
    normal[d] = n > 0 ? total / n : NaN;
  }
  const anomaly = (day: string) => (tmax.get(day) as number) - normal[doy(day)];

  const knownLag: 0 | 1 = firstTradableDayKey(weatherKnownAt('2024-01-10', city.utcOffset)) === '2024-01-10' ? 0 : 1;
  const make = (suffix: string): Atom | null => {
    const match = /^(tmax|anom)([<>])(-?\d+)$/.exec(suffix);
    let phrase: string;
    let test: (day: string) => boolean;
    if (suffix === 'wet') {
      phrase = `it rains in ${city.label} (${WET_MM} mm or more)`;
      test = (day) => (precip.get(day) ?? 0) >= WET_MM;
    } else if (match) {
      const level = Number(match[3]);
      const below = match[2] === '<';
      if (match[1] === 'tmax') {
        phrase = `${city.label}'s high is ${below ? 'below' : 'above'} ${level}°F`;
        test = (day) => (below ? (tmax.get(day) as number) < level : (tmax.get(day) as number) > level);
      } else {
        phrase = `${city.label} is ${Math.abs(level)}°F or more ${below ? 'colder' : 'warmer'} than normal for the date`;
        test = (day) => (below ? anomaly(day) <= level : anomaly(day) >= level);
      }
    } else return null;
    const mask = new Uint8Array(days.length);
    days.forEach((day, index) => {
      if (tmax.has(day) && test(day)) mask[index] = 1;
    });
    return { id: `wx:${city.id}:${suffix}`, kind: 'weather', phrase, city: city.id, knownLag, mask };
  };
  ctx.weatherFactories.set(city.id, make);

  // Thresholds come from the discovery period alone and are rounded to whole degrees so they read plainly.
  const highs = discoveryDays.map((day) => tmax.get(day) as number).sort((a, b) => a - b);
  const anomalies = discoveryDays.map(anomaly).filter(Number.isFinite).sort((a, b) => a - b);
  const cold = Math.round(quantile(highs, 0.2));
  const mild = Math.round(quantile(highs, 0.5));
  const hot = Math.round(quantile(highs, 0.8));
  const anomalyCold = Math.min(-1, Math.round(quantile(anomalies, 0.2)));
  const anomalyWarm = Math.max(1, Math.round(quantile(anomalies, 0.8)));
  ctx.thresholds.push({ city: city.id, label: city.label, coldF: cold, mildF: mild, hotF: hot, anomalyColdF: anomalyCold, anomalyWarmF: anomalyWarm });

  const suffixes = [`tmax<${cold}`, `tmax<${mild}`, `tmax>${hot}`, `anom<${anomalyCold}`, `anom>${anomalyWarm}`];
  if (city.precipMm.length >= 250) suffixes.push('wet');
  // Two thresholds that round to the same degree would be the same condition twice.
  return [...new Set(suffixes)].map(make).filter((atom): atom is Atom => atom !== null);
}

function calendarAtoms(days: string[]): Atom[] {
  const atoms: Atom[] = [];
  const make = (id: string, kind: AtomKind, phrase: string, test: (day: string, index: number) => boolean) => {
    const mask = new Uint8Array(days.length);
    days.forEach((day, index) => {
      if (test(day, index)) mask[index] = 1;
    });
    atoms.push({ id, kind, phrase, knownLag: 0, mask });
  };
  const month = (day: string) => Number(day.slice(5, 7));
  for (let weekday = 1; weekday <= 5; weekday += 1) {
    make(`dow:${weekday}`, 'weekday', `${WEEKDAYS[weekday]}s`, (day) => new Date(dayTime(day)).getUTCDay() === weekday);
  }
  // "The second Monday of the month" is a weekday plus its count within the month.
  const ORDINALS = ['', 'first', 'second', 'third', 'fourth'];
  for (let nth = 1; nth <= 4; nth += 1) {
    make(`nth:${nth}`, 'nth', ORDINALS[nth], (day) => Math.ceil(Number(day.slice(8, 10)) / 7) === nth);
  }
  for (let quarter = 1; quarter <= 4; quarter += 1) {
    make(`q:${quarter}`, 'season', `in ${QUARTERS[quarter]}`, (day) => Math.ceil(month(day) / 3) === quarter);
  }
  for (let m = 1; m <= 12; m += 1) make(`m:${m}`, 'season', `in ${MONTHS[m]}`, (day) => month(day) === m);
  // Weekdays stand in for trading days here, so a holiday can shift these by a day.
  make('tom:first', 'turn', 'in the first three weekdays of the month', (day, index) => index >= 3 && days[index - 3].slice(0, 7) !== day.slice(0, 7));
  make('tom:last', 'turn', 'in the last three weekdays of the month', (day, index) => index + 3 < days.length && days[index + 3].slice(0, 7) !== day.slice(0, 7));
  return atoms;
}

const MIN_OUTCOME_DAYS = 250;
const RANGE_LOOKBACK = 12;

export function buildContext(input: {
  outcomes: OutcomeInput[];
  cities: WeatherInput[];
  holdoutStart: string;
  lastDay?: string;
  excluded?: Array<{ label: string; reason: string }>;
}): DiscoveryContext {
  const priced = input.outcomes.filter((outcome) => outcome.points.length > 0);
  const first = priced.map((outcome) => outcome.points.reduce((min, point) => (point.day < min ? point.day : min), '9999')).sort()[0];
  const last = input.lastDay ?? priced.map((outcome) => outcome.points.reduce((max, point) => (point.day > max ? point.day : max), '0000')).sort().pop();

  const days: string[] = [];
  if (first && last) {
    for (let time = dayTime(first); time <= dayTime(last); time += DAY_MS) {
      const weekday = new Date(time).getUTCDay();
      if (weekday !== 0 && weekday !== 6) days.push(new Date(time).toISOString().slice(0, 10));
    }
  }
  let split = days.findIndex((day) => day >= input.holdoutStart);
  if (split < 0) split = days.length;

  const skippedOutcomes: DiscoveryContext['skippedOutcomes'] = [...(input.excluded ?? [])];
  const outcomes: OutcomeArrays[] = [];
  for (const outcome of priced) {
    const inDiscovery = outcome.points.filter((point) => point.day < input.holdoutStart).length;
    if (inDiscovery < MIN_OUTCOME_DAYS) {
      skippedOutcomes.push({ label: outcome.label, reason: `only ${inDiscovery} days before the holdout; ${MIN_OUTCOME_DAYS} needed` });
      continue;
    }
    outcomes.push(buildOutcomeArrays(outcome, days, split, input.holdoutStart));
    if (outcome.kind === 'price') {
      const range: OutcomeInput = { ...outcome, id: `${outcome.id}~range`, baseId: outcome.id, label: `${outcome.label}, size of move`, measure: 'range' };
      outcomes.push(buildOutcomeArrays(range, days, split, input.holdoutStart));
    }
  }

  const atoms = new Map<string, Atom>();
  const ctx: DiscoveryContext = { days, holdoutStart: input.holdoutStart, split, atoms, outcomes, cities: input.cities, skippedOutcomes, thresholds: [], weatherFactories: new Map() };
  for (const atom of calendarAtoms(days)) atoms.set(atom.id, atom);
  if (split > 0) for (const city of input.cities) for (const atom of weatherAtoms(city, days, split, ctx)) atoms.set(atom.id, atom);
  return ctx;
}

// ── Patterns ─────────────────────────────────────────────────────────────────────────────────────────

interface Pattern {
  key: string; // atom ids joined with &
  atoms: Atom[];
  windows: WindowId[];
  lag: 0 | 1;
  calendarOnly: boolean;
  discoveryDays: Int32Array;
  holdoutDays: Int32Array;
  // Average number of condition days falling inside one five-session holding period. Overlapping
  // holding periods share most of their return, so five-session evidence is scaled down by this.
  overlap: number;
}

const ATOM_ORDER: Record<AtomKind, number> = { nth: 0, weekday: 1, season: 2, turn: 3, weather: 4 };

function makePattern(atoms: Atom[], ctx: DiscoveryContext): Pattern {
  const ordered = [...atoms].sort((a, b) => ATOM_ORDER[a.kind] - ATOM_ORDER[b.kind]);
  const discovery: number[] = [];
  const holdout: number[] = [];
  for (let index = 0; index < ctx.days.length; index += 1) {
    let all = true;
    for (const atom of ordered) {
      if (!atom.mask[index]) {
        all = false;
        break;
      }
    }
    if (all) (index < ctx.split ? discovery : holdout).push(index);
  }
  let near = 0;
  for (let i = 0; i < discovery.length; i += 1) {
    for (let j = i + 1; j < discovery.length && discovery[j] - discovery[i] < 5; j += 1) near += 1;
  }
  const calendarOnly = ordered.every((atom) => atom.kind !== 'weather');
  return {
    key: ordered.map((atom) => atom.id).join('&'),
    atoms: ordered,
    // Calendar facts are known in advance, so the day itself is tradable. Weather is only a fact once the
    // day is over: "that session" is still measured (it is what people mean by "on cold Mondays"), but it
    // could only be traded with a forecast.
    windows: calendarOnly ? ['day', 'week'] : ['day', 'next', 'next5'],
    lag: ordered.reduce<0 | 1>((lag, atom) => (atom.knownLag > lag ? atom.knownLag : lag), 0),
    calendarOnly,
    discoveryDays: Int32Array.from(discovery),
    holdoutDays: Int32Array.from(holdout),
    overlap: discovery.length > 0 ? 1 + (2 * near) / discovery.length : 1,
  };
}

// Reads like a sentence: "On Mondays in Q4 (Oct–Dec) when London's high is below 56°F".
export function describeCondition(atoms: Array<{ kind: string; phrase: string }>): string {
  const weekday = atoms.find((atom) => atom.kind === 'weekday');
  const nth = atoms.find((atom) => atom.kind === 'nth');
  const rest = atoms.filter((atom) => atom.kind === 'season' || atom.kind === 'turn');
  const weather = atoms.find((atom) => atom.kind === 'weather');
  const lead = weekday && nth ? `On the ${nth.phrase} ${weekday.phrase.replace(/s$/, '')} of the month` : weekday ? `On ${weekday.phrase}` : 'On days';
  const parts = [lead, ...rest.map((atom) => atom.phrase)];
  if (weather) parts.push(`when ${weather.phrase}`);
  return parts.join(' ');
}

function enumeratePatterns(ctx: DiscoveryContext): Pattern[] {
  const all = [...ctx.atoms.values()];
  const weekdays = all.filter((atom) => atom.kind === 'weekday');
  const quarters = all.filter((atom) => atom.id.startsWith('q:'));
  const weather = all.filter((atom) => atom.kind === 'weather');
  const nths = all.filter((atom) => atom.kind === 'nth');
  const sets: Atom[][] = [];
  // An "nth" on its own ("the second week") is not a condition anyone asks about; it only pairs with a weekday.
  for (const atom of all) if (atom.kind !== 'nth') sets.push([atom]);
  for (const weekday of weekdays) for (const quarter of quarters) sets.push([weekday, quarter]);
  for (const weekday of weekdays) for (const nth of nths) sets.push([nth, weekday]);
  for (const wx of weather) {
    for (const weekday of weekdays) for (const nth of nths) sets.push([nth, weekday, wx]);
    for (const weekday of weekdays) sets.push([weekday, wx]);
    for (const quarter of quarters) sets.push([quarter, wx]);
    for (const weekday of weekdays) for (const quarter of quarters) sets.push([weekday, quarter, wx]);
  }
  return sets.map((atoms) => makePattern(atoms, ctx));
}

export function patternFromKey(key: string, ctx: DiscoveryContext): Pattern | null {
  const atoms = key.split('&').map((id) => {
    const known = ctx.atoms.get(id);
    if (known) return known;
    const match = /^wx:([^:]+):(.+)$/.exec(id);
    return match ? (ctx.weatherFactories.get(match[1])?.(match[2]) ?? undefined) : undefined;
  });
  return atoms.every((atom): atom is Atom => atom !== undefined) ? makePattern(atoms as Atom[], ctx) : null;
}

// The days a condition held and the moment each became knowable, for turning a pattern into events.
// Calendar conditions are known in advance: they count as known at noon UTC on the weekday before.
export function patternTriggerDays(key: string, ctx: DiscoveryContext): Array<{ day: string; knownAt: number }> {
  const pattern = patternFromKey(key, ctx);
  if (!pattern) return [];
  const weatherAtom = pattern.atoms.find((atom) => atom.kind === 'weather');
  const offset = weatherAtom ? (ctx.cities.find((city) => city.id === weatherAtom.city)?.utcOffset ?? 0) : 0;
  return [...pattern.discoveryDays, ...pattern.holdoutDays].map((index) => {
    const day = ctx.days[index];
    if (weatherAtom) return { day, knownAt: weatherKnownAt(day, offset) };
    const previous = index > 0 ? ctx.days[index - 1] : addDays(day, -1);
    return { day, knownAt: dayTime(previous) + 12 * 3_600_000 };
  });
}

// ── Statistics ───────────────────────────────────────────────────────────────────────────────────────

interface Moments {
  n: number;
  sum: number;
  squares: number;
}

function moments(values: Float64Array, from = 0, to = values.length): Moments {
  let n = 0;
  let sum = 0;
  let squares = 0;
  for (let i = from; i < to; i += 1) {
    const value = values[i];
    if (value === value) {
      n += 1;
      sum += value;
      squares += value * value;
    }
  }
  return { n, sum, squares };
}

// Welch's t for "condition days against every other day". Returns 0 when either side is too thin.
function welch(inside: Moments, total: Moments): { t: number; meanIn: number; meanOut: number; df: number } {
  const n1 = inside.n;
  const n0 = total.n - inside.n;
  if (n1 < 2 || n0 < 2) return { t: 0, meanIn: 0, meanOut: 0, df: 1 };
  const meanIn = inside.sum / n1;
  const meanOut = (total.sum - inside.sum) / n0;
  const varIn = Math.max(0, (inside.squares - n1 * meanIn * meanIn) / (n1 - 1));
  const varOut = Math.max(0, (total.squares - inside.squares - n0 * meanOut * meanOut) / (n0 - 1));
  const error = Math.sqrt(varIn / n1 + varOut / n0);
  return { t: error > 0 ? (meanIn - meanOut) / error : 0, meanIn, meanOut, df: n1 - 1 };
}

// Two-sided p for a t statistic, by mapping it to a normal score. Close enough from about ten examples up,
// and it errs towards larger p-values for small samples.
function zFromT(t: number, df: number): number {
  return (t * (1 - 1 / (4 * Math.max(df, 1)))) / Math.sqrt(1 + (t * t) / (2 * Math.max(df, 1)));
}

function pFromT(t: number, df: number): number {
  return normalTail(zFromT(t, df));
}

// How many p-values a Benjamini-Hochberg cut at q would accept.
function fdrCount(pValues: Float64Array, q: number): number {
  const sorted = Float64Array.from(pValues).sort();
  for (let rank = sorted.length; rank >= 1; rank -= 1) {
    if (sorted[rank - 1] <= (rank / sorted.length) * q) return rank;
  }
  return 0;
}

// ── Results ──────────────────────────────────────────────────────────────────────────────────────────

export type CheckStatus = 'pass' | 'fail' | 'pending' | 'na';

export interface Check {
  id: CriterionId;
  label: string;
  status: CheckStatus;
  required: boolean;
  detail: string;
}

export type Verdict = 'valid' | 'candidate' | 'invalid';

export interface HoldoutResult {
  n: number;
  mean: number; // average outcome on condition days in the holdout
  restMean: number;
  hitRate: number;
  t: number;
  p: number; // one-sided, in the direction discovery found
  look: number; // this was the Nth finding ever checked
  threshold: number; // p had to be at or below this
  from: string;
  to: string;
  pass: boolean;
  reason: string;
}

export interface MechanismNote {
  tag: 'plausible' | 'none';
  note: string;
  by: 'lagoon' | 'you';
}

export interface Finding {
  key: string; // condition > outcome @ window
  condition: string; // pattern key
  atoms: Array<{ id: string; kind: string; phrase: string; city?: string }>;
  conditionText: string;
  outcomeId: string;
  outcomeLabel: string;
  outcomeKind: 'price' | 'odds';
  // 'range' findings are about the size of the move, either way. Their `direction` reads long = moves
  // more than usual, short = moves less, and `mean` is the average move as a multiple of the market's
  // own recent norm (1.0 = an ordinary day). Only one-session windows have a range version.
  measure: 'return' | 'range';
  instrumentId: string | null; // the instrument behind a price outcome
  window: WindowId;
  horizonDays: number;
  direction: 'long' | 'short';
  n: number;
  mean: number; // average outcome on condition days (a return, or a change in probability for odds)
  restMean: number;
  spread: number; // standard deviation of the outcome on condition days
  worst: number; // worst single condition day for a trade in `direction`
  perYear: number; // how often the condition came up, per year of discovery
  hitRate: number; // share of condition days that moved in `direction`
  restHitRate: number;
  t: number;
  z: number; // strength on a common scale: what the search ranks by and the noise bar is measured in
  p: number;
  q: number;
  noiseShare: number; // share of shuffled runs whose strongest finding was weaker than this one
  years: Array<{ year: string; n: number; mean: number; excess: number; agrees: boolean }>;
  simpler: string | null; // a simpler version of the same condition that is at least as strong
  mechanism: MechanismNote;
  holdout: HoldoutResult | null;
  checks: Check[];
  verdict: Verdict;
  failed: number; // required criteria failed
  promotable: boolean;
}

export interface NoiseSummary {
  runs: number;
  // Per shuffled run: how many tests looked significant on their own, how many cleared the
  // false-discovery cut, and the strongest |t| the run produced.
  lookSignificant: number[];
  clearFalseDiscovery: number[];
  strongest: number[];
  bar: number; // strength a finding must exceed to beat the configured share of runs
}

export interface DiscoveryResult {
  ranAt: number;
  holdoutStart: string;
  discoveryFrom: string | null;
  discoveryTo: string | null;
  holdoutTo: string | null;
  conditions: number;
  outcomes: number;
  tested: number;
  lookSignificant: number; // p < 0.05 taken alone
  clearFalseDiscovery: number;
  beatNoise: number;
  candidates: number; // pass every required check except the holdout
  valid: number;
  noise: NoiseSummary;
  // Strength in bins of 0.25 from 0 to 6+: the real scan, and the average shuffled run.
  histogram: Array<{ from: number; real: number; noise: number }>;
  findings: Finding[];
  skippedOutcomes: DiscoveryContext['skippedOutcomes'];
  thresholds: DiscoveryContext['thresholds'];
  cities: string[];
  criteria: Criteria;
  notes: string[];
}

export interface ScanOptions {
  seed?: number;
  now?: number;
  mechanisms?: Map<string, { tag: 'plausible' | 'none'; note: string }>;
  holdoutLooks?: Map<string, HoldoutResult>;
  limit?: number;
}

const ENERGY_BY_CITY: Record<string, string[]> = {
  'new-york': ['henry-hub', 'energy-equities'],
  chicago: ['henry-hub', 'energy-equities'],
  houston: ['henry-hub', 'energy-equities', 'wti'],
  london: ['ttf', 'coal'],
  frankfurt: ['ttf', 'coal'],
  tokyo: ['ttf', 'coal'],
};
const CROPS = ['corn', 'soybeans', 'wheat'];

// Lagoon's own first guess at whether a link has a believable cause. Deliberately narrow: weather moves
// energy demand and crops, and a few calendar effects in shares are documented. Everything else starts as
// "no known reason", which a person can overrule with a note.
export function suggestMechanism(atoms: Array<{ id: string; kind: string; city?: string }>, outcome: { id: string; kind: string; group?: string }): MechanismNote {
  const weather = atoms.find((atom) => atom.kind === 'weather');
  if (weather?.city) {
    const temperature = !weather.id.endsWith(':wet');
    if (temperature && ENERGY_BY_CITY[weather.city]?.includes(outcome.id)) {
      return { tag: 'plausible', note: 'Temperature drives heating and cooling demand for gas and power in this region.', by: 'lagoon' };
    }
    if (weather.city === 'chicago' && CROPS.includes(outcome.id)) {
      return { tag: 'plausible', note: 'Midwest heat and rain affect crop conditions. Chicago is a rough stand-in for the growing region.', by: 'lagoon' };
    }
    return { tag: 'none', note: 'No known reason this weather should move this market.', by: 'lagoon' };
  }
  if (outcome.kind === 'price' && (outcome.group === 'risk' || outcome.group === 'equities') && ['spx', 'vix', 'energy-equities', 'defense-equities'].includes(outcome.id)) {
    return { tag: 'plausible', note: 'Weekday, turn-of-month and seasonal effects in shares are documented, though most have faded since they were published.', by: 'lagoon' };
  }
  if (outcome.id === 'henry-hub' || outcome.id === 'ttf') {
    const seasonal = atoms.some((atom) => atom.kind === 'season');
    if (seasonal) return { tag: 'plausible', note: 'Gas demand is seasonal, though the futures curve already prices the usual pattern.', by: 'lagoon' };
  }
  return { tag: 'none', note: 'No known reason the calendar should move this market.', by: 'lagoon' };
}

const pct = (value: number, digits = 2) => `${value >= 0 ? '+' : ''}${(value * 100).toFixed(digits)}%`;
const points = (value: number) => `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)} pts`;

function holdoutCheck(pattern: Pattern, outcome: OutcomeArrays, window: WindowId, direction: 'long' | 'short', criteria: Criteria, look: number, ctx: DiscoveryContext): HoldoutResult {
  const values = outcome.holdout[arrayKey(window, pattern.lag)];
  const total = moments(values, ctx.split);
  const inside: Moments = { n: 0, sum: 0, squares: 0 };
  let hits = 0;
  const sign = direction === 'long' ? 1 : -1;
  for (const index of pattern.holdoutDays) {
    const value = values[index];
    if (value !== value) continue;
    inside.n += 1;
    inside.sum += value;
    inside.squares += value * value;
    if (value * sign > 0) hits += 1;
  }
  const stat = welch(inside, total);
  const scale = WINDOW_HORIZON[window] > 1 ? Math.sqrt(pattern.overlap) : 1;
  const t = stat.t / scale;
  const twoSided = pFromT(t, stat.df);
  const p = t * sign > 0 ? twoSided / 2 : 1 - twoSided / 2;
  const threshold = criteria.holdoutAlpha / look;
  const directional = outcome.input.kind === 'price' && outcome.input.measure !== 'range';
  // For a size-of-move finding what matters is the gap to ordinary days, not the sign of the average.
  const net = directional ? sign * stat.meanIn - criteria.costBps / 10_000 : sign * (stat.meanIn - stat.meanOut);

  let pass = false;
  let reason: string;
  if (inside.n < criteria.minHoldoutSample) {
    reason = `Only ${inside.n} holdout day${inside.n === 1 ? '' : 's'} matched; ${criteria.minHoldoutSample} are needed to judge.`;
  } else if (sign * (stat.meanIn - stat.meanOut) <= 0) {
    reason = 'The effect pointed the other way on the holdout.';
  } else if (net <= 0) {
    reason = 'Same direction on the holdout, but nothing is left after costs.';
  } else if (p > threshold) {
    reason = `Same direction, but too weak to rule out luck (p ${p.toFixed(3)}; needed ${threshold.toFixed(4)} or less after ${look} look${look === 1 ? '' : 's'}).`;
  } else {
    pass = true;
    reason = `Held on data the search never saw (p ${p < 0.0001 ? '< 0.0001' : p.toFixed(4)}, bar ${threshold.toFixed(4)} after ${look} look${look === 1 ? '' : 's'}).`;
  }
  let mean = inside.n ? stat.meanIn : 0;
  let restMean = stat.meanOut;
  const rawValues = outcome.raw?.[arrayKey(window, pattern.lag)];
  if (rawValues) {
    const all = moments(rawValues, ctx.split);
    let sum = 0;
    let n = 0;
    for (const index of pattern.holdoutDays) {
      if (rawValues[index] === rawValues[index]) {
        sum += rawValues[index];
        n += 1;
      }
    }
    mean = n ? sum / n : 0;
    restMean = all.n - n > 0 ? (all.sum - sum) / (all.n - n) : 0;
  }
  return {
    n: inside.n,
    mean,
    restMean,
    hitRate: inside.n ? hits / inside.n : 0,
    t,
    p,
    look,
    threshold,
    from: ctx.days[ctx.split] ?? ctx.holdoutStart,
    to: ctx.days[ctx.days.length - 1] ?? ctx.holdoutStart,
    pass,
    reason,
  };
}

export function parseFindingKey(key: string): { condition: string; outcomeId: string; window: WindowId } | null {
  const match = /^(.+)>([^>@]+)@(day|week|next|next5)$/.exec(key);
  return match ? { condition: match[1], outcomeId: match[2], window: match[3] as WindowId } : null;
}

// One look at the locked holdout for one finding. The caller records it; `look` is its place in the queue.
export function checkHoldout(ctx: DiscoveryContext, key: string, direction: 'long' | 'short', criteria: Criteria, look: number): HoldoutResult | null {
  const parsed = parseFindingKey(key);
  if (!parsed) return null;
  const pattern = patternFromKey(parsed.condition, ctx);
  const outcome = ctx.outcomes.find((item) => item.input.id === parsed.outcomeId);
  if (!pattern || !outcome || !pattern.windows.includes(parsed.window)) return null;
  return holdoutCheck(pattern, outcome, parsed.window, direction, criteria, look, ctx);
}

// ── The scan ─────────────────────────────────────────────────────────────────────────────────────────

const MIN_TESTABLE = 12; // below this a pattern is not even counted as a test
const HISTOGRAM_BINS = 25; // 0.25 wide; the last bin is "6 or more"

export function runDiscovery(ctx: DiscoveryContext, criteriaInput: Criteria, options: ScanOptions = {}): DiscoveryResult {
  const criteria = normalizeCriteria(criteriaInput);
  const random = mulberry32(options.seed ?? 20261219);
  const split = ctx.split;
  const patterns = enumeratePatterns(ctx).filter((pattern) => pattern.discoveryDays.length >= MIN_TESTABLE);

  // Each (outcome, window) array, doubled end to end so a shuffled run can read it at an offset
  // without wrapping, plus its totals, which no shuffle changes.
  const arrays: Array<{ outcome: number; key: string; doubled: Float64Array; total: Moments }> = [];
  const arrayIndex = new Map<string, number>();
  ctx.outcomes.forEach((outcome, outcomeIndex) => {
    for (const [key, values] of Object.entries(outcome.discovery)) {
      const doubled = new Float64Array(split * 2);
      doubled.set(values.subarray(0, split), 0);
      doubled.set(values.subarray(0, split), split);
      arrayIndex.set(`${outcomeIndex}|${key}`, arrays.length);
      arrays.push({ outcome: outcomeIndex, key, doubled, total: moments(values, 0, split) });
    }
  });

  // The list of tests: every pattern against every outcome over each of its windows.
  const testPattern: number[] = [];
  const testArray: number[] = [];
  const testWindow: WindowId[] = [];
  patterns.forEach((pattern, patternIndex) => {
    for (let outcomeIndex = 0; outcomeIndex < ctx.outcomes.length; outcomeIndex += 1) {
      for (const window of pattern.windows) {
        const at = arrayIndex.get(`${outcomeIndex}|${arrayKey(window, pattern.lag)}`) as number;
        testPattern.push(patternIndex);
        testArray.push(at);
        testWindow.push(window);
      }
    }
  });
  const count = testPattern.length;

  const evaluate = (offset: number, tOut: Float64Array, pOut: Float64Array, detail?: { t: Float64Array; n: Int32Array; meanIn: Float64Array; meanOut: Float64Array }) => {
    for (let test = 0; test < count; test += 1) {
      const pattern = patterns[testPattern[test]];
      const array = arrays[testArray[test]];
      const values = array.doubled;
      const indices = pattern.discoveryDays;
      let n = 0;
      let sum = 0;
      let squares = 0;
      for (let i = 0; i < indices.length; i += 1) {
        const value = values[indices[i] + offset];
        if (value === value) {
          n += 1;
          sum += value;
          squares += value * value;
        }
      }
      if (n < MIN_TESTABLE || array.total.n - n < MIN_TESTABLE) {
        tOut[test] = 0;
        pOut[test] = 1;
        if (detail) detail.n[test] = n;
        continue;
      }
      const stat = welch({ n, sum, squares }, array.total);
      const t = WINDOW_HORIZON[testWindow[test]] > 1 ? stat.t / Math.sqrt(pattern.overlap) : stat.t;
      // Strength is the t statistic put on a common scale, so a thin sample cannot look strong just by being thin.
      tOut[test] = zFromT(t, stat.df);
      pOut[test] = normalTail(tOut[test]);
      if (detail) {
        detail.t[test] = t;
        detail.n[test] = n;
        detail.meanIn[test] = stat.meanIn;
        detail.meanOut[test] = stat.meanOut;
      }
    }
  };

  const realT = new Float64Array(count);
  const realP = new Float64Array(count);
  const detail = { t: new Float64Array(count), n: new Int32Array(count), meanIn: new Float64Array(count), meanOut: new Float64Array(count) };
  evaluate(0, realT, realP, detail);
  const testable = (test: number) => realP[test] < 1 || realT[test] !== 0 || detail.n[test] >= MIN_TESTABLE;
  let tested = 0;
  for (let test = 0; test < count; test += 1) if (testable(test)) tested += 1;

  const q = count > 0 ? falseDiscoveryAdjust(Array.from(realP)) : [];
  const histogram = Array.from({ length: HISTOGRAM_BINS }, (_, bin) => ({ from: bin * 0.25, real: 0, noise: 0 }));
  const binOf = (t: number) => Math.min(HISTOGRAM_BINS - 1, Math.floor(Math.abs(t) / 0.25));
  let lookSignificant = 0;
  let clearFalseDiscovery = 0;
  for (let test = 0; test < count; test += 1) {
    if (!testable(test)) continue;
    histogram[binOf(realT[test])].real += 1;
    if (realP[test] < 0.05) lookSignificant += 1;
    if (q[test] <= criteria.maxFalseDiscovery) clearFalseDiscovery += 1;
  }

  // Shuffled noise: slide every outcome along the calendar by the same random amount, so each market
  // keeps its own behaviour and its links to other markets but loses any tie to the actual dates. Then
  // run the identical search. Whatever it "finds" is what chance alone produces at this scale.
  const noise: NoiseSummary = { runs: 0, lookSignificant: [], clearFalseDiscovery: [], strongest: [], bar: Infinity };
  if (count > 0 && split > 600) {
    const shuffledT = new Float64Array(count);
    const shuffledP = new Float64Array(count);
    for (let run = 0; run < criteria.shuffles; run += 1) {
      let offset = 0;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        offset = 30 + Math.floor(random() * (split - 60));
        // Keep clear of whole weeks and whole years, which would leave weekdays or seasons lined up.
        const yearPhase = offset % 261;
        if (offset % 5 !== 0 && yearPhase > 25 && yearPhase < 236) break;
      }
      evaluate(offset, shuffledT, shuffledP);
      let significant = 0;
      let strongest = 0;
      for (let test = 0; test < count; test += 1) {
        if (!testable(test)) continue;
        const magnitude = Math.abs(shuffledT[test]);
        histogram[binOf(magnitude)].noise += 1;
        if (shuffledP[test] < 0.05) significant += 1;
        if (magnitude > strongest) strongest = magnitude;
      }
      noise.lookSignificant.push(significant);
      noise.clearFalseDiscovery.push(fdrCount(shuffledP, criteria.maxFalseDiscovery));
      noise.strongest.push(strongest);
    }
    noise.runs = criteria.shuffles;
    for (const bin of histogram) bin.noise /= noise.runs;
    noise.bar = quantile([...noise.strongest].sort((a, b) => a - b), criteria.noisePercentile);
  }
  const sortedStrongest = [...noise.strongest].sort((a, b) => a - b);
  const noiseShare = (t: number) => {
    if (sortedStrongest.length === 0) return 0;
    let below = 0;
    for (const value of sortedStrongest) if (value < Math.abs(t)) below += 1;
    return below / sortedStrongest.length;
  };

  // Detail is expensive, so it is worked out only for findings worth showing: everything that clears the
  // false-discovery cut, plus the strongest of the rest so that near misses are visible with their reasons.
  const limit = options.limit ?? 80;
  const order = Array.from({ length: count }, (_, test) => test)
    .filter(testable)
    .sort((a, b) => Math.abs(realT[b]) - Math.abs(realT[a]));
  const chosen = new Set<number>(order.slice(0, limit * 5));

  const half = Math.floor(split / 2);
  const findings: Finding[] = [];
  let beatNoise = 0;
  for (let test = 0; test < count; test += 1) if (testable(test) && Math.abs(realT[test]) > noise.bar) beatNoise += 1;

  for (const test of chosen) {
    const pattern = patterns[testPattern[test]];
    const array = arrays[testArray[test]];
    const outcome = ctx.outcomes[array.outcome];
    const window = testWindow[test];
    const values = outcome.discovery[array.key];
    // What is shown: the plain ratio for a size-of-move outcome, the tested value otherwise.
    const shown = outcome.raw?.[array.key] ?? values;
    const t = realT[test];
    const direction: 'long' | 'short' = t >= 0 ? 'long' : 'short';
    const sign = t >= 0 ? 1 : -1;
    const isPrice = outcome.input.kind === 'price';
    const isRange = outcome.input.measure === 'range';

    // Year by year: did condition days beat the rest of that same year, in the same direction?
    const byYear = new Map<string, { inside: Moments; total: Moments }>();
    const inPattern = new Uint8Array(split);
    for (const index of pattern.discoveryDays) inPattern[index] = 1;
    let hits = 0;
    let restHits = 0;
    let restN = 0;
    let squares = 0;
    let worst = Infinity;
    let shownIn = 0;
    let shownSquares = 0;
    let shownRest = 0;
    let firstHalf = { n: 0, sum: 0 };
    let secondHalf = { n: 0, sum: 0 };
    for (let index = 0; index < split; index += 1) {
      const value = values[index];
      if (value !== value) continue;
      const year = ctx.days[index].slice(0, 4);
      let bucket = byYear.get(year);
      if (!bucket) {
        bucket = { inside: { n: 0, sum: 0, squares: 0 }, total: { n: 0, sum: 0, squares: 0 } };
        byYear.set(year, bucket);
      }
      const display = shown[index];
      bucket.total.n += 1;
      bucket.total.sum += display;
      if (inPattern[index]) {
        bucket.inside.n += 1;
        bucket.inside.sum += display;
        if (isRange ? (value - detail.meanOut[test]) * sign > 0 : value * sign > 0) hits += 1;
        squares += value * value;
        shownIn += display;
        shownSquares += display * display;
        if (display * sign < worst) worst = display * sign;
        const side = index < half ? firstHalf : secondHalf;
        side.n += 1;
        side.sum += display;
      } else {
        shownRest += display;
        restN += 1;
        if (isRange ? (value - detail.meanOut[test]) * sign > 0 : value * sign > 0) restHits += 1;
      }
    }
    const years = [...byYear.entries()]
      .filter(([, bucket]) => bucket.inside.n >= 3 && bucket.total.n - bucket.inside.n >= 3)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([year, bucket]) => {
        const mean = bucket.inside.sum / bucket.inside.n;
        const rest = (bucket.total.sum - bucket.inside.sum) / (bucket.total.n - bucket.inside.n);
        return { year, n: bucket.inside.n, mean, excess: mean - rest, agrees: (mean - rest) * sign > 0 };
      });
    const agreeing = years.filter((year) => year.agrees).length;
    const consistent = years.length >= 3 && agreeing / years.length >= criteria.minYearsConsistent;

    const n = detail.n[test];
    const mean = n ? shownIn / n : 0;
    const restMean = restN ? shownRest / restN : 0;
    const cost = criteria.costBps / 10_000;
    const net = sign * mean - cost;

    // Does every part of the condition earn its place? For each part, compare the days that match the
    // whole condition with the days that match everything except that part. If those look alike, the part
    // adds nothing: "cold Mondays" is just "Mondays".
    let simpler: string | null = null;
    if (pattern.atoms.length > 1) {
      for (let drop = 0; drop < pattern.atoms.length && !simpler; drop += 1) {
        const parentAtoms = pattern.atoms.filter((_, index) => index !== drop);
        // "The second" without its weekday is not a condition.
        if (parentAtoms.every((atom) => atom.kind === 'nth')) continue;
        const parent = makePattern(parentAtoms, ctx);
        const parentMoments: Moments = { n: 0, sum: 0, squares: 0 };
        for (const index of parent.discoveryDays) {
          const value = values[index];
          if (value === value) {
            parentMoments.n += 1;
            parentMoments.sum += value;
            parentMoments.squares += value * value;
          }
        }
        const within = welch({ n: detail.n[test], sum: detail.meanIn[test] * detail.n[test], squares }, parentMoments);
        const strength = zFromT(within.t, within.df) / (WINDOW_HORIZON[window] > 1 ? Math.sqrt(pattern.overlap) : 1);
        // If the extra part removes almost none of the simpler pattern's days, it is the simpler pattern.
        if (parentMoments.n - detail.n[test] < criteria.minSample || strength * sign < 2) simpler = describeCondition(parentAtoms);
      }
    }

    const mechanismKey = `${pattern.key}>${outcome.input.id}`;
    const tagged = options.mechanisms?.get(mechanismKey);
    const mechanism: MechanismNote = tagged ? { ...tagged, by: 'you' } : suggestMechanism(pattern.atoms, { ...outcome.input, id: outcome.input.baseId ?? outcome.input.id });
    const key = `${pattern.key}>${outcome.input.id}@${window}`;
    const holdout = options.holdoutLooks?.get(key) ?? null;
    const share = noiseShare(t);
    const needsForecast = !pattern.calendarOnly && window === 'day';
    const show = isRange ? (value: number) => `${value.toFixed(2)}×` : isPrice ? pct : points;

    const check = (id: CriterionId, status: CheckStatus, text: string): Check => ({ id, label: CRITERION_LABELS[id], status, required: criteria.required[id], detail: text });
    const checks: Check[] = [
      check('sample', n >= criteria.minSample ? 'pass' : 'fail', `${n} matching days in the discovery period; ${criteria.minSample} required.`),
      check(
        'multiple',
        q[test] <= criteria.maxFalseDiscovery ? 'pass' : 'fail',
        `One of ${tested.toLocaleString()} things tested. Expected share of false alarms among results this strong: ${q[test] < 0.001 ? 'under 0.1%' : `${(q[test] * 100).toFixed(q[test] < 0.1 ? 1 : 0)}%`}; limit ${(criteria.maxFalseDiscovery * 100).toFixed(0)}%.`,
      ),
      check(
        'noise',
        noise.runs === 0 ? 'na' : Math.abs(t) > noise.bar ? 'pass' : 'fail',
        noise.runs === 0
          ? 'Not enough history to run the shuffled comparison.'
          : `Stronger than the best "finding" in ${(share * 100).toFixed(0)}% of ${noise.runs} shuffled runs; ${(criteria.noisePercentile * 100).toFixed(0)}% required.`,
      ),
      check(
        'simpler',
        simpler ? 'fail' : 'pass',
        simpler
          ? `Does no better than the simpler "${simpler}". The extra condition is not adding anything.`
          : pattern.atoms.length > 1
            ? 'Each part of the condition changes the result: dropping any one of them weakens it.'
            : 'A single condition; there is nothing simpler to compare it with.',
      ),
      check(
        'stability',
        consistent ? 'pass' : 'fail',
        years.length < 3
          ? `Only ${years.length} year${years.length === 1 ? '' : 's'} with enough examples to compare; 3 needed.`
          : `Same direction in ${agreeing} of ${years.length} years; ${Math.ceil(criteria.minYearsConsistent * years.length)} required. Halves: ${firstHalf.n ? show(firstHalf.sum / firstHalf.n) : '–'} then ${secondHalf.n ? show(secondHalf.sum / secondHalf.n) : '–'}.`,
      ),
      check(
        'costs',
        !isPrice || isRange ? 'na' : net > 0 ? 'pass' : 'fail',
        !isPrice
          ? 'Prediction-market odds: Lagoon has no cost model or ledger for these, so this is watch-only.'
          : isRange
            ? `Moves on these days average ${mean.toFixed(2)} times that market's recent norm, against ${restMean.toFixed(2)} times on other days. Trading the size of a move means options, whose prices Lagoon does not have, so cost is not judged.`
            : `Average ${show(sign * mean)} per ${direction} trade before costs, ${show(net)} after a ${criteria.costBps} bp round trip.`,
      ),
      check(
        'timing',
        needsForecast ? 'fail' : 'pass',
        needsForecast
          ? 'The weather is only a fact after this session ends. Trading it would need a forecast, which Lagoon does not record yet.'
          : pattern.calendarOnly
            ? 'The calendar is known in advance: in at the close before, out at the close after.'
            : `Uses the weather only once the local day is over, then enters at the next close.`,
      ),
      check('mechanism', mechanism.tag === 'plausible' ? 'pass' : 'fail', `${mechanism.by === 'you' ? 'Your note: ' : ''}${mechanism.note || (mechanism.tag === 'plausible' ? 'Marked plausible.' : 'Marked as having no known reason.')}`),
      check('holdout', holdout ? (holdout.pass ? 'pass' : 'fail') : 'pending', holdout ? holdout.reason : `Not looked at yet. The holdout (from ${ctx.holdoutStart}) stays sealed until you ask.`),
    ];

    const failed = checks.filter((item) => item.required && item.status === 'fail').length;
    const pending = checks.some((item) => item.required && item.status === 'pending');
    const verdict: Verdict = failed > 0 ? 'invalid' : pending ? 'candidate' : 'valid';

    findings.push({
      key,
      condition: pattern.key,
      atoms: pattern.atoms.map((atom) => ({ id: atom.id, kind: atom.kind, phrase: atom.phrase, city: atom.city })),
      conditionText: describeCondition(pattern.atoms),
      outcomeId: outcome.input.id,
      outcomeLabel: outcome.input.label,
      outcomeKind: outcome.input.kind,
      measure: isRange ? 'range' : 'return',
      instrumentId: isPrice ? (outcome.input.baseId ?? outcome.input.id) : null,
      window,
      horizonDays: WINDOW_HORIZON[window],
      direction,
      n,
      mean,
      restMean,
      spread: n > 1 ? Math.sqrt(Math.max(0, (shownSquares - n * mean * mean) / (n - 1))) : 0,
      worst: Number.isFinite(worst) ? worst : 0,
      perYear: split > 0 ? n / (split / 261) : 0,
      hitRate: n ? hits / n : 0,
      restHitRate: restN ? restHits / restN : 0,
      t: detail.t[test],
      z: t,
      p: realP[test],
      q: q[test],
      noiseShare: share,
      years,
      simpler,
      mechanism,
      holdout,
      checks,
      verdict,
      failed,
      promotable: isPrice && !isRange && !needsForecast,
    });
  }

  const rank: Record<Verdict, number> = { valid: 0, candidate: 1, invalid: 2 };
  findings.sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.failed - b.failed || Math.abs(b.z) - Math.abs(a.z));
  // Keep everything still in the running, and the nearest misses up to the limit.
  const keep = Math.max(limit, findings.filter((finding) => finding.verdict !== 'invalid').length);
  findings.length = Math.min(findings.length, keep);

  const notes: string[] = [];
  if (ctx.outcomes.length === 0) notes.push('No market has enough price history before the holdout. Run the backfill with more years.');
  if (ctx.cities.length === 0) notes.push('No weather history is loaded, so only calendar conditions were searched.');
  if (noise.runs === 0 && count > 0) notes.push('The discovery period is too short for the shuffled-noise comparison.');
  if (ctx.skippedOutcomes.length > 0) {
    notes.push(`${ctx.skippedOutcomes.length} series left out: ${ctx.skippedOutcomes.slice(0, 3).map((item) => `${item.label} (${item.reason})`).join('; ')}${ctx.skippedOutcomes.length > 3 ? '; and others' : ''}.`);
  }

  return {
    ranAt: options.now ?? Date.now(),
    holdoutStart: ctx.holdoutStart,
    discoveryFrom: ctx.days[0] ?? null,
    discoveryTo: split > 0 ? ctx.days[split - 1] : null,
    holdoutTo: ctx.days[ctx.days.length - 1] ?? null,
    conditions: patterns.length,
    outcomes: ctx.outcomes.length,
    tested,
    lookSignificant,
    clearFalseDiscovery,
    beatNoise,
    candidates: findings.filter((finding) => finding.verdict === 'candidate').length,
    valid: findings.filter((finding) => finding.verdict === 'valid').length,
    noise,
    histogram,
    findings,
    skippedOutcomes: ctx.skippedOutcomes,
    thresholds: ctx.thresholds,
    cities: ctx.cities.map((city) => city.label),
    criteria,
    notes,
  };
}

// Applies a new holdout answer or mechanism note to a finding already scored, and re-reads the verdict.
export function rescoreFinding(finding: Finding, update: { holdout?: HoldoutResult; mechanism?: MechanismNote; holdoutStart: string }): Finding {
  const holdout = update.holdout ?? finding.holdout;
  const mechanism = update.mechanism ?? finding.mechanism;
  const checks = finding.checks.map((item): Check => {
    if (item.id === 'holdout') {
      return { ...item, status: holdout ? (holdout.pass ? 'pass' : 'fail') : 'pending', detail: holdout ? holdout.reason : `Not looked at yet. The holdout (from ${update.holdoutStart}) stays sealed until you ask.` };
    }
    if (item.id === 'mechanism') {
      return {
        ...item,
        status: mechanism.tag === 'plausible' ? 'pass' : 'fail',
        detail: `${mechanism.by === 'you' ? 'Your note: ' : ''}${mechanism.note || (mechanism.tag === 'plausible' ? 'Marked plausible.' : 'Marked as having no known reason.')}`,
      };
    }
    return item;
  });
  const failed = checks.filter((item) => item.required && item.status === 'fail').length;
  const pending = checks.some((item) => item.required && item.status === 'pending');
  return { ...finding, holdout, mechanism, checks, failed, verdict: failed > 0 ? 'invalid' : pending ? 'candidate' : 'valid' };
}

// A finding as one sentence, for a hypothesis title.
export function findingSentence(finding: Pick<Finding, 'conditionText' | 'outcomeLabel' | 'direction' | 'window'>): string {
  return `${finding.conditionText}: ${finding.direction} ${finding.outcomeLabel} ${WINDOW_PHRASES[finding.window]}`;
}
